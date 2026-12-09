import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../prisma";
import { archiveAuditLogsOlderThanMonths } from "./archiving";

const CHAIRMAN = "President's Office Chairman";
const UNIVERSITY_PRESIDENT = "University President";
const UNIVERSITY_VICE_PRESIDENT = "University Vice President";
const PF_PRESIDENT = "Peace Forum President";
const SYSTEM_ADMIN = "System Administrator";
const PF_EXECUTIVE_ROLES = new Set([
  PF_PRESIDENT,
  "Peace Forum Vice President",
  "Secretary",
  "President's Representative",
  "Peace Values Education",
  "Women Affairs",
  "Media and Communication",
  "Rapid Response and Early Warning",
  "Command Post",
  "Campus Police",
]);
const UNIVERSITY_LEADERSHIP_ROLES = new Set([
  UNIVERSITY_PRESIDENT,
  UNIVERSITY_VICE_PRESIDENT,
  CHAIRMAN,
  "President's Office Staff",
  PF_PRESIDENT,
  ...PF_EXECUTIVE_ROLES,
]);

const querySchema = z.object({
  search: z.string().trim().max(200).optional(),
  action: z.string().trim().max(120).optional(),
  entityType: z.string().trim().max(120).optional(),
  actorId: z.string().trim().max(64).optional(),
  targetUserId: z.string().trim().max(64).optional(),
  from: z.string().trim().max(32).optional(),
  to: z.string().trim().max(32).optional(),
  category: z.enum([
    "ALL",
    "ACCOUNTS",
    "ROLES",
    "AUTH",
    "STUDENTS",
    "CASES",
    "INFORMATION",
    "MESSAGES",
    "SETTINGS",
    "EXPORTS",
    "SENSITIVE",
  ]).optional().default("ALL"),
});

type Actor = { id: string; roles: Set<string>; permissions: Set<string> };
type AuditRow = Prisma.AuditLogGetPayload<{
  include: { actor: { select: { id: true; username: true; fullName: true; status: true; roles: { select: { role: { select: { name: true } } } } } } };
}>;

function roleNames(row: AuditRow) {
  return row.actor?.roles.map(({ role }) => role.name) ?? [];
}
function logActorRoles(row: AuditRow) { return new Set(roleNames(row)); }
function isSystemAdminPrivate(row: AuditRow) {
  if (!row.actorId) return false;
  const roles = logActorRoles(row);
  if (!roles.has(SYSTEM_ADMIN)) return false;
  const action = row.action.toUpperCase();
  const entity = row.entityType.toUpperCase();
  return (
    entity === "USERSESSION" ||
    action.startsWith("PASSWORD") ||
    action.includes("SESSION") ||
    action.includes("PASSWORD_RESET") ||
    action.startsWith("USER_") ||
    action.startsWith("ACCOUNT_") ||
    action.startsWith("POSITION_") ||
    action.startsWith("CAMPUS") ||
    action.startsWith("ROLE") ||
    action.includes("ADMIN") ||
    action.includes("AUDIT") ||
    entity === "SYSTEM" ||
    entity === "SETTINGS"
  );
}
function auditTargetUserId(row: AuditRow): string | null {
  if (row.entityType === "User") return row.entityId;
  const detail = isAuditDetail(row.detail) ? row.detail : {};
  for (const key of ["targetUserId", "affectedUserId", "userId", "approvedUserId", "assignedUserId"]) {
    if (typeof detail[key] === "string") return detail[key];
  }
  return null;
}
function isAuditDetail(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null; }

function logScope(row: AuditRow): "SYSTEM_ADMIN" | "UNIVERSITY" | "PF" | "STANDARD" {
  const roles = logActorRoles(row);
  if (roles.has(SYSTEM_ADMIN)) return "SYSTEM_ADMIN";
  if ([...UNIVERSITY_LEADERSHIP_ROLES].some((role) => roles.has(role))) {
    return [...PF_EXECUTIVE_ROLES].some((role) => roles.has(role)) &&
      ![...roles].some((role) => role === UNIVERSITY_PRESIDENT || role === UNIVERSITY_VICE_PRESIDENT || role === CHAIRMAN || role === "President's Office Staff")
      ? "PF"
      : "UNIVERSITY";
  }
  if ([...PF_EXECUTIVE_ROLES].some((role) => roles.has(role))) return "PF";
  return "STANDARD";
}
function canSee(row: AuditRow, actor: Actor): boolean {
  if (actor.roles.has(SYSTEM_ADMIN)) return true;
  const scope = logScope(row);
  const sysAdminPrivate = scope === "SYSTEM_ADMIN" && isSystemAdminPrivate(row);
  if (sysAdminPrivate) return false;

  const own = Boolean(row.actorId && row.actorId === actor.id);
  if (actor.roles.has(CHAIRMAN)) return true; // excluding sysAdminPrivate above
  if (actor.roles.has(UNIVERSITY_PRESIDENT)) return scope === "UNIVERSITY" || scope === "PF" || own;
  if (actor.roles.has(UNIVERSITY_VICE_PRESIDENT)) return scope === "UNIVERSITY" || scope === "PF" || own; // explicitly granted institutional scope
  if (actor.roles.has(PF_PRESIDENT)) return scope === "PF" || own;
  return own; // other users see own permitted activity only
}
function categoryMatches(row: AuditRow, category: string) {
  if (category === "ALL") return true;
  const value = `${row.action} ${row.entityType}`.toUpperCase();
  const tests: Record<string, RegExp> = {
    ACCOUNTS: /USER|ACCOUNT|PROVISION|ROLE|PASSWORD/,
    ROLES: /ROLE|PERMISSION/,
    AUTH: /LOGIN|LOGOUT|SESSION|PASSWORD|FAILED/,
    STUDENTS: /STUDENT/,
    CASES: /CASE|DISCIPLINARY|EVIDENCE/,
    INFORMATION: /INFORMATION/,
    MESSAGES: /MESSAGE|CHAT|CONVERSATION|APPROVAL/,
    SETTINGS: /SETTING|CAMPUS|POSITION|REGISTRATION|CUSTOM_FIELD|FIELD/,
    EXPORTS: /EXPORT|DOWNLOAD|SENSITIVE|VIEWED/,
    SENSITIVE: /SENSITIVE|EVIDENCE|EXPORT|PASSWORD|AUDIT_LOG/,
  };
  return tests[category]?.test(value) ?? true;
}
async function getActor(userId: string): Promise<Actor> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, roles: { select: { role: { select: { name: true, permissions: { select: { permission: { select: { key: true } } } } } } } } },
  });
  return {
    id: user.id,
    roles: new Set(user.roles.map(({ role }) => role.name)),
    permissions: new Set(user.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key))),
  };
}
function run(action: (request: Request, response: Response) => Promise<void>) {
  return async (request: Request, response: Response, next: NextFunction) => {
    try { await action(request, response); } catch (error) { next(error); }
  };
}

export function createAuditRouter(middleware: { requireSession: RequestHandler; requirePasswordChanged: RequestHandler; requireSameOrigin: RequestHandler }) {
  const router = Router();
  router.use(middleware.requireSession, middleware.requirePasswordChanged);

  router.get("/", run(async (request, response) => {
    const actor = await getActor(request.authenticatedUser!.id);
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success) { response.status(400).json({ error: "Invalid audit-log filters." }); return; }
    const input = parsed.data;

    // Backend filtering/visibility; nothing is exposed to frontend and re-filtered.
    const where: Prisma.AuditLogWhereInput = {
      ...(input.action ? { action: { contains: input.action, mode: "insensitive" } } : {}),
      ...(input.entityType ? { entityType: { contains: input.entityType, mode: "insensitive" } } : {}),
      ...(input.actorId ? { actorId: input.actorId } : {}),
      ...(input.from || input.to
        ? { createdAt: { ...(input.from ? { gte: new Date(input.from) } : {}), ...(input.to ? { lte: new Date(input.to) } : {}) } }
        : {}),
      ...(input.search
        ? { OR: [
            { action: { contains: input.search, mode: "insensitive" } },
            { entityType: { contains: input.search, mode: "insensitive" } },
            { entityId: { contains: input.search } },
            { actor: { is: { OR: [
              { username: { contains: input.search, mode: "insensitive" } },
              { fullName: { contains: input.search, mode: "insensitive" } },
            ] } } },
          ] }
        : {}),
    };
    const rows = await prisma.auditLog.findMany({
      where,
      include: { actor: { select: { id: true, username: true, fullName: true, status: true, roles: { select: { role: { select: { name: true } } } } } } },
      orderBy: { createdAt: "desc" },
      take: 5000, // no page-number pagination; client renders scroll + incremental rendering
    });
    const visibleRows = rows
      .filter((row) => canSee(row as AuditRow, actor))
      .filter((row) => categoryMatches(row as AuditRow, input.category))
      .filter((row) => !input.targetUserId || auditTargetUserId(row as AuditRow) === input.targetUserId);
    const affectedUserIds = [...new Set(visibleRows.map((row) => auditTargetUserId(row as AuditRow)).filter((id): id is string => Boolean(id)))];
    const affectedUsers = affectedUserIds.length
      ? await prisma.user.findMany({ where: { id: { in: affectedUserIds } }, select: { id: true, username: true, fullName: true } })
      : [];
    const affectedById = new Map(affectedUsers.map((user) => [user.id, user]));
    const logs = visibleRows.map((row) => {
      const targetUserId = auditTargetUserId(row as AuditRow);
      const target = targetUserId ? affectedById.get(targetUserId) ?? null : null;
      return {
        id: row.id,
        actorId: row.actorId,
        actor: row.actor ? { id: row.actor.id, username: row.actor.username, fullName: row.actor.fullName } : null,
        action: row.action,
        entityType: row.entityType,
        entityId: row.entityId,
        targetUserId,
        targetUser: target,
        detail: row.detail,
        createdAt: row.createdAt.toISOString(),
        scope: logScope(row as AuditRow),
        category:
          ["ACCOUNTS", "ROLES", "AUTH", "STUDENTS", "CASES", "INFORMATION", "MESSAGES", "SETTINGS", "EXPORTS", "SENSITIVE"]
            .find((category) => categoryMatches(row as AuditRow, category)) ?? "OTHER",
      };
    });

    const canViewAll = actor.roles.has(SYSTEM_ADMIN);
    await prisma.auditLog.create({ data: { actorId: actor.id, action: "AUDIT_LOGS_ACCESSED", entityType: "AuditLog", detail: { filters: input, returned: logs.length, canViewAll } } });
    if (input.category === "SENSITIVE" || input.category === "EXPORTS" || logs.some((log) => log.action.includes("SENSITIVE"))) {
      await prisma.auditLog.create({ data: { actorId: actor.id, action: "SENSITIVE_AUDIT_LOGS_ACCESSED", entityType: "AuditLog", detail: { category: input.category } } });
    }
    response.setHeader("Cache-Control", "private, no-store");
    response.json({ logs, retentionMonths: 12, immutable: true, canViewAll, canViewSystemAdminPrivate: actor.roles.has(SYSTEM_ADMIN) });
  }));

  router.get("/retention", run(async (_request, response) => {
    response.json({ retentionMonths: 12, automaticDeletion: false, immutable: true, secureArchivingRequired: true, secureArchivingImplemented: true, encryption: "AES-256-GCM", archiveKeyConfigured: Boolean(process.env.AUDIT_ARCHIVE_KEY) });
  }));

  router.post("/archive", middleware.requireSameOrigin, run(async (request, response) => {
    const actor = await getActor(request.authenticatedUser!.id);
    if (!actor.roles.has(SYSTEM_ADMIN) && !actor.roles.has(CHAIRMAN)) { response.status(403).json({ error: "Only System Administrator or President's Office Chairman can create audit archives." }); return; }
    response.json(await archiveAuditLogsOlderThanMonths(12, actor.id));
  }));

  return router;
}
