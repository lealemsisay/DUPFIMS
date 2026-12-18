import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { test } from "node:test";

test("prisma wrapper preserves PrismaPromise tokens for batch $transaction([...]) and falls back cleanly when PostgreSQL is unreachable", () => {
  const tsxBin = resolve(
    process.cwd(),
    "node_modules",
    "tsx",
    "dist",
    "cli.mjs",
  );
  const script = `
    import assert from "node:assert/strict";
    import { prisma, isMockDatabaseActive } from "./backend/prisma";
    import { getManagementOptions, searchUsers } from "./backend/users/user-service";

    async function main() {
      const q1 = prisma.role.findMany({ select: { id: true, name: true } });
      const q2 = prisma.campus.findMany({ select: { id: true, name: true } });

      assert.equal((q1 as unknown as Record<symbol, unknown>)[Symbol.toStringTag], "PrismaPromise");
      assert.equal(typeof (q1 as unknown as { requestTransaction?: unknown }).requestTransaction, "function");

      const [roles, campuses] = await prisma.$transaction([q1, q2]);
      assert.equal(isMockDatabaseActive(), true);
      assert.ok(Array.isArray(roles) && roles.length > 0);
      assert.ok(Array.isArray(campuses) && campuses.length > 0);

      const options = await getManagementOptions("System Administrator");
      assert.ok(options.roles.length > 0);
      const list = await searchUsers("System Administrator", { page: 1, pageSize: 12 });
      assert.ok(list.pagination.total >= list.users.length);
    }

    main().catch((err) => {
      console.error(err);
      process.exit(1);
    });
  `;

  const result = spawnSync(process.execPath, [tsxBin, "-e", script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "test",
      USE_MOCK_DB: "",
      DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:59999/dilla_peace_forum",
    },
    encoding: "utf8",
  });

  assert.equal(
    result.status,
    0,
    `Expected clean batch $transaction execution & fallback, got status=${result.status}\nstdout=${result.stdout}\nstderr=${result.stderr}`,
  );
  assert.doesNotMatch(
    result.stderr,
    /All elements of the array need to be Prisma Client promises/,
  );
});
