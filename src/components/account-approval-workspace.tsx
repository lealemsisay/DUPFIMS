"use client";

import { ArrowLeft, Check, ChevronRight, RefreshCw, RotateCcw, ShieldCheck, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ReadableErrorAlert } from "./readable-error-alert";
import { apiError } from "@/lib/readable-errors";

type AccountRequest = {
  id: string;
  username: string;
  email: string;
  fullName: string;
  phoneNumber: string | null;
  role: { id: string; name: string };
  campus: { id: string; name: string; code: string } | null;
  organizationalUnit: { id: string; name: string } | null;
  position?: { id: string; positionNumber: number; title: string; isActive: boolean } | null;
  status: string;
  decisionReason: string | null;
  createdAt: string;
  requester: { id: string; username: string; fullName: string; email: string | null };
  approvedUser: { id: string; username: string; status: string } | null;
  decisions: Array<{
    id: string;
    action: string;
    reason: string;
    previousStatus?: string | null;
    newStatus?: string | null;
    createdAt: string;
    actor: { id: string; username: string; fullName: string };
  }>;
};

type ApproverRole = "University President" | "President's Office Chairman";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
    cache: "no-store",
  });
  const result = (await response.json().catch(() => null)) as
    | ({ error?: string } & T)
    | null;
  if (!response.ok) {
    throw apiError(
      response.status,
      result,
      result?.error ?? `Request failed (${response.status}).`,
      response.status === 409 ? "Account Conflict" : undefined,
    );
  }
  if (!result) {
    throw apiError(
      response.status,
      null,
      "The server returned an invalid response.",
      "Server Error",
    );
  }
  return result;
}

export type AccountApprovalSection = "pending" | "history";

export function AccountApprovalWorkspace({
  approverRole = "President's Office Chairman",
  section = "pending",
}: {
  approverRole?: ApproverRole;
  section?: AccountApprovalSection;
}) {
  const [requests, setRequests] = useState<AccountRequest[]>([]);
  const [history, setHistory] = useState<AccountRequest[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const isUniversityPresident = approverRole === "University President";

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await requestJson<{ requests: AccountRequest[] }>(
        "/api/account-requests",
      );
      setRequests(
        result.requests.filter((request) => request.status === "PENDING_APPROVAL"),
      );
      setHistory(
        result.requests.filter((request) => request.status !== "PENDING_APPROVAL"),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load pending requests.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function decide(
    request: AccountRequest,
    decision: "APPROVED" | "REJECTED" | "RETURNED_FOR_CORRECTION",
  ) {
    const reason = reasons[request.id]?.trim() ?? "";
    if (reason.length < 2) {
      setError("Enter a reason of at least two characters before recording a decision.");
      return;
    }
    if (
      decision === "APPROVED" &&
      !window.confirm(`Approve ${request.fullName}'s ${request.role.name} account request?`)
    ) {
      return;
    }
    if (
      decision === "REJECTED" &&
      !window.confirm(`Reject ${request.fullName}'s ${request.role.name} account request?`)
    ) {
      return;
    }
    setSavingId(request.id);
    setError("");
    setNotice("");
    try {
      await requestJson(
        `/api/account-requests/${encodeURIComponent(request.id)}/decision`,
        {
          method: "POST",
          body: JSON.stringify({ decision, reason }),
        },
      );
      setNotice(
        decision === "APPROVED"
          ? "Request approved; the account is now active with its requested role and must change its initial password."
          : decision === "REJECTED"
            ? "Request rejected. The reason was recorded and the requester was notified."
            : "Request returned for correction. The requester was notified.",
      );
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to record the decision.");
    } finally {
      setSavingId("");
    }
  }

  return (
    <section className="user-management" aria-labelledby="account-approvals-title">
      {section !== "pending" ? (
        <nav className="nested-breadcrumb" aria-label="Breadcrumb">
          <Link className="nested-breadcrumb-link" href="/dashboard/account-approvals">
            <ArrowLeft size={14} aria-hidden="true" />
            Account Approval · Pending Requests
          </Link>
          <span aria-hidden="true">/</span>
          <span className="nested-breadcrumb-current">Approval History</span>
        </nav>
      ) : null}

      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="account-approvals-title">
            {section === "history" ? "Approval History" : "Account Approval"}
          </h1>
          <p>
            {section === "history"
              ? "Historical account authorization decisions recorded under your approval authority."
              : isUniversityPresident
                ? "University President authorization queue for University Vice President and university leadership accounts. Pending accounts cannot sign in or hold roles until approved here."
                : "President's Office authorization queue for Peace Forum Vice President, Secretary, President's Representative, and Peace Forum executive member accounts. Pending accounts cannot sign in or hold roles until approved here."}
          </p>
        </div>
        <button
          type="button"
          className="user-icon-button"
          onClick={() => void load()}
          aria-label="Refresh pending requests"
        >
          <RefreshCw size={16} />
        </button>
      </div>

      <nav className="nested-page-nav" aria-label="Account approval pages">
        <Link
          href="/dashboard/account-approvals"
          className={`nested-page-card${section === "pending" ? " is-active" : ""}`}
          aria-current={section === "pending" ? "page" : undefined}
        >
          <span className="nested-page-card-copy">
            <span className="nested-page-card-title">Pending Account Requests</span>
            <span className="nested-page-card-subtitle">Queue awaiting your authorization</span>
          </span>
          <span className="nested-page-card-meta">
            <span className="nested-page-count">{requests.length}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </span>
        </Link>
        <Link
          href="/dashboard/account-approvals/history"
          className={`nested-page-card${section === "history" ? " is-active" : ""}`}
          aria-current={section === "history" ? "page" : undefined}
        >
          <span className="nested-page-card-copy">
            <span className="nested-page-card-title">Approval History</span>
            <span className="nested-page-card-subtitle">Approved, returned &amp; rejected requests</span>
          </span>
          <span className="nested-page-card-meta">
            <span className="nested-page-count">{history.length}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </span>
        </Link>
      </nav>

      {error ? <ReadableErrorAlert message={error} /> : null}
      {notice ? <p className="user-alert is-success" role="status">{notice}</p> : null}

      {section === "pending" ? (
        <section className="user-list-card" aria-label="Pending account requests">
          <header className="user-section-header">
            <h2>Pending Account Requests</h2>
            <span>
              {requests.length} pending request{requests.length === 1 ? "" : "s"}
            </span>
          </header>
          {loading ? (
            <p className="user-table-message">Loading approval requests…</p>
          ) : requests.length === 0 ? (
            <div className="module-placeholder">
              <ShieldCheck aria-hidden="true" size={34} />
              <h2>No pending account requests</h2>
              <p>Submitted requests within your approval authority will appear here for review.</p>
            </div>
          ) : (
            <div className="account-approval-list">
              {requests.map((request) => (
                <article className="account-approval-card" key={request.id}>
                  <header>
                    <div>
                      <h2>{request.fullName}</h2>
                      <p>@{request.username} · {request.email}</p>
                    </div>
                    <span className="user-status user-status-pending_approval">PENDING APPROVAL</span>
                  </header>
                  <dl className="user-detail-grid">
                    <div><dt>Requested role</dt><dd>{request.role.name}</dd></div>
                    {request.position ? (
                      <div><dt>Position</dt><dd>{request.position.title}</dd></div>
                    ) : null}
                    <div><dt>Account status</dt><dd>{request.approvedUser?.status.replaceAll("_", " ") ?? "PENDING AUTHORIZATION"}</dd></div>
                    <div><dt>Phone</dt><dd>{request.phoneNumber ?? "—"}</dd></div>
                    <div><dt>Campus</dt><dd>{request.campus ? `${request.campus.name} (${request.campus.code})` : "All Campuses"}</dd></div>
                    <div><dt>Organizational unit</dt><dd>{request.organizationalUnit?.name ?? "—"}</dd></div>
                    <div><dt>Requested by</dt><dd>{request.requester.fullName} (@{request.requester.username})</dd></div>
                    <div><dt>Submission date</dt><dd>{new Date(request.createdAt).toLocaleString()}</dd></div>
                  </dl>
                  <label className="account-approval-reason">
                    Decision reason (required for approval, rejection, or return for correction)
                    <textarea
                      required
                      minLength={2}
                      maxLength={1000}
                      value={reasons[request.id] ?? ""}
                      onChange={(event) =>
                        setReasons((current) => ({
                          ...current,
                          [request.id]: event.target.value,
                        }))
                      }
                      placeholder="Record the reason for approving, rejecting, or returning this request."
                    />
                  </label>
                  <div className="user-dialog-actions">
                    <button
                      type="button"
                      className="user-primary-button"
                      disabled={savingId === request.id}
                      onClick={() => void decide(request, "APPROVED")}
                    >
                      <Check size={15} aria-hidden="true" />
                      Approve
                    </button>
                    <button
                      type="button"
                      className="user-secondary-button"
                      disabled={savingId === request.id}
                      onClick={() => void decide(request, "RETURNED_FOR_CORRECTION")}
                    >
                      <RotateCcw size={15} aria-hidden="true" />
                      Return for correction
                    </button>
                    <button
                      type="button"
                      className="user-secondary-button is-destructive"
                      disabled={savingId === request.id}
                      onClick={() => void decide(request, "REJECTED")}
                    >
                      <X size={15} aria-hidden="true" />
                      Reject
                    </button>
                  </div>
                  {request.decisions.length > 0 ? (
                    <details className="account-approval-history">
                      <summary>Request history ({request.decisions.length})</summary>
                      <ol className="user-history-list">
                        {request.decisions.map((decision) => (
                          <li key={decision.id}>
                            <strong>{decision.action.replaceAll("_", " ")}</strong>
                            <span>{decision.actor.fullName} (@{decision.actor.username})</span>
                            {decision.previousStatus || decision.newStatus ? (
                              <span>{decision.previousStatus ?? "NEW"} → {decision.newStatus ?? "—"}</span>
                            ) : null}
                            <time dateTime={decision.createdAt}>{new Date(decision.createdAt).toLocaleString()}</time>
                            <p>{decision.reason}</p>
                          </li>
                        ))}
                      </ol>
                    </details>
                  ) : null}
                </article>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {section === "history" ? (
        <section className="user-list-card" aria-label="Approval history">
          <header className="user-section-header">
            <h2>Approval History</h2>
            <span>
              {history.length} record{history.length === 1 ? "" : "s"}
            </span>
          </header>
          {loading ? (
            <p className="user-table-message">Loading decision history…</p>
          ) : history.length === 0 ? (
            <p className="user-table-message">No previous account decisions are recorded.</p>
          ) : (
            <div className="user-table-wrap">
              <table className="user-table">
                <thead>
                  <tr>
                    <th scope="col">Applicant</th>
                    <th scope="col">Role / position</th>
                    <th scope="col">Campus</th>
                    <th scope="col">Requested by</th>
                    <th scope="col">Status &amp; reason</th>
                    <th scope="col">Decision date</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((request) => (
                    <tr key={request.id}>
                      <td>
                        <strong>{request.fullName}</strong>
                        <span className="user-table-secondary">@{request.username} · {request.email}</span>
                      </td>
                      <td>
                        {request.role.name}
                        {request.position ? (
                          <span className="user-table-secondary">{request.position.title}</span>
                        ) : null}
                      </td>
                      <td>{request.campus ? `${request.campus.name} (${request.campus.code})` : "All Campuses"}</td>
                      <td>{request.requester.fullName} (@{request.requester.username})</td>
                      <td>
                        <strong>{request.status.replaceAll("_", " ")}</strong>
                        {request.approvedUser ? (
                          <span className="user-table-secondary">Account: {request.approvedUser.status.replaceAll("_", " ")}</span>
                        ) : null}
                        {request.decisionReason ? (
                          <span className="user-table-secondary">{request.decisionReason}</span>
                        ) : null}
                      </td>
                      <td>{request.decisions.at(-1) ? new Date(request.decisions.at(-1)!.createdAt).toLocaleString() : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </section>
  );
}
