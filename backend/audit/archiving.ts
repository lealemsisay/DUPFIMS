import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { prisma } from "../prisma";

export const AUDIT_RETENTION_MONTHS = 12;
export const AUDIT_ARCHIVE_DIR = process.env.AUDIT_ARCHIVE_DIR ?? join(process.cwd(), "data", "audit-archives");

function resolveArchiveBaseDir() {
  return resolve(process.env.AUDIT_ARCHIVE_DIR ?? AUDIT_ARCHIVE_DIR);
}

function encryptionKey() {
  const secret = process.env.AUDIT_ARCHIVE_KEY;
  if (!secret || secret.length < 16) {
    throw new Error("AUDIT_ARCHIVE_KEY (16+ characters) is required for secure audit archiving.");
  }
  return createHash("sha256").update(secret).digest();
}
function safeJson(value: unknown): string { return JSON.stringify(value, null, 2); }
function encrypt(plaintext: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}
function retentionCutoff(months = AUDIT_RETENTION_MONTHS) {
  if (!Number.isInteger(months) || months < 1 || months > 120) {
    throw new Error("Retention months must be an integer between 1 and 120.");
  }
  const cutoff = new Date(); cutoff.setMonth(cutoff.getMonth() - months); return cutoff;
}

export async function archiveAuditLogsOlderThanMonths(months = AUDIT_RETENTION_MONTHS, actorId?: string) {
  const cutoff = retentionCutoff(months);
  const rows = await prisma.auditLog.findMany({ where: { createdAt: { lt: cutoff } }, orderBy: { createdAt: "asc" }, take: 5000 });
  if (rows.length === 0) return { archivedCount: 0, archivePath: null as string | null, sha256: null as string | null, cutoff: cutoff.toISOString(), deleted: false };

  const payload = safeJson({ version: 1, encrypted: true, exportedAt: new Date().toISOString(), retentionMonths: months, logs: rows });
  const bytes = encrypt(payload);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const baseDir = resolveArchiveBaseDir();
  await mkdir(baseDir, { recursive: true, mode: 0o700 });
  const fileName = `audit-${new Date().toISOString().replace(/[:.]/g, "-")}-${checksum.slice(0, 12)}.enc`;
  const archivePath = resolve(baseDir, fileName);
  if (!archivePath.startsWith(baseDir + sep)) {
    throw new Error("Resolved audit archive path escapes the configured archive directory.");
  }
  await writeFile(archivePath, bytes, { mode: 0o600, flag: "wx" });

  await prisma.auditLog.create({ data: { actorId: actorId ?? null, action: "AUDIT_LOGS_ARCHIVED", entityType: "AuditLog", detail: { count: rows.length, cutoff: cutoff.toISOString(), checksum, encrypted: true, algorithm: "aes-256-gcm", archivePath, deleted: false } } });
  return { archivedCount: rows.length, archivePath, sha256: checksum, cutoff: cutoff.toISOString(), deleted: false };
}

export function startAuditRetentionSweeper() {
  if (process.env.AUDIT_RETENTION_SWEEPER === "disabled") return null;
  const run = async () => { try { await archiveAuditLogsOlderThanMonths(); } catch { /* blocked unless secure key configured; never delete */ } };
  const timer = setInterval(run, 24 * 60 * 60 * 1000); timer.unref(); void run(); return timer;
}
