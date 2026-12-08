import { createHash, randomBytes } from "node:crypto";
import { prisma } from "../prisma";
import { hashPassword } from "../../src/lib/password";

export class PasswordResetError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "PasswordResetError";
  }
}

const TOKEN_TTL_MINUTES = 30;

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function issuePasswordResetToken(actorId: string, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, username: true, status: true },
  });
  if (!user) {
    throw new PasswordResetError("User account not found.", 404);
  }
  if (user.status === "PENDING_AUTHORIZATION" || user.status === "REJECTED") {
    throw new PasswordResetError(
      "Only the President's Office Chairman can decide account requests.",
      403,
    );
  }

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MINUTES * 60_000);
  await prisma.$transaction(async (transaction) => {
    await transaction.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    });
    await transaction.passwordResetToken.create({
      data: { userId, tokenHash: tokenHash(token), expiresAt },
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: "PASSWORD_RESET_TOKEN_ISSUED",
        entityType: "User",
        entityId: userId,
        detail: { expiresAt: expiresAt.toISOString() },
      },
    });
  });

  return { token, expiresAt, username: user.username };
}

export async function redeemPasswordResetToken(token: string, password: string) {
  const hashedToken = tokenHash(token);
  const passwordHash = await hashPassword(password);

  return prisma.$transaction(async (transaction) => {
    const resetToken = await transaction.passwordResetToken.findUnique({
      where: { tokenHash: hashedToken },
      select: {
        id: true,
        userId: true,
        expiresAt: true,
        usedAt: true,
        user: { select: { status: true } },
      },
    });
    if (
      !resetToken ||
      resetToken.usedAt ||
      resetToken.expiresAt <= new Date() ||
      resetToken.user.status === "PENDING_AUTHORIZATION" ||
      resetToken.user.status === "REJECTED"
    ) {
      throw new PasswordResetError(
        "This reset token is invalid, expired, or already used.",
        400,
      );
    }

    const updated = await transaction.user.update({
      where: { id: resetToken.userId },
      data: { passwordHash, mustChangePassword: true },
      select: { id: true, username: true },
    });
    await transaction.passwordResetToken.update({
      where: { id: resetToken.id },
      data: { usedAt: new Date() },
    });
    await transaction.passwordResetToken.updateMany({
      where: { userId: resetToken.userId, usedAt: null, id: { not: resetToken.id } },
      data: { usedAt: new Date() },
    });
    await transaction.userSession.deleteMany({ where: { userId: resetToken.userId } });
    await transaction.auditLog.create({
      data: {
        actorId: resetToken.userId,
        action: "USER_PASSWORD_RESET",
        entityType: "User",
        entityId: resetToken.userId,
        detail: { method: "ADMIN_MEDIATED_TOKEN" },
      },
    });
    return updated;
  });
}
