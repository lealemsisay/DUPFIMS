import "./setup-env";
/* eslint-disable @typescript-eslint/no-explicit-any -- API payloads in integration tests are intentionally loosely typed. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";

const origin = "http://localhost:3000";
let server: Server | undefined;
let baseUrl: string;
let campusA: { id: string; code: string };
let campusB: { id: string; code: string };
let presidentCookie: string;
let campusCookie: string; // Secretary scoped to campus A (can read, not manage)
let memberCookie: string; // no case permissions
let adminCookie: string; // System Administrator (no confidential case access)
let investigatorCookie: string;
let investigatorId: string;

async function request(path: string, options: {
  method?: string;
  body?: unknown;
  cookie?: string;
  originHeader?: boolean;
} = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.originHeader === false ? {} : { origin }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function login(username: string, password = "Temp1234") {
  const response = await request("/api/auth/login", {
    method: "POST",
    body: { username, password },
  });
  assert.equal(response.status, 200, `login failed for ${username}`);
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(";")[0])
    .find((entry) => entry.startsWith("dupfims_session="));
  assert.ok(cookie, `no session cookie for ${username}`);
  return cookie;
}

function base64(text: string) {
  return Buffer.from(text, "utf8").toString("base64");
}

function studentBody(studentId: string, campusId: string, overrides: Record<string, unknown> = {}) {
  return {
    studentId,
    fullName: "Test Student",
    sex: "FEMALE",
    phoneNumber: "0912345678",
    department: "Engineering",
    program: "Civil Engineering",
    batch: "2026",
    academicYear: "2026/2027",
    yearOfStudy: 1,
    block: "A",
    dormitory: "Dorm 1",
    room: "101",
    campusId,
    ...overrides,
  };
}

async function createStudent(cookie: string, studentId: string, campusId: string, overrides: Record<string, unknown> = {}) {
  const create = await request("/api/students", {
    method: "POST",
    cookie,
    body: studentBody(studentId, campusId, overrides),
  });
  assertStatus(create, 201, `student creation ${studentId}`);
  return (await create.json()).student as { id: string; studentId: string; fullName: string };
}

function caseBody(studentId: string, overrides: Record<string, unknown> = {}) {
  return {
    studentId,
    caseType: "Conduct",
    description: "Student disrupted lecture and refused to leave.",
    incidentDate: "2026-11-15T10:00:00Z",
    location: "Room 302, Building A",
    notes: "Student was argumentative with professor.",
    reportedBy: "Professor Jane Doe",
    reportedByPhone: "555-0123",
    ...overrides,
  };
}

async function createCase(cookie: string, studentId: string, overrides: Record<string, unknown> = {}) {
  const res = await request("/api/cases", { method: "POST", cookie, body: caseBody(studentId, overrides) });
  assertStatus(res, 201, "case creation");
  return (await res.json()).case as { id: string; caseNumber: string; status: string };
}

function assertStatus(response: Awaited<ReturnType<typeof request>>, expected: number, label: string) {
  assert.equal(response.status, expected, `${label}: expected ${expected}, got ${response.status}`);
}

before(async () => {
  await resetTestDatabase();
  campusA = await prisma.campus.create({ data: { code: "CAMPUSA", name: "Campus A" }, select: { id: true, code: true } });
  campusB = await prisma.campus.create({ data: { code: "CAMPUSB", name: "Campus B" }, select: { id: true, code: true } });

  const president = await createFixtureUser({ fullName: "Student President", username: "student.president", roleName: "Peace Forum President", password: "Temp1234" });
  const campusOfficer = await createFixtureUser({ fullName: "Student Secretary", username: "student.secretary", roleName: "Secretary", password: "Temp1234" });
  const member = await createFixtureUser({ fullName: "Student Member", username: "student.member", roleName: "President's Office Staff", password: "Temp1234" });
  const admin = await createFixtureUser({ fullName: "System Admin", username: "sys.admin", roleName: "System Administrator", password: "Temp1234" });
  // Custom non-global, non-exclusive investigator role with case read access.
  await prisma.role.create({
    data: {
      name: "Case Investigator",
      isGlobal: false,
      permissions: {
        create: {
          permissionId: (await prisma.permission.findUniqueOrThrow({ where: { key: "case:read" }, select: { id: true } })).id,
        },
      },
    },
    select: { id: true },
  });
  const investigator = await createFixtureUser({ fullName: "Investigator VP", username: "investigator.vp", roleName: "Case Investigator", password: "Temp1234" });

  await prisma.userCampus.create({ data: { userId: campusOfficer.id, campusId: campusA.id, isPrimary: true } });
  await prisma.userCampus.create({ data: { userId: investigator.id, campusId: campusA.id, isPrimary: true } });
  investigatorId = investigator.id;

  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  presidentCookie = await login(president.username);
  campusCookie = await login(campusOfficer.username);
  memberCookie = await login(member.username);
  adminCookie = await login(admin.username);
  investigatorCookie = await login(investigator.username);
});

after(async () => {
  server?.close();
  await prisma.$disconnect();
});

// ───────────────────────── Case Registration ─────────────────────────

test("authorized Peace Forum executive can register a disciplinary case with auto-filled student data", async () => {
  const stu = await createStudent(presidentCookie, "STU-REG-1", campusA.id, { fullName: "Abebe Bikila", phoneNumber: "0911111111", block: "B", dormitory: "Dorm 3", room: "204" });

  const createCaseRes = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: caseBody(stu.studentId, { caseType: "Conduct", description: "Student disrupted lecture and refused to leave." }),
  });
  assertStatus(createCaseRes, 201, "case creation");
  const body = (await createCaseRes.json()) as { case: any };
  const c = body.case;
  assert.ok(c.caseNumber.startsWith("CASE-"), "caseNumber should start with CASE-");
  assert.equal(c.status, "REGISTERED", "new case status should be REGISTERED");
  assert.equal(c.caseType, "Conduct", "caseType stored correctly");
  assert.equal(c.description, "Student disrupted lecture and refused to leave.", "description stored");
  assert.equal(c.location, "Room 302, Building A", "location stored");
  assert.ok(c.incidentDate, "incidentDate stored");
  assert.equal(c.reportedBy, "Professor Jane Doe", "reportedBy stored");
  assert.equal(c.notes, "Student was argumentative with professor.", "notes stored");

  // Student data automatically retrieved from existing student record
  assert.equal(c.student.fullName, "Abebe Bikila");
  assert.equal(c.student.studentId, stu.studentId);
  assert.equal(c.student.phoneNumber, "0911111111");
  assert.equal(c.student.block, "B");
  assert.equal(c.student.dormitory, "Dorm 3");
  assert.equal(c.student.room, "204");

  // Case history records who created it
  assert.ok(Array.isArray(c.history));
  const registered = c.history.find((h: any) => h.action === "CASE_REGISTERED");
  assert.ok(registered, "CASE_REGISTERED history entry exists");
});

test("student can be selected by Student ID or full name", async () => {
  const stu = await createStudent(presidentCookie, "STU-LOOKUP-1", campusA.id, { fullName: "Tigist Assefa" });

  // by Student ID
  const byId = await request(`/api/cases/student-lookup?query=${encodeURIComponent("STU-LOOKUP-1")}`, { cookie: presidentCookie });
  assertStatus(byId, 200, "lookup by id");
  const byIdBody = (await byId.json()) as { students: any[] };
  assert.ok(byIdBody.students.some((s) => s.studentId === "STU-LOOKUP-1"));

  // by full name
  const byName = await request(`/api/cases/student-lookup?query=${encodeURIComponent("Tigist Assefa")}`, { cookie: presidentCookie });
  assertStatus(byName, 200, "lookup by name");
  const byNameBody = (await byName.json()) as { students: any[] };
  assert.ok(byNameBody.students.some((s) => s.fullName === "Tigist Assefa"));

  // creating a case resolves the student by full name too
  const created = await createCase(presidentCookie, "Tigist Assefa");
  assert.ok(created.caseNumber.startsWith("CASE-"));
  assert.ok(stu.id);
});

test("multiple independent cases can be registered for the same student without overwriting", async () => {
  const stu = await createStudent(presidentCookie, "STU-MULTI-1", campusA.id, { fullName: "Multi Case Student" });

  const first = await createCase(presidentCookie, stu.studentId, { description: "First incident", caseType: "Conduct" });
  const second = await createCase(presidentCookie, stu.studentId, { description: "Second incident", caseType: "Violence", incidentDate: "2026-11-20T10:00:00Z" });
  const third = await createCase(presidentCookie, stu.studentId, { description: "Third incident" });

  assert.notEqual(first.id, second.id);
  assert.notEqual(first.caseNumber, second.caseNumber);
  assert.notEqual(second.caseNumber, third.caseNumber);

  const list = await request(`/api/cases?search=${encodeURIComponent("Multi Case Student")}&pageSize=50`, { cookie: presidentCookie });
  const listBody = (await list.json()) as { cases: any[] };
  const mine = listBody.cases.filter((c) => c.student.studentId === stu.studentId);
  assert.equal(mine.length, 3, "three independent cases for same student");

  // The first case is not overwritten by later ones
  const firstAgain = await request(`/api/cases/${first.id}`, { cookie: presidentCookie });
  const firstDetail = (await firstAgain.json()) as { description: string };
  assert.equal(firstDetail.description, "First incident");

  // Student record preserved
  const student = await prisma.student.findUnique({ where: { id: stu.id } });
  assert.ok(student, "student record preserved");
});

test("every case gets a unique generated Case ID", async () => {
  const stu = await createStudent(presidentCookie, "STU-UID-1", campusA.id);
  const ids = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const c = await createCase(presidentCookie, stu.studentId, { description: `Incident ${i}` });
    assert.ok(c.caseNumber && !ids.has(c.caseNumber), "unique caseNumber");
    ids.add(c.caseNumber);
  }
  const count = await prisma.disciplinaryCase.count();
  const unique = await prisma.disciplinaryCase.findMany({ select: { caseNumber: true } });
  assert.equal(new Set(unique.map((u) => u.caseNumber)).size, unique.length, "no duplicate case numbers in DB");
  assert.ok(count >= 3);
});

test("unauthorized users cannot register disciplinary cases", async () => {
  const stu = await createStudent(presidentCookie, "STU-PERM-1", campusA.id);
  // member with no case permissions
  const member = await request("/api/cases", { method: "POST", cookie: memberCookie, body: caseBody(stu.studentId) });
  assertStatus(member, 403, "member create case denied");
  // System Administrator has no confidential case access
  const admin = await request("/api/cases", { method: "POST", cookie: adminCookie, body: caseBody(stu.studentId) });
  assertStatus(admin, 403, "system admin create case denied");
  // unauthenticated
  const anon = await request("/api/cases", { method: "POST", body: caseBody(stu.studentId) });
  assertStatus(anon, 401, "unauthenticated create case denied");
  // campus-scoped Secretary cannot register a case for a student on another campus
  const stuB = await createStudent(presidentCookie, "STU-PERM-1-B", campusB.id);
  const crossCampus = await request("/api/cases", { method: "POST", cookie: campusCookie, body: caseBody(stuB.studentId) });
  assert.ok(crossCampus.status === 403 || crossCampus.status === 404, `cross-campus create denied, got ${crossCampus.status}`);
});

// ───────────────────────── Cases Table + Search + Filters ─────────────────────────

test("cases table returns required columns backed by real database records", async () => {
  const stu = await createStudent(presidentCookie, "STU-TBL-1", campusA.id, { fullName: "Table Student", phoneNumber: "0900", block: "C", dormitory: "Dorm 9", room: "303", department: "Law" });
  const c = await createCase(presidentCookie, stu.studentId, { description: "Table case", notes: "some notes" });

  const list = await request(`/api/cases?search=${encodeURIComponent("Table Student")}`, { cookie: presidentCookie });
  const listBody = (await list.json()) as { cases: any[]; total: number; page: number; pageSize: number; pageCount: number };
  const row = listBody.cases.find((x) => x.id === c.id)!;
  // Required columns
  assert.equal(row.student.fullName, "Table Student"); // Full Name
  assert.equal(row.student.studentId, stu.studentId); // Student ID
  assert.equal(row.student.phoneNumber, "0900"); // Phone Number
  assert.equal(row.description, "Table case"); // Case Description
  assert.equal(row.notes, "some notes"); // Notes
  assert.equal(row.student.block, "C"); // Block Number
  assert.equal(row.student.dormitory, "Dorm 9"); // Dorm
  assert.equal(row.student.room, "303"); // Room Number
  assert.ok(row.caseNumber); // Case ID
  assert.ok(row.incidentDate); // Incident Date
  assert.ok(row.status); // Status
  assert.ok(row.student.department === "Law");
});

test("search works against real records by name, student ID, phone, Case ID, block, and dorm/room", async () => {
  const stu = await createStudent(presidentCookie, "STU-SRCH-1", campusA.id, { fullName: "Searchable Person", phoneNumber: "5551234", block: "ZED", dormitory: "Hostel 77", room: "999", department: "Physics" });
  const c = await createCase(presidentCookie, stu.studentId, { description: "Searchable incident" });

  async function search(term: string) {
    const res = await request(`/api/cases?search=${encodeURIComponent(term)}&pageSize=50`, { cookie: presidentCookie });
    const body = (await res.json()) as { cases: any[] };
    return body.cases;
  }

  assert.ok((await search("Searchable Person")).some((x) => x.id === c.id), "search by full name");
  assert.ok((await search("STU-SRCH-1")).some((x) => x.id === c.id), "search by student ID");
  assert.ok((await search("5551234")).some((x) => x.id === c.id), "search by phone number");
  assert.ok((await search(c.caseNumber)).some((x) => x.id === c.id), "search by Case ID");
  assert.ok((await search("ZED")).some((x) => x.id === c.id), "search by block number");
  assert.ok((await search("Hostel 77")).some((x) => x.id === c.id), "search by dorm");
  assert.ok((await search("999")).some((x) => x.id === c.id), "search by room number");
});

test("filters: campus, department, status, incident date, case type + sorting + pagination", async () => {
  const a = await createStudent(presidentCookie, "STU-FILT-A", campusA.id, { fullName: "Filter A", department: "Medicine" });
  const b = await createStudent(presidentCookie, "STU-FILT-B", campusB.id, { fullName: "Filter B", department: "Medicine" });
  const cA = await createCase(presidentCookie, a.studentId, { caseType: "Violence", incidentDate: "2026-10-01T10:00:00Z", description: "filter target A" });
  await createCase(presidentCookie, b.studentId, { caseType: "Theft", incidentDate: "2026-11-01T10:00:00Z", description: "filter target B" });
  await createCase(presidentCookie, a.studentId, { caseType: "Violence", incidentDate: "2026-12-01T10:00:00Z", description: "filter target A2" });

  async function list(qs: string) {
    const res = await request(`/api/cases?${qs}&pageSize=50`, { cookie: presidentCookie });
    return (await res.json()) as { cases: any[]; total: number; pageCount: number };
  }

  // campus filter
  const byCampus = await list(`campusId=${campusA.id}`);
  assert.ok(byCampus.cases.every((x) => x.campus?.id === campusA.id), "campus filter");
  assert.ok(byCampus.cases.some((x) => x.id === cA.id));

  // department filter
  const byDept = await list(`department=Medicine`);
  assert.ok(byDept.cases.length >= 3, "department filter");
  assert.ok(byDept.cases.every((x) => x.student.department === "Medicine"));

  // case status filter
  await request(`/api/cases/${cA.id}`, { method: "PATCH", cookie: presidentCookie, body: { status: "UNDER_REVIEW" } });
  const byStatus = await list(`status=UNDER_REVIEW`);
  assert.ok(byStatus.cases.some((x) => x.id === cA.id), "status filter");
  assert.ok(byStatus.cases.every((x) => x.status === "UNDER_REVIEW"));
  // ACTIVE convenience filter excludes resolved/archived
  const active = await list(`status=ACTIVE`);
  assert.ok(active.cases.every((x) => !["RESOLVED", "ARCHIVED"].includes(x.status)));

  // case type filter
  const byType = await list(`caseType=Violence`);
  assert.ok(byType.cases.length >= 2, "case type filter");
  assert.ok(byType.cases.every((x) => x.caseType.toLowerCase() === "violence"));

  // incident date filter
  const byDate = await list(`incidentFrom=2026-11-01&incidentTo=2026-11-30`);
  assert.ok(byDate.cases.every((x) => new Date(x.incidentDate) >= new Date("2026-11-01") && new Date(x.incidentDate) <= new Date("2026-11-30T23:59:59Z")), "incident date filter");

  // sorting
  const sorted = await list(`sort=caseNumber&direction=asc`);
  const nums = sorted.cases.map((x) => x.caseNumber);
  assert.deepEqual([...nums].sort(), nums, "sorting by caseNumber asc");

  // pagination
  const paged = await request(`/api/cases?pageSize=1&page=1`, { cookie: presidentCookie });
  const pagedBody = (await paged.json()) as { cases: any[]; pageSize: number; page: number; pageCount: number; total: number };
  assert.equal(pagedBody.cases.length, 1, "pagination pageSize");
  assert.equal(pagedBody.pageSize, 1);
  assert.equal(pagedBody.page, 1);
  assert.ok(pagedBody.pageCount >= 1);
});

test("campus-scoped Secretary can list cases in authorized campus and register cases on that campus", async () => {
  const stu = await createStudent(presidentCookie, "STU-SEC-1", campusA.id);
  await createCase(presidentCookie, stu.studentId);

  // Secretary holds case:manage within authorized campus A
  const create = await request("/api/cases", { method: "POST", cookie: campusCookie, body: caseBody(stu.studentId, { reportedBy: "X" }) });
  assertStatus(create, 201, "Secretary create case on own campus");

  const list = await request("/api/cases?pageSize=10", { cookie: campusCookie });
  assertStatus(list, 200, "Secretary list cases");
  const listBody = (await list.json()) as { total: number; cases: any[] };
  assert.ok(listBody.total >= 0, "list should return total");
  // campus scope: secretary only sees campus A cases
  assert.ok(listBody.cases.every((x) => x.campus?.id === campusA.id || !x.campus));
});

test("member (no case:read) cannot list cases", async () => {
  const list = await request("/api/cases?pageSize=10", { cookie: memberCookie });
  assertStatus(list, 403, "member list cases denied");
});

// ───────────────────────── Case Details + Investigation ─────────────────────────

test("complete case details page data: student, case, evidence, investigators, history", async () => {
  const stu = await createStudent(presidentCookie, "STU-DET-1", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId);

  const get = await request(`/api/cases/${c.id}`, { cookie: presidentCookie });
  assertStatus(get, 200, "get case detail");
  const detail = (await get.json()) as any;
  assert.ok(detail.case.id, "case id present");
  assert.ok(Array.isArray(detail.evidence), "evidence array present");
  assert.ok(Array.isArray(detail.investigators), "investigators array present");
  assert.ok(Array.isArray(detail.history), "history array present");
  assert.ok(Array.isArray(detail.case.evidence));
  // flat shape preserved for frontend
  assert.equal(detail.caseNumber, c.caseNumber);
  assert.equal(detail.student.fullName, stu.fullName);
  // a CASE_VIEWED audit entry is recorded after detail fetch
  const viewActions = detail.history.filter((h: any) => h.action === "CASE_VIEWED");
  assert.ok(viewActions.length > 0, "should have CASE_VIEWED history entry after detail fetch");
});

test("PF President can update case status and add findings; resolvedAt set on resolve", async () => {
  const stu = await createStudent(presidentCookie, "STU-UPD-1", campusA.id);
  const createdCase = await createCase(presidentCookie, stu.studentId, { description: "Initial description" });
  const caseId = createdCase.id;

  const update = await request(`/api/cases/${caseId}`, {
    method: "PATCH",
    cookie: presidentCookie,
    body: { status: "RESOLVED", findings: "Student agreed to attend anger-management workshop." },
  });
  assertStatus(update, 200, "update case status");
  const updBody = (await update.json()) as { case: any };
  assert.equal(updBody.case.status, "RESOLVED", "status should be RESOLVED");
  assert.ok(updBody.case.resolvedAt, "resolvedAt should be set");
  assert.equal(updBody.case.findings, "Student agreed to attend anger-management workshop.", "findings stored");

  const list = await request(`/api/cases?pageSize=10`, { cookie: presidentCookie });
  const listBody = (await list.json()) as { cases: any[] };
  const updatedCase = listBody.cases.find((c) => c.id === caseId);
  assert.ok(updatedCase, "updated case should appear in list");
  assert.equal(updatedCase.status, "RESOLVED", "list should reflect RESOLVED");
});

test("investigation: assign investigators, record findings, add evidence, document decision; everything preserved in history", async () => {
  const stu = await createStudent(presidentCookie, "STU-INV-1", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId);

  // assign investigator
  const assign = await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { investigatorIds: [investigatorId] } });
  assertStatus(assign, 200, "assign investigator");
  const assignBody = (await assign.json()) as { case: any };
  assert.ok(assignBody.case.investigators.some((i: any) => i.userId === investigatorId), "investigator assigned");
  assert.ok(assignBody.case.assignedAt, "assignedAt set");

  // record investigation findings (first update)
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { findings: "Witness confirms incident." } });
  // record investigation findings (second update) — earlier update must be preserved in history
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { findings: "CCTV reviewed; incident confirmed." } });

  // change status to investigation in progress
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { status: "INVESTIGATION_IN_PROGRESS" } });

  // document decision
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { decision: "Warning issued and community service assigned." } });

  const detail = await request(`/api/cases/${c.id}`, { cookie: presidentCookie });
  const d = (await detail.json()) as any;
  assert.equal(d.findings, "CCTV reviewed; incident confirmed.", "latest findings on case");
  assert.equal(d.decision, "Warning issued and community service assigned.", "decision on case");

  const actions = d.history.map((h: any) => h.action);
  assert.ok(actions.includes("INVESTIGATORS_ASSIGNED"), "assignment in history");
  assert.ok(actions.filter((a: string) => a === "FINDINGS_RECORDED").length >= 2, "every findings update preserved");
  assert.ok(actions.includes("DECISION_RECORDED"), "decision preserved");
  assert.ok(actions.includes("CASE_STATUS_CHANGED"), "status change preserved");

  // actor recorded
  const findingsEntries = d.history.filter((h: any) => h.action === "FINDINGS_RECORDED");
  assert.ok(findingsEntries.every((h: any) => h.actor), "actor recorded on each update");

  // both findings updates preserved in order
  const findingsValues = findingsEntries.map((h: any) => (h.detail as any)?.findings);
  assert.ok(findingsValues.includes("Witness confirms incident."), "first findings update preserved");
  assert.ok(findingsValues.includes("CCTV reviewed; incident confirmed."), "second findings update preserved");
});

test("case edits record before/after in case history", async () => {
  const stu = await createStudent(presidentCookie, "STU-HIST-1", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId, { description: "Original description" });
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { description: "Updated description" } });

  const detail = await request(`/api/cases/${c.id}`, { cookie: presidentCookie });
  const d = (await detail.json()) as any;
  const updated = d.history.find((h: any) => h.action === "CASE_UPDATED");
  assert.ok(updated, "CASE_UPDATED recorded");
  const changes = (updated.detail as any)?.changes;
  assert.ok(changes, "before/after recorded");
  assert.equal(changes.before?.summary, "Original description");
  assert.equal(changes.after?.summary, "Updated description");
});

// ───────────────────────── Reopen ─────────────────────────

test("resolved case can be reopened with a reason; reopening requires resolved + reason", async () => {
  const stu = await createStudent(presidentCookie, "STU-REOPEN-1", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId, { description: "Reopen test" });

  // cannot reopen from non-resolved
  const early = await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { status: "REOPENED", statusReason: "not yet resolved" } });
  assertStatus(early, 400, "reopen without resolved should be denied");

  // resolve
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { status: "RESOLVED", findings: "done" } });

  // cannot reopen without a reason
  const noReason = await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { status: "REOPENED" } });
  assertStatus(noReason, 400, "reopen without reason denied");

  // reopen with a reason
  const reopen = await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { status: "REOPENED", statusReason: "New evidence discovered." } });
  assertStatus(reopen, 200, "reopen resolved case");
  const reopenBody = (await reopen.json()) as { case: any };
  assert.equal(reopenBody.case.status, "REOPENED");
  assert.equal(reopenBody.case.reopenReason, "New evidence discovered.", "reopen reason stored");
  assert.equal(reopenBody.case.resolvedAt, null, "resolvedAt cleared on reopen");

  // history preserves reopen + reason; original resolution preserved
  const actions = reopenBody.case.history.map((h: any) => h.action);
  assert.ok(actions.includes("CASE_REOPENED"), "CASE_REOPENED recorded");
  assert.ok(actions.includes("CASE_STATUS_CHANGED"), "status changes preserved");
});

test("case cannot be reopened from a non-RESOLVED status", async () => {
  const stu = await createStudent(presidentCookie, "STU-REOPEN-2", campusA.id);
  const createCaseRes = await request("/api/cases", {
    method: "POST",
    cookie: presidentCookie,
    body: caseBody(stu.studentId, { description: "Cannot reopen" }),
  });
  assertStatus(createCaseRes, 201, "case creation");
  const caseId = (await createCaseRes.json()).case.id;

  const update = await request(`/api/cases/${caseId}`, { method: "PATCH", cookie: presidentCookie, body: { status: "REOPENED", statusReason: "x" } });
  assertStatus(update, 400, "reopen without resolved should be denied");
});

test("all eight disciplinary case statuses are supported", async () => {
  const stu = await createStudent(presidentCookie, "STU-STATUS-1", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId);
  const statuses = ["REGISTERED", "UNDER_REVIEW", "INVESTIGATION_IN_PROGRESS", "PENDING_ACTION", "REFERRED", "RESOLVED", "REOPENED", "ARCHIVED"];

  // REGISTERED initial
  const detail = (await (await request(`/api/cases/${c.id}`, { cookie: presidentCookie })).json()) as any;
  assert.equal(detail.status, "REGISTERED");

  // walk through a valid sequence ending resolved then reopened then archived
  const seq: Array<[string, Record<string, unknown>]> = [
    ["UNDER_REVIEW", {}],
    ["INVESTIGATION_IN_PROGRESS", {}],
    ["PENDING_ACTION", {}],
    ["REFERRED", {}],
    ["RESOLVED", { findings: "f" }],
    ["REOPENED", { statusReason: "more info" }],
    ["ARCHIVED", {}],
  ];
  // first reopen requires resolved — sequence has resolved before reopened
  for (const [status, extra] of seq) {
    const res = await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { status, ...extra } });
    assertStatus(res, 200, `set status ${status}`);
    const body = (await res.json()) as { case: any };
    assert.equal(body.case.status, status);
  }
  // verify statuses list membership
  const list = await request(`/api/cases?pageSize=100`, { cookie: presidentCookie });
  assert.ok((await list.json()).total >= 1);
  assert.ok(statuses.length === 8);
});

// ───────────────────────── Evidence ─────────────────────────

test("PF President can add evidence (images, videos, documents) and download protected evidence", async () => {
  const stu = await createStudent(presidentCookie, "STU-EV-1", campusA.id);
  const createdCase = await request("/api/cases", { method: "POST", cookie: presidentCookie, body: caseBody(stu.studentId, { description: "Evidence test case" }) });
  assertStatus(createdCase, 201, "case creation for evidence test");
  const caseId = (await createdCase.json()).case.id;

  const evidenceBody = await request(`/api/cases/${caseId}`, {
    method: "PATCH",
    cookie: presidentCookie,
    body: {
      evidence: [
        { fileName: "photo.png", mimeType: "image/png", contentBase64: base64("fake png data") },
        { fileName: "clip.mp4", mimeType: "video/mp4", contentBase64: base64("fake video data") },
        { fileName: "report.pdf", mimeType: "application/pdf", contentBase64: base64("fake pdf data") },
        { fileName: "notes.txt", mimeType: "text/plain", contentBase64: base64("plain notes") },
      ],
    },
  });
  assertStatus(evidenceBody, 200, "add evidence");
  const evBody = (await evidenceBody.json()) as { case: any };
  assert.ok(evBody.case.evidence.length === 4, `should have four evidence entries, got ${evBody.case.evidence.length}`);
  const names = evBody.case.evidence.map((e: any) => e.fileName).sort();
  assert.deepEqual(names, ["clip.mp4", "notes.txt", "photo.png", "report.pdf"]);
  assert.ok(evBody.case.evidence.every((e: any) => e.size > 0), "size should be > 0");

  // evidence history recorded
  const detail = await request(`/api/cases/${caseId}`, { cookie: presidentCookie });
  const d = (await detail.json()) as any;
  assert.ok(d.history.filter((h: any) => h.action === "EVIDENCE_ADDED").length >= 4, "evidence additions in history");

  // download protected evidence
  const ev = evBody.case.evidence.find((e: any) => e.fileName === "photo.png");
  const dl = await request(`/api/cases/${caseId}/evidence/${ev.id}`, { cookie: presidentCookie });
  assertStatus(dl, 200, "download evidence");
  assert.equal(dl.headers.get("content-type"), "image/png");
  assert.match(dl.headers.get("content-disposition") ?? "", /attachment/);
  assert.equal(dl.headers.get("x-content-type-options"), "nosniff");
  assert.equal(dl.headers.get("cache-control"), "no-store");
  const buf = Buffer.from(await dl.arrayBuffer());
  assert.equal(buf.toString("utf8"), "fake png data", "evidence bytes preserved");

  // unauthenticated cannot download
  const anon = await request(`/api/cases/${caseId}/evidence/${ev.id}`);
  assertStatus(anon, 401, "unauthenticated evidence denied");
  // member without case:read cannot download
  const member = await request(`/api/cases/${caseId}/evidence/${ev.id}`, { cookie: memberCookie });
  assertStatus(member, 403, "member evidence denied");

  // evidence access recorded
  const afterDl = await request(`/api/cases/${caseId}`, { cookie: presidentCookie });
  const ad = (await afterDl.json()) as any;
  assert.ok(ad.history.some((h: any) => h.action === "EVIDENCE_VIEWED"), "evidence view recorded");
});

// ───────────────────────── Confidentiality & Permissions ─────────────────────────

test("System Administrator does not automatically access confidential disciplinary cases", async () => {
  const stu = await createStudent(presidentCookie, "STU-ADMIN-1", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId);

  const list = await request("/api/cases", { cookie: adminCookie });
  assertStatus(list, 403, "system admin list cases denied");

  const detail = await request(`/api/cases/${c.id}`, { cookie: adminCookie });
  assertStatus(detail, 403, "system admin case detail denied");

  const create = await request("/api/cases", { method: "POST", cookie: adminCookie, body: caseBody(stu.studentId) });
  assertStatus(create, 403, "system admin create case denied");

  const patch = await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: adminCookie, body: { status: "RESOLVED" } });
  assertStatus(patch, 403, "system admin edit case denied");

  // evidence protected
  const ev = await request(`/api/cases/${c.id}/evidence/anything`, { cookie: adminCookie });
  assertStatus(ev, 403, "system admin evidence denied");
});

test("PF roles see cases from every campus while users without case permission stay denied", async () => {
  // case on campus B
  const stuB = await createStudent(presidentCookie, "STU-CAMP-B", campusB.id);
  const cB = await createCase(presidentCookie, stuB.studentId);

  // secretary scoped to campus A is still an authorized PF user: read is PF-wide
  const detail = await request(`/api/cases/${cB.id}`, { cookie: campusCookie });
  assertStatus(detail, 200, "authorized PF read is not campus limited");
  const list = await request("/api/cases?pageSize=100", { cookie: campusCookie });
  const listBody = (await list.json()) as { cases: any[] };
  assert.ok(listBody.cases.some((x) => x.id === cB.id), "campus B case visible to authorized PF user");

  // Confidentiality outside the authorized Peace Forum roles is preserved.
  assertStatus(await request(`/api/cases/${cB.id}`, { cookie: memberCookie }), 403, "non-PF user denied");
  assertStatus(await request("/api/cases", { cookie: memberCookie }), 403, "non-PF list denied");
});

test("assigned investigator is recorded; investigator must be authorized for the campus", async () => {
  const stu = await createStudent(presidentCookie, "STU-INV-PERM-1", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId);

  // member without case permissions cannot be assigned
  const bad = await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { investigatorIds: [await (await prisma.user.findUniqueOrThrow({ where: { username: "student.member" }, select: { id: true } })).id] } });
  assertStatus(bad, 403, "cannot assign unauthorized investigator");

  // valid investigator on campus
  const ok = await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { investigatorIds: [investigatorId] } });
  assertStatus(ok, 200, "assign valid investigator");

  // assigned investigator can read the case
  const inv = await request(`/api/cases/${c.id}`, { cookie: investigatorCookie });
  assertStatus(inv, 200, "assigned investigator can read case");
});

test("case history records who viewed, created, edited, assigned, and changed a case", async () => {
  const stu = await createStudent(presidentCookie, "STU-AUDIT-1", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId);

  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { notes: "edited" } }); // edit
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { investigatorIds: [investigatorId] } }); // assign
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { status: "UNDER_REVIEW" } }); // change
  await request(`/api/cases/${c.id}`, { cookie: presidentCookie }); // view

  const history = await prisma.caseHistory.findMany({ where: { caseId: c.id }, orderBy: { createdAt: "asc" } });
  const actions = history.map((h) => h.action);
  assert.ok(actions.includes("CASE_REGISTERED"), "created");
  assert.ok(actions.includes("CASE_UPDATED"), "edited");
  assert.ok(actions.includes("INVESTIGATORS_ASSIGNED"), "assigned");
  assert.ok(actions.includes("CASE_STATUS_CHANGED"), "changed");
  assert.ok(actions.includes("CASE_VIEWED"), "viewed");
  // actor recorded on each
  assert.ok(history.filter((h) => h.action !== "CASE_VIEWED" || h.actorId).every((h) => h.actorId !== undefined));
  const created = history.find((h) => h.action === "CASE_REGISTERED")!;
  assert.ok(created.actorId, "actor recorded");

  // audit log also written
  const audit = await prisma.auditLog.findMany({ where: { entityType: "DisciplinaryCase", entityId: c.id } });
  assert.ok(audit.length > 0, "audit log entries written");
  assert.ok(audit.some((a) => a.action === "DISCIPLINARY_CASE_CASE_REGISTERED"));
});

test("case history is preserved (append-only); nothing is overwritten", async () => {
  const stu = await createStudent(presidentCookie, "STU-AUDIT-2", campusA.id);
  const c = await createCase(presidentCookie, stu.studentId);
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { findings: "v1" } });
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { findings: "v2" } });
  await request(`/api/cases/${c.id}`, { method: "PATCH", cookie: presidentCookie, body: { findings: "v3" } });

  const findings = await prisma.caseHistory.findMany({ where: { caseId: c.id, action: "FINDINGS_RECORDED" }, orderBy: { createdAt: "asc" } });
  assert.equal(findings.length, 3, "all three findings updates preserved");
  const values = findings.map((f) => (f.detail as any)?.findings);
  assert.deepEqual(values, ["v1", "v2", "v3"]);
});

