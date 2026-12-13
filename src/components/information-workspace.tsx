"use client";

import { CheckCircle2, Plus, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { InfiniteScrollSentinel } from "./infinite-scroll-sentinel";
import { RowActionMenu } from "./row-action-menu";

const CHUNK_SIZE = 10;

type Person = { id: string; fullName: string; username: string };
type Submission = {
  id: string;
  title: string;
  content: string;
  category: string;
  priority: string;
  status: string;
  campusId: string;
  createdById: string;
  createdAt: string;
  updatedAt: string;
  approvedAt?: string | null;
  approvedBy?: Person | null;
  forwardedToLeadership?: boolean;
  forwardedAt?: string | null;
  forwardedBy?: Person | null;
  forwardNote?: string | null;
  presidentApprovedAt?: string | null;
  presidentApprovedBy?: Person | null;
  presidentApprovalNote?: string | null;
  campus: { id: string; name: string; code: string };
  createdBy: Person;
  history?: {
    id: string;
    action: string;
    detail: { note?: string | null } | null;
    createdAt: string;
    actor: Person | null;
  }[];
};
type Options = {
  categories: string[];
  priorities: string[];
  campuses: { id: string; name: string; code: string }[];
  canReview: boolean;
  canSubmit: boolean;
  canForward?: boolean;
  canUniversityApprove?: boolean;
  isLeadershipView?: boolean;
};
type ListResult = {
  items: Submission[];
  total: number;
  page: number;
  pageSize: number;
  summary: { pending: number; needsAttention: number; approved: number };
};

const statusLabels: Record<string, string> = {
  PENDING: "Pending",
  RETURNED: "Returned",
  DETAILS_REQUESTED: "Details requested",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  REVIEWED: "Reviewed",
  ACTIONED: "Approved & Distributed",
  ARCHIVED: "Archived",
};

const historyActionLabels: Record<string, string> = {
  SUBMITTED: "Submitted to Peace Forum",
  RESUBMITTED: "Edited and resubmitted",
  APPROVED: "Approved by Peace Forum",
  REJECTED: "Rejected by Peace Forum",
  RETURNED: "Returned for correction",
  DETAILS_REQUESTED: "Additional details requested",
  FORWARDED_TO_LEADERSHIP: "Forwarded to University Leadership",
  UNIVERSITY_PRESIDENT_APPROVED: "Approved and distributed by University President",
};

async function infoRequest<T>(url: string, init?: RequestInit): Promise<T> {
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
    throw new Error(result?.error ?? `Request failed (${response.status}).`);
  }
  if (!result) throw new Error("The server returned an invalid response.");
  return result;
}

const emptyForm = { title: "", content: "", category: "", priority: "NORMAL", campusId: "" };

export function InformationWorkspace({
  currentUserId,
  mode = "forum",
}: {
  currentUserId: string;
  mode?: "forum" | "forwarded";
}) {
  const [options, setOptions] = useState<Options>();
  const [list, setList] = useState<ListResult>();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const requestSeq = useRef(0);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Submission>();
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const [viewing, setViewing] = useState<Submission>();
  const [note, setNote] = useState("");
  const [forwardNote, setForwardNote] = useState("");
  const [approvalNote, setApprovalNote] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  const isForwardedMode = mode === "forwarded";

  const load = useCallback(async (pageNum = 1, reset = true) => {
    const seq = ++requestSeq.current;
    if (reset) { setLoading(true); setLoadingMore(false); }
    else { setLoadingMore(true); }
    setError("");
    try {
      const params = new URLSearchParams({ page: String(pageNum), pageSize: String(CHUNK_SIZE) });
      if (isForwardedMode) params.set("scope", "forwarded");
      if (search.trim()) params.set("q", search.trim());
      if (status) params.set("status", status);
      const [opts, result] = await Promise.all([
        infoRequest<Options>("/api/information/options"),
        infoRequest<ListResult>(`/api/information?${params.toString()}`),
      ]);
      if (seq !== requestSeq.current) return;
      setOptions(opts);
      setList((prev) => {
        if (reset || !prev) return result;
        const seen = new Set(prev.items.map((item) => item.id));
        return {
          ...result,
          items: [...prev.items, ...result.items.filter((item) => !seen.has(item.id))],
        };
      });
      setPage(result.page);
      setHasMore(result.page * result.pageSize < result.total);
    } catch (cause) {
      if (seq === requestSeq.current) {
        setError(cause instanceof Error ? cause.message : "Unable to load information.");
      }
    } finally {
      if (seq === requestSeq.current) { if (reset) setLoading(false); else setLoadingMore(false); }
    }
  }, [isForwardedMode, search, status]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function openCreate() {
    setEditing(undefined);
    setForm({
      ...emptyForm,
      category: options?.categories[0] ?? "",
      campusId: options?.campuses[0]?.id ?? "",
    });
    setError("");
    setFormOpen(true);
  }

  function openEdit(item: Submission) {
    setEditing(item);
    setForm({
      title: item.title,
      content: item.content,
      category: item.category,
      priority: item.priority,
      campusId: item.campusId,
    });
    setViewing(undefined);
    setError("");
    setFormOpen(true);
  }

  async function openView(item: Submission) {
    setNote("");
    setForwardNote("");
    setApprovalNote("");
    setError("");
    try {
      setViewing(await infoRequest<Submission>(`/api/information/${encodeURIComponent(item.id)}`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to open submission.");
    }
  }

  async function submitForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (editing) {
        const { campusId: _campusId, ...rest } = form;
        void _campusId;
        await infoRequest(`/api/information/${encodeURIComponent(editing.id)}`, {
          method: "PATCH",
          body: JSON.stringify(rest),
        });
        setNotice("Submission updated and sent back for Peace Forum review.");
      } else {
        await infoRequest("/api/information", {
          method: "POST",
          body: JSON.stringify(form),
        });
        setNotice("Information submitted to Peace Forum members for review.");
      }
      setFormOpen(false);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save submission.");
    } finally {
      setSaving(false);
    }
  }

  async function review(decision: string) {
    if (!viewing) return;
    setActionBusy(true);
    setError("");
    setNotice("");
    try {
      await infoRequest(`/api/information/${encodeURIComponent(viewing.id)}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, note: note.trim() || undefined }),
      });
      setViewing(undefined);
      setNotice(`Submission ${(statusLabels[decision] ?? decision).toLowerCase()}.`);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to review submission.");
    } finally {
      setActionBusy(false);
    }
  }

  async function forwardToLeadership() {
    if (!viewing) return;
    if (!window.confirm(`Forward "${viewing.title}" formally to University Leadership?`)) {
      return;
    }
    setActionBusy(true);
    setError("");
    setNotice("");
    try {
      await infoRequest(`/api/information/${encodeURIComponent(viewing.id)}/forward`, {
        method: "POST",
        body: JSON.stringify({ note: forwardNote.trim() || undefined }),
      });
      setViewing(undefined);
      setNotice("Approved information has been formally forwarded to the University President.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to forward information.");
    } finally {
      setActionBusy(false);
    }
  }

  async function approveAsUniversityPresident() {
    if (!viewing) return;
    if (
      !window.confirm(
        `Approve "${viewing.title}" and distribute it to University Leadership?`,
      )
    ) {
      return;
    }
    setActionBusy(true);
    setError("");
    setNotice("");
    try {
      await infoRequest(`/api/information/${encodeURIComponent(viewing.id)}/university-approve`, {
        method: "POST",
        body: JSON.stringify({ note: approvalNote.trim() || undefined }),
      });
      setViewing(undefined);
      setNotice("Forwarded information approved and distributed to authorized University Leadership.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to approve forwarded information.");
    } finally {
      setActionBusy(false);
    }
  }

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    void load(page + 1, false);
  }, [hasMore, load, loading, loadingMore, page]);

  const canEdit = (item: Submission) =>
    !isForwardedMode &&
    item.createdById === currentUserId &&
    (item.status === "RETURNED" || item.status === "DETAILS_REQUESTED");

  return (
    <section className="user-management" aria-labelledby="information-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="information-title">
            {isForwardedMode ? "Forwarded Information" : "Information Flow"}
          </h1>
          <p>
            {isForwardedMode
              ? options?.canUniversityApprove
                ? "Information formally forwarded by the Peace Forum President for University President approval and leadership distribution."
                : "Information formally forwarded by the Peace Forum President and approved for university leadership distribution."
              : options?.canForward
                ? "Review Peace Forum submissions across campuses and formally forward approved items to university leadership."
                : options?.canReview
                  ? "Review Peace Forum information submitted from authorized campuses."
                  : "Submit Peace Forum information and track its approval and forwarding status."}
          </p>
        </div>
        {!isForwardedMode && options?.canSubmit ? (
          <button className="user-primary-button" type="button" onClick={openCreate}>
            <Plus size={16} aria-hidden="true" />
            Submit information
          </button>
        ) : null}
      </div>

      {list ? (
        <p className="user-alert" role="status">
          {isForwardedMode ? (
            <>
              Forwarded records: <strong>{list.total}</strong> · Approved &amp; distributed:{" "}
              <strong>{list.items.filter((item) => Boolean(item.presidentApprovedAt)).length}</strong>
            </>
          ) : (
            <>
              Pending: <strong>{list.summary.pending}</strong> · Needs attention:{" "}
              <strong>{list.summary.needsAttention}</strong> · Approved:{" "}
              <strong>{list.summary.approved}</strong>
            </>
          )}
        </p>
      ) : null}
      {error && !formOpen && !viewing ? (
        <p className="user-alert is-error" role="alert">{error}</p>
      ) : null}
      {notice ? <p className="user-alert is-success" role="status">{notice}</p> : null}

      <section className="user-list-card" aria-label="Information submissions">
        <div className="user-filters">
          <div className="user-search">
            <input
              placeholder="Search title, description, or ID"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
            />
          </div>
          {!isForwardedMode ? (
            <select
              aria-label="Filter by status"
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
              }}
            >
              <option value="">All statuses</option>
              {Object.entries(statusLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          ) : null}
        </div>
        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Category</th>
                <th scope="col">Campus</th>
                <th scope="col">Priority</th>
                <th scope="col">Status &amp; Forwarding</th>
                <th scope="col">Submitted by</th>
                <th scope="col">Date</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="user-table-message">Loading…</td></tr>
              ) : !list || list.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="user-table-message">
                    {isForwardedMode
                      ? "No forwarded information has been distributed yet."
                      : "No information submissions found."}
                  </td>
                </tr>
              ) : list.items.map((item) => (
                <tr key={item.id}>
                  <td><strong>{item.title}</strong></td>
                  <td>{item.category}</td>
                  <td>{item.campus.name}</td>
                  <td>{item.priority}</td>
                  <td>
                    <span
                      className={`user-status ${
                        item.status === "APPROVED" || item.status === "ACTIONED"
                          ? "user-status-active"
                          : "user-status-inactive"
                      }`}
                    >
                      {statusLabels[item.status] ?? item.status}
                    </span>
                    {item.presidentApprovedAt ? (
                      <span className="user-table-secondary">
                        Distributed to university leadership
                      </span>
                    ) : item.forwardedToLeadership ? (
                      <span className="user-table-secondary">
                        Forwarded to University President
                      </span>
                    ) : null}
                  </td>
                  <td>
                    {item.createdBy.fullName}
                    {item.forwardedBy ? (
                      <span className="user-table-secondary">
                        Forwarded by {item.forwardedBy.fullName}
                      </span>
                    ) : null}
                  </td>
                  <td>{new Date(item.createdAt).toLocaleString()}</td>
                  <td>
                    <RowActionMenu
                      label={item.title}
                      actions={[
                        { label: "View details", onSelect: () => void openView(item) },
                        ...(canEdit(item)
                          ? [{ label: "Edit and resubmit", onSelect: () => openEdit(item) }]
                          : []),
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <InfiniteScrollSentinel
          hasMore={hasMore}
          loading={loadingMore}
          onLoadMore={loadMore}
          loadedCount={list?.items.length ?? 0}
          totalCount={list?.total ?? 0}
        />
      </section>

      {formOpen ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setFormOpen(false)}>
          <section className="user-dialog" role="dialog" aria-modal="true" aria-labelledby="info-form-title" onMouseDown={(event) => event.stopPropagation()}>
            <header className="user-dialog-header">
              <h2 id="info-form-title">{editing ? "Edit and resubmit" : "Submit information"}</h2>
              <button type="button" className="user-icon-button" onClick={() => setFormOpen(false)} aria-label="Close dialog">×</button>
            </header>
            <form className="user-form" onSubmit={submitForm}>
              <label>Title<input required maxLength={200} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
              <label>Category
                <select required value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>
                  {options?.categories.map((category) => <option key={category} value={category}>{category}</option>)}
                </select>
              </label>
              {!editing ? (
                <label>Campus
                  <select required value={form.campusId} onChange={(event) => setForm({ ...form, campusId: event.target.value })}>
                    {options?.campuses.map((campus) => <option key={campus.id} value={campus.id}>{campus.name}</option>)}
                  </select>
                </label>
              ) : null}
              <label>Priority
                <select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value })}>
                  {options?.priorities.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
                </select>
              </label>
              <label>Description<textarea required rows={6} maxLength={10000} value={form.content} onChange={(event) => setForm({ ...form, content: event.target.value })} /></label>
              {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
              <div className="user-dialog-actions">
                <button type="button" className="user-secondary-button" onClick={() => setFormOpen(false)}>Cancel</button>
                <button type="submit" className="user-primary-button" disabled={saving}>{saving ? "Saving…" : editing ? "Resubmit" : "Submit"}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}

      {viewing ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setViewing(undefined)}>
          <section className="user-dialog" role="dialog" aria-modal="true" aria-labelledby="info-view-title" onMouseDown={(event) => event.stopPropagation()}>
            <header className="user-dialog-header">
              <h2 id="info-view-title">{viewing.title}</h2>
              <button type="button" className="user-icon-button" onClick={() => setViewing(undefined)} aria-label="Close dialog">×</button>
            </header>
            <div className="user-detail-content">
              <dl className="user-detail-grid">
                <div><dt>Status</dt><dd>{statusLabels[viewing.status] ?? viewing.status}</dd></div>
                <div><dt>Category</dt><dd>{viewing.category}</dd></div>
                <div><dt>Priority</dt><dd>{viewing.priority}</dd></div>
                <div><dt>Campus</dt><dd>{viewing.campus.name}</dd></div>
                <div><dt>Submitted by</dt><dd>{viewing.createdBy.fullName}</dd></div>
                <div><dt>Submitted at</dt><dd>{new Date(viewing.createdAt).toLocaleString()}</dd></div>
                {viewing.approvedBy ? (
                  <div>
                    <dt>Peace Forum approved by</dt>
                    <dd>
                      {viewing.approvedBy.fullName}
                      {viewing.approvedAt ? ` (${new Date(viewing.approvedAt).toLocaleString()})` : ""}
                    </dd>
                  </div>
                ) : null}
                {viewing.forwardedToLeadership ? (
                  <div>
                    <dt>Forwarded to leadership</dt>
                    <dd>
                      {viewing.forwardedBy ? viewing.forwardedBy.fullName : "Peace Forum President"}
                      {viewing.forwardedAt ? ` (${new Date(viewing.forwardedAt).toLocaleString()})` : ""}
                      {viewing.forwardNote ? ` — ${viewing.forwardNote}` : ""}
                    </dd>
                  </div>
                ) : null}
                {viewing.presidentApprovedAt ? (
                  <div>
                    <dt>University President approval</dt>
                    <dd>
                      {viewing.presidentApprovedBy ? viewing.presidentApprovedBy.fullName : "University President"}
                      {` (${new Date(viewing.presidentApprovedAt).toLocaleString()})`}
                      {viewing.presidentApprovalNote ? ` — ${viewing.presidentApprovalNote}` : ""}
                    </dd>
                  </div>
                ) : null}
              </dl>

              <p className="info-detail-body">{viewing.content}</p>

              <h3 className="user-history-title">Approval &amp; forwarding history</h3>
              <ol className="user-history-list">
                {viewing.history?.map((entry) => (
                  <li key={entry.id}>
                    <strong>{historyActionLabels[entry.action] ?? entry.action.replaceAll("_", " ")}</strong>
                    <span>{entry.actor ? entry.actor.fullName : "System"}</span>
                    <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
                    {entry.detail?.note ? <p>{entry.detail.note}</p> : null}
                  </li>
                ))}
              </ol>

              {!isForwardedMode && options?.canReview && viewing.status === "PENDING" ? (
                <div className="user-form info-forwarding-box">
                  <label>Review note (required to reject, return, or request details)
                    <textarea rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
                  </label>
                  {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
                  <div className="user-dialog-actions">
                    <button type="button" className="user-secondary-button" disabled={actionBusy} onClick={() => void review("DETAILS_REQUESTED")}>Request details</button>
                    <button type="button" className="user-secondary-button" disabled={actionBusy} onClick={() => void review("RETURNED")}>Return</button>
                    <button type="button" className="user-secondary-button" disabled={actionBusy} onClick={() => void review("REJECTED")}>Reject</button>
                    <button type="button" className="user-primary-button" disabled={actionBusy} onClick={() => void review("APPROVED")}>Approve</button>
                  </div>
                </div>
              ) : null}

              {options?.canForward && viewing.status === "APPROVED" && !viewing.forwardedToLeadership ? (
                <div className="user-form info-forwarding-box">
                  <h4>Forward to University Leadership</h4>
                  <p className="user-dialog-copy">
                    Only the Peace Forum President may formally forward approved Peace Forum information to the University President.
                  </p>
                  <label>Forwarding note (optional)
                    <textarea
                      rows={3}
                      maxLength={2000}
                      value={forwardNote}
                      onChange={(event) => setForwardNote(event.target.value)}
                      placeholder="Add context or action recommendation for the University President."
                    />
                  </label>
                  {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
                  <div className="user-dialog-actions">
                    <button
                      type="button"
                      className="user-primary-button"
                      disabled={actionBusy}
                      onClick={() => void forwardToLeadership()}
                    >
                      <Send size={14} aria-hidden="true" />
                      {actionBusy ? "Forwarding…" : "Forward to University President"}
                    </button>
                  </div>
                </div>
              ) : null}

              {options?.canUniversityApprove && viewing.forwardedToLeadership && !viewing.presidentApprovedAt ? (
                <div className="user-form info-forwarding-box">
                  <h4>University President Approval &amp; Distribution</h4>
                  <p className="user-dialog-copy">
                    Approving distributes this forwarded information to the University President, University Vice Presidents, President&apos;s Office Chairman, and Peace Forum President (excluding System Administrators).
                  </p>
                  <label>Approval &amp; distribution note (optional)
                    <textarea
                      rows={3}
                      maxLength={2000}
                      value={approvalNote}
                      onChange={(event) => setApprovalNote(event.target.value)}
                      placeholder="Optional directives or notes for university leadership."
                    />
                  </label>
                  {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
                  <div className="user-dialog-actions">
                    <button
                      type="button"
                      className="user-primary-button"
                      disabled={actionBusy}
                      onClick={() => void approveAsUniversityPresident()}
                    >
                      <CheckCircle2 size={14} aria-hidden="true" />
                      {actionBusy ? "Approving…" : "Approve & distribute"}
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="user-dialog-actions">
                {canEdit(viewing) ? (
                  <button type="button" className="user-primary-button" onClick={() => openEdit(viewing)}>Edit and resubmit</button>
                ) : null}
                <button type="button" className="user-secondary-button" onClick={() => setViewing(undefined)}>Close</button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}