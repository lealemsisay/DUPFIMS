import { execSync } from "node:child_process";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const testDatabaseUrl =
  process.env.DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:5432/dilla_peace_forum_test?schema=public";

const databaseName = new URL(testDatabaseUrl).pathname.replace(/^\//, "");
const maintenanceUrl = testDatabaseUrl.replace(
  new RegExp(`/${databaseName}(\\?|$)`),
  "/postgres$1",
);

let resetPromise: Promise<void> | null = null;

async function recreateDatabase() {
  const admin = new PrismaClient({
    datasources: { db: { url: maintenanceUrl } },
  });
  try {
    await admin.$executeRawUnsafe(
      `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
    );
    await admin.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
  } finally {
    await admin.$disconnect();
  }
}

/**
 * Recreates the isolated test database from scratch: schema migrations are
 * applied with the standard Prisma CLI and the production seed data
 * (permissions, roles, organizational units, the five University Vice
 * President positions, and the initial System Administrator) is loaded.
 * Production data is never modified.
 */
export function resetTestDatabase() {
  resetPromise ??= (async () => {
    await recreateDatabase();
    execSync("npx prisma migrate deploy", {
      cwd: resolve(process.cwd()),
      env: { ...process.env, DATABASE_URL: testDatabaseUrl },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const { seedDatabase } = await import("../../prisma/seed");
    await seedDatabase();
  })();
  return resetPromise;
}

export { testDatabaseUrl };
