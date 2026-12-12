"use client";

import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FileText,
  History,
  Paperclip,
  Search,
  Send,
  ShieldAlert,
  UserCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { formatAuditEvent } from "@/lib/audit-formatter";

// ─────────────────────────── Types ───────────────────────────

type CaseStatus =
  | "REGISTERED"
  | "UNDER_REVIEW"
  | "INVESTIGATION_IN_PROGRESS"
  | "PENDING_ACTION"
  | "REFERRED"
  | "RESOLVED"
  | "REOPENED"
  | "ARCHIVED";

type CaseEvidence = {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  uploadedBy: { id: string; fullName: string } | null;
};

type CaseInvestigator = {
  userId: string;
  assignedAt: string;
  user: { id: string; fullName: string; username: string };
  assignedBy: { id: string; fullName: string } | null;
};

type CaseHistoryEntry = {
  id: string;
  action: string;
  detail: unknown;
  actor: string;
  createdAt: string;
};

type CaseStudent = {
  id: string;
  studentId: string;
  fullName: string;
  phoneNumber: string | null;
  department: string | null;
  block: string | null;
  dormitory: string | null;
  room: string | null;
};

type CaseDetail = {
  id: string;
  caseNumber: string;
  status: CaseStatus;
  caseType: string;
  description: string;
  notes: string | null;
  location: string;
  incidentDate: string;
  reportedBy: string;
  reportedByPhone: string | null;
  findings: string | null;
  decision: string | null;
  reopenReason: string | null;
  assignedAt: string | null;
  resolvedAt: string | null;
  forwardedToPresidentAt?: string | null;
  forwardedToPresidentBy?: { id: string; fullName: string } | null;
  forwardReason?: string | null;
  student: CaseStudent;
  campus: { id: string; name: string; code: string } | null;
  createdBy: { id: string; fullName: string } | null;
  updatedBy: { id: string; fullName: string } | null;
  evidence: CaseEvidence[];
  investigators: CaseInvestigator[];
  resolvers: CaseResolverEntry[];
  history: CaseHistoryEntry[];
  createdAt: string;
  updatedAt: string;
};

type CaseResolverEntry = {
  userId: string;
  assignedAt: string;
  user: { id: string; fullName: string; username: string };
  assignedBy: { id: string; fullName: string } | null;
};

type UserSearchResult = {
  id: string;
  fullName: string;
  username: string;
  roles: Array<{ role: { name: string } }>;
};

type ResolverOption = {
  id: string;
  fullName: string;
  username: string;
  roles: string[];
  campusIds: string[] | null;
  hasPhoto: boolean;
};

// ─────────────────────────── Constants ───────────────────────────

const statusLabels: Record<CaseStatus, string> = {
  REGISTERED: "Registered",
  UNDER_REVIEW: "Under Review",
  INVESTIGATION_IN_PROGRESS: "Investigation in Progress",
  PENDING_ACTION: "Pending Action",
  REFERRED: "Referred",
  RESOLVED: "Resolved",
  REOPENED: "Reopened",
  ARCHIVED: "Archived",
};

const statusClass: Record<CaseStatus, string> = {
  REGISTERED: "cases-status-registered",
  UNDER_REVIEW: "cases-status-under-review",
  INVESTIGATION_IN_PROGRESS: "cases-status-investigation",
  PENDING_ACTION: "cases-status-pending-action",
  REFERRED: "cases-status-referred",
  RESOLVED: "cases-status-resolved",
  REOPENED: "cases-status-reopened",
  ARCHIVED: "cases-status-archived",
};

const historyActionLabels: Record<string, string> = {
  CASE_REGISTERED: "Case Registered",
  CASE_VIEWED: "Case Viewed",
  CASE_UPDATED: "Case Updated",
  CASE_STATUS_CHANGED: "Status Changed",
  CASE_REOPENED: "Case Reopened",
  EVIDENCE_ADDED: "Evidence Added",
  EVIDENCE_VIEWED: "Evidence Viewed",
  FINDINGS_RECORDED: "Findings Recorded",
  DECISION_RECORDED: "Decision Recorded",
  INVESTIGATORS_ASSIGNED: "Investigators Assigned",
  CASE_RESOLVERS_ASSIGNED: "Case Resolvers Assigned",
  FORWARDED_TO_PRESIDENT: "Forwarded to University President",
};

const allStatuses: CaseStatus[] = [
  "REGISTERED",
  "UNDER_REVIEW",
  "INVESTIGATION_IN_PROGRESS",
  "PENDING_ACTION",
  "REFERRED",
  "RESOLVED",
  "REOPENED",
  "ARCHIVED",
];

// ─────────────────────────── Helpers ───────────────────────────

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: "include", ...init });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error((data as { error?: string }).error ?? "The request could not be completed.");
  return data;
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ─────────────────────────── Status Badge ───────────────────────────

function StatusBadge({ status }: { status: CaseStatus }) {
  return (
    <span className={`cases-status-badge ${statusClass[status] ?? "cases-status-registered"}`}>
      {statusLabels[status] ?? status.replaceAll("_", " ")}
    </span>
  );
}

// ─────────────────────────── Main Component ───────────────────────────

// Case details are shown as stacked sections instead of tabs.
export function CasesDetail({
  caseId,
  canManage,
}: {
  caseId: string;
  canManage: boolean;
}) {
  const [caseData, setCaseData] = useState<CaseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardReason, setForwardReason] = useState("");
  const [forwarding, setForwarding] = useState(false);
  const [forwardError, setForwardError] = useState<string>();

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const data = await apiJson<CaseDetail>(`/api/cases/${caseId}`);
      setCaseData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load case.");
    } finally {
      setLoading(false);
    }
  }, [caseId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    void load();
  }, [load]);

  async function submitForward(e: FormEvent) {
    e.preventDefault();
    if (!caseData) return;
    setForwarding(true);
    setForwardError(undefined);
    try {
      await apiJson(`/api/cases/${caseData.id}/forward`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: forwardReason.trim() }),
      });
      setForwardOpen(false);
      setForwardReason("");
      setNotice("Case formally forwarded to the University President.");
      await load();
    } catch (err) {
      setForwardError(err instanceof Error ? err.message : "Unable to forward case.");
    } finally {
      setForwarding(false);
    }
  }

  if (loading) {
    return (
      <div style={{ padding: 40, fontFamily: "Arial, Helvetica, sans-serif", color: "var(--muted)", textAlign: "center" }}>
        <Clock size={28} style={{ opacity: 0.3, display: "block", margin: "0 auto 10px" }} />
        Loading case…
      </div>
    );
  }

  if (error || !caseData) {
    return (
      <div style={{ padding: 40, fontFamily: "Arial, Helvetica, sans-serif", textAlign: "center" }}>
        <ShieldAlert size={28} style={{ opacity: 0.3, display: "block", margin: "0 auto 10px" }} />
        <p style={{ color: "var(--muted)", marginBottom: 14 }}>{error ?? "Case not found."}</p>
        <Link href="/dashboard/cases" style={{ color: "var(--du-green)", textDecoration: "underline", fontSize: 13 }}>
          ← Back to Cases
        </Link>
      </div>
    );
  }

  return (
    <section className="module-page" style={{ maxWidth: 1100, fontFamily: "Arial, Helvetica, sans-serif" }}>
      {/* ── Header ── */}
      <div className="dashboard-welcome" style={{ marginBottom: 20 }}>
        <div style={{ flex: 1 }}>
          <div style={{ marginBottom: 6 }}>
            <Link
              href="/dashboard/cases"
              style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--muted)", textDecoration: "none" }}
            >
              <ArrowLeft size={13} /> Back to Cases
            </Link>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600, color: "#263d35" }}>
              {caseData.caseNumber}
            </h1>
            <StatusBadge status={caseData.status} />
            {caseData.forwardedToPresidentAt ? (
              <span className="cases-status-badge cases-status-referred">
                Forwarded to University President
              </span>
            ) : null}
          </div>
          <p style={{ margin: "6px 0 0", color: "var(--muted)", fontSize: 13 }}>
            {caseData.student.fullName} · {caseData.caseType} · {formatDate(caseData.incidentDate)}
          </p>
          {caseData.forwardedToPresidentAt ? (
            <p style={{ margin: "6px 0 0", color: "#15423e", fontSize: 12 }}>
              Forwarded on {formatDateTime(caseData.forwardedToPresidentAt)}
              {caseData.forwardedToPresidentBy ? ` by ${caseData.forwardedToPresidentBy.fullName}` : ""}
              {caseData.forwardReason ? ` — ${caseData.forwardReason}` : ""}
            </p>
          ) : null}
        </div>
        {canManage && !caseData.forwardedToPresidentAt ? (
          <button
            type="button"
            className="user-primary-button"
            onClick={() => {
              setForwardError(undefined);
              setForwardOpen(true);
            }}
          >
            <Send size={14} aria-hidden="true" /> Forward to University President
          </button>
        ) : null}
      </div>

      {forwardOpen ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setForwardOpen(false)}>
          <section
            className="user-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="forward-case-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="user-dialog-header">
              <h2 id="forward-case-title">Forward case to University President</h2>
              <button type="button" className="user-icon-button" onClick={() => setForwardOpen(false)} aria-label="Close dialog">
                <X size={18} />
              </button>
            </header>
            <form className="user-form" onSubmit={(e) => void submitForward(e)}>
              <p className="user-dialog-copy">
                Forwarding grants the University President access to this disciplinary case and sends a notification.
              </p>
              <label>
                Forwarding reason
                <textarea
                  required
                  minLength={5}
                  maxLength={1000}
                  rows={4}
                  value={forwardReason}
                  onChange={(e) => setForwardReason(e.target.value)}
                  placeholder="Explain why this disciplinary case is being escalated to the University President."
                />
              </label>
              {forwardError ? <p className="user-alert is-error" role="alert">{forwardError}</p> : null}
              <div className="user-dialog-actions">
                <button type="button" className="user-secondary-button" onClick={() => setForwardOpen(false)}>Cancel</button>
                <button type="submit" className="user-primary-button" disabled={forwarding || forwardReason.trim().length < 5}>
                  {forwarding ? "Forwarding…" : "Forward case"}
                </button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {/* ── Notices ── */}
      {notice && (
        <div style={{ border: "1px solid #a7d8b8", background: "#f0faf4", color: "#166534", borderRadius: 4, padding: "10px 12px", fontSize: 13, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          {notice}
          <button type="button" onClick={() => setNotice(undefined)} style={{ background: "none", border: "none", cursor: "pointer", color: "inherit" }}>
            <X size={14} />
          </button>
        </div>
      )}

      {/* ── Case details ── */}
      <section className="case-section" aria-labelledby="case-overview-heading">
        <h2 id="case-overview-heading" className="case-section-heading">
          <FileText size={16} aria-hidden="true" /> Case details
        </h2>
        <OverviewTab caseData={caseData} canManage={canManage} onUpdated={(msg) => { setNotice(msg); void load(); }} />
      </section>

      <section className="case-section" aria-labelledby="case-investigation-heading">
        <h2 id="case-investigation-heading" className="case-section-heading">
          <UserCheck size={16} aria-hidden="true" /> Investigation
        </h2>
        <InvestigationTab caseData={caseData} canManage={canManage} onUpdated={(msg) => { setNotice(msg); void load(); }} />
      </section>

      <section className="case-section" aria-labelledby="case-evidence-heading">
        <h2 id="case-evidence-heading" className="case-section-heading">
          <Paperclip size={16} aria-hidden="true" /> Evidence ({caseData.evidence.length})
        </h2>
        <EvidenceTab caseData={caseData} canManage={canManage} onUpdated={(msg) => { setNotice(msg); void load(); }} />
      </section>

      <section className="case-section" aria-labelledby="case-history-heading">
        <h2 id="case-history-heading" className="case-section-heading">
          <History size={16} aria-hidden="true" /> Case history ({caseData.history.length})
        </h2>
        <HistoryTab history={caseData.history} />
      </section>
    </section>
  );
}

// ─────────────────────────── Overview Tab ───────────────────────────

function OverviewTab({
  caseData,
  canManage,
  onUpdated,
}: {
  caseData: CaseDetail;
  canManage: boolean;
  onUpdated: (msg: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [caseType, setCaseType] = useState(caseData.caseType);
  const [description, setDescription] = useState(caseData.description);
  const [incidentDate, setIncidentDate] = useState(caseData.incidentDate.substring(0, 10));
  const [location, setLocation] = useState(caseData.location);
  const [notes, setNotes] = useState(caseData.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaveError(undefined);
    try {
      await apiJson(`/api/cases/${caseData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseType: caseType.trim() || "General",
          description: description.trim(),
          incidentDate,
          location: location.trim(),
          notes: notes.trim() || null,
        }),
      });
      setEditing(false);
      onUpdated("Case details updated successfully.");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save changes.");
    } finally {
      setSaving(false);
    }
  }

  const fieldStyle: React.CSSProperties = {
    width: "100%",
    border: "1px solid var(--line)",
    borderRadius: 4,
    padding: "8px 10px",
    fontSize: 13,
    fontFamily: "Arial, Helvetica, sans-serif",
    boxSizing: "border-box",
  };
  const labelStyle: React.CSSProperties = {
    display: "block",
    marginBottom: 4,
    fontSize: 11,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    color: "var(--muted)",
    fontFamily: "Arial, Helvetica, sans-serif",
  };
  const valueStyle: React.CSSProperties = {
    fontSize: 14,
    color: "#263d35",
    fontFamily: "Arial, Helvetica, sans-serif",
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, alignItems: "start" }}>
      {/* Student info card */}
      <div style={{ border: "1px solid var(--line)", borderRadius: 5, background: "#fff", padding: 18 }}>
        <h3 style={{ margin: "0 0 14px", fontSize: 13, fontWeight: 700, color: "#344a40", textTransform: "uppercase", letterSpacing: "0.05em" }}>
          Student Information
        </h3>
        <dl style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "10px 16px", margin: 0 }}>
          {[
            ["Full Name", caseData.student.fullName],
            ["Student ID", caseData.student.studentId],
            ["Phone", caseData.student.phoneNumber ?? "—"],
            ["Department", caseData.student.department ?? "—"],
            ["Block", caseData.student.block ?? "—"],
            ["Dormitory", caseData.student.dormitory ?? "—"],
            ["Room", caseData.student.room ?? "—"],
            ["Campus", caseData.campus?.name ?? "—"],
          ].map(([k, v]) => (
            <div key={k} style={{ display: "contents" }}>
              <dt style={{ ...labelStyle, margin: 0, alignSelf: "center" }}>{k}</dt>
              <dd style={{ ...valueStyle, margin: 0, fontWeight: k === "Full Name" || k === "Student ID" ? 600 : 400 }}>{v}</dd>
            </div>
          ))}
        </dl>
      </div>

      {/* Case info card */}
      <div style={{ border: "1px solid var(--line)", borderRadius: 5, background: "#fff", padding: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <h3 style={{ margin: 0, fontSize: 13, fontWeight: 700, color: "#344a40", textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Case Details
          </h3>
          {canManage && !editing && (
            <button type="button" className="user-secondary-button" style={{ fontSize: 12, minHeight: 30 }} onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
        </div>

        {editing ? (
          <form onSubmit={(e) => void handleSave(e)}>
            {saveError && (
              <div className="user-alert is-error" style={{ marginBottom: 12 }}>{saveError}</div>
            )}
            <div style={{ marginBottom: 12 }}>
              <label style={labelStyle}>Case Type</label>
              <input type="text" value={caseType} onChange={(e) => setCaseType(e.target.value)} style={fieldStyle} />
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={labelStyle}>Description <span style={{ color: "#c0392b" }}>*</span></label>
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} required rows={3} style={{ ...fieldStyle, resize: "vertical" }} />
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={labelStyle}>Incident Date <span style={{ color: "#c0392b" }}>*</span></label>
              <input type="date" value={incidentDate} onChange={(e) => setIncidentDate(e.target.value)} required style={fieldStyle} />
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={labelStyle}>Location <span style={{ color: "#c0392b" }}>*</span></label>
              <input type="text" value={location} onChange={(e) => setLocation(e.target.value)} required style={fieldStyle} />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={labelStyle}>Notes</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} style={{ ...fieldStyle, resize: "vertical" }} />
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="user-secondary-button" onClick={() => setEditing(false)} disabled={saving} style={{ fontSize: 12 }}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={saving} style={{ fontSize: 12 }}>{saving ? "Saving…" : "Save Changes"}</button>
            </div>
          </form>
        ) : (
          <dl style={{ margin: 0 }}>
            {[
              ["Case ID", caseData.caseNumber],
              ["Case Type", caseData.caseType],
              ["Incident Date", formatDate(caseData.incidentDate)],
              ["Location", caseData.location],
              [
                "Case Resolver",
                caseData.resolvers.length
                  ? caseData.resolvers.map((resolver) => resolver.user.fullName).join(", ")
                  : caseData.reportedBy,
              ],
              ["Registered By", caseData.createdBy?.fullName ?? "—"],
              ["Last Updated By", caseData.updatedBy?.fullName ?? "—"],
              ["Created", formatDateTime(caseData.createdAt)],
            ].map(([k, v]) => (
              <div key={k} style={{ marginBottom: 10 }}>
                <dt style={labelStyle}>{k}</dt>
                <dd style={{ ...valueStyle, margin: 0, fontWeight: k === "Case ID" ? 600 : 400, fontFamily: k === "Case ID" ? "monospace" : undefined }}>{v}</dd>
              </div>
            ))}
            {caseData.description && (
              <div style={{ marginBottom: 10 }}>
                <dt style={labelStyle}>Description</dt>
                <dd style={{ ...valueStyle, margin: 0, whiteSpace: "pre-wrap" }}>{caseData.description}</dd>
              </div>
            )}
            {caseData.notes && (
              <div style={{ marginBottom: 10 }}>
                <dt style={labelStyle}>Notes</dt>
                <dd style={{ ...valueStyle, margin: 0, color: "var(--muted)", whiteSpace: "pre-wrap" }}>{caseData.notes}</dd>
              </div>
            )}
            {caseData.reopenReason && (
              <div style={{ marginBottom: 10, padding: "8px 10px", background: "#fee2e2", border: "1px solid #fca5a5", borderRadius: 4 }}>
                <dt style={{ ...labelStyle, color: "#991b1b" }}>Reopen Reason</dt>
                <dd style={{ ...valueStyle, margin: 0, color: "#991b1b" }}>{caseData.reopenReason}</dd>
              </div>
            )}
            {caseData.resolvedAt && (
              <div style={{ marginBottom: 10 }}>
                <dt style={labelStyle}>Resolved At</dt>
                <dd style={{ ...valueStyle, margin: 0, color: "#166534" }}>{formatDateTime(caseData.resolvedAt)}</dd>
              </div>
            )}
          </dl>
        )}
      </div>

      {/* Findings / Decision cards (full width if present) */}
      {(caseData.findings || caseData.decision) && (
        <div style={{ gridColumn: "1 / -1", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
          {caseData.findings && (
            <div style={{ border: "1px solid #dbeafe", borderRadius: 5, background: "#eff6ff", padding: 18 }}>
              <h3 style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 700, color: "#1d4ed8", textTransform: "uppercase", letterSpacing: "0.05em" }}>Investigation Findings</h3>
              <p style={{ margin: 0, fontSize: 14, color: "#1e3a5f", whiteSpace: "pre-wrap", fontFamily: "Arial, Helvetica, sans-serif" }}>{caseData.findings}</p>
            </div>
          )}
          {caseData.decision && (
            <div style={{ border: "1px solid #dcfce7", borderRadius: 5, background: "#f0fdf4", padding: 18 }}>
              <h3 style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 700, color: "#166534", textTransform: "uppercase", letterSpacing: "0.05em" }}>Decision</h3>
              <p style={{ margin: 0, fontSize: 14, color: "#15423e", whiteSpace: "pre-wrap", fontFamily: "Arial, Helvetica, sans-serif" }}>{caseData.decision}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─────────────────────────── Investigation Tab ───────────────────────────

function InvestigationTab({
  caseData,
  canManage,
  onUpdated,
}: {
  caseData: CaseDetail;
  canManage: boolean;
  onUpdated: (msg: string) => void;
}) {
  // Status change
  const [newStatus, setNewStatus] = useState<CaseStatus>(caseData.status);
  const [statusReason, setStatusReason] = useState("");
  const [savingStatus, setSavingStatus] = useState(false);
  const [statusError, setStatusError] = useState<string>();

  // Findings
  const [findings, setFindings] = useState(caseData.findings ?? "");
  const [savingFindings, setSavingFindings] = useState(false);
  const [findingsError, setFindingsError] = useState<string>();

  // Decision
  const [decision, setDecision] = useState(caseData.decision ?? "");
  const [savingDecision, setSavingDecision] = useState(false);
  const [decisionError, setDecisionError] = useState<string>();

  // Investigators
  const [invSearch, setInvSearch] = useState("");
  const [invResults, setInvResults] = useState<UserSearchResult[]>([]);
  const [invLoading, setInvLoading] = useState(false);
  const [invShowDropdown, setInvShowDropdown] = useState(false);
  const [selectedInvestigators, setSelectedInvestigators] = useState<UserSearchResult[]>(() =>
    caseData.investigators.map((i) => ({
      id: i.userId,
      fullName: i.user.fullName,
      username: i.user.username,
      roles: [],
    }))
  );
  const [savingInv, setSavingInv] = useState(false);
  const [invError, setInvError] = useState<string>();
  const invTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Case resolvers
  const [resolverOptions, setResolverOptions] = useState<ResolverOption[]>([]);
  const [selectedResolvers, setSelectedResolvers] = useState<string[]>(() =>
    caseData.resolvers.map((resolver) => resolver.userId),
  );
  const [resolverToAdd, setResolverToAdd] = useState("");
  const [savingResolvers, setSavingResolvers] = useState(false);
  const [resolverError, setResolverError] = useState<string>();

  useEffect(() => {
    apiJson<{ resolvers: ResolverOption[] }>("/api/cases/options")
      .then((data) => setResolverOptions(data.resolvers ?? []))
      .catch(() => setResolverOptions([]));
  }, []);

  // ── Investigator search ──
  useEffect(() => {
    clearTimeout(invTimer.current);
    if (invSearch.length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset results when the query is too short
      setInvResults([]);
      setInvShowDropdown(false);
      return;
    }
    invTimer.current = setTimeout(async () => {
      setInvLoading(true);
      try {
        const d = await apiJson<{ users?: UserSearchResult[] }>(`/api/cases/investigator-lookup?query=${encodeURIComponent(invSearch)}`);
        setInvResults(d.users ?? []);
        setInvShowDropdown(true);
      } catch {
        setInvResults([]);
      } finally {
        setInvLoading(false);
      }
    }, 350);
    return () => clearTimeout(invTimer.current);
  }, [invSearch]);

  async function saveStatus() {
    if (newStatus === caseData.status) return;
    if (newStatus === "REOPENED" && !statusReason.trim()) {
      setStatusError("A reason is required to reopen a resolved case.");
      return;
    }
    setSavingStatus(true);
    setStatusError(undefined);
    try {
      await apiJson(`/api/cases/${caseData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: newStatus,
          ...(statusReason.trim() ? { statusReason: statusReason.trim() } : {}),
        }),
      });
      setStatusReason("");
      onUpdated(`Status changed to ${statusLabels[newStatus]}.`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : "Failed to change status.");
    } finally {
      setSavingStatus(false);
    }
  }

  async function saveFindings() {
    setSavingFindings(true);
    setFindingsError(undefined);
    try {
      await apiJson(`/api/cases/${caseData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ findings: findings.trim() || null }),
      });
      onUpdated("Investigation findings saved.");
    } catch (err) {
      setFindingsError(err instanceof Error ? err.message : "Failed to save findings.");
    } finally {
      setSavingFindings(false);
    }
  }

  async function saveDecision() {
    setSavingDecision(true);
    setDecisionError(undefined);
    try {
      await apiJson(`/api/cases/${caseData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision: decision.trim() || null }),
      });
      onUpdated("Decision recorded.");
    } catch (err) {
      setDecisionError(err instanceof Error ? err.message : "Failed to save decision.");
    } finally {
      setSavingDecision(false);
    }
  }

  async function saveResolvers() {
    setSavingResolvers(true);
    setResolverError(undefined);
    try {
      await apiJson(`/api/cases/${caseData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolverIds: selectedResolvers }),
      });
      onUpdated("Case resolvers updated.");
    } catch (err) {
      setResolverError(err instanceof Error ? err.message : "Failed to update case resolvers.");
    } finally {
      setSavingResolvers(false);
    }
  }

  async function saveInvestigators() {    setSavingInv(true);
    setInvError(undefined);
    try {
      await apiJson(`/api/cases/${caseData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ investigatorIds: selectedInvestigators.map((i) => i.id) }),
      });
      onUpdated("Investigators updated.");
    } catch (err) {
      setInvError(err instanceof Error ? err.message : "Failed to update investigators.");
    } finally {
      setSavingInv(false);
    }
  }

  const fieldStyle: React.CSSProperties = {
    width: "100%",
    border: "1px solid var(--line)",
    borderRadius: 4,
    padding: "8px 10px",
    fontSize: 13,
    fontFamily: "Arial, Helvetica, sans-serif",
    boxSizing: "border-box",
  };
  const sectionStyle: React.CSSProperties = {
    border: "1px solid var(--line)",
    borderRadius: 5,
    background: "#fff",
    padding: 18,
    marginBottom: 16,
  };
  const sectionTitle: React.CSSProperties = {
    margin: "0 0 14px",
    fontSize: 13,
    fontWeight: 700,
    color: "#344a40",
    textTransform: "uppercase",
    letterSpacing: "0.05em",
    fontFamily: "Arial, Helvetica, sans-serif",
  };

  if (!canManage) {
    return (
      <div style={{ ...sectionStyle, color: "var(--muted)", fontSize: 14, textAlign: "center", padding: 40 }}>
        <UserCheck size={28} style={{ opacity: 0.3, display: "block", margin: "0 auto 10px" }} />
        You do not have permission to manage case investigations.
      </div>
    );
  }

  return (
    <div>
      {/* ── Status change ── */}
      <div style={sectionStyle}>
        <h3 style={sectionTitle}>Change Status</h3>
        {statusError && <div className="user-alert is-error" style={{ marginBottom: 12 }}>{statusError}</div>}
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 200px" }}>
            <label style={{ display: "block", fontSize: 12, marginBottom: 4, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif" }}>New Status</label>
            <select
              value={newStatus}
              onChange={(e) => { setNewStatus(e.target.value as CaseStatus); setStatusError(undefined); }}
              style={{ ...fieldStyle, maxWidth: 280 }}
            >
              {allStatuses.map((s) => (
                <option key={s} value={s}>{statusLabels[s]}</option>
              ))}
            </select>
          </div>
          {newStatus === "REOPENED" && (
            <div style={{ flex: "1 1 300px" }}>
              <label style={{ display: "block", fontSize: 12, marginBottom: 4, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif" }}>Reopen Reason <span style={{ color: "#c0392b" }}>*</span></label>
              <input type="text" value={statusReason} onChange={(e) => setStatusReason(e.target.value)} style={fieldStyle} placeholder="Why is this case being reopened?" />
            </div>
          )}
        </div>
        <div style={{ marginTop: 12 }}>
          <button
            type="button"
            className="user-primary-button"
            onClick={() => void saveStatus()}
            disabled={savingStatus || newStatus === caseData.status}
            style={{ fontSize: 12 }}
          >
            {savingStatus ? "Saving…" : "Update Status"}
          </button>
          {newStatus === caseData.status && (
            <span style={{ marginLeft: 10, fontSize: 12, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif" }}>
              Current status: <strong>{statusLabels[caseData.status]}</strong>
            </span>
          )}
        </div>
      </div>

      {/* ── Case Resolvers ── */}
      <div style={sectionStyle}>
        <h3 style={sectionTitle}>Case Resolvers</h3>
        {resolverError && <div className="user-alert is-error" style={{ marginBottom: 12 }}>{resolverError}</div>}
        <div style={{ marginBottom: 12 }}>
          {selectedResolvers.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif", margin: 0 }}>
              No case resolvers assigned yet.
            </p>
          ) : (
            selectedResolvers.map((userId) => {
              const resolver = resolverOptions.find((option) => option.id === userId);
              const assigned = caseData.resolvers.find((item) => item.userId === userId);
              return (
                <div key={userId} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", background: "#f7faf8", border: "1px solid var(--line)", borderRadius: 4, marginBottom: 6, fontSize: 13, fontFamily: "Arial, Helvetica, sans-serif" }}>
                  <ShieldAlert size={14} style={{ color: "var(--du-green)" }} />
                  <span style={{ flex: 1 }}>
                    <strong>{resolver?.fullName ?? assigned?.user.fullName ?? "Case resolver"}</strong>
                    {resolver?.roles.length ? (
                      <span style={{ color: "var(--muted)" }}> — {resolver.roles.join(", ")}</span>
                    ) : null}
                  </span>
                  <button type="button" onClick={() => setSelectedResolvers((prev) => prev.filter((id) => id !== userId))} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)" }} aria-label="Remove case resolver">
                    <X size={14} />
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 260px", maxWidth: 380 }}>
            <label style={{ display: "block", fontSize: 12, marginBottom: 4, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif" }}>Add case resolver</label>
            <select value={resolverToAdd} onChange={(e) => setResolverToAdd(e.target.value)} style={fieldStyle}>
              <option value="">Select an eligible executive</option>
              {resolverOptions
                .filter((option) => !selectedResolvers.includes(option.id))
                .map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.fullName} — {option.roles.join(", ")}
                  </option>
                ))}
            </select>
          </div>
          <button
            type="button"
            className="user-secondary-button"
            style={{ fontSize: 12 }}
            disabled={!resolverToAdd}
            onClick={() => {
              if (!resolverToAdd) return;
              setSelectedResolvers((prev) => [...new Set([...prev, resolverToAdd])]);
              setResolverToAdd("");
            }}
          >
            Add resolver
          </button>
        </div>
        <div style={{ marginTop: 14 }}>
          <button type="button" className="user-primary-button" onClick={() => void saveResolvers()} disabled={savingResolvers} style={{ fontSize: 12 }}>
            {savingResolvers ? "Saving…" : "Save Case Resolvers"}
          </button>
        </div>
      </div>

      {/* ── Investigators ── */}
      <div style={sectionStyle}>
        <h3 style={sectionTitle}>Assigned Investigators</h3>
        {invError && <div className="user-alert is-error" style={{ marginBottom: 12 }}>{invError}</div>}

        {/* Selected investigators */}
        <div style={{ marginBottom: 12 }}>
          {selectedInvestigators.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif", margin: 0 }}>No investigators assigned yet.</p>
          ) : (
            selectedInvestigators.map((inv) => (
              <div key={inv.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", background: "#f7faf8", border: "1px solid var(--line)", borderRadius: 4, marginBottom: 6, fontSize: 13, fontFamily: "Arial, Helvetica, sans-serif" }}>
                <UserCheck size={14} style={{ color: "var(--du-green)" }} />
                <span style={{ flex: 1 }}><strong>{inv.fullName}</strong> <span style={{ color: "var(--muted)" }}>@{inv.username}</span></span>
                <button type="button" onClick={() => setSelectedInvestigators((prev) => prev.filter((i) => i.id !== inv.id))} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)" }}>
                  <X size={14} />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Search to add */}
        <div style={{ position: "relative", maxWidth: 380 }}>
          <label style={{ display: "block", fontSize: 12, marginBottom: 4, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif" }}>Add investigator</label>
          <div style={{ position: "relative" }}>
            <Search size={13} style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", color: "var(--muted)", pointerEvents: "none" }} />
            <input
              type="text"
              value={invSearch}
              onChange={(e) => setInvSearch(e.target.value)}
              onFocus={() => invResults.length > 0 && setInvShowDropdown(true)}
              onBlur={() => setTimeout(() => setInvShowDropdown(false), 150)}
              placeholder="Search users by name or username…"
              style={{ ...fieldStyle, paddingLeft: 30 }}
              autoComplete="off"
            />
            {invLoading && <span style={{ position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: "var(--muted)" }}>Searching…</span>}
          </div>
          {invShowDropdown && (
            <div className="case-student-lookup-dropdown">
              {invResults
                .filter((u) => !selectedInvestigators.some((i) => i.id === u.id))
                .map((u) => (
                  <div
                    key={u.id}
                    className="case-student-lookup-item"
                    onMouseDown={() => {
                      setSelectedInvestigators((prev) => [...prev, u]);
                      setInvSearch("");
                      setInvShowDropdown(false);
                    }}
                  >
                    <strong>{u.fullName}</strong> <span style={{ color: "var(--muted)" }}>@{u.username}</span>
                  </div>
                ))}
            </div>
          )}
        </div>

        <div style={{ marginTop: 14 }}>
          <button type="button" className="user-primary-button" onClick={() => void saveInvestigators()} disabled={savingInv} style={{ fontSize: 12 }}>
            {savingInv ? "Saving…" : "Save Investigators"}
          </button>
        </div>
      </div>

      {/* ── Findings ── */}
      <div style={sectionStyle}>
        <h3 style={sectionTitle}>Investigation Findings</h3>
        {findingsError && <div className="user-alert is-error" style={{ marginBottom: 12 }}>{findingsError}</div>}
        <textarea
          value={findings}
          onChange={(e) => setFindings(e.target.value)}
          rows={5}
          placeholder="Record investigation findings here…"
          style={{ ...fieldStyle, resize: "vertical" }}
        />
        <div style={{ marginTop: 10 }}>
          <button type="button" className="user-primary-button" onClick={() => void saveFindings()} disabled={savingFindings} style={{ fontSize: 12 }}>
            {savingFindings ? "Saving…" : "Save Findings"}
          </button>
        </div>
      </div>

      {/* ── Decision ── */}
      <div style={sectionStyle}>
        <h3 style={sectionTitle}>Decision</h3>
        {decisionError && <div className="user-alert is-error" style={{ marginBottom: 12 }}>{decisionError}</div>}
        <textarea
          value={decision}
          onChange={(e) => setDecision(e.target.value)}
          rows={5}
          placeholder="Record the final decision here…"
          style={{ ...fieldStyle, resize: "vertical" }}
        />
        <div style={{ marginTop: 10 }}>
          <button type="button" className="user-primary-button" onClick={() => void saveDecision()} disabled={savingDecision} style={{ fontSize: 12 }}>
            {savingDecision ? "Saving…" : "Save Decision"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────── Evidence Tab ───────────────────────────

function EvidenceTab({
  caseData,
  canManage,
  onUpdated,
}: {
  caseData: CaseDetail;
  canManage: boolean;
  onUpdated: (msg: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingFiles, setPendingFiles] = useState<Array<{ file: File; contentBase64: string }>>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string>();

  async function handleFileSelect(files: FileList | null) {
    if (!files) return;
    const added: Array<{ file: File; contentBase64: string }> = [];
    const errors: string[] = [];
    for (const file of Array.from(files)) {
      if (file.size > 5 * 1024 * 1024) {
        errors.push(`"${file.name}" exceeds 5 MB.`);
        continue;
      }
      const contentBase64 = await fileToBase64(file);
      added.push({ file, contentBase64 });
    }
    if (errors.length) setUploadError(errors.join(" "));
    setPendingFiles((prev) => [...prev, ...added].slice(0, 5));
  }

  async function handleUpload() {
    if (pendingFiles.length === 0) return;
    setUploading(true);
    setUploadError(undefined);
    try {
      await apiJson(`/api/cases/${caseData.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          evidence: pendingFiles.map((f) => ({
            fileName: f.file.name,
            mimeType: f.file.type,
            contentBase64: f.contentBase64,
          })),
        }),
      });
      setPendingFiles([]);
      onUpdated(`${pendingFiles.length} evidence file(s) uploaded.`);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div>
      {/* Existing evidence */}
      <div style={{ border: "1px solid var(--line)", borderRadius: 5, background: "#fff", padding: 18, marginBottom: 16 }}>
        <h3 style={{ margin: "0 0 14px", fontSize: 13, fontWeight: 700, color: "#344a40", textTransform: "uppercase", letterSpacing: "0.05em", fontFamily: "Arial, Helvetica, sans-serif" }}>
          Evidence Files ({caseData.evidence.length})
        </h3>
        {caseData.evidence.length === 0 ? (
          <p style={{ color: "var(--muted)", fontSize: 14, fontFamily: "Arial, Helvetica, sans-serif", margin: 0 }}>No evidence files have been attached to this case.</p>
        ) : (
          caseData.evidence.map((ev) => (
            <div key={ev.id} className="case-evidence-item">
              <FileText size={18} style={{ color: "var(--du-green)", flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13, color: "#263d35", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ev.fileName}</div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2, fontFamily: "Arial, Helvetica, sans-serif" }}>
                  {formatBytes(ev.size)} · {ev.mimeType} · uploaded by {ev.uploadedBy?.fullName ?? "—"} on {formatDateTime(ev.createdAt)}
                </div>
              </div>
              <a
                href={`/api/cases/${caseData.id}/evidence/${ev.id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="user-secondary-button"
                style={{ textDecoration: "none", fontSize: 12, minHeight: 30, display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                <Download size={12} /> Download
              </a>
            </div>
          ))
        )}
      </div>

      {/* Upload section */}
      {canManage && (
        <div style={{ border: "1px solid var(--line)", borderRadius: 5, background: "#fff", padding: 18 }}>
          <h3 style={{ margin: "0 0 14px", fontSize: 13, fontWeight: 700, color: "#344a40", textTransform: "uppercase", letterSpacing: "0.05em", fontFamily: "Arial, Helvetica, sans-serif" }}>
            Upload New Evidence
          </h3>
          {uploadError && <div className="user-alert is-error" style={{ marginBottom: 12 }}>{uploadError}</div>}

          {pendingFiles.map((pf, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, background: "#f7faf8", border: "1px solid var(--line)", borderRadius: 4, padding: "6px 10px", fontSize: 12, fontFamily: "Arial, Helvetica, sans-serif", marginBottom: 6 }}>
              <Paperclip size={12} style={{ color: "var(--muted)" }} />
              <span style={{ flex: 1 }}>{pf.file.name}</span>
              <span style={{ color: "var(--muted)" }}>{formatBytes(pf.file.size)}</span>
              <button type="button" onClick={() => setPendingFiles((prev) => prev.filter((_, j) => j !== i))} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)" }}>
                <X size={13} />
              </button>
            </div>
          ))}

          <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,application/pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              style={{ display: "none" }}
              onChange={(e) => void handleFileSelect(e.target.files)}
            />
            <button type="button" className="user-secondary-button" onClick={() => fileInputRef.current?.click()} style={{ fontSize: 12 }}>
              <Paperclip size={13} /> Select Files
            </button>
            {pendingFiles.length > 0 && (
              <button type="button" className="user-primary-button" onClick={() => void handleUpload()} disabled={uploading} style={{ fontSize: 12 }}>
                {uploading ? "Uploading…" : `Upload ${pendingFiles.length} File${pendingFiles.length !== 1 ? "s" : ""}`}
              </button>
            )}
          </div>
          <p style={{ margin: "10px 0 0", fontSize: 11, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif" }}>
            Accepted: images (JPEG, PNG, GIF, WebP), videos (MP4, WebM), PDF, Word, Excel, plain text. Max 5 MB each, up to 5 files per upload.
          </p>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────── History Tab ───────────────────────────

function HistoryTab({ history }: { history: CaseHistoryEntry[] }) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (history.length === 0) {
    return (
      <div style={{ border: "1px solid var(--line)", borderRadius: 5, background: "#fff", padding: 40, textAlign: "center", color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif" }}>
        <History size={28} style={{ opacity: 0.3, display: "block", margin: "0 auto 10px" }} />
        No history entries yet.
      </div>
    );
  }

  return (
    <div style={{ border: "1px solid var(--line)", borderRadius: 5, background: "#fff", padding: 18 }}>
      <h3 style={{ margin: "0 0 14px", fontSize: 13, fontWeight: 700, color: "#344a40", textTransform: "uppercase", letterSpacing: "0.05em", fontFamily: "Arial, Helvetica, sans-serif" }}>
        Case History ({history.length} entries)
      </h3>
      {history.map((entry) => {
        const isOpen = expanded.has(entry.id);
        const formatted = formatAuditEvent({
          action: entry.action,
          entityType: "DisciplinaryCase",
          detail: entry.detail,
        });
        const hasDetail = formatted.attributes.length > 0 || formatted.changes.length > 0;
        return (
          <div key={entry.id} className="case-history-entry">
            <div className="case-history-dot" style={{ marginTop: 3 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontWeight: 600, fontSize: 13, color: "#263d35", fontFamily: "Arial, Helvetica, sans-serif" }}>
                  {historyActionLabels[entry.action] ?? formatted.title}
                </span>
                <span style={{ fontSize: 12, color: "var(--muted)", fontFamily: "Arial, Helvetica, sans-serif" }}>
                  by {entry.actor}
                </span>
                <span style={{ fontSize: 11, color: "#aab0b5", fontFamily: "Arial, Helvetica, sans-serif", marginLeft: "auto" }}>
                  {formatDateTime(entry.createdAt)}
                </span>
              </div>
              {formatted.summary ? (
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "#52635a" }}>
                  {formatted.summary}
                </p>
              ) : null}
              {hasDetail && (
                <div style={{ marginTop: 4 }}>
                  <button
                    type="button"
                    onClick={() => toggle(entry.id)}
                    style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)", fontSize: 11, padding: 0, display: "flex", alignItems: "center", gap: 3, fontFamily: "Arial, Helvetica, sans-serif" }}
                  >
                    {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    {isOpen ? "Hide details" : "Show details"}
                  </button>
                  {isOpen && (
                    <div className="audit-detail-panel" style={{ marginTop: 6 }}>
                      {formatted.changes.length > 0 ? (
                        <ul className="audit-change-list">
                          {formatted.changes.map((change) => (
                            <li key={change.field}>
                              <strong>{change.field}:</strong>{" "}
                              <span className="audit-change-before">{change.from ?? "—"}</span>
                              {" → "}
                              <span className="audit-change-after">{change.to ?? "—"}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {formatted.attributes.length > 0 ? (
                        <dl className="audit-attribute-list">
                          {formatted.attributes.map((attr) => (
                            <div key={attr.label}>
                              <dt>{attr.label}:</dt>
                              <dd>{attr.value}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : null}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
