"use client";

import Link from "next/link";
import { Download, Inbox } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { CaseExportDialog, type CaseExportScope } from "./case-export-controls";
import { ReadableErrorAlert } from "./readable-error-alert";
import { apiError } from "@/lib/readable-errors";

type ForwardedCase = {
  forwardId: string;
  note: string | null;
  readAt: string | null;
  forwardedAt: string;
  forwardedBy: { id: string; fullName: string; username: string };
  case: {
    id: string;
    caseNumber: string;
    status: string;
    caseType: string;
    incidentDate: string;
    campus: { id: string; name: string; code: string } | null;
    student: { fullName: string; studentId: string };
  };
};

const statusLabels: Record<string, string> = {
  REGISTERED: "Registered",
  UNDER_REVIEW: "Under Review",
  INVESTIGATION_IN_PROGRESS: "Investigation in Progress",
  PENDING_ACTION: "Pending Action",
  REFERRED: "Referred",
  RESOLVED: "Resolved",
  REOPENED: "Reopened",
  ARCHIVED: "Archived",
};

export function ForwardedCases() {
  const [forwards, setForwards] = useState<ForwardedCase[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [exportOpen, setExportOpen] = useState(false);
  const [exportInitialScope, setExportInitialScope] = useState<CaseExportScope>("all");
  const [exportInitialCaseId, setExportInitialCaseId] = useState<string | undefined>(undefined);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/cases/forwarded", { cache: "no-store", credentials: "include" });
      const result = (await response.json().catch(() => null)) as
        | { forwards?: ForwardedCase[]; error?: string }
        | null;
      if (!response.ok) throw apiError(response.status, result, result?.error ?? `Request failed (${response.status}).`);
      setForwards(result?.forwards ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load forwarded cases.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function openExport(scope: CaseExportScope, caseId?: string) {
    setExportInitialScope(scope);
    setExportInitialCaseId(caseId);
    setExportOpen(true);
  }

  return (
    <section className="user-management" aria-labelledby="forwarded-cases-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="forwarded-cases-title">Forwarded Cases</h1>
          <p>Disciplinary cases the Peace Forum President shared with you. Opening a case marks it viewed.</p>
        </div>
        {forwards.length > 0 ? (
          <div className="user-management-heading-actions no-print">
            <button
              type="button"
              className="user-secondary-button"
              onClick={() => openExport("all")}
            >
              <Download size={14} aria-hidden="true" />
              Export Cases
            </button>
          </div>
        ) : null}
      </div>

      <ReadableErrorAlert message={error} fallback="Unable to load forwarded cases." />
      {notice ? <p className="user-alert is-success">{notice}</p> : null}

      {loading ? (
        <p className="user-table-message">Loading forwarded cases…</p>
      ) : forwards.length === 0 ? (
        <div className="module-placeholder">
          <Inbox aria-hidden="true" size={34} />
          <h2>No forwarded cases</h2>
          <p>Cases forwarded to you by the Peace Forum President will appear here.</p>
        </div>
      ) : (
        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Student</th>
                <th scope="col">Status</th>
                <th scope="col">Campus</th>
                <th scope="col">Forwarded by</th>
                <th scope="col">Forwarded at</th>
                <th scope="col">Read state</th>
                <th scope="col" className="no-print">Actions</th>
              </tr>
            </thead>
            <tbody>
              {forwards.map((forward) => (
                <tr key={forward.forwardId}>
                  <td>
                    <strong>{forward.case.caseNumber}</strong>
                    <span className="user-table-secondary">{forward.case.caseType}</span>
                  </td>
                  <td>
                    {forward.case.student.fullName}
                    <span className="user-table-secondary">{forward.case.student.studentId}</span>
                  </td>
                  <td>{statusLabels[forward.case.status] ?? forward.case.status}</td>
                  <td>{forward.case.campus?.name ?? "All Campuses"}</td>
                  <td>
                    {forward.forwardedBy.fullName}
                    <span className="user-table-secondary">@{forward.forwardedBy.username}</span>
                  </td>
                  <td>{new Date(forward.forwardedAt).toLocaleString()}</td>
                  <td>{forward.readAt ? "Viewed" : "Unread"}</td>
                  <td className="no-print">
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <Link className="user-secondary-button" href={`/dashboard/cases/${forward.case.id}`} style={{ textDecoration: "none", fontSize: 12 }}>
                        Open case
                      </Link>
                      <button
                        type="button"
                        className="user-secondary-button"
                        style={{ fontSize: 12 }}
                        onClick={() => openExport("single", forward.case.id)}
                      >
                        <Download size={13} aria-hidden="true" /> Export
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CaseExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        cases={forwards.map((forward) => ({
          id: forward.case.id,
          caseNumber: forward.case.caseNumber,
          studentName: forward.case.student.fullName,
          studentId: forward.case.student.studentId,
          status: forward.case.status,
          statusLabel: statusLabels[forward.case.status] ?? forward.case.status,
          incidentDate: forward.case.incidentDate,
          caseType: forward.case.caseType,
        }))}
        totalCount={forwards.length}
        initialScope={exportInitialScope}
        initialCaseId={exportInitialCaseId}
        endpoint="/api/cases/forwarded/export"
        title="Export Forwarded Cases"
        onExported={(message) => setNotice(message)}
      />
    </section>
  );
}
