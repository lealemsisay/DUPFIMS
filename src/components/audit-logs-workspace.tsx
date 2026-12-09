"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { ReadableErrorAlert } from "./readable-error-alert";

type AuditEntry = {
  id: string;
  actorId: string | null;
  actor: { id: string; username: string; fullName: string } | null;
  action: string;
  entityType: string;
  entityId: string | null;
  targetUserId?: string | null;
  targetUser?: { id: string; username: string; fullName: string } | null;
  detail: unknown;
  createdAt: string;
  scope: string;
  category?: string;
};

const categories = ["ALL", "ACCOUNTS", "ROLES", "AUTH", "STUDENTS", "CASES", "INFORMATION", "MESSAGES", "SETTINGS", "EXPORTS", "SENSITIVE"] as const;

function humanize(value: string) {
  return value.replaceAll(/[_-]+/g, " ").replaceAll(/\s+/g, " ").trim().toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}
function detailObject(detail: unknown): Record<string, unknown> { return typeof detail === "object" && detail !== null ? detail as Record<string, unknown> : {}; }
function readableValue(value: unknown, depth = 0): string {
  if (value === null || value === undefined || value === "") return "Not set";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number" || typeof value === "string") return String(value);
  if (Array.isArray(value)) return value.length ? value.slice(0, 12).map((item) => readableValue(item, depth + 1)).join(", ") : "None";
  if (typeof value === "object") {
    if (depth > 2) return "Recorded details";
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 16);
    return entries.length ? entries.map(([key, val]) => `${humanize(key)}: ${readableValue(val, depth + 1)}`).join("; ") : "Recorded details";
  }
  return "Recorded value";
}
function auditReason(detail: unknown): string | undefined {
  const d = detailObject(detail);
  for (const key of ["reason", "note", "message", "description"]) if (typeof d[key] === "string" && d[key].trim()) return d[key].trim();
  return undefined;
}
function affectedLabel(entry: AuditEntry): string {
  if (entry.targetUser) return `${entry.targetUser.fullName} (@${entry.targetUser.username})`;
  const d = detailObject(entry.detail);
  if (typeof d.fullName === "string") return d.fullName;
  if (typeof d.username === "string") return `@${d.username}`;
  if (typeof d.affectedUsername === "string") return `@${d.affectedUsername}`;
  if (typeof d.userId === "string") return `User ID ${d.userId}`;
  if (typeof d.entityName === "string") return d.entityName;
  if (entry.entityType === "User" && entry.entityId) return `User ID ${entry.entityId}`;
  if (entry.entityId) return `${humanize(entry.entityType)} ${entry.entityId}`;
  return humanize(entry.entityType) || "System";
}
function outcomeFor(entry: AuditEntry): { label: string; failed: boolean } {
  const d = detailObject(entry.detail);
  const action = entry.action.toUpperCase();
  if (d.outcome === "failed" || d.success === false || d.failed === true || d.denied === true) return { label: "Failed", failed: true };
  if (d.outcome === "successful" || d.success === true) return { label: "Successful", failed: false };
  if (/FAILED|DENIED|FORBIDDEN|REJECTED|CONFLICT|INVALID/.test(action)) return { label: "Failed / denied", failed: true };
  return { label: "Successful", failed: false };
}
function auditDescription(entry: AuditEntry): string {
  const action = humanize(entry.action);
  const target = affectedLabel(entry);
  const d = detailObject(entry.detail);
  const reason = auditReason(entry.detail);
  const changes: string[] = [];
  if ("previousRole" in d || "newRole" in d) changes.push(`role changed from ${readableValue(d.previousRole)} to ${readableValue(d.newRole ?? d.role)}`);
  if ("previousRoles" in d) changes.push(`previous roles: ${readableValue(d.previousRoles)}`);
  if ("previousStatus" in d || "newStatus" in d) changes.push(`status changed from ${readableValue(d.previousStatus)} to ${readableValue(d.newStatus ?? d.status)}`);
  if ("before" in d || "after" in d) changes.push(`before: ${readableValue(d.before)}; after: ${readableValue(d.after)}`);
  if ("fields" in d) changes.push(`fields changed: ${readableValue(d.fields)}`);
  if ("campus" in d) changes.push(`campus: ${readableValue(d.campus)}`);
  if ("positionId" in d || "positionTitle" in d) changes.push(`position: ${readableValue(d.positionTitle ?? d.positionId)}`);
  const base = `${action}${target ? ` — ${target}` : ""}.`;
  return [base, changes.length ? `${changes.join("; ")}.` : "", reason ? `Reason: ${reason}` : ""].filter(Boolean).join(" ");
}
function readableDetails(detail: unknown): string {
  const d = detailObject(detail);
  if (Object.keys(d).length === 0) return detail === null || detail === undefined ? "" : readableValue(detail);
  return readableValue(d);
}
export function AuditLogsWorkspace() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [actorId, setActorId] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [category, setCategory] = useState<(typeof categories)[number]>("ALL");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retentionMonths, setRetentionMonths] = useState(12);

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ category });
      if (search.trim()) params.set("search", search.trim());
      if (action.trim()) params.set("action", action.trim());
      if (entityType.trim()) params.set("entityType", entityType.trim());
      if (actorId.trim()) params.set("actorId", actorId.trim());
      if (targetUserId.trim()) params.set("targetUserId", targetUserId.trim());
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const response = await fetch(`/api/audit-logs?${params}`, { cache: "no-store", credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to load audit logs.");
      setEntries(result.logs ?? []);
      setRetentionMonths(result.retentionMonths ?? 12);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load audit logs."); }
    finally { setLoading(false); }
  }, [action, actorId, category, entityType, from, search, targetUserId, to]);

  useEffect(() => {
    // `load` only updates state after its first await; external filter changes
    // trigger refetch, not a synchronous render cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <section className="module-page audit-logs-page" aria-labelledby="audit-logs-title">
      <div className="dashboard-welcome"><div><h1 id="audit-logs-title">Audit Logs</h1><p>Immutable system activity · {retentionMonths}-month minimum retention · no automatic deletion</p></div>
        <button type="button" className="user-icon-button" aria-label="Refresh audit logs" onClick={() => void load()}><RefreshCw size={16} /></button></div>

      <div className="user-filters audit-log-filters" role="search">
        <label><span>Search</span><div className="user-search"><Search size={14} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Actor, action, entity, ID" /></div></label>
        <label><span>Category</span><select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>{categories.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label><span>Action</span><input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. LOGIN" /></label>
        <label><span>Actor</span><input value={actorId} onChange={(e) => setActorId(e.target.value)} placeholder="Actor user ID" /></label>
        <label><span>Affected user</span><input value={targetUserId} onChange={(e) => setTargetUserId(e.target.value)} placeholder="Affected user ID" /></label>
        <label><span>Entity type</span><input value={entityType} onChange={(e) => setEntityType(e.target.value)} placeholder="User, Student…" /></label>
        <label><span>From</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label><span>To</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>

      {error ? <ReadableErrorAlert message={error} /> : null}
      {loading ? <p className="messaging-empty">Loading audit logs…</p> : null}
      {!loading && entries.length === 0 ? <p className="messaging-empty">No permitted audit records match.</p> : null}

      {entries.length ? (
        <div className="user-table-wrap audit-log-table-wrap">
          <table className="user-table audit-log-table"><thead><tr><th>Timestamp</th><th>Category / scope</th><th>Actor</th><th>Action / readable description</th><th>Affected user or record</th><th>Outcome</th><th>Details</th></tr></thead>
            <tbody>{entries.map((entry) => {
              const outcome = outcomeFor(entry);
              return <tr key={entry.id}>
                <td>{new Date(entry.createdAt).toLocaleString()}</td>
                <td>{humanize(entry.scope)}<span className="user-table-secondary">{humanize(entry.category ?? "OTHER")}</span></td>
                <td>{entry.actor ? `${entry.actor.fullName} (@${entry.actor.username})` : "System / unknown"}</td>
                <td><strong>{humanize(entry.action)}</strong><p className="audit-readable-description">{auditDescription(entry)}</p>{auditReason(entry.detail) ? <span className="user-table-secondary">Reason: {auditReason(entry.detail)}</span> : null}</td>
                <td>{affectedLabel(entry)}<span className="user-table-secondary">{humanize(entry.entityType)}</span></td>
                <td><span className={outcome.failed ? "user-status user-status-suspended" : "user-status user-status-active"}>{outcome.label}</span></td>
                <td className="audit-log-detail">{readableDetails(entry.detail) || "—"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
