import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { z } from "zod";
import { prisma } from "../prisma";

const schema = z.object({
  addPermissionIds: z.array(z.string().min(1).max(64)).max(500).optional().default([]),
  removePermissionIds: z.array(z.string().min(1).max(64)).max(500).optional().default([]),
  reason: z.string().trim().min(2).max(1000),
});

function run(action: (request: Request, response: Response) => Promise<void>) {
  return async (request: Request, response: Response, next: NextFunction) => { try { await action(request, response); } catch (error) { next(error); } };
}

export function createRolePermissionsRouter(middleware: { requireSession: RequestHandler; requirePasswordChanged: RequestHandler; requireSameOrigin: RequestHandler }) {
  const router = Router(); router.use(middleware.requireSession, middleware.requirePasswordChanged);

  router.get("/:roleId/permissions", run(async (request, response) => {
    const role = await prisma.role.findUnique({ where: { id: String(request.params.roleId) }, select: { id: true, name: true, permissions: { select: { permissionId: true } } } });
    if (!role) { response.status(404).json({ error: "Role not found." }); return; }
    const permissions = await prisma.permission.findMany({ orderBy: { key: "asc" } }); response.json({ role, permissions, assignedPermissionIds: role.permissions.map(({ permissionId }) => permissionId) });
  }));

  router.patch("/:roleId/permissions", middleware.requireSameOrigin, run(async (request, response) => {
    const actorId = request.authenticatedUser!.id;
    const actor = await prisma.user.findUniqueOrThrow({ where: { id: actorId }, select: { roles: { select: { role: { select: { name: true } } } } } });
    const actorRoles = new Set(actor.roles.map(({ role }) => role.name));
    if (!actorRoles.has("System Administrator") && !actorRoles.has("President's Office Chairman")) { response.status(403).json({ error: "You are not authorized to change permissions." }); return; }
    const parsed = schema.safeParse(request.body); if (!parsed.success) { response.status(400).json({ error: "Provide permission changes + reason." }); return; }
    const roleId = String(request.params.roleId); const input = parsed.data;
    const add = [...new Set(input.addPermissionIds)]; const remove = [...new Set(input.removePermissionIds)]; if (add.some((id) => remove.includes(id))) { response.status(400).json({ error: "A permission cannot be both added and removed." }); return; }

    await prisma.$transaction(async (tx) => {
      const role = await tx.role.findUnique({ where: { id: roleId }, select: { name: true } }); if (!role) throw new Error("Role not found.");
      const permissionIds = [...new Set([...add, ...remove])]; const permissions = await tx.permission.findMany({ where: { id: { in: permissionIds } }, select: { id: true } }); if (permissions.length !== permissionIds.length) throw new Error("One or more permissions were not found.");
      const before = await tx.rolePermission.findMany({ where: { roleId }, select: { permissionId: true } }); const beforeIds = new Set(before.map(({ permissionId }) => permissionId));
      // Additive + explicitly requested removal only; never reset/recreate all.
      const toAdd = add.filter((id) => !beforeIds.has(id)); const toRemove = remove.filter((id) => beforeIds.has(id));
      if (toAdd.length) await tx.rolePermission.createMany({ data: toAdd.map((permissionId) => ({ roleId, permissionId })), skipDuplicates: true });
      if (toRemove.length) await tx.rolePermission.deleteMany({ where: { roleId, permissionId: { in: toRemove } } });
      const after = await tx.rolePermission.findMany({ where: { roleId }, select: { permissionId: true } });
      await tx.auditLog.create({ data: { actorId, action: "ROLE_PERMISSIONS_CHANGED", entityType: "Role", entityId: roleId, detail: { roleName: role.name, addedPermissionIds: toAdd, removedPermissionIds: toRemove, previousPermissionIds: [...beforeIds], newPermissionIds: after.map(({ permissionId }) => permissionId), reason: input.reason, timestamp: new Date().toISOString() } } });
    });
    response.json({ ok: true });
  }));
  return router;
}
