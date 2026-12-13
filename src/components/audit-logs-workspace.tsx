"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import { formatAuditEvent } from "@/lib/audit-formatter";
import { ReadableErrorAlert } from "./readable-error-alert";

type AuditEntry = {
  id: string;
  actorId: string | null;
  actor: { id: string; username: string; fullName: string } | null;
  action: string;
  entityType: string;
  entityId: string | null;
  detail: unknown;
  createdAt: string;
  scope: string;
};

const categories = ["ALL", "ACCOUNTS", "ROLES", "AUTH", "STUDENTS", "CASES", "INFORMATION", "MESSAGES", "SETTINGS", "EXPORTS", "SENSITIVE"] as const;

export function AuditLogsWorkspace() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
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
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const response = await fetch(`/api/audit-logs?${params}`, { cache: "no-store", credentials: "include" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to load audit logs.");
      setEntries(result.logs ?? []);
      setRetentionMonths(result.retentionMonths ?? 12);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load audit logs."); }
    finally { setLoading(false); }
  }, [action, category, entityType, from, search, to]);

  useEffect(() => {
    // `load` only updates state after its first await; external filter changes
    // trigger refetch, not a synchronous render cascade.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <section className="module-page audit-logs-page" aria-labelledby="audit-logs-title">
      <div className="dashboard-welcome">
        <div>
          <h1 id="audit-logs-title">Audit Logs</h1>
          <p>Immutable system activity · {retentionMonths}-month minimum retention · no automatic deletion</p>
        </div>
        <button type="button" className="user-icon-button" aria-label="Refresh audit logs" onClick={() => void load()}>
          <RefreshCw size={16} />
        </button>
      </div>

      {error ? <ReadableErrorAlert message={error} /> : null}

      <div className="user-list-card">
        <div className="user-filters audit-log-filters" role="search">
          <label>
            <span>Search</span>
            <div className="user-search">
              <Search size={14} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Actor, event, entity" />
            </div>
          </label>
          <label>
            <span>Category</span>
            <select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
              {categories.map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Action</span>
            <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. Role changed" />
          </label>
          <label>
            <span>Entity type</span>
            <input value={entityType} onChange={(e) => setEntityType(e.target.value)} placeholder="User, Student…" />
          </label>
          <label><span>From</span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label><span>To</span><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>

        {loading ? (
          <p className="messaging-empty">Loading audit logs…</p>
        ) : entries.length === 0 ? (
          <p className="messaging-empty">No permitted audit records match.</p>
        ) : (
          <div className="user-table-wrap audit-log-table-wrap">
            <table className="user-table audit-log-table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Actor</th>
                  <th>Category &amp; Event</th>
                  <th>Target</th>
                  <th>Scope</th>
                  <th>Readable Details</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const formatted = formatAuditEvent({
                    action: entry.action,
                    entityType: entry.entityType,
                    detail: entry.detail,
                    actorName: entry.actor?.fullName,
                  });
                  return (
                    <tr key={entry.id}>
                      <td>{new Date(entry.createdAt).toLocaleString()}</td>
                      <td>
                        {entry.actor ? (
                          <>
                            <strong>{entry.actor.fullName}</strong>
                            <span className="user-table-secondary">@{entry.actor.username}</span>
                          </>
                        ) : (
                          "System / Automated"
                        )}
                      </td>
                      <td>
                        <span className="audit-category-badge">{formatted.category}</span>
                        <span className="user-table-secondary" style={{ color: "#20372c", fontWeight: 600 }}>
                          {formatted.title}
                        </span>
                      </td>
                      <td>
                        <strong>{entry.entityType}</strong>
                        {entry.entityId ? <span className="user-table-secondary">Ref: {entry.entityId}</span> : null}
                      </td>
                      <td>{entry.scope}</td>
                      <td>
                        <div className="audit-detail-formatted">
                          <p className="audit-detail-summary">{formatted.summary}</p>
                          {formatted.changes.length > 0 ? (
                            <div className="audit-changes-list">
                              {formatted.changes.map((change, index) => (
                                <span key={`${change.field}-${index}`} className="audit-change-pill">
                                  <strong>{change.field}:</strong>{" "}
                                  {change.from !== undefined && change.to !== undefined
                                    ? `${change.from} → ${change.to}`
                                    : change.to ?? change.from ?? "Updated"}
                                </span>
                              ))}
                            </div>
                          ) : null}
                          {formatted.attributes.length > 0 ? (
                            <div className="audit-attr-list">
                              {formatted.attributes.map((attr) => (
                                <span key={attr.label}>
                                  <strong>{attr.label}:</strong> {attr.value}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
