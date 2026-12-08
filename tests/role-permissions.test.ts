import "./setup-env";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../backend/server";
import { prisma } from "../backend/prisma";
import { resetTestDatabase } from "./helpers/test-db";
import { createFixtureUser } from "./helpers/fixtures";

let server: Server; let baseUrl: string; let chairmanCookie: string; let pfCookie: string; let roleId: string; let permissionId: string; let existingPermissionId: string;

async function login(username:string){const r=await fetch(`${baseUrl}/api/auth/login`,{method:"POST",headers:{origin:"http://localhost:3000","content-type":"application/json"},body:JSON.stringify({username,password:"Temp1234"})});assert.equal(r.status,200);return r.headers.getSetCookie().map(x=>x.split(";")[0]).find(x=>x.startsWith("dupfims_session="))!;}

before(async()=>{
 await resetTestDatabase(); const listening=app.listen(0,"127.0.0.1");await new Promise<void>(r=>listening.once("listening",r));server=listening;baseUrl=`http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
 const chairman=await createFixtureUser({fullName:"Chairman",username:"perms.chairman",roleName:"President's Office Chairman",password:"Temp1234"});const pf=await createFixtureUser({fullName:"PF",username:"perms.pf",roleName:"Peace Values Education",password:"Temp1234"});chairmanCookie=await login(chairman.username);pfCookie=await login(pf.username);
 const role=await prisma.role.create({data:{name:"Permission Test Role",description:"test",isGlobal:false}});roleId=role.id;
 const permission=await prisma.permission.create({data:{key:"test:permission",description:"test"}});permissionId=permission.id;const existing=await prisma.permission.findFirstOrThrow({where:{key:"dashboard:read"}});existingPermissionId=existing.id;await prisma.rolePermission.create({data:{roleId,permissionId:existingPermissionId}});
});
after(async()=>{server.close();await prisma.$disconnect();});

test("only Chairman/SA change permissions; additive + explicit removal + immutable audit",async()=>{
 const denied=await fetch(`${baseUrl}/api/roles/${roleId}/permissions`,{method:"PATCH",headers:{origin:"http://localhost:3000","content-type":"application/json",cookie:pfCookie},body:JSON.stringify({addPermissionIds:[permissionId],reason:"unauthorized"})});assert.equal(denied.status,403);
 const applied=await fetch(`${baseUrl}/api/roles/${roleId}/permissions`,{method:"PATCH",headers:{origin:"http://localhost:3000","content-type":"application/json",cookie:chairmanCookie},body:JSON.stringify({addPermissionIds:[permissionId],removePermissionIds:[existingPermissionId],reason:"Adjust access"})});assert.equal(applied.status,200);
 const assigned=await prisma.rolePermission.findMany({where:{roleId},select:{permissionId:true}});assert.deepEqual(assigned.map(x=>x.permissionId),[permissionId]);
 const audit=await prisma.auditLog.findFirstOrThrow({where:{action:"ROLE_PERMISSIONS_CHANGED",entityId:roleId},orderBy:{createdAt:"desc"}});const detail=audit.detail as Record<string,unknown>;assert.deepEqual(detail.addedPermissionIds,[permissionId]);assert.deepEqual(detail.removedPermissionIds,[existingPermissionId]);assert.equal(detail.reason,"Adjust access");assert.ok(detail.previousPermissionIds);assert.ok(detail.newPermissionIds);
});
