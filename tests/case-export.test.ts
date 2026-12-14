import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import test, { after, before } from "node:test";

process.env.USE_MOCK_DB = "true";
Reflect.set(process.env, "NODE_ENV", "test");
process.env.DEMO_ACTOR_PASSWORD = "TestPassword123!";
process.env.DEMO_PRESIDENT_PASSWORD = "TestPassword123!";
process.env.DEMO_ADMIN_PASSWORD = "TestPassword123!";
process.env.DEMO_SECRETARY_PASSWORD = "TestPassword123!";

let server: Server;
let baseUrl = "";
const cookiesByUsername = new Map<string, string>();

async function loginAs(username: string): Promise<string> {
  const cached = cookiesByUsername.get(username);
  if (cached) return cached;
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "http://localhost:3000",
    },
    body: JSON.stringify({ username, password: "TestPassword123!" }),
  });
  assert.equal(response.status, 200, `Login for ${username} failed with ${response.status}`);
  const setCookie = response.headers.get("set-cookie");
  assert.ok(setCookie, `Expected session cookie for ${username}`);
  const cookie = setCookie.split(";")[0]!;
  cookiesByUsername.set(username, cookie);
  return cookie;
}

async function apiAs(
  username: string,
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; data: Record<string, unknown> }> {
  const cookie = await loginAs(username);
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Cookie: cookie,
      Origin: "http://localhost:3000",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const data = ((await response.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  return { status: response.status, data };
}

before(async () => {
  const { app } = await import("../backend/server");
  await new Promise<void>((resolveStart) => {
    server = app.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${address.port}`;
      resolveStart();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  }
});

test("Disciplinary cases export in PDF, XLSX, CSV, DOCX, and JSON for all cases and individual cases", async () => {
  const listRes = await apiAs("president", "/api/cases");
  assert.equal(listRes.status, 200);
  const cases = listRes.data.cases as Array<{ id: string; caseNumber: string }>;
  assert.ok(cases.length >= 2, "Expected seeded cases for export");
  const targetCase = cases[0]!;

  // 1. Export all cases across all 5 formats
  for (const format of ["pdf", "xlsx", "csv", "docx", "json"] as const) {
    const res = await apiAs("president", `/api/cases/export?scope=all&format=${format}`);
    assert.equal(res.status, 200, `All-cases export as ${format} failed`);
    const fileName = res.data.fileName as string;
    const contentBase64 = res.data.contentBase64 as string;
    assert.ok(fileName.endsWith(`.${format}`), `Expected .${format} filename, got ${fileName}`);
    const buffer = Buffer.from(contentBase64, "base64");
    assert.ok(buffer.length > 0, `Expected non-empty ${format} buffer`);

    if (format === "pdf") {
      assert.equal(buffer.subarray(0, 5).toString("utf8"), "%PDF-");
    } else if (format === "xlsx" || format === "docx") {
      assert.equal(buffer[0], 0x50);
      assert.equal(buffer[1], 0x4b);
    } else if (format === "csv") {
      const text = buffer.toString("utf8");
      assert.ok(text.includes("Case ID,Status,Case Type"), "Expected CSV headers");
      assert.ok(text.includes(targetCase.caseNumber), "Expected case number in CSV");
    } else if (format === "json") {
      const parsed = JSON.parse(buffer.toString("utf8")) as {
        total: number;
        cases: Array<{ id: string; caseNumber: string }>;
      };
      assert.equal(parsed.total, cases.length);
      assert.ok(parsed.cases.some((c) => c.id === targetCase.id));
    }
  }

  // 2. Export an individual case via both /api/cases/export?scope=single&caseId=... and /api/cases/:id/export
  for (const format of ["pdf", "xlsx", "csv", "docx", "json"] as const) {
    const singleViaQuery = await apiAs(
      "secretary",
      `/api/cases/export?scope=single&caseId=${encodeURIComponent(targetCase.id)}&format=${format}`,
    );
    assert.equal(singleViaQuery.status, 200);
    assert.equal(singleViaQuery.data.count, 1);

    const singleViaParam = await apiAs(
      "secretary",
      `/api/cases/${encodeURIComponent(targetCase.id)}/export?format=${format}`,
    );
    assert.equal(singleViaParam.status, 200);
    assert.equal(singleViaParam.data.count, 1);
    const buffer = Buffer.from(singleViaParam.data.contentBase64 as string, "base64");
    if (format === "json") {
      const parsed = JSON.parse(buffer.toString("utf8")) as {
        total: number;
        cases: Array<{ id: string; caseNumber: string }>;
      };
      assert.equal(parsed.total, 1);
      assert.equal(parsed.cases[0]?.id, targetCase.id);
    }
  }

  // 3. Export selected cases subset
  const selectedRes = await apiAs(
    "president",
    `/api/cases/export?scope=selected&ids=${encodeURIComponent(targetCase.id)}&format=json`,
  );
  assert.equal(selectedRes.status, 200);
  assert.equal(selectedRes.data.count, 1);

  // 4. Reject scope=single without caseId
  const missingCaseRes = await apiAs("president", "/api/cases/export?scope=single&format=pdf");
  assert.equal(missingCaseRes.status, 400);
});

test("Case export enforces permissions and forwarded-case boundaries", async () => {
  const { prisma } = await import("../backend/prisma");
  const listRes = await apiAs("president", "/api/cases");
  const cases = listRes.data.cases as Array<{ id: string; caseNumber: string }>;
  const forwardedTarget = cases[0]!;
  const nonForwardedTarget = cases[1]!;

  // System Administrator and University President cannot export from /api/cases/export
  assert.equal((await apiAs("admin", "/api/cases/export?scope=all&format=csv")).status, 403);
  assert.equal((await apiAs("universitypresident", "/api/cases/export?scope=all&format=csv")).status, 403);

  // Forward one case to University President
  const uniPres = await prisma.user.findUniqueOrThrow({ where: { username: "universitypresident" } });
  const fwdRes = await apiAs("president", `/api/cases/${forwardedTarget.id}/forward`, {
    method: "POST",
    body: JSON.stringify({ recipientIds: [uniPres.id], note: "Please review" }),
  });
  assert.equal(fwdRes.status, 200);

  // University President CAN export forwarded cases (all forwarded & individual forwarded)
  const fwdExportAll = await apiAs("universitypresident", "/api/cases/forwarded/export?scope=all&format=docx");
  assert.equal(fwdExportAll.status, 200);
  assert.equal(fwdExportAll.data.count, 1);

  const fwdExportSingle = await apiAs(
    "universitypresident",
    `/api/cases/${forwardedTarget.id}/export?format=pdf`,
  );
  assert.equal(fwdExportSingle.status, 200);

  // University President STILL cannot export non-forwarded case
  const blockedExport = await apiAs(
    "universitypresident",
    `/api/cases/${nonForwardedTarget.id}/export?format=pdf`,
  );
  assert.equal(blockedExport.status, 403);
});

test("Case export UI renders scope selection (All Cases vs Individual Case) and export formats", () => {
  const controlsSrc = readFileSync(
    resolve(process.cwd(), "src/components/case-export-controls.tsx"),
    "utf8",
  );
  assert.match(controlsSrc, /All Cases/);
  assert.match(controlsSrc, /Individual Case/);
  assert.match(controlsSrc, /PDF Document/);
  assert.match(controlsSrc, /Excel Workbook/);
  assert.match(controlsSrc, /CSV Spreadsheet/);
  assert.match(controlsSrc, /Word Document/);
  assert.match(controlsSrc, /JSON Data/);
  assert.match(controlsSrc, /Print \/ Save PDF/);
});
