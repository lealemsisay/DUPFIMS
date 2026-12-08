"use client";

import {
  BarChart3,
  Building2,
  ClipboardList,
  Download,
  FileSpreadsheet,
  FileText,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  UsersRound,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";

type CampusOption = { id: string; name: string; code: string };

type StatusBreakdown = { status: string; count: number };

type Analytics = {
  generatedAt: string;
  range: { from: string; to: string };
  campus: CampusOption | null;
  campuses: CampusOption[];
  permissions: {
    students: boolean;
    cases: boolean;
    publicReports: boolean;
    information: boolean;
    users: boolean;
    messages: boolean;
    audit: boolean;
  };
  cards: {
    students: { total: number; newInRange: number } | null;
    cases: {
      total: number;
      newInRange: number;
      open: number;
      resolved: number;
    } | null;
    publicReports: { total: number; newInRange: number; byStatus: StatusBreakdown[] };
    information: { total: number; pending: number } | null;
    users: {
      total: number;
      active: number;
      suspended: number;
      byRole: Array<{ role: string; count: number }>;
    } | null;
    messages: {
      conversations: number;
      messages: number;
      pendingApprovals: number;
    } | null;
  };
  caseStatusBreakdown: StatusBreakdown[];
  reportStatusBreakdown: StatusBreakdown[];
  monthlyCases: Array<{ month: string; count: number }>;
  monthlyReports: Array<{ month: string; count: number }>;
  campusBreakdown: Array<{
    id: string;
    name: string;
    code: string;
    students: number | null;
    cases: number | null;
    reports: number;
  }>;
  recentCases: Array<{
    id: string;
    caseNumber: string;
    status: string;
    caseType: string;
    studentName: string;
    studentId: string;
    campus: string;
    incidentDate: string;
    createdAt: string;
  }>;
  recentReports: Array<{
    id: string;
    referenceNumber: string;
    fullName: string;
    studentId: string;
    status: string;
    campusId: string | null;
    createdAt: string;
  }>;
  recentAudit: Array<{
    id: string;
    action: string;
    entityType: string;
    actor: string;
    createdAt: string;
  }>;
};

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function defaultRange() {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 29);
  return { from: isoDate(from), to: isoDate(to) };
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function prettyStatus(status: string) {
  return status
    .toLowerCase()
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function base64ToBlob(contentBase64: string, contentType: string) {
  const binary = window.atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Blob([bytes], { type: contentType });
}

function download(contentBase64: string, fileName: string, contentType: string) {
  const url = URL.createObjectURL(base64ToBlob(contentBase64, contentType));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function BarChart({
  title,
  series,
}: {
  title: string;
  series: Array<{ month: string; count: number }>;
}) {
  const max = Math.max(1, ...series.map((item) => item.count));
  if (series.length === 0) {
    return (
      <div className="reports-chart">
        <h3>{title}</h3>
        <p className="reports-empty">No activity in this period.</p>
      </div>
    );
  }
  return (
    <div className="reports-chart">
      <h3>{title}</h3>
      <div className="reports-bars" role="img" aria-label={title}>
        {series.map((item) => (
          <div className="reports-bar-column" key={item.month}>
            <span className="reports-bar-value">{item.count}</span>
            <div
              className="reports-bar"
              style={{ height: `${Math.max(3, (item.count / max) * 110)}px` }}
              title={`${item.month}: ${item.count}`}
            />
            <span className="reports-bar-label">
              {new Date(`${item.month}-01T00:00:00Z`).toLocaleDateString("en-US", {
                month: "short",
              })}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatusTable({ title, rows }: { title: string; rows: StatusBreakdown[] }) {
  return (
    <div className="reports-status-table">
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="reports-empty">No records in this period.</p>
      ) : (
        <table className="user-table">
          <thead>
            <tr>
              <th>Status</th>
              <th>Count</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.status}>
                <td>{prettyStatus(row.status)}</td>
                <td>{row.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function ReportsWorkspace() {
  const initial = defaultRange();
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [campusId, setCampusId] = useState("");
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [exporting, setExporting] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const params = new URLSearchParams();
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (campusId) params.set("campusId", campusId);
      const response = await fetch(`/api/reports/analytics?${params.toString()}`, {
        cache: "no-store",
      });
      const result = (await response.json()) as Analytics & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Unable to load reports.");
      setData(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load reports.");
    } finally {
      setLoading(false);
    }
  }, [from, to, campusId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void load();
  }

  function resetFilters() {
    const range = defaultRange();
    setFrom(range.from);
    setTo(range.to);
    setCampusId("");
  }

  async function exportReport(format: "pdf" | "csv" | "xlsx") {
    setExporting(format);
    setError(undefined);
    try {
      const params = new URLSearchParams({ format });
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      if (campusId) params.set("campusId", campusId);
      const response = await fetch(`/api/reports/analytics/export?${params.toString()}`, {
        cache: "no-store",
      });
      const result = (await response.json()) as {
        error?: string;
        fileName?: string;
        contentType?: string;
        contentBase64?: string;
      };
      if (!response.ok || !result.contentBase64 || !result.fileName) {
        throw new Error(result.error ?? "Unable to export the report.");
      }
      download(
        result.contentBase64,
        result.fileName,
        result.contentType ?? "application/octet-stream",
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to export the report.");
    } finally {
      setExporting(undefined);
    }
  }

  return (
    <div className="reports-workspace">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1>Reports and Analytics</h1>
          <p>Live figures from the university database for the selected period and campus.</p>
        </div>
        <div className="user-management-heading-actions">
          <button
            type="button"
            className="user-secondary-button"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            type="button"
            className="user-secondary-button"
            onClick={() => void exportReport("csv")}
            disabled={Boolean(exporting) || !data}
          >
            <Download size={14} /> {exporting === "csv" ? "Exporting…" : "CSV"}
          </button>
          <button
            type="button"
            className="user-secondary-button"
            onClick={() => void exportReport("xlsx")}
            disabled={Boolean(exporting) || !data}
          >
            <FileSpreadsheet size={14} /> {exporting === "xlsx" ? "Exporting…" : "Excel"}
          </button>
          <button
            type="button"
            className="user-primary-button"
            onClick={() => void exportReport("pdf")}
            disabled={Boolean(exporting) || !data}
          >
            <FileText size={14} /> {exporting === "pdf" ? "Exporting…" : "PDF"}
          </button>
        </div>
      </div>

      {error ? <p className="user-alert is-error">{error}</p> : null}

      <form className="reports-filters" onSubmit={applyFilters}>
        <label>
          From
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <label>
          Campus
          <select value={campusId} onChange={(event) => setCampusId(event.target.value)}>
            <option value="">All accessible campuses</option>
            {(data?.campuses ?? []).map((campus) => (
              <option key={campus.id} value={campus.id}>
                {campus.name} ({campus.code})
              </option>
            ))}
          </select>
        </label>
        <div className="reports-filter-actions">
          <button type="submit" className="user-primary-button" disabled={loading}>
            <BarChart3 size={14} /> {loading ? "Loading…" : "Apply filters"}
          </button>
          <button type="button" className="user-secondary-button" onClick={resetFilters}>
            Reset
          </button>
        </div>
      </form>

      {loading && !data ? (
        <p className="user-table-message">Loading reports…</p>
      ) : data ? (
        <>
          <p className="reports-range-note">
            Showing {formatDate(data.range.from)} – {formatDate(data.range.to)} ·{" "}
            {data.campus ? data.campus.name : "All accessible campuses"} ·{" "}
            {data.permissions.cases ? "Case data included" : "Case data restricted"}
          </p>

          <div className="reports-cards">
            {data.cards.students ? (
              <article className="reports-card">
                <UsersRound size={18} aria-hidden="true" />
                <span className="reports-card-label">Students</span>
                <strong>{data.cards.students.total}</strong>
                <span className="reports-card-note">
                  {data.cards.students.newInRange} registered in range
                </span>
              </article>
            ) : (
              <article className="reports-card is-restricted">
                <UsersRound size={18} aria-hidden="true" />
                <span className="reports-card-label">Students</span>
                <strong>Restricted</strong>
                <span className="reports-card-note">Student permission required</span>
              </article>
            )}
            {data.cards.cases ? (
              <article className="reports-card">
                <ShieldAlert size={18} aria-hidden="true" />
                <span className="reports-card-label">Disciplinary cases</span>
                <strong>{data.cards.cases.total}</strong>
                <span className="reports-card-note">
                  {data.cards.cases.open} open · {data.cards.cases.resolved} resolved
                </span>
              </article>
            ) : (
              <article className="reports-card is-restricted">
                <ShieldAlert size={18} aria-hidden="true" />
                <span className="reports-card-label">Disciplinary cases</span>
                <strong>Restricted</strong>
                <span className="reports-card-note">Case permission required</span>
              </article>
            )}
            <article className="reports-card">
              <ClipboardList size={18} aria-hidden="true" />
              <span className="reports-card-label">Public reports</span>
              <strong>{data.cards.publicReports.total}</strong>
              <span className="reports-card-note">
                {data.cards.publicReports.newInRange} received in range
              </span>
            </article>
            {data.cards.information ? (
              <article className="reports-card">
                <FileText size={18} aria-hidden="true" />
                <span className="reports-card-label">Information submissions</span>
                <strong>{data.cards.information.total}</strong>
                <span className="reports-card-note">
                  {data.cards.information.pending} pending review
                </span>
              </article>
            ) : null}
            {data.cards.users ? (
              <article className="reports-card">
                <UsersRound size={18} aria-hidden="true" />
                <span className="reports-card-label">User accounts</span>
                <strong>{data.cards.users.total}</strong>
                <span className="reports-card-note">
                  {data.cards.users.active} active · {data.cards.users.suspended} suspended
                </span>
              </article>
            ) : null}
            {data.cards.messages ? (
              <article className="reports-card">
                <MessageSquare size={18} aria-hidden="true" />
                <span className="reports-card-label">Communication</span>
                <strong>{data.cards.messages.conversations}</strong>
                <span className="reports-card-note">
                  {data.cards.messages.messages} messages ·{" "}
                  {data.cards.messages.pendingApprovals} awaiting approval
                </span>
              </article>
            ) : null}
          </div>

          <div className="reports-grid">
            <BarChart title="Cases registered by month" series={data.monthlyCases} />
            <BarChart title="Public reports by month" series={data.monthlyReports} />
          </div>

          <div className="reports-grid">
            <StatusTable title="Case status" rows={data.caseStatusBreakdown} />
            <StatusTable title="Public report status" rows={data.reportStatusBreakdown} />
            <div className="reports-status-table">
              <h3>Users by role</h3>
              {data.cards.users ? (
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>Role</th>
                      <th>Accounts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.cards.users.byRole.map((row) => (
                      <tr key={row.role}>
                        <td>{row.role}</td>
                        <td>{row.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="reports-empty">User statistics are restricted.</p>
              )}
            </div>
          </div>

          <section className="reports-section" aria-label="Campus breakdown">
            <h3>
              <Building2 size={16} /> Campus breakdown
            </h3>
            <div className="user-table-wrap">
              <table className="user-table">
                <thead>
                  <tr>
                    <th>Campus</th>
                    <th>Students</th>
                    <th>Cases</th>
                    <th>Public reports</th>
                  </tr>
                </thead>
                <tbody>
                  {data.campusBreakdown.map((campus) => (
                    <tr key={campus.id}>
                      <td>
                        <strong>{campus.name}</strong>{" "}
                        <span className="user-table-secondary">{campus.code}</span>
                      </td>
                      <td>{campus.students ?? "Restricted"}</td>
                      <td>{campus.cases ?? "Restricted"}</td>
                      <td>{campus.reports}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {data.recentCases.length > 0 ? (
            <section className="reports-section" aria-label="Recent disciplinary cases">
              <h3>
                <ShieldAlert size={16} /> Recent disciplinary cases
              </h3>
              <div className="user-table-wrap">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>Case ID</th>
                      <th>Student</th>
                      <th>Type</th>
                      <th>Campus</th>
                      <th>Status</th>
                      <th>Registered</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentCases.map((record) => (
                      <tr key={record.id}>
                        <td>{record.caseNumber}</td>
                        <td>
                          <strong>{record.studentName}</strong>{" "}
                          <span className="user-table-secondary">{record.studentId}</span>
                        </td>
                        <td>{record.caseType}</td>
                        <td>{record.campus}</td>
                        <td>{prettyStatus(record.status)}</td>
                        <td>{formatDate(record.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className="reports-section" aria-label="Recent public reports">
            <h3>
              <ClipboardList size={16} /> Recent public reports
            </h3>
            {data.recentReports.length === 0 ? (
              <p className="reports-empty">No public reports have been submitted yet.</p>
            ) : (
              <div className="user-table-wrap">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>Reference</th>
                      <th>Reported by</th>
                      <th>Student ID</th>
                      <th>Status</th>
                      <th>Received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentReports.map((report) => (
                      <tr key={report.id}>
                        <td>{report.referenceNumber}</td>
                        <td>{report.fullName}</td>
                        <td>{report.studentId}</td>
                        <td>{prettyStatus(report.status)}</td>
                        <td>{formatDate(report.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {data.recentAudit.length > 0 ? (
            <section className="reports-section" aria-label="Recent audit activity">
              <h3>
                <FileText size={16} /> Recent audit activity
              </h3>
              <div className="user-table-wrap">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th>Action</th>
                      <th>Entity</th>
                      <th>Actor</th>
                      <th>When</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentAudit.map((entry) => (
                      <tr key={entry.id}>
                        <td>{entry.action}</td>
                        <td>{entry.entityType}</td>
                        <td>{entry.actor}</td>
                        <td>{formatDateTime(entry.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
