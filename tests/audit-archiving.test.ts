import "./setup-env";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";

let adminId: string;
let archiveDir: string;

before(async () => { await resetTestDatabase(); adminId=(await createFixtureUser({fullName:"Archive Admin",username:"archive.admin",roleName:"System Administrator",password:"Temp1234"})).id; archiveDir=await mkdtemp(join(tmpdir(),"dupfims-audit-")); process.env.AUDIT_ARCHIVE_KEY="test-audit-archive-key"; process.env.AUDIT_ARCHIVE_DIR=archiveDir; });
after(async()=>{await prisma.$disconnect();});

test("secure retention archive writes encrypted checksummed output and never deletes immutable logs",async()=>{
 const { archiveAuditLogsOlderThanMonths } = await import("../backend/audit/archiving");
 const id="old-audit-log"; await prisma.auditLog.create({data:{id,actorId:adminId,action:"OLD_SENSITIVE_RECORD",entityType:"User",entityId:adminId,createdAt:new Date(Date.now()-366*24*60*60*1000),detail:{secret:"not-plaintext"}}});
 const result=await archiveAuditLogsOlderThanMonths(12,adminId); assert.ok(result.archivedCount >= 1); assert.ok(result.archivePath); assert.ok(result.sha256); assert.equal(result.deleted,false);
 const bytes=await readFile(result.archivePath); assert.ok(bytes.length > 32); assert.equal(bytes.includes(Buffer.from("not-plaintext")),false); assert.equal(bytes.includes(Buffer.from("OLD_SENSITIVE_RECORD")),false);
 assert.ok(await prisma.auditLog.findUnique({where:{id}})); assert.ok(await prisma.auditLog.findFirst({where:{action:"AUDIT_LOGS_ARCHIVED"}}));
});
