import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { appendFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { hashPassword } from "../src/lib/password";

config({ path: resolve(process.cwd(), ".env"), override: true });
config({ path: resolve(process.cwd(), "backend", ".env"), override: true });

const prisma = new PrismaClient();

type Target = {
  label: string;
  roleName: string;
  prefix: string;
  protectedAccount?: boolean;
};

const targets: Target[] = [
  {
    label: "System Administrator",
    roleName: "System Administrator",
    prefix: "INITIAL_ADMIN",
    protectedAccount: true,
  },
  {
    label: "Peace Forum President",
    roleName: "Peace Forum President",
    prefix: "INITIAL_PEACE_FORUM_PRESIDENT",
  },
  {
    label: "Peace Forum Vice President",
    roleName: "Peace Forum Vice President",
    prefix: "INITIAL_PEACE_FORUM_VICE_PRESIDENT",
  },
  {
    label: "Peace Forum Secretary",
    roleName: "Secretary",
    prefix: "INITIAL_PEACE_FORUM_SECRETARY",
  },
];

function readValue(key: string) {
  return process.env[key]?.trim() || null;
}

function validateUsername(value: string, key: string) {
  const username = value.toLocaleLowerCase("en-US");
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) {
    throw new Error(`${key} must contain 3-64 letters, numbers, dots, underscores, or hyphens.`);
  }
  return username;
}

function validatePassword(value: string, key: string) {
  if (
    value.length < 6 ||
    value.length > 12 ||
    Buffer.byteLength(value, "utf8") > 72
  ) {
    throw new Error(`${key} must contain 6-12 characters and fit in 72 bytes.`);
  }
  return value;
}

function ensureBootstrapPassword() {
  const key = "BOOTSTRAP_ROLE_PASSWORD";
  const existing = readValue(key);
  if (existing) return validatePassword(existing, key);
  const generated = randomBytes(12).toString("base64url").slice(0, 12);
  appendFileSync(
    resolve(process.cwd(), "backend", ".env"),
    `\n${key}=${generated}\n`,
  );
  return generated;
}

async function main() {
  const admin = await prisma.user.findFirst({
    where: { roles: { some: { role: { name: "System Administrator" } } } },
    select: { id: true },
  });
  const configuredUsernames = new Set<string>();

  for (const target of targets) {
    const passwordValue = readValue(`${target.prefix}_PASSWORD`);
    if (!passwordValue) continue;
    const password = validatePassword(
      passwordValue,
      `${target.prefix}_PASSWORD`,
    );
    const configuredUsername = readValue(`${target.prefix}_USERNAME`);
    const username = configuredUsername
      ? validateUsername(configuredUsername, `${target.prefix}_USERNAME`)
      : null;
    if (username) configuredUsernames.add(username);

    const existingByUsername = username
      ? await prisma.user.findFirst({
          where: { username: { equals: username, mode: "insensitive" } },
          select: { id: true, username: true },
        })
      : null;
    let user = existingByUsername;
    if (!user) {
      const incumbent = await prisma.user.findFirst({
        where: { roles: { some: { role: { name: target.roleName } } } },
        select: { id: true, username: true },
      });
      if (incumbent && username) {
        const conflict = await prisma.user.findFirst({
          where: {
            username: { equals: username, mode: "insensitive" },
            id: { not: incumbent.id },
          },
          select: { id: true },
        });
        if (conflict) {
          throw new Error(
            `${target.label}: username is already assigned to another account.`,
          );
        }
        await prisma.user.update({
          where: { id: incumbent.id },
          data: { username },
        });
        user = { id: incumbent.id, username };
      } else {
        user = incumbent;
      }
    }

    if (!user) {
      const fullName = readValue(`${target.prefix}_NAME`);
      const email = readValue(`${target.prefix}_EMAIL`);
      if (!username || !fullName || !email) {
        throw new Error(
          `${target.label}: account not found. Set ${target.prefix}_NAME, ${target.prefix}_USERNAME, and ${target.prefix}_EMAIL to create it.`,
        );
      }
      const role = await prisma.role.findUnique({
        where: { name: target.roleName },
        select: { id: true },
      });
      if (!role) {
        throw new Error(`Role "${target.roleName}" is not seeded.`);
      }
      const conflict = await prisma.userAccountRequest.findFirst({
        where: {
          status: "PENDING_APPROVAL",
          username: { equals: username, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (conflict) {
        throw new Error(
          `${target.label}: username is reserved by a pending account request.`,
        );
      }
      user = await prisma.user.create({
        data: {
          username,
          email,
          fullName,
          passwordHash: await hashPassword(password),
          status: "ACTIVE",
          mustChangePassword: false,
          isProtectedAccount: target.protectedAccount ?? false,
          roles: { create: { roleId: role.id } },
        },
        select: { id: true, username: true },
      });
      await prisma.auditLog.create({
        data: {
          actorId: admin?.id ?? user.id,
          action: "ADMIN_ACCOUNT_CREATED",
          entityType: "User",
          entityId: user.id,
          detail: { role: target.roleName, username: user.username },
        },
      });
      console.log(`Created ${target.label} account: ${user.username}`);
      continue;
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: await hashPassword(password),
          status: "ACTIVE",
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
          ...(target.protectedAccount
            ? { isProtectedAccount: true }
            : {}),
        },
      }),
      prisma.userSession.deleteMany({ where: { userId: user.id } }),
      prisma.auditLog.create({
        data: {
          actorId: admin?.id ?? user.id,
          action: "ADMIN_CREDENTIAL_RESET",
          entityType: "User",
          entityId: user.id,
          detail: {
            role: target.roleName,
            username: user.username,
            reason: "Bootstrap credentials reapplied from backend/.env",
          },
        },
      }),
    ]);
    console.log(`Reset ${target.label} credentials: ${user.username}`);
  }

  const bootstrapPassword = ensureBootstrapPassword();
  const remainingUsers = await prisma.user.findMany({
    where: {
      status: { in: ["ACTIVE", "LOCKED"] },
      ...(configuredUsernames.size
        ? { username: { notIn: [...configuredUsernames] } }
        : {}),
    },
    select: { id: true, username: true, email: true },
  });
  const bootstrapHash = await hashPassword(bootstrapPassword);
  for (const user of remainingUsers) {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: bootstrapHash,
          status: "ACTIVE",
          mustChangePassword: false,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
      }),
      prisma.userSession.deleteMany({ where: { userId: user.id } }),
      prisma.auditLog.create({
        data: {
          actorId: admin?.id ?? user.id,
          action: "ADMIN_CREDENTIAL_RESET",
          entityType: "User",
          entityId: user.id,
          detail: {
            username: user.username,
            reason: "Bootstrap role password stored in backend/.env",
          },
        },
      }),
    ]);
    console.log(`Reset account credentials: ${user.username}${user.email ? ` (${user.email})` : ""}`);
  }
  console.log(
    `Reset ${remainingUsers.length} remaining account(s) with BOOTSTRAP_ROLE_PASSWORD from backend/.env.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Unable to reset credentials.",
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
