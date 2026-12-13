"use client";

import { Plus, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { InfiniteScrollSentinel } from "./infinite-scroll-sentinel";
import type { FormEvent } from "react";
import { formatAuditEvent } from "@/lib/audit-formatter";
import { RowActionMenu } from "./row-action-menu";

type Person = { id: string; fullName: string; username: string };
type DistributionRecipient = {
  id: string;
  fullName: string;
  username: string;
  roleName: string;
};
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
  forwardedAt?: string | null;
  forwardedBy?: Person | null;
  forwardNote?: string | null;
  presidentApprovedAt?: string | null;
  presidentApprovedBy?: Person | null;
  presidentNote?: string | null;
  distributedToUserIds?: string[];
  distributedRecipients?: DistributionRecipient[];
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
  canForward: boolean;
  canDistribute: boolean;
  isLeadershipViewer: boolean;
  distributionRecipients: DistributionRecipient[];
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
  ACTIONED: "Actioned",
  ARCHIVED: "Archived",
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

export function InformationWorkspace({ currentUserId }: { currentUserId: string }) {
  const [options, setOptions] = useState<Options>();
  const [list, setList] = useState<ListResult>();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const requestSeq = useRef(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Submission>();
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  const [viewing, setViewing] = useState<Submission>();
  const [note, setNote] = useState("");
  const [forwardNote, setForwardNote] = useState("");
  const [distributeNote, setDistributeNote] = useState("");
  const [selectedRecipientIds, setSelectedRecipientIds] = useState<string[]>([]);
  const [workflowBusy, setWorkflowBusy] = useState(false);

  const load = useCallback(async (pageNum = 1, reset = true) => {
    const seq = ++requestSeq.current;
    if (reset) {
      setLoading(true);
      setLoadingMore(false);
    } else {
      setLoadingMore(true);
    }
    setError("");
    try {
      const params = new URLSearchParams({ page: String(pageNum), pageSize: "10" });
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
      if (seq === requestSeq.current) {
        if (reset) setLoading(false);
        else setLoadingMore(false);
      }
    }
  }, [search, status]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    void load(page + 1, false);
  }, [hasMore, load, loading, loadingMore, page]);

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
    setDistributeNote("");
    setSelectedRecipientIds(
      options?.distributionRecipients?.map((recipient) => recipient.id) ?? [],
    );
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
        setNotice("Submission updated and sent back for review.");
      } else {
        await infoRequest("/api/information", {
          method: "POST",
          body: JSON.stringify(form),
        });
        setNotice("Information submitted for review.");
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
    setWorkflowBusy(true);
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
      setWorkflowBusy(false);
    }
  }

  async function forwardToLeadership() {
    if (!viewing) return;
    setWorkflowBusy(true);
    setError("");
    setNotice("");
    try {
      await infoRequest(`/api/information/${encodeURIComponent(viewing.id)}/forward`, {
        method: "POST",
        body: JSON.stringify({ note: forwardNote.trim() || undefined }),
      });
      setViewing(undefined);
      setNotice("Information formally forwarded to university leadership.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to forward information.");
    } finally {
      setWorkflowBusy(false);
    }
  }

  async function distributeToLeadership() {
    if (!viewing) return;
    if (selectedRecipientIds.length === 0) {
      setError("Select at least one authorized recipient.");
      return;
    }
    setWorkflowBusy(true);
    setError("");
    setNotice("");
    try {
      await infoRequest(`/api/information/${encodeURIComponent(viewing.id)}/distribute`, {
        method: "POST",
        body: JSON.stringify({
          recipientIds: selectedRecipientIds,
          note: distributeNote.trim() || undefined,
        }),
      });
      setViewing(undefined);
      setNotice("Forwarded information approved and distributed to selected university leaders.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to distribute information.");
    } finally {
      setWorkflowBusy(false);
    }
  }

  function toggleRecipient(id: string) {
    setSelectedRecipientIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  const canEdit = (item: Submission) =>
    item.createdById === currentUserId &&
    (item.status === "RETURNED" || item.status === "DETAILS_REQUESTED");

  return (
    <section className="user-management" aria-labelledby="information-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="information-title">Information Flow</h1>
          <p>
            {options?.isLeadershipViewer
              ? "Review Peace Forum submissions formally forwarded by the Peace Forum President."
              : options?.canReview
                ? "Review Peace Forum submissions and formally forward approved items to university leadership."
                : "Submit Peace Forum updates and track review and leadership forwarding."}
          </p>
        </div>
        {options?.canSubmit ? (
          <button className="user-primary-button" type="button" onClick={openCreate}>
            <Plus size={16} aria-hidden="true" />
            Submit information
          </button>
        ) : null}
      </div>

      {list ? (
        <p className="user-alert" role="status">
          Pending: <strong>{list.summary.pending}</strong> · Needs attention:{" "}
          <strong>{list.summary.needsAttention}</strong> · Approved:{" "}
          <strong>{list.summary.approved}</strong>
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
              type="search"
              placeholder="Search title, description or ID"
              aria-label="Search information submissions"
              value={search}
              onChange={(event) => {
                setPage(1);
                setSearch(event.target.value);
              }}
            />
          </div>
          <select
            aria-label="Filter by status"
            value={status}
            onChange={(event) => {
              setPage(1);
              setStatus(event.target.value);
            }}
          >
            <option value="">All statuses</option>
            {Object.entries(statusLabels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th scope="col">Title</th>
                <th scope="col">Category</th>
                <th scope="col">Campus</th>
                <th scope="col">Priority</th>
                <th scope="col">Status</th>
                <th scope="col">Leadership Forwarding</th>
                <th scope="col">Submitted by</th>
                <th scope="col">Date</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} className="user-table-message">Loading…</td></tr>
              ) : !list || list.items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="user-table-message">
                    {options?.isLeadershipViewer
                      ? "No information items have been formally forwarded to you yet."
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
                    <span className={`user-status ${item.status === "APPROVED" ? "user-status-active" : "user-status-inactive"}`}>
                      {statusLabels[item.status] ?? item.status}
                    </span>
                  </td>
                  <td>
                    {item.presidentApprovedAt ? (
                      <span className="user-status user-status-approved">Distributed</span>
                    ) : item.forwardedAt ? (
                      <span className="user-status user-status-pending_approval">Forwarded</span>
                    ) : (
                      <span className="user-table-secondary">Peace Forum Internal</span>
                    )}
                  </td>
                  <td>{item.createdBy.fullName}</td>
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
                <div><dt>Information ID</dt><dd>{viewing.id}</dd></div>
                <div><dt>Status</dt><dd>{statusLabels[viewing.status] ?? viewing.status}</dd></div>
                <div><dt>Category</dt><dd>{viewing.category}</dd></div>
                <div><dt>Priority</dt><dd>{viewing.priority}</dd></div>
                <div><dt>Campus</dt><dd>{viewing.campus.name}</dd></div>
                <div><dt>Submitted by</dt><dd>{viewing.createdBy.fullName}</dd></div>
                <div>
                  <dt>Forwarded to leadership</dt>
                  <dd>
                    {viewing.forwardedAt
                      ? `${viewing.forwardedBy?.fullName ?? "Peace Forum President"} (${new Date(viewing.forwardedAt).toLocaleString()})`
                      : "Not forwarded (Peace Forum internal)"}
                  </dd>
                </div>
                <div>
                  <dt>Presidential approval</dt>
                  <dd>
                    {viewing.presidentApprovedAt
                      ? `${viewing.presidentApprovedBy?.fullName ?? "University President"} (${new Date(viewing.presidentApprovedAt).toLocaleString()})`
                      : "Pending presidential distribution"}
                  </dd>
                </div>
              </dl>

              {viewing.forwardNote ? (
                <p className="user-alert" style={{ marginTop: 12 }}>
                  <strong>Forwarding note:</strong> {viewing.forwardNote}
                </p>
              ) : null}
              {viewing.presidentNote ? (
                <p className="user-alert is-success" style={{ marginTop: 8 }}>
                  <strong>University President note:</strong> {viewing.presidentNote}
                </p>
              ) : null}
              {viewing.distributedRecipients && viewing.distributedRecipients.length > 0 ? (
                <p className="user-field-hint" style={{ marginTop: 8 }}>
                  <strong>Distributed to:</strong>{" "}
                  {viewing.distributedRecipients
                    .map((recipient) => `${recipient.fullName} (${recipient.roleName})`)
                    .join(", ")}
                </p>
              ) : null}

              <p style={{ whiteSpace: "pre-wrap", margin: "14px 0" }}>{viewing.content}</p>

              <h3 className="user-history-title">Approval &amp; Forwarding History</h3>
              {viewing.history && viewing.history.length > 0 ? (
                <ul className="user-history-list">
                  {viewing.history.map((entry) => {
                    const formatted = formatAuditEvent({
                      action: entry.action,
                      entityType: "InformationSubmission",
                      detail: entry.detail,
                      actorName: entry.actor?.fullName,
                    });
                    return (
                      <li key={entry.id}>
                        <strong>{formatted.title}</strong>
                        <span>{entry.actor?.fullName ?? "System"}</span>
                        <time>{new Date(entry.createdAt).toLocaleString()}</time>
                        {entry.detail?.note ? <span>Note: {entry.detail.note}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="user-empty-history">No workflow history recorded yet.</p>
              )}

              {options?.canReview && viewing.status === "PENDING" ? (
                <div className="info-forwarding-box">
                  <label>Note (required to reject, return or request details)
                    <textarea rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
                  </label>
                  {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
                  <div className="user-dialog-actions">
                    <button type="button" className="user-secondary-button" disabled={workflowBusy} onClick={() => void review("DETAILS_REQUESTED")}>Request details</button>
                    <button type="button" className="user-secondary-button" disabled={workflowBusy} onClick={() => void review("RETURNED")}>Return</button>
                    <button type="button" className="user-secondary-button" disabled={workflowBusy} onClick={() => void review("REJECTED")}>Reject</button>
                    <button type="button" className="user-primary-button" disabled={workflowBusy} onClick={() => void review("APPROVED")}>Approve</button>
                  </div>
                </div>
              ) : null}

              {options?.canForward && viewing.status === "APPROVED" && !viewing.forwardedAt ? (
                <div className="info-forwarding-box">
                  <strong>Forward to University Leadership</strong>
                  <p className="user-field-hint" style={{ margin: 0 }}>
                    Only the Peace Forum President may formally forward approved information to the University President and President&apos;s Office.
                  </p>
                  <label>Forwarding note (optional)
                    <textarea rows={2} maxLength={2000} value={forwardNote} onChange={(event) => setForwardNote(event.target.value)} placeholder="Add context for University Leadership…" />
                  </label>
                  {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
                  <div className="user-dialog-actions">
                    <button
                      type="button"
                      className="user-primary-button"
                      disabled={workflowBusy}
                      onClick={() => void forwardToLeadership()}
                    >
                      <Send size={14} aria-hidden="true" />
                      {workflowBusy ? "Forwarding…" : "Forward to University Leadership"}
                    </button>
                  </div>
                </div>
              ) : null}

              {options?.canDistribute && viewing.forwardedAt && !viewing.presidentApprovedAt ? (
                <div className="info-forwarding-box">
                  <strong>University President Approval &amp; Distribution</strong>
                  <p className="user-field-hint" style={{ margin: 0 }}>
                    Select the authorized university leadership recipients who should receive this forwarded report (System Administrators are excluded).
                  </p>
                  <div className="info-recipient-checklist">
                    {options.distributionRecipients.map((recipient) => (
                      <label key={recipient.id} className="info-recipient-option">
                        <input
                          type="checkbox"
                          checked={selectedRecipientIds.includes(recipient.id)}
                          onChange={() => toggleRecipient(recipient.id)}
                        />
                        <span>
                          <strong>{recipient.fullName}</strong>
                          <small>{recipient.roleName}</small>
                        </span>
                      </label>
                    ))}
                  </div>
                  <label>Approval &amp; distribution note (optional)
                    <textarea rows={2} maxLength={2000} value={distributeNote} onChange={(event) => setDistributeNote(event.target.value)} placeholder="Add directives or remarks…" />
                  </label>
                  {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
                  <div className="user-dialog-actions">
                    <button
                      type="button"
                      className="user-primary-button"
                      disabled={workflowBusy}
                      onClick={() => void distributeToLeadership()}
                    >
                      <Send size={14} aria-hidden="true" />
                      {workflowBusy ? "Distributing…" : "Approve & Distribute"}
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