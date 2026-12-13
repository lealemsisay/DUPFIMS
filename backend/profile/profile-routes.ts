import { Router, type NextFunction, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { z, ZodError } from "zod";
import { prisma } from "../prisma";

type ProfileMiddleware = {
  requireSession: (request: Request, response: Response, next: NextFunction) => void;
  requirePasswordChanged: (request: Request, response: Response, next: NextFunction) => void;
  requireSameOrigin: (request: Request, response: Response, next: NextFunction) => void;
};

class ProfileError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly code = "PROFILE_ERROR",
  ) {
    super(message);
  }
}

const photoMimeTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

const SYSTEM_ADMIN = "System Administrator";
const UNIVERSITY_PRESIDENT = "University President";
const CHAIRMAN = "President's Office Chairman";
const PF_PRESIDENT = "Peace Forum President";
export const PF_EXECUTIVE_ROLES = new Set([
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

async function actorContext(userId: string) {
  const actor = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      roles: {
        select: {
          role: {
            select: {
              name: true,
              permissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
    },
  });
  return {
    id: actor.id,
    roles: new Set(actor.roles.map(({ role }) => role.name)),
    permissions: new Set(
      actor.roles.flatMap(({ role }) =>
        role.permissions.map(({ permission }) => permission.key),
      ),
    ),
  };
}
async function targetContext(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, roles: { select: { role: { select: { name: true } } } } },
  });
}
export function canViewProfile(actorId: string, actorRoles: Set<string>, targetId: string, targetRoles: Set<string>) {
  if (actorId === targetId) return true;
  // System Administrator is a technical role, not an institutional profile
  // target. Only the System Administrator may view their own profile.
  if (targetRoles.has(SYSTEM_ADMIN)) return false;
  if (actorRoles.has(UNIVERSITY_PRESIDENT)) return true; // authorized institutional scope; private contact still gated by profile:contact:read
  if (actorRoles.has(CHAIRMAN)) return true; // all except System Administrator
  if ([...actorRoles].some((role) => PF_EXECUTIVE_ROLES.has(role))) {
    return [...targetRoles].some((role) => PF_EXECUTIVE_ROLES.has(role));
  }
  return false;
}
function canViewPrivateContact(actor: { id: string; permissions: Set<string> }, targetId: string) {
  return actor.id === targetId || actor.permissions.has("profile:contact:read");
}
async function assertCanViewProfile(actorId: string, targetId: string) {
  const [actor, target] = await Promise.all([actorContext(actorId), targetContext(targetId)]);
  if (!target) throw new ProfileError("Profile not found.", 404, "PROFILE_NOT_FOUND");
  const targetRoles = new Set(target.roles.map(({ role }) => role.name));
  if (!canViewProfile(actor.id, actor.roles, target.id, targetRoles)) {
    throw new ProfileError("You are not authorized to view this profile.", 403, "PROFILE_FORBIDDEN");
  }
  return { actor, target, targetRoles };
}

const updateSchema = z.object({
  fullName: z.string().trim().min(1, "Enter your full name.").max(160).optional(),
  email: z
    .union([z.literal(""), z.string().trim().email("Enter a valid email address.").max(254)])
    .optional(),
  phoneNumber: z.string().trim().max(32).optional(),
});

const photoSchema = z.object({
  mimeType: z.enum(photoMimeTypes),
  contentBase64: z.string().min(1).max(4_000_000),
});

async function profileFor(userId: string, includePrivate = true) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      username: true,
      email: true,
      fullName: true,
      phoneNumber: true,
      status: true,
      mustChangePassword: true,
      lastLoginAt: true,
      createdAt: true,
      updatedAt: true,
      profilePhotoUpdatedAt: true,
      roles: {
        select: {
          assignedAt: true,
          role: {
            select: {
              name: true,
              description: true,
              permissions: { select: { permission: { select: { key: true } } } },
            },
          },
        },
      },
      campuses: {
        select: {
          isPrimary: true,
          campus: { select: { id: true, name: true, code: true } },
        },
      },
      organizationalUnits: {
        select: { organizationalUnit: { select: { id: true, name: true } } },
      },
      universityVicePresidentPosition: {
        select: { id: true, positionNumber: true, title: true, description: true },
      },
      studentRecords: {
        select: {
          studentId: true,
          department: true,
          block: true,
          dormitory: true,
          room: true,
          campus: { select: { id: true, name: true, code: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  if (!user) throw new ProfileError("Profile not found.", 404, "PROFILE_NOT_FOUND");
  const primaryStudent = user.studentRecords[0] ?? null;
  const campuses =
    user.campuses.length > 0
      ? user.campuses.map(({ campus, isPrimary }) => ({ ...campus, isPrimary }))
      : primaryStudent?.campus
        ? [{ ...primaryStudent.campus, isPrimary: true }]
        : [];
  return {
    id: user.id,
    username: user.username,
    email: includePrivate ? user.email : null,
    fullName: user.fullName,
    phoneNumber: includePrivate ? user.phoneNumber : null,
    status: user.status,
    mustChangePassword: includePrivate ? user.mustChangePassword : undefined,
    lastLoginAt: includePrivate ? (user.lastLoginAt?.toISOString() ?? null) : null,
    createdAt: includePrivate ? user.createdAt.toISOString() : undefined,
    updatedAt: includePrivate ? user.updatedAt.toISOString() : undefined,
    hasPhoto: Boolean(user.profilePhotoUpdatedAt),
    photoUpdatedAt: user.profilePhotoUpdatedAt?.toISOString() ?? null,
    studentId: primaryStudent?.studentId ?? null,
    department: primaryStudent?.department ?? null,
    block: primaryStudent?.block ?? null,
    dormitory: primaryStudent?.dormitory ?? null,
    room: primaryStudent?.room ?? null,
    roles: user.roles.map(({ role, assignedAt }) => ({
      name: role.name,
      description: includePrivate ? role.description : undefined,
      assignedAt: includePrivate ? assignedAt.toISOString() : undefined,
      permissions: includePrivate
        ? [...new Set(role.permissions.map(({ permission }) => permission.key))]
        : [],
    })),
    campuses,
    organizationalUnits: user.organizationalUnits.map(
      ({ organizationalUnit }) => organizationalUnit,
    ),
    position: user.universityVicePresidentPosition,
  };
}

export function createProfileRouter(middleware: ProfileMiddleware) {
  const router = Router();
  router.use(middleware.requireSession, middleware.requirePasswordChanged);

  function run(
    handler: (request: Request, response: Response) => Promise<void> | void,
  ) {
    return async (request: Request, response: Response, next: NextFunction) => {
      try {
        await handler(request, response);
      } catch (error) {
        if (error instanceof ZodError) {
          response.status(400).json({
            error: error.issues[0]?.message ?? "Invalid profile information.",
            code: "VALIDATION_FAILED",
          });
          return;
        }
        if (error instanceof ProfileError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          response.status(409).json({
            error: "That email address is already used by another account.",
            code: "EMAIL_IN_USE",
          });
          return;
        }
        next(error);
      }
    };
  }

  router.get(
    "/",
    run(async (request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ profile: await profileFor(request.authenticatedUser!.id) });
    }),
  );

  router.get(
    "/directory",
    run(async (request, response) => {
      const actor = await actorContext(request.authenticatedUser!.id);
      const users = await prisma.user.findMany({
        where: { id: { not: actor.id } },
        select: { id: true },
        orderBy: { fullName: "asc" },
        take: 5000,
      });
      // `profileFor` itself returns only permitted private fields; filter targets
      // first in backend, never rely on hiding fields in React.
      const permitted = [] as Awaited<ReturnType<typeof profileFor>>[];
      for (const user of users) {
        try { await assertCanViewProfile(actor.id, user.id); } catch { continue; }
        permitted.push(await profileFor(user.id, canViewPrivateContact(actor, user.id)));
      }
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ profiles: permitted });
    }),
  );

  const listPeaceForumMembers = run(async (request, response) => {
    const actor = await actorContext(request.authenticatedUser!.id);
    const allowed =
      [...PF_EXECUTIVE_ROLES].some((role) => actor.roles.has(role)) ||
      actor.roles.has(UNIVERSITY_PRESIDENT);
    if (!allowed) {
      throw new ProfileError(
        "You are not authorized to view Peace Forum members.",
        403,
        "PROFILE_FORBIDDEN",
      );
    }
    const search =
      typeof request.query.search === "string"
        ? request.query.search.trim().slice(0, 120)
        : "";
    const campusId =
      typeof request.query.campusId === "string"
        ? request.query.campusId.trim().slice(0, 64)
        : "";
    const requestedRole =
      typeof request.query.role === "string" ? request.query.role.trim() : "";
    const roleFilter = PF_EXECUTIVE_ROLES.has(requestedRole) ? requestedRole : "";

    const roleConditions: Prisma.UserWhereInput[] = [
      { roles: { some: { role: { name: { in: [...PF_EXECUTIVE_ROLES] } } } } },
      { roles: { none: { role: { name: SYSTEM_ADMIN } } } },
    ];
    if (roleFilter) {
      roleConditions.push({ roles: { some: { role: { name: roleFilter } } } });
    }
    if (search) {
      roleConditions.push({
        OR: [
          { fullName: { contains: search, mode: "insensitive" } },
          { username: { contains: search, mode: "insensitive" } },
          {
            roles: {
              some: { role: { name: { contains: search, mode: "insensitive" } } },
            },
          },
          {
            studentRecords: {
              some: {
                OR: [
                  { department: { contains: search, mode: "insensitive" } },
                  { block: { contains: search, mode: "insensitive" } },
                  { dormitory: { contains: search, mode: "insensitive" } },
                ],
              },
            },
          },
        ],
      });
    }
    if (campusId) {
      roleConditions.push({
        OR: [
          { campuses: { some: { campusId } } },
          { studentRecords: { some: { campusId } } },
        ],
      });
    }
    const [users, campuses] = await Promise.all([
      prisma.user.findMany({
        where: {
          status: "ACTIVE",
          AND: roleConditions,
        },
        select: { id: true, fullName: true },
        orderBy: { fullName: "asc" },
        take: 500,
      }),
      prisma.campus.findMany({
        where: { isActive: true },
        select: { id: true, name: true, code: true },
        orderBy: { name: "asc" },
      }),
    ]);
    const members = [];
    for (const user of users) {
      members.push(
        await profileFor(user.id, canViewPrivateContact(actor, user.id)),
      );
    }
    await prisma.auditLog.create({
      data: {
        actorId: actor.id,
        action: "EXECUTIVE_DIRECTORY_ACCESSED",
        entityType: "User",
        detail: {
          filters: { search, campusId, role: roleFilter },
          returned: members.length,
        },
      },
    });
    response.setHeader("Cache-Control", "private, no-store");
    response.json({ members, campuses });
  });

  router.get("/executive-members", listPeaceForumMembers);
  router.get("/peace-forum-members", listPeaceForumMembers);

  router.get(
    "/:userId",
    run(async (request, response) => {
      const actorId = request.authenticatedUser!.id;
      const userId = String(request.params.userId);
      if (userId === "photo") {
        const user = await prisma.user.findUnique({ where: { id: actorId }, select: { profilePhoto: true, profilePhotoMimeType: true, profilePhotoUpdatedAt: true } });
        if (!user?.profilePhoto || !user.profilePhotoMimeType) { response.status(404).json({ error: "No profile photo has been uploaded." }); return; }
        response.setHeader("Content-Type", user.profilePhotoMimeType);
        response.setHeader("Cache-Control", "private, no-store");
        response.setHeader("Last-Modified", (user.profilePhotoUpdatedAt ?? new Date()).toUTCString());
        response.send(user.profilePhoto); return;
      }
      await assertCanViewProfile(actorId, userId);
      const actor = await actorContext(actorId);
      await prisma.auditLog.create({ data: { actorId, action: "PROFILE_VIEWED", entityType: "User", entityId: userId } });
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ profile: await profileFor(userId, canViewPrivateContact(actor, userId)) });
    }),
  );

  router.patch(
    "/",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const input = updateSchema.parse(request.body);
      const userId = request.authenticatedUser!.id;
      const data: Prisma.UserUpdateInput = {};
      if (input.fullName !== undefined) data.fullName = input.fullName;
      if (input.email !== undefined) data.email = input.email ? input.email : null;
      if (input.phoneNumber !== undefined) {
        data.phoneNumber = input.phoneNumber ? input.phoneNumber : null;
      }
      if (Object.keys(data).length === 0) {
        throw new ProfileError("Provide at least one detail to update.", 400, "NO_CHANGES");
      }
      await prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: userId }, data });
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "PROFILE_UPDATED",
            entityType: "User",
            entityId: userId,
            detail: { fields: Object.keys(data) },
          },
        });
      });
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ profile: await profileFor(userId) });
    }),
  );

  router.get(
    "/photo",
    run(async (request, response) => {
      const user = await prisma.user.findUnique({
        where: { id: request.authenticatedUser!.id },
        select: { profilePhoto: true, profilePhotoMimeType: true, profilePhotoUpdatedAt: true },
      });
      if (!user?.profilePhoto || !user.profilePhotoMimeType) {
        response.status(404).json({ error: "No profile photo has been uploaded." });
        return;
      }
      response.setHeader("Content-Type", user.profilePhotoMimeType);
      response.setHeader("Cache-Control", "private, no-store");
      response.setHeader(
        "Last-Modified",
        (user.profilePhotoUpdatedAt ?? new Date()).toUTCString(),
      );
      response.send(user.profilePhoto);
    }),
  );

  router.get(
    "/photo/:userId",
    run(async (request, response) => {
      const actorId = request.authenticatedUser!.id;
      const userId = String(request.params.userId);
      await assertCanViewProfile(actorId, userId);
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { profilePhoto: true, profilePhotoMimeType: true, profilePhotoUpdatedAt: true },
      });
      if (!user?.profilePhoto || !user.profilePhotoMimeType) { response.status(404).json({ error: "No profile photo has been uploaded." }); return; }
      await prisma.auditLog.create({ data: { actorId, action: "PROFILE_PHOTO_VIEWED", entityType: "User", entityId: userId } });
      response.setHeader("Content-Type", user.profilePhotoMimeType);
      response.setHeader("Cache-Control", "private, no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Last-Modified", (user.profilePhotoUpdatedAt ?? new Date()).toUTCString());
      response.send(user.profilePhoto);
    }),
  );

  router.put(
    "/photo",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const input = photoSchema.parse(request.body);
      const content = input.contentBase64.replace(/\s/g, "");
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) {
        throw new ProfileError("Upload a valid image file.", 400, "INVALID_PHOTO");
      }
      const data = Buffer.from(content, "base64");
      if (data.length === 0 || data.length > MAX_PHOTO_BYTES) {
        throw new ProfileError("Choose an image smaller than 2 MB.", 400, "INVALID_PHOTO");
      }
      const userId = request.authenticatedUser!.id;
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: {
            profilePhoto: data,
            profilePhotoMimeType: input.mimeType,
            profilePhotoUpdatedAt: new Date(),
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "PROFILE_PHOTO_UPDATED",
            entityType: "User",
            entityId: userId,
          },
        });
      });
      response.json({ ok: true, profile: await profileFor(userId) });
    }),
  );

  router.delete(
    "/photo",
    middleware.requireSameOrigin,
    run(async (request, response) => {
      const userId = request.authenticatedUser!.id;
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: {
            profilePhoto: null,
            profilePhotoMimeType: null,
            profilePhotoUpdatedAt: null,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: userId,
            action: "PROFILE_PHOTO_REMOVED",
            entityType: "User",
            entityId: userId,
          },
        });
      });
      response.json({ ok: true, profile: await profileFor(userId) });
    }),
  );

  return router;
}
