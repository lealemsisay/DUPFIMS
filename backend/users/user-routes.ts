import {
  Router,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import {
  getActorId,
  invalidRequest,
  sendUserError,
} from "./user-controller";
import {
  UserManagementError,
  editManagedUser,
  exportUsers,
  getManagedUserAudit,
  getManagementOptions,
  getUserDetails,
  getRepresentativeDelegations,
  grantRepresentativeDelegation,
  changeUserRoleAuthorized,
  renameManagedUser,
  resetManagedUserPassword,
  requireUserDirectoryRole,
  requireUserManagerRole,
  revokeRepresentativeDelegation,
  searchUsers,
  setManagedUserStatus,
  userExportHeaders,
} from "./user-service";
import {
  accountStatusSchema,
  renameUserSchema,
  resetPasswordSchema,
  roleAssignmentSchema,
  updateUserSchema,
  userExportQuerySchema,
  userListQuerySchema,
} from "./user-validation";
import { delegationSchema } from "./delegation-validation";
import {
  presidentSuccessionSchema,
  provisionUserSchema,
} from "./provisioning-validation";
import {
  createPendingProvisioning,
  transferPeaceForumPresidency,
} from "./provisioning-service";
import { issuePasswordResetToken } from "./password-reset-service";
import { createCsv, createWorkbook } from "../students/spreadsheet";
import { createPdf } from "../students/pdf";
import { prisma } from "../prisma";

type UserRouterMiddleware = {
  requireSession: RequestHandler;
  requirePasswordChanged: RequestHandler;
  requireSameOrigin: RequestHandler;
};

function route(
  action: (request: Request, response: Response) => Promise<unknown>,
): RequestHandler {
  return (request, response, next) => {
    void action(request, response).catch((error: unknown) =>
      sendUserError(error, response, next),
    );
  };
}

function getUserId(request: Request) {
  const { userId } = request.params;
  if (typeof userId !== "string" || userId.length === 0) {
    throw new UserManagementError("User account not found.", 404);
  }
  return userId;
}

function getDelegationId(request: Request) {
  const { delegationId } = request.params;
  if (typeof delegationId !== "string" || delegationId.length === 0) {
    throw new UserManagementError("Active delegation not found.", 404);
  }
  return delegationId;
}

export function createUserRouter(middleware: UserRouterMiddleware) {
  const router = Router();

  router.use(middleware.requireSession, middleware.requirePasswordChanged);

  // Requirement 1: changing a user's system role is permitted ONLY to the
  // University President and the President's Office Chairman. This route is
  // registered before the general user-management gate and uses its own
  // authorization so other roles (System Administrator, PF President, VP,
  // Secretary, etc.) cannot change roles. Confirmation + reason are required.
  router.patch(
    "/:userId/role",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const actorRoles = request.authenticatedUser?.roles ?? [];
      const canChangeRole = actorRoles.some(
        ({ name }) =>
          name === "University President" || name === "President's Office Chairman",
      );
      if (!canChangeRole) {
        response.status(403).json({
          error:
            "Only the University President or President's Office Chairman can change user roles.",
        });
        return;
      }
      const parsed = roleAssignmentSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response, parsed.error.issues.map(({ path }) => String(path[0] ?? "")));
        return;
      }
      const user = await changeUserRoleAuthorized(
        getActorId(request),
        getUserId(request),
        parsed.data,
      );
      response.json({ user });
    }),
  );

  router.use((request, response, next) => {
    const roles = request.authenticatedUser?.roles ?? [];
    const mayManageUsers = roles.some(
      ({ name, permissions }) =>
        (name === "System Administrator" ||
          name === "Peace Forum President") &&
        permissions.includes("users:manage"),
    );
    const mayCreateAccount =
      request.method === "POST" &&
      request.path === "/" &&
      roles.some(
        ({ name, permissions }) =>
          [
            "System Administrator",
            "Peace Forum President",
            "Secretary",
            "President's Office Staff",
            "President's Office Chairman",
          ].includes(name) && permissions.includes("users:request"),
      );
    if (!(mayManageUsers || mayCreateAccount)) {
      response.status(403).json({ error: "You are not authorized to manage users." });
      return;
    }
    next();
  });

  router.get(
    "/options",
    route(async (_request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      const actorRole = await requireUserManagerRole(
        _request.authenticatedUser?.roles ?? [],
      );
      response.json(await getManagementOptions(actorRole, getActorId(_request)));
    }),
  );

  router.get(
    "/export",
    route(async (request, response) => {
      const parsed = userExportQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        invalidRequest(response);
        return;
      }
      response.setHeader("Cache-Control", "private, no-store");
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      const rows = await exportUsers(actorRole, parsed.data);
      const format = parsed.data.format ?? "csv";
      const stamp = new Date().toISOString().slice(0, 10);
      await prisma.auditLog.create({
        data: {
          actorId: getActorId(request),
          action: "USERS_EXPORTED",
          entityType: "User",
          detail: { format, rowCount: rows.length },
        },
      });
      if (format === "xlsx") {
        response.json({
          format,
          fileName: `accounts-${stamp}.xlsx`,
          contentType:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          contentBase64: createWorkbook(userExportHeaders, rows, "Accounts").toString("base64"),
        });
        return;
      }
      if (format === "pdf") {
        const pdf = await createPdf("DUPFIMS Accounts Export", userExportHeaders, rows);
        response.json({
          format,
          fileName: `accounts-${stamp}.pdf`,
          contentType: "application/pdf",
          contentBase64: pdf.toString("base64"),
        });
        return;
      }
      response.json({
        format,
        fileName: `accounts-${stamp}.csv`,
        contentType: "text/csv; charset=utf-8",
        contentBase64: Buffer.from(
          createCsv(userExportHeaders, rows),
          "utf8",
        ).toString("base64"),
      });
    }),
  );

  router.get(
    "/",
    route(async (request, response) => {
      const parsed = userListQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        invalidRequest(response);
        return;
      }
      response.setHeader("Cache-Control", "private, no-store");
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      response.json(await searchUsers(actorRole, parsed.data));
    }),
  );

  router.post(
    "/",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const parsed = provisionUserSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(
          response,
          parsed.error.issues.map(({ path }) => String(path[0] ?? "")),
        );
        return;
      }
      // Policy + allowed target roles are enforced from actual PostgreSQL
      // roles in `createPendingProvisioning`, not trusted caller role names.
      const user = await createPendingProvisioning(
        getActorId(request),
        parsed.data,
      );
      response.status(201).json({ user, request: user.request });
    }),
  );

  router.get(
    "/:userId/delegations",
    route(async (request, response) => {
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      response.setHeader("Cache-Control", "private, no-store");
      response.json({
        delegations: await getRepresentativeDelegations(
          getUserId(request),
          actorRole,
        ),
      });
    }),
  );

  router.post(
    "/:userId/delegations",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const parsed = delegationSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response);
        return;
      }
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      const delegation = await grantRepresentativeDelegation(
        getActorId(request),
        actorRole,
        getUserId(request),
        parsed.data,
      );
      response.status(201).json({ delegation });
    }),
  );

  router.delete(
    "/:userId/delegations/:delegationId",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      await revokeRepresentativeDelegation(
        getActorId(request),
        actorRole,
        getUserId(request),
        getDelegationId(request),
      );
      response.json({ ok: true });
    }),
  );

  router.get(
    "/:userId/audit",
    route(async (request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      response.json({
        entries: await getManagedUserAudit(getUserId(request), actorRole),
      });
    }),
  );

  router.get(
    "/:userId",
    route(async (request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      response.json({
        user: await getUserDetails(getUserId(request), actorRole),
      });
    }),
  );

  router.patch(
    "/:userId/username",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const parsed = renameUserSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response, ["username"]);
        return;
      }
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      const user = await renameManagedUser(
        getActorId(request),
        getUserId(request),
        actorRole,
        parsed.data,
      );
      response.json({ user });
    }),
  );

  router.put(
    "/:userId",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const parsed = updateUserSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response);
        return;
      }
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      const user = await editManagedUser(
        getActorId(request),
        getUserId(request),
        actorRole,
        parsed.data,
      );
      response.json({ user });
    }),
  );

  router.patch(
    "/:userId/status",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const parsed = accountStatusSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response);
        return;
      }
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      const user = await setManagedUserStatus(
        getActorId(request),
        getUserId(request),
        actorRole,
        parsed.data,
      );
      response.json({ user });
    }),
  );

  router.post(
    "/:userId/reset-password",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const parsed = resetPasswordSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response);
        return;
      }
      const actorRole = await requireUserManagerRole(
        request.authenticatedUser?.roles ?? [],
      );
      const user = await resetManagedUserPassword(
        getActorId(request),
        getUserId(request),
        actorRole,
        parsed.data,
      );
      response.json({ user });
    }),
  );

  router.post(
    "/:userId/password-reset-token",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const isSystemAdministrator = request.authenticatedUser?.roles.some(
        ({ name, permissions }) =>
          name === "System Administrator" && permissions.includes("users:manage"),
      );
      if (!isSystemAdministrator) {
        response.status(403).json({
          error: "Only the System Administrator can issue password reset tokens.",
        });
        return;
      }
      response.json({
        reset: await issuePasswordResetToken(getActorId(request), getUserId(request)),
      });
    }),
  );

  router.post(
    "/president-succession",
    middleware.requireSameOrigin,
    route(async (request, response) => {
      const isSystemAdministrator = request.authenticatedUser?.roles.some(
        ({ name, permissions }) =>
          name === "System Administrator" && permissions.includes("users:manage"),
      );
      if (!isSystemAdministrator) {
        response.status(403).json({
          error: "Only the System Administrator can transfer the Peace Forum Presidency.",
        });
        return;
      }
      const parsed = presidentSuccessionSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response, ["successorUserId", "reason"]);
        return;
      }
      response.json({
        succession: await transferPeaceForumPresidency(
          getActorId(request),
          parsed.data,
        ),
      });
    }),
  );

  return router;
}

export function createUserDirectoryRouter(
  middleware: Pick<UserRouterMiddleware, "requireSession" | "requirePasswordChanged">,
) {
  const router = Router();
  router.use(middleware.requireSession, middleware.requirePasswordChanged);
  router.get(
    "/",
    route(async (request, response) => {
      const parsed = userListQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        invalidRequest(response);
        return;
      }
      const actorRole = await requireUserDirectoryRole(
        request.authenticatedUser?.roles ?? [],
      );
      response.setHeader("Cache-Control", "private, no-store");
      response.json(await searchUsers(actorRole, parsed.data));
    }),
  );
  return router;
}

