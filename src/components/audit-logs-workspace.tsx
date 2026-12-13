"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { ReadableErrorAlert } from "./readable-error-alert";
import { formatAuditEntry } from "@/lib/audit-formatter";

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

const categories = [
  { value: "ALL", label: "All categories" },
  { value: "ACCOUNTS", label: "Accounts" },
  { value: "ROLES", label: "Roles & Governance" },
  { value: "AUTH", label: "Authentication" },
  { value: "STUDENTS", label: "Peace Forum Members" },
  { value: "CASES", label: "Disciplinary Cases" },
  { value: "INFORMATION", label: "Information Flow" },
  { value: "MESSAGES", label: "Messaging" },
  { value: "SETTINGS", label: "Settings & Campuses" },
  { value: "EXPORTS", label: "Directory & Exports" },
  { value: "SENSITIVE", label: "Sensitive Actions" },
] as const;

type CategoryValue = (typeof categories)[number]["value"];

function humanize(value: string) {
  return value
    .replaceAll(/[_-]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());
}

function detailObject(detail: unknown): Record<string, unknown> {
  return typeof detail === "object" && detail !== null && !Array.isArray(detail)
    ? (detail as Record<string, unknown>)
    : {};
}

function affectedLabel(entry: AuditEntry): string {
  if (entry.targetUser) {
    return `${entry.targetUser.fullName} (@${entry.targetUser.username})`;
  }
  const d = detailObject(entry.detail);
  if (typeof d.fullName === "string" && d.fullName.trim()) return d.fullName.trim();
  if (typeof d.username === "string" && d.username.trim()) return `@${d.username.trim()}`;
  if (typeof d.affectedUsername === "string" && d.affectedUsername.trim()) {
    return `@${d.affectedUsername.trim()}`;
  }
  if (typeof d.title === "string" && d.title.trim()) return d.title.trim();
  if (typeof d.name === "string" && d.name.trim()) return d.name.trim();
  if (typeof d.entityName === "string" && d.entityName.trim()) return d.entityName.trim();
  return humanize(entry.entityType) || "System record";
}

function outcomeFor(entry: AuditEntry): { label: string; failed: boolean } {
  const d = detailObject(entry.detail);
  const action = entry.action.toUpperCase();
  if (d.outcome === "failed" || d.success === false || d.failed === true || d.denied === true) {
    return { label: "Failed", failed: true };
  }
  if (d.outcome === "successful" || d.success === true) {
    return { label: "Successful", failed: false };
  }
  if (/FAILED|DENIED|FORBIDDEN|REJECTED|CONFLICT|INVALID/.test(action)) {
    return { label: "Denied / rejected", failed: true };
  }
  return { label: "Recorded", failed: false };
}

export function AuditLogsWorkspace() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [category, setCategory] = useState<CategoryValue>("ALL");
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
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const response = await fetch(`/api/audit-logs?${params}`, {
        cache: "no-store",
        credentials: "include",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to load audit logs.");
      setEntries(result.logs ?? []);
      setRetentionMonths(result.retentionMonths ?? 12);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load audit logs.");
    } finally {
      setLoading(false);
    }
  }, [action, category, entityType, from, search, to]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <section className="module-page audit-logs-page" aria-labelledby="audit-logs-title">
      <div className="dashboard-welcome">
        <div>
          <h1 id="audit-logs-title">Audit Logs</h1>
          <p>
            Immutable institutional activity log · {retentionMonths}-month minimum retention · human-readable governance summaries
          </p>
        </div>
        <button
          type="button"
          className="user-icon-button"
          aria-label="Refresh audit logs"
          onClick={() => void load()}
        >
          <RefreshCw size={16} />
        </button>
      </div>

      <div className="user-filters audit-log-filters" role="search">
        <label>
          <span>Search</span>
          <div className="user-search">
            <Search size={14} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Actor, action, record"
            />
          </div>
        </label>
        <label>
          <span>Category</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as CategoryValue)}
          >
            {categories.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Event type</span>
          <input
            value={action}
            onChange={(e) => setAction(e.target.value)}
            placeholder="e.g. Role changed, Login"
          />
        </label>
        <label>
          <span>Record type</span>
          <input
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
            placeholder="User, Campus, Case…"
          />
        </label>
        <label>
          <span>From</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span>To</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      {error ? <ReadableErrorAlert message={error} /> : null}
      {loading ? <p className="messaging-empty">Loading audit logs…</p> : null}
      {!loading && entries.length === 0 ? (
        <p className="messaging-empty">No permitted audit records match.</p>
      ) : null}

      {entries.length ? (
        <div className="user-table-wrap audit-log-table-wrap">
          <table className="user-table audit-log-table">
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Category</th>
                <th>Actor</th>
                <th>Event</th>
                <th>Affected Record</th>
                <th>Outcome</th>
                <th>Readable Details</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const outcome = outcomeFor(entry);
                const formatted = formatAuditEntry(entry.action, entry.detail, entry.entityType);
                return (
                  <tr key={entry.id}>
                    <td>{new Date(entry.createdAt).toLocaleString()}</td>
                    <td>
                      <span className="audit-category-badge">{formatted.category}</span>
                      <span className="user-table-secondary">{humanize(entry.scope)}</span>
                    </td>
                    <td>
                      {entry.actor
                        ? `${entry.actor.fullName} (@${entry.actor.username})`
                        : "System"}
                    </td>
                    <td>
                      <strong>{formatted.actionLabel}</strong>
                    </td>
                    <td>
                      {affectedLabel(entry)}
                      <span className="user-table-secondary">
                        {humanize(entry.entityType)}
                      </span>
                    </td>
                    <td>
                      <span
                        className={
                          outcome.failed
                            ? "user-status user-status-suspended"
                            : "user-status user-status-active"
                        }
                      >
                        {outcome.label}
                      </span>
                    </td>
                    <td className="audit-log-detail">
                      <p className="audit-readable-description">{formatted.summary}</p>
                      {formatted.changes.length > 0 ? (
                        <ul className="audit-detail-list">
                          {formatted.changes.map((change, idx) => (
                            <li key={`${entry.id}-c-${idx}`}>
                              <span className="audit-detail-key">{change.label}:</span>{" "}
                              {change.value}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
