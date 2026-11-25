import { Prisma } from "@prisma/client";
import {
  Router,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import {
  ProvisioningError,
  assignPosition,
  getPositionHistory,
  listPositions,
  reassignPosition,
  setPositionStatus,
  updatePosition,
} from "./provisioning-service";
import {
  positionAssignmentSchema,
  positionDescriptionSchema,
  positionReassignmentSchema,
  positionStatusSchema,
  positionTitleSchema,
  positionUpdateSchema,
} from "./provisioning-validation";
import { UserManagementError } from "./user-service";
import { invalidRequest } from "./user-controller";

type PositionRouterMiddleware = {
  requireSession: RequestHandler;
  requirePasswordChanged: RequestHandler;
  requireSameOrigin: RequestHandler;
};

function run(
  action: (request: Request, response: Response) => Promise<unknown>,
): RequestHandler {
  return (request, response, next) => {
    void action(request, response).catch((error: unknown) => {
      if (error instanceof ProvisioningError) {
        response.status(error.status).json({ error: error.message });
        return;
      }
      if (error instanceof UserManagementError) {
        response.status(error.status).json({ error: error.message });
        return;
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2025"
      ) {
        response.status(404).json({ error: "Position not found." });
        return;
      }
      next(error);
    });
  };
}

function getActorId(request: Request) {
  const actorId = request.authenticatedUser?.id;
  if (!actorId) {
    throw new ProvisioningError("Authentication is required.", 401);
  }
  return actorId;
}

function getPositionId(request: Request) {
  const { positionId } = request.params;
  if (typeof positionId !== "string" || positionId.length === 0) {
    throw new ProvisioningError("Position not found.", 404);
  }
  return positionId;
}

export function createPositionRouter(middleware: PositionRouterMiddleware) {
  const router = Router();
  router.use(middleware.requireSession, middleware.requirePasswordChanged);
  router.use((request, response, next) => {
    const isSystemAdministrator = request.authenticatedUser?.roles.some(
      ({ name, permissions }) =>
        name === "System Administrator" && permissions.includes("users:manage"),
    );
    if (!isSystemAdministrator) {
      response.status(403).json({
        error:
          "Only the System Administrator can manage University Vice President positions.",
      });
      return;
    }
    next();
  });

  router.get(
    "/",
    run(async (_request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ positions: await listPositions() });
    }),
  );

  router.get(
    "/:positionId/history",
    run(async (request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      response.json({
        entries: await getPositionHistory(getPositionId(request)),
      });
    }),
  );

  router.patch(
    "/:positionId",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const parsed = positionUpdateSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response, ["title", "description"]);
        return;
      }
      response.json({
        position: await updatePosition(
          getActorId(request),
          getPositionId(request),
          parsed.data,
        ),
      });
    }),
  );

  router.patch(
    "/:positionId/title",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const parsed = positionTitleSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response, ["title"]);
        return;
      }
      response.json({
        position: await updatePosition(getActorId(request), getPositionId(request), {
          title: parsed.data.title,
        }),
      });
    }),
  );

  router.patch(
    "/:positionId/description",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const parsed = positionDescriptionSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response, ["description"]);
        return;
      }
      response.json({
        position: await updatePosition(getActorId(request), getPositionId(request), {
          description: parsed.data.description,
        }),
      });
    }),
  );

  router.post(
    "/:positionId/assign",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const parsed = positionAssignmentSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response, ["userId"]);
        return;
      }
      response.json({
        position: await assignPosition(
          getActorId(request),
          getPositionId(request),
          parsed.data,
        ),
      });
    }),
  );

  router.post(
    "/:positionId/reassign",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const parsed = positionReassignmentSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response, ["toPositionId"]);
        return;
      }
      response.json({
        positions: await reassignPosition(
          getActorId(request),
          getPositionId(request),
          parsed.data,
        ),
      });
    }),
  );

  router.patch(
    "/:positionId/status",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const parsed = positionStatusSchema.safeParse(request.body);
      if (!parsed.success) {
        invalidRequest(response);
        return;
      }
      response.json({
        position: await setPositionStatus(
          getActorId(request),
          getPositionId(request),
          parsed.data,
        ),
      });
    }),
  );

  return router;
}
