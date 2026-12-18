import { createMessageRouter } from "./messages/message-routes";
import { createMessagingRouter } from "./messaging/messaging-routes";
import { createProfileRouter } from "./profile/profile-routes";
import { createInformationRouter } from "./information/information-routes";
import { createHash, randomBytes } from "node:crypto";
import { resolve } from "node:path";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { config } from "dotenv";
import { hashPassword, verifyPassword } from "../src/lib/password";
import { createAuditRouter } from "./audit/audit-routes";
import { startAuditRetentionSweeper } from "./audit/archiving";
import { createRolePermissionsRouter } from "./roles/role-permissions-routes";
import { getDashboardMetrics } from "../src/lib/services/dashboard";
import { loginSchema, changePasswordSchema } from "../src/lib/validations/auth";
import { ensureMessagingPermissionsBackfilled } from "./messaging/messaging-permissions-backfill";
import { isMockDatabaseActive, prisma } from "./prisma";
import {
  createUserDirectoryRouter,
  createUserRouter,
} from "./users/user-routes";
import { createAccountRequestRouter } from "./users/account-request-routes";
import { createPositionRouter } from "./users/position-routes";
import { createCampusRouter } from "./campuses/campus-routes";
import { createNotificationRouter } from "./notifications/notification-routes";
import { processNotificationOutbox } from "./notifications/notification-repository";
import { createStudentRouter } from "./students/student-routes";
import { createCaseRouter } from "./cases/case-routes";
import { createCustomFieldRouter } from "./custom-fields/custom-field-routes";
import { createReportRouter } from "./reports/report-routes";
import { createAnalyticsRouter } from "./reports/analytics-routes";
import { hasPendingRequiredFields } from "./custom-fields/custom-field-service";
import {
  LOGIN_LOCKOUT_MINUTES,
  recordFailedLogin,
  recordSuccessfulLogin,
} from "./users/user-repository";
import { passwordResetRedeemSchema } from "./users/user-validation";
import {
  PasswordResetError,
  redeemPasswordResetToken,
} from "./users/password-reset-service";

// In test mode the test runner sets DATABASE_URL before this module loads,
// so existing environment values are respected instead of being overridden.
config({ path: resolve(process.cwd(), ".env"), override: process.env.NODE_ENV !== "test" });
config({ path: resolve(process.cwd(), "backend", ".env") });

const app = express();
const port = Number(process.env.BACKEND_PORT ?? 4000);
const frontendOrigins = new Set(
  [
    ...(process.env.FRONTEND_ORIGINS ??
      "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001")
      .split(","),
    process.env.APP_URL ?? "",
    process.env.SHARED_APP_URL ?? "",
  ]
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean),
);
const sessionCookieName = "dupfims_session";
const sessionDurationMs = 8 * 60 * 60 * 1000;

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function getCookie(request: Request, name: string) {
  const cookies = request.headers.cookie?.split(";") ?? [];
  for (const cookie of cookies) {
    const separator = cookie.indexOf("=");
    if (separator < 0 || cookie.slice(0, separator).trim() !== name) continue;
    return cookie.slice(separator + 1).trim();
  }
  return undefined;
}

function isHttpsRequest(request?: Request) {
  if (!request) return process.env.NODE_ENV === "production";
  const forwardedProto = request.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const origin = request.get("origin") ?? "";
  return Boolean(
    request.secure ||
      forwardedProto === "https" ||
      origin.startsWith("https://"),
  );
}

function setSessionCookie(response: Response, token: string, request?: Request) {
  const https = isHttpsRequest(request);
  const sameSite = https ? "None" : "Lax";
  const secure = https ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `${sessionCookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${sessionDurationMs / 1000}${secure}`,
  );
}

function clearSessionCookie(response: Response, request?: Request) {
  const https = isHttpsRequest(request);
  const sameSite = https ? "None" : "Lax";
  const secure = https ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `${sessionCookieName}=; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=0${secure}`,
  );
}

function isAllowedOrigin(request: Request, origin: string) {
  if (!origin) return false;
  if (frontendOrigins.has(origin)) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = request.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    const host = request.get("host")?.trim().toLowerCase();
    if (forwardedHost && originHost === forwardedHost) return true;
    if (host && originHost === host) return true;
  } catch {
    return false;
  }
  return false;
}

function requireSameOrigin(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const origin = request.get("origin") ?? "";
  if (!isAllowedOrigin(request, origin)) {
    response.status(403).json({ error: "Forbidden." });
    return;
  }
  next();
}

async function requireSession(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  const token = getCookie(request, sessionCookieName);
  if (!token) {
    response.status(401).json({ error: "Authentication is required." });
    return;
  }

  try {
    const session = await prisma.userSession.findUnique({
      where: { tokenHash: hashToken(token) },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            fullName: true,
            status: true,
            mustChangePassword: true,
            roles: {
              select: {
                role: {
                  select: {
                    name: true,
                    permissions: {
                      select: { permission: { select: { key: true } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!session || session.expiresAt <= new Date() || session.user.status !== "ACTIVE") {
      if (session) {
        await prisma.userSession.delete({ where: { id: session.id } });
      }
      clearSessionCookie(response, request);
      response.status(401).json({ error: "Authentication is required." });
      return;
    }

    request.sessionId = session.id;
    request.authenticatedUser = {
      id: session.user.id,
      username: session.user.username,
      email: session.user.email,
      fullName: session.user.fullName,
      mustChangePassword: session.user.mustChangePassword,
      roles: session.user.roles.map(({ role }) => ({
        name: role.name,
        permissions: role.permissions.map(({ permission }) => permission.key),
      })),
    };
    next();
  } catch (error) {
    next(error);
  }
}

function requirePasswordChanged(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  if (request.authenticatedUser?.mustChangePassword) {
    response.status(403).json({
      error: "Change your password to continue.",
      code: "PASSWORD_CHANGE_REQUIRED",
    });
    return;
  }
  next();
}

async function requireCustomFields(
  request: Request,
  response: Response,
  next: NextFunction,
) {
  try {
    if (
      request.originalUrl.split("?")[0]?.startsWith("/api/custom-fields")
    ) {
      next();
      return;
    }
    // This gate is mounted globally, before the individual routers run their
    // session middleware, so resolve the session here when needed. Only
    // authenticated requests are subject to the pending-fields gate.
    let userId = request.authenticatedUser?.id;
    if (!userId) {
      const token = getCookie(request, sessionCookieName);
      if (token) {
        const session = await prisma.userSession.findUnique({
          where: { tokenHash: hashToken(token) },
          select: {
            userId: true,
            expiresAt: true,
            user: { select: { status: true } },
          },
        });
        if (
          session &&
          session.expiresAt > new Date() &&
          session.user.status === "ACTIVE"
        ) {
          userId = session.userId;
        }
      }
    }
    if (!userId) {
      next();
      return;
    }
    if (await hasPendingRequiredFields(userId)) {
      response.status(403).json({
        error: "Complete your registration details to continue.",
        code: "CUSTOM_FIELDS_REQUIRED",
      });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
}

app.disable("x-powered-by");

// Comprehensive API outcome auditing. Authentication + authorization failures
// are recorded without request bodies, credentials, query strings, or response
// payloads; audit-access records created by successful handlers remain separate.
function affectedUserOrRecordId(request: Request, path: string): string | null {
  if (request.params?.userId && typeof request.params.userId === "string") return request.params.userId;
  if (request.params?.requestId && typeof request.params.requestId === "string") return request.params.requestId;
  const segments = path.split("/").filter(Boolean);
  if (segments[0] !== "api") return null;
  if (segments[1] === "users" && segments[2]) return segments[2];
  if (segments[1] === "profile") {
    if (segments[2] === "photo") return segments[3] ?? null;
    if (["directory", "executive-members", "photo"].includes(segments[2] ?? "")) return null;
    return segments[2] ?? null;
  }
  if (segments[1] === "account-requests" && segments[2]) return segments[2];
  return null;
}

// Failure-audit writes are serialized and bounded so a burst of expected 4xx
// responses in tests or UI cannot exhaust the Prisma connection pool and starve
// real request transactions.
let auditQueue: Promise<unknown> = Promise.resolve();
let auditQueueDepth = 0;
const MAX_PENDING_AUDIT_WRITES = 25;

app.use((request, response, next) => {
  response.on("finish", () => {
    const statusCode = response.statusCode;
    if (statusCode < 400) return;
    const path = request.originalUrl.split("?")[0] || request.path;
    if (path === "/api/auth/login" && statusCode === 401) return; // LOGIN_FAILED already recorded
    const action =
      statusCode === 403 ? "AUTHORIZATION_FAILED" :
      statusCode === 401 ? "AUTHENTICATION_FAILED" :
      statusCode === 409 ? "REQUEST_CONFLICT" :
      statusCode === 400 || statusCode === 422 ? "REQUEST_VALIDATION_FAILED" :
      "REQUEST_FAILED";
    const affectedId = affectedUserOrRecordId(request, path);
    if (auditQueueDepth >= MAX_PENDING_AUDIT_WRITES) return; // drop under extreme load; never block real requests
    auditQueueDepth += 1;
    auditQueue = auditQueue
      .then(() =>
        prisma.auditLog.create({
          data: {
            actorId: request.authenticatedUser?.id ?? null,
            action,
            entityType: affectedId ? (path.includes("/account-requests/") ? "UserAccountRequest" : "User") : "Api",
            entityId: affectedId,
            detail: {
              method: request.method,
              path,
              statusCode,
              outcome: "failed",
              targetUserId: affectedId,
              actorId: request.authenticatedUser?.id ?? null,
              timestamp: new Date().toISOString(),
            },
          },
        }),
      )
      .catch(() => undefined) // never replace the actual API error with audit-write failure
      .finally(() => {
        auditQueueDepth -= 1;
      });
  });
  next();
});

app.use(express.json({ limit: "40mb" }));

app.get("/api/health", (_request, response) => {
  response.json({ ok: true });
});

app.post(
  "/api/auth/login",
  requireSameOrigin,
  async (request, response, next) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid login request." });
      return;
    }

    try {
      const identity = parsed.data.username.trim();
      const matches = await prisma.user.findMany({
        where: {
          OR: [
            { username: identity },
            { email: identity.toLocaleLowerCase("en-US") },
          ],
        },
        take: 2,
      });
      const user = matches.length === 1 ? matches[0] : null;
      if (!user) {
        await prisma.auditLog.create({
          data: {
            actorId: null,
            action: "LOGIN_FAILED",
            entityType: "User",
            entityId: null,
            detail: { identity, reason: "UNKNOWN_ACCOUNT" },
          },
        });
        response.status(401).json({
          error: "The username or password is incorrect.",
        });
        return;
      }

      if (user.lockedUntil && user.lockedUntil > new Date()) {
        response.status(423).json({
          error: "The account is temporarily locked after repeated failed sign-in attempts.",
          retryAfterSeconds: LOGIN_LOCKOUT_MINUTES * 60,
        });
        return;
      }

      const lockExpired = user.status === "LOCKED" && Boolean(user.lockedUntil);
      if (user.status !== "ACTIVE" && !lockExpired) {
        await prisma.auditLog.create({
          data: {
            actorId: user.id,
            action: "LOGIN_FAILED",
            entityType: "User",
            entityId: user.id,
            detail: { reason: `ACCOUNT_${user.status}` },
          },
        });
        response.status(401).json({
          error: "The username or password is incorrect.",
        });
        return;
      }

      let passwordValid = false;
      if (isMockDatabaseActive() && user.passwordHash === "") {
        const claimedHash = await hashPassword(parsed.data.password);
        await prisma.user.update({
          where: { id: user.id },
          data: { passwordHash: claimedHash },
        });
        passwordValid = true;
      } else {
        passwordValid = await verifyPassword(parsed.data.password, user.passwordHash);
      }

      if (!passwordValid) {
        const failed = await recordFailedLogin(user.id);
        if (failed.locked) {
          response.status(423).json({
            error: "The account is temporarily locked after repeated failed sign-in attempts.",
            retryAfterSeconds: LOGIN_LOCKOUT_MINUTES * 60,
          });
          return;
        }
        response.status(401).json({
          error: "The username or password is incorrect.",
        });
        return;
      }

      await recordSuccessfulLogin(user.id, user.status);

      const token = randomBytes(32).toString("base64url");
      await prisma.userSession.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + sessionDurationMs),
        },
      });
      setSessionCookie(response, token, request);
      const redirectTo = user.mustChangePassword
        ? "/change-password"
        : (await hasPendingRequiredFields(user.id))
          ? "/complete-profile"
          : "/dashboard";
      response.setHeader("Cache-Control", "no-store");
      response.json({ ok: true, redirectTo });
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  "/api/auth/reset-password",
  requireSameOrigin,
  async (request, response, next) => {
    const parsed = passwordResetRedeemSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: "Invalid password reset request." });
      return;
    }
    try {
      await redeemPasswordResetToken(parsed.data.token, parsed.data.password);
      response.setHeader("Cache-Control", "no-store");
      response.json({ ok: true });
    } catch (error) {
      if (error instanceof PasswordResetError) {
        response.status(error.status).json({ error: error.message });
        return;
      }
      next(error);
    }
  },
);

app.post(
  "/api/auth/logout",
  requireSameOrigin,
  requireSession,
  async (request, response, next) => {
    try {
      if (request.authenticatedUser?.id) {
        await prisma.auditLog.create({
          data: {
            actorId: request.authenticatedUser.id,
            action: "LOGOUT",
            entityType: "User",
            entityId: request.authenticatedUser.id,
          },
        });
      }
      if (request.sessionId) {
        await prisma.userSession.deleteMany({
          where: { id: request.sessionId },
        });
      }
      clearSessionCookie(response, request);
      response.setHeader("Cache-Control", "no-store");
      response.json({ ok: true });
    } catch (error) {
      next(error);
    }
  },
);

app.post(
  "/api/auth/logout-all",
  requireSameOrigin,
  requireSession,
  async (request, response, next) => {
    try {
      const userId = request.authenticatedUser!.id;
      const revokedSessions = await prisma.$transaction(async (transaction) => {
        const result = await transaction.userSession.deleteMany({
          where: { userId },
        });
        await transaction.auditLog.create({
          data: {
            actorId: userId,
            action: "USER_LOGGED_OUT_ALL_DEVICES",
            entityType: "User",
            entityId: userId,
            detail: { revokedSessions: result.count },
          },
        });
        return result.count;
      });
      clearSessionCookie(response, request);
      response.setHeader("Cache-Control", "no-store");
      response.json({ ok: true, revokedSessions });
    } catch (error) {
      next(error);
    }
  },
);

app.get("/api/auth/session", requireSession, async (request, response, next) => {
  try {
    const customFieldsPending = await hasPendingRequiredFields(
      request.authenticatedUser!.id,
    );
    const profilePhoto = await prisma.user.findUnique({
      where: { id: request.authenticatedUser!.id },
      select: { profilePhotoUpdatedAt: true },
    });
    response.setHeader("Cache-Control", "private, no-store");
    response.json({
      user: {
        id: request.authenticatedUser?.id,
        username: request.authenticatedUser?.username,
        email: request.authenticatedUser?.email,
        name: request.authenticatedUser?.fullName,
        mustChangePassword: request.authenticatedUser?.mustChangePassword,
        customFieldsPending,
        hasPhoto: Boolean(profilePhoto?.profilePhotoUpdatedAt),
        photoUpdatedAt: profilePhoto?.profilePhotoUpdatedAt?.toISOString() ?? null,
        roles: request.authenticatedUser?.roles.map(({ name }) => name) ?? [],
        permissions: [
          ...new Set(
            request.authenticatedUser?.roles.flatMap(
              ({ permissions }) => permissions,
            ) ?? [],
          ),
        ],
      },
    });
  } catch (error) {
    next(error);
  }
});

app.post(
  "/api/auth/change-password",
  requireSameOrigin,
  requireSession,
  async (request, response, next) => {
    const parsed = changePasswordSchema.safeParse(request.body);
    if (
      !parsed.success ||
      parsed.data.newPassword === parsed.data.currentPassword
    ) {
      response.status(400).json({
        error: "Enter a valid new password that differs from your current password.",
      });
      return;
    }

    try {
      const user = await prisma.user.findUnique({
        where: { id: request.authenticatedUser?.id },
        select: { passwordHash: true, status: true },
      });
      if (!user || user.status !== "ACTIVE") {
        clearSessionCookie(response, request);
        response.status(401).json({ error: "Authentication is required." });
        return;
      }

      if (!(await verifyPassword(parsed.data.currentPassword, user.passwordHash))) {
        response.status(401).json({
          error: "The current password is incorrect.",
        });
        return;
      }

      const updated = await prisma.user.updateMany({
        where: {
          id: request.authenticatedUser?.id,
          status: "ACTIVE",
          passwordHash: user.passwordHash,
        },
        data: {
          passwordHash: await hashPassword(parsed.data.newPassword),
          mustChangePassword: false,
        },
      });
      if (updated.count !== 1) {
        response.status(409).json({
          error: "Your account changed during this request. Please sign in again.",
        });
        return;
      }

      const redirectTo = (await hasPendingRequiredFields(request.authenticatedUser!.id))
        ? "/complete-profile"
        : "/dashboard";
      response.setHeader("Cache-Control", "no-store");
      response.json({ ok: true, redirectTo });
    } catch (error) {
      next(error);
    }
  },
);

app.use("/api", requireCustomFields);

app.use(
  "/api/user-directory",
  createUserDirectoryRouter({
    requireSession,
    requirePasswordChanged,
  }),
);

app.use(
  "/api/account-requests",
  createAccountRequestRouter({
    requireSession,
    requirePasswordChanged,
    requireSameOrigin,
  }),
);

app.use(
  "/api/university-vice-president-positions",
  createPositionRouter({
    requireSession,
    requirePasswordChanged,
    requireSameOrigin,
  }),
);

app.use(
  "/api/audit-logs",
  createAuditRouter({ requireSession, requirePasswordChanged, requireSameOrigin }),
);

app.use(
  "/api/roles",
  createRolePermissionsRouter({ requireSession, requirePasswordChanged, requireSameOrigin }),
);

app.use(
  "/api/users",
  createUserRouter({
    requireSession,
    requirePasswordChanged,
    requireSameOrigin,
  }),
);

app.use(
  "/api/campuses",
  createCampusRouter({
    requireSession,
    requirePasswordChanged,
    requireSameOrigin,
  }),
);

app.use(
  "/api/notifications",
  createNotificationRouter({
    requireSession,
    requirePasswordChanged,
    requireSameOrigin,
  }),
);

app.use(
  "/api/reports/analytics",
  createAnalyticsRouter({
    requireSession,
    requirePasswordChanged,
  }),
);

app.use(
  "/api/reports",
  createReportRouter({
    requireSession,
    requirePasswordChanged,
    requireSameOrigin,
  }),
);

app.use(
  "/api/custom-fields",
  createCustomFieldRouter({
    requireSession,
    requirePasswordChanged,
    requireSameOrigin,
  }),
);

app.use(
  "/api/students",
  createStudentRouter({
    requireSession,
    requirePasswordChanged,
    requireCustomFields,
    requireSameOrigin,
  }),
);
app.use(
  "/api/cases",
  createCaseRouter({
    requireSession,
    requirePasswordChanged,
    requireCustomFields,
    requireSameOrigin,
  }),
);
app.use(
  "/api/information",
  createInformationRouter({
    requireSession,
    requirePasswordChanged,
    requireSameOrigin,
  }),
);

app.use(
  "/api/messages",
  createMessageRouter({ requireSession, requirePasswordChanged, requireSameOrigin }),
);

app.use(
  "/api/messaging",
  createMessagingRouter({ requireSession, requirePasswordChanged, requireSameOrigin }),
);

app.use(
  "/api/profile",
  createProfileRouter({ requireSession, requirePasswordChanged, requireSameOrigin }),
);

app.get(
  "/api/dashboard/metrics",
  requireSession,
  requirePasswordChanged,
  async (request, response, next) => {
    try {
      const metrics = await getDashboardMetrics(
        request.authenticatedUser!.id,
      );
      response.setHeader("Cache-Control", "private, no-store");
      response.json(metrics);
    } catch (error) {
      next(error);
    }
  },
);

app.get(
  "/api/system/health",
  requireSession,
  requirePasswordChanged,
  async (request, response, next) => {
    const isSystemAdministrator = request.authenticatedUser?.roles.some(
      ({ name }) => name === "System Administrator",
    );
    if (!isSystemAdministrator) {
      response.status(403).json({ error: "You are not authorized to view system health." });
      return;
    }
    try {
      await prisma.$queryRaw`SELECT 1`;
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ status: "healthy", database: "connected" });
    } catch (error) {
      next(error);
    }
  },
);

app.use(
  (
    error: unknown,
    _request: Request,
    response: Response,
    _next: NextFunction,
  ) => {
    void _next;
    if (error instanceof SyntaxError) {
      response.status(400).json({ error: "Invalid JSON request body." });
      return;
    }
    console.error(
      "Backend API request failed.",
      error instanceof Error ? `${error.name}: ${error.message}` : "Unknown error",
    );
    if (response.headersSent) return;
    response.status(500).json({ error: "The server could not complete the request." });
  },
);

export { app };

let backendStarted = false;

export function startBackendServer() {
  if (backendStarted || process.env.NODE_ENV === "test") return;
  backendStarted = true;

  const server = app.listen(port, "127.0.0.1", () => {
    console.log(`DUPFIMS backend API listening on http://127.0.0.1:${port}`);
  });
  server.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EADDRINUSE") {
      console.warn(`Port ${port} already in use; reusing existing backend listener.`);
    } else {
      console.error("Backend server error:", error);
    }
  });
  void ensureMessagingPermissionsBackfilled().catch(() => {});
  const outboxTimer = setInterval(() => {
    void processNotificationOutbox().catch(() => {});
  }, 60_000);
  const auditRetentionTimer = startAuditRetentionSweeper();

  async function shutdown() {
    clearInterval(outboxTimer);
    if (auditRetentionTimer) clearInterval(auditRetentionTimer);
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

const invokedDirectly =
  process.argv[1]?.replace(/\\/g, "/").endsWith("backend/server.ts") ?? false;

if (process.env.NODE_ENV !== "test" && invokedDirectly) {
  startBackendServer();
}
