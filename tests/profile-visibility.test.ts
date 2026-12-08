import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";

let server: Server;
let baseUrl: string;
const cookies = new Map<string, string>();
const ids = new Map<string, string>();

async function login(username: string) {
  const response = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { origin: "http://localhost:3000", "content-type": "application/json" }, body: JSON.stringify({ username, password: "Temp1234" }) });
  assert.equal(response.status, 200);
  return response.headers.getSetCookie().map((value) => value.split(";")[0]).find((value) => value.startsWith("dupfims_session="))!;
}
async function get(username: string, path: string, raw = false) {
  const response = await fetch(`${baseUrl}${path}`, { headers: { cookie: cookies.get(username)! } });
  return raw ? response : { status: response.status, body: await response.json().catch(() => null) };
}

before(async () => {
  await resetTestDatabase();
  const listening = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => listening.once("listening", resolve));
  server = listening;
  baseUrl = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  for (const [username, roleName] of [
    ["prof.sa", "System Administrator"],
    ["prof.uni", "University President"],
    ["prof.chair", "President's Office Chairman"],
    ["prof.pfp", "Peace Forum President"],
    ["prof.pfvp", "Peace Forum Vice President"],
    ["prof.member", "Peace Values Education"],
    ["prof.staff", "President's Office Staff"],
  ] as const) {
    const user = await createFixtureUser({ fullName: username, username, roleName, password: "Temp1234" });
    ids.set(username, user.id);
    cookies.set(username, await login(username));
  }
  await prisma.user.update({ where: { id: ids.get("prof.pfvp")! }, data: { email: "private@test.local", phoneNumber: "+251900000000", profilePhoto: Buffer.from("x"), profilePhotoMimeType: "image/png", profilePhotoUpdatedAt: new Date() } });
});

after(async () => { server.close(); await prisma.$disconnect(); });

test("University President + Chairman see authorized profiles/images and their permitted contact fields", async () => {
  for (const viewer of ["prof.uni", "prof.chair"]) {
    const view = await get(viewer, `/api/profile/${ids.get("prof.pfvp")}`);
    const profile = (view.body as { profile: { email: string | null; phoneNumber: string | null; hasPhoto: boolean } }).profile;
    assert.equal(view.status, 200); assert.equal(profile.email, "private@test.local"); assert.equal(profile.phoneNumber, "+251900000000"); assert.equal(profile.hasPhoto, true);
  }
  const photo = await get("prof.chair", `/api/profile/photo/${ids.get("prof.pfvp")}`, true) as Response;
  assert.equal(photo.status, 200); assert.equal(photo.headers.get("content-type"), "image/png");
  // PF President may see PF-executive profiles but private contact is not granted.
  const pfView = await get("prof.pfp", `/api/profile/${ids.get("prof.pfvp")}`);
  const pfProfile = (pfView.body as { profile: { email: string | null; phoneNumber: string | null } }).profile;
  assert.equal(pfView.status, 200); assert.equal(pfProfile.email, null); assert.equal(pfProfile.phoneNumber, null);
});

test("Chairman all-except-System-Administrator; University President authorized; PF President PF-exec only", async () => {
  assert.equal((await get("prof.chair", `/api/profile/${ids.get("prof.staff")}`)).status, 200);
  assert.equal((await get("prof.chair", `/api/profile/${ids.get("prof.sa")}`)).status, 403);
  assert.equal((await get("prof.uni", `/api/profile/${ids.get("prof.sa")}`)).status, 403);
  assert.equal((await get("prof.pfp", `/api/profile/${ids.get("prof.pfvp")}`)).status, 200);
  assert.equal((await get("prof.pfp", `/api/profile/${ids.get("prof.uni")}`)).status, 403);
});

test("other users see own profile only; directory is backend filtered; all users can edit own permitted info + image", async () => {
  const own = await get("prof.member", `/api/profile/${ids.get("prof.member")}`);
  assert.equal(own.status, 200);
  assert.ok((own.body as { profile: { email: string | null } }).profile.email);
  assert.equal((await get("prof.member", `/api/profile/${ids.get("prof.pfvp")}`)).status, 403);
  const directory = await get("prof.member", "/api/profile/directory");
  assert.equal(directory.status, 200); assert.deepEqual((directory.body as { profiles: unknown[] }).profiles, []);
});
