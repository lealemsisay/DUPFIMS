"use client";

import { ArrowLeft, ChevronRight, Plus, RefreshCw, UserPlus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { PasswordInput } from "./password-input";
import { ProfilePhotoImage } from "./profile-photo-image";
import { ReadableErrorAlert } from "./readable-error-alert";
import { RowActionMenu } from "./row-action-menu";
import { apiError } from "@/lib/readable-errors";

type UserOption = { id: string; name: string };
type CampusOption = { id: string; name: string; code: string };
type PositionOption = { id: string; positionNumber: number; title: string };
type AccountRequestOptions = {
  roles: UserOption[];
  campuses: CampusOption[];
  organizationalUnits: UserOption[];
  positions?: PositionOption[];
};
type RequestDecision = {
  id: string;
  action: string;
  reason: string;
  previousStatus?: string | null;
  newStatus?: string | null;
  createdAt: string;
  actor: { id: string; username: string; fullName: string };
};
type RequestRecord = {
  id: string;
  username: string;
  email: string;
  fullName: string;
  phoneNumber: string | null;
  role: UserOption;
  campus: CampusOption | null;
  organizationalUnit: UserOption | null;
  positionId?: string | null;
  position?: { id: string; positionNumber: number; title: string; isActive: boolean } | null;
  status:
    | "PENDING_APPROVAL"
    | "APPROVED"
    | "REJECTED"
    | "RETURNED_FOR_CORRECTION";
  decisionReason: string | null;
  createdAt: string;
  requester: { id: string; username: string; fullName: string; email: string | null };
  approvedUser: { id: string; username: string; status: string } | null;
  decisions?: RequestDecision[];
};
type DirectoryUser = {
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  status: string;
  createdAt: string;
  hasPhoto?: boolean;
  roles: Array<{ role: UserOption }>;
  campuses: Array<{ campus: CampusOption }>;
};
type RequestForm = {
  fullName: string;
  username: string;
  email: string;
  phoneNumber: string;
  password: string;
  confirmPassword: string;
  roleId: string;
  campusId: string;
  organizationalUnitId: string;
  positionId: string;
};

const emptyForm: RequestForm = {
  fullName: "",
  username: "",
  email: "",
  phoneNumber: "",
  password: "",
  confirmPassword: "",
  roleId: "",
  campusId: "",
  organizationalUnitId: "",
  positionId: "",
};

const universityWideRoleNames = new Set([
  "Peace Forum President",
  "Peace Forum Vice President",
  "University President",
  "University Vice President",
  "President's Office Chairman",
]);

/** Fetch every matching directory record in safe incremental chunks (no drop). */
async function fetchAllDirectoryUsers(): Promise<{ ok: boolean; users: DirectoryUser[] }> {
  const accumulated: DirectoryUser[] = [];
  let pageNum = 1;
  let totalPages = 1;
  try {
    while (pageNum <= totalPages) {
      const response = await fetch(
        `/api/user-directory?page=${pageNum}&pageSize=100`,
        { cache: "no-store" },
      );
      if (!response.ok) return { ok: accumulated.length > 0, users: accumulated };
      const data = (await response.json().catch(() => ({}))) as {
        users?: DirectoryUser[];
        pagination?: { totalPages?: number };
      };
      accumulated.push(...(data.users ?? []));
      totalPages = data.pagination?.totalPages ?? 1;
      pageNum += 1;
    }
    return { ok: true, users: accumulated };
  } catch {
    return { ok: accumulated.length > 0, users: accumulated };
  }
}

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
    throw apiError(response.status, result, result?.error ?? `Request failed (${response.status}).`);
  }
  if (!result) throw apiError(response.status, null, "The server returned an invalid response.", "Server Error");
  return result;
}

function requestStatus(status: RequestRecord["status"]) {
  return status.replaceAll("_", " ");
}

function approverLabelForRole(roleName?: string) {
  if (!roleName) return "the designated approving authority";
  if (
    roleName === "University Vice President" ||
    roleName === "Peace Forum President" ||
    roleName === "President's Office Chairman" ||
    roleName === "President's Office Staff"
  ) {
    return "the University President";
  }
  return "the President's Office";
}

function accountStatusSummary(request: RequestRecord) {
  const accountStatus = request.approvedUser?.status;
  if (request.status === "PENDING_APPROVAL") {
    return `Pending ${approverLabelForRole(request.role.name)} authorization — cannot sign in until approved.`;
  }
  if (request.status === "RETURNED_FOR_CORRECTION") {
    return `${request.decisionReason ?? "Returned for correction."} (Account remains pending authorization.)`;
  }
  if (request.status === "REJECTED") {
    return `${request.decisionReason ?? "Rejected."} (Account rejected; sign-in blocked.)`;
  }
  if (accountStatus === "ACTIVE") {
    return "Account active; first login requires password change.";
  }
  return request.decisionReason ?? "Awaiting decision.";
}

function generatePassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#";
  const random = new Uint32Array(12);
  crypto.getRandomValues(random);
  return Array.from(random, (value) => alphabet[value % alphabet.length]).join("");
}

export type AccountRequestSection = "requests" | "approved-directory";

export function AccountRequestWorkspace({
  section = "requests",
}: {
  section?: AccountRequestSection;
}) {
  const [options, setOptions] = useState<AccountRequestOptions>();
  const [requests, setRequests] = useState<RequestRecord[]>([]);
  const [users, setUsers] = useState<DirectoryUser[]>([]);
  const [directoryVisible, setDirectoryVisible] = useState(true);
  const [form, setForm] = useState<RequestForm>(emptyForm);
  const [editingRequest, setEditingRequest] = useState<string>();
  const [formOpen, setFormOpen] = useState(false);
  const [historyRequest, setHistoryRequest] = useState<RequestRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const unitRoles = useMemo(
    () =>
      new Set([
        "Peace Values Education",
        "Women Affairs",
        "Media and Communication",
        "Rapid Response and Early Warning",
        "Command Post",
        "Campus Police",
      ]),
    [],
  );
  const selectedRole = options?.roles.find((role) => role.id === form.roleId);
  const requiresUnit = Boolean(selectedRole && unitRoles.has(selectedRole.name));
  const requiresPosition = selectedRole?.name === "University Vice President";
  const universityWide = Boolean(
    selectedRole && universityWideRoleNames.has(selectedRole.name),
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [requestResult, requestOptions, directoryData] = await Promise.all([
        requestJson<{ requests: RequestRecord[] }>("/api/account-requests"),
        requestJson<AccountRequestOptions>("/api/account-requests/options"),
        fetchAllDirectoryUsers(),
      ]);
      setRequests(requestResult.requests);
      setOptions(requestOptions);
      if (directoryData.ok) {
        setUsers(directoryData.users);
        setDirectoryVisible(true);
      } else {
        setUsers([]);
        setDirectoryVisible(false);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load account information.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function startCreate() {
    const firstRole = options?.roles[0];
    const unit = firstRole
      ? options?.organizationalUnits.find((item) => item.name === firstRole.name)
      : undefined;
    setEditingRequest(undefined);
    setForm({
      ...emptyForm,
      roleId: firstRole?.id ?? "",
      organizationalUnitId: unit?.id ?? "",
    });
    setError("");
    setNotice("");
    setFormOpen(true);
  }

  function startCorrection(request: RequestRecord) {
    setEditingRequest(request.id);
    setForm({
      ...emptyForm,
      fullName: request.fullName,
      username: request.username,
      email: request.email,
      phoneNumber: request.phoneNumber ?? "",
      roleId: request.role.id,
      campusId: request.campus?.id ?? "",
      organizationalUnitId: request.organizationalUnit?.id ?? "",
      positionId: request.positionId ?? request.position?.id ?? "",
    });
    setError("");
    setFormOpen(true);
  }

  function setField<K extends keyof RequestForm>(key: K, value: RequestForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (form.password !== form.confirmPassword) {
      setError("Password and confirmation must match.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        fullName: form.fullName,
        username: form.username,
        email: form.email,
        phoneNumber: form.phoneNumber,
        password: form.password,
        roleId: form.roleId,
        campusId: universityWide ? null : form.campusId || null,
        organizationalUnitId: requiresUnit ? form.organizationalUnitId || null : null,
        positionId: requiresPosition ? form.positionId || null : null,
        mustChangePassword: true,
      };
      await requestJson(
        editingRequest
          ? `/api/account-requests/${encodeURIComponent(editingRequest)}`
          : "/api/account-requests",
        {
          method: editingRequest ? "PUT" : "POST",
          body: JSON.stringify(payload),
        },
      );
      setFormOpen(false);
      const approverLabel = approverLabelForRole(selectedRole?.name);
      setNotice(
        editingRequest
          ? `The corrected account request was resubmitted for ${approverLabel} authorization.`
          : `Account request submitted. The account remains pending until authorized by ${approverLabel}.`,
      );
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to submit the account request.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="user-management" aria-labelledby="account-requests-title">
      {section !== "requests" ? (
        <nav className="nested-breadcrumb" aria-label="Breadcrumb">
          <Link className="nested-breadcrumb-link" href="/dashboard/account-requests">
            <ArrowLeft size={14} aria-hidden="true" />
            Account Requests · My Requests
          </Link>
          <span aria-hidden="true">/</span>
          <span className="nested-breadcrumb-current">Approved Account Directory</span>
        </nav>
      ) : null}

      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="account-requests-title">
            {section === "approved-directory"
              ? "Approved Account Directory"
              : "Account Requests"}
          </h1>
          <p>
            {section === "approved-directory"
              ? "Approved accounts within your authorized request scope."
              : "Submit pending Peace Forum and leadership account requests to their designated approving authority and track decisions."}
          </p>
        </div>
        <div className="user-management-heading-actions">
          <button
            type="button"
            className="user-icon-button"
            onClick={() => void load()}
            aria-label="Refresh account data"
          >
            <RefreshCw size={16} />
          </button>
          <button className="user-primary-button" type="button" onClick={startCreate}>
            <UserPlus size={16} aria-hidden="true" />
            Submit account request
          </button>
        </div>
      </div>

      {directoryVisible ? (
        <nav className="nested-page-nav" aria-label="Account request pages">
          <Link
            href="/dashboard/account-requests"
            className={`nested-page-card${section === "requests" ? " is-active" : ""}`}
            aria-current={section === "requests" ? "page" : undefined}
          >
            <span className="nested-page-card-copy">
              <span className="nested-page-card-title">My Requests</span>
              <span className="nested-page-card-subtitle">Submitted requests &amp; corrections</span>
            </span>
            <span className="nested-page-card-meta">
              <span className="nested-page-count">{requests.length}</span>
              <ChevronRight size={15} aria-hidden="true" />
            </span>
          </Link>
          <Link
            href="/dashboard/account-requests/approved-directory"
            className={`nested-page-card${section === "approved-directory" ? " is-active" : ""}`}
            aria-current={section === "approved-directory" ? "page" : undefined}
          >
            <span className="nested-page-card-copy">
              <span className="nested-page-card-title">Approved Account Directory</span>
              <span className="nested-page-card-subtitle">Authorized accounts in scope</span>
            </span>
            <span className="nested-page-card-meta">
              <span className="nested-page-count">{users.length}</span>
              <ChevronRight size={15} aria-hidden="true" />
            </span>
          </Link>
        </nav>
      ) : null}

      {error && !formOpen ? <ReadableErrorAlert message={error} fallback="Unable to load account information." /> : null}
      {notice ? <p className="user-alert is-success" role="status">{notice}</p> : null}

      {section === "requests" ? (
        <section className="user-list-card" aria-label="Submitted account requests">
          <h2 className="user-history-title">My requests</h2>
          {loading ? (
            <p className="user-table-message">Loading account requests…</p>
          ) : requests.length === 0 ? (
            <p className="user-table-message">You have not submitted any account requests.</p>
          ) : (
            <div className="user-table-wrap">
              <table className="user-table">
                <thead>
                  <tr>
                    <th scope="col">Proposed account</th>
                    <th scope="col">Role / position</th>
                    <th scope="col">Campus / unit</th>
                    <th scope="col">Status</th>
                    <th scope="col">Submitted</th>
                    <th scope="col">Decision / action</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((request) => (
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
                      <td>
                        {request.campus?.name ?? "All Campuses"}
                        {request.organizationalUnit ? (
                          <span className="user-table-secondary">{request.organizationalUnit.name}</span>
                        ) : null}
                      </td>
                      <td>
                        <span className={`user-status user-status-${request.status.toLocaleLowerCase("en-US")}`}>
                          {requestStatus(request.status)}
                        </span>
                        {request.approvedUser ? (
                          <span className="user-table-secondary">
                            Account: {request.approvedUser.status.replaceAll("_", " ")}
                          </span>
                        ) : null}
                      </td>
                      <td>{new Date(request.createdAt).toLocaleString()}</td>
                      <td>
                        <span>{accountStatusSummary(request)}</span>
                        <RowActionMenu
                          label={`${request.fullName} account request`}
                          actions={[
                            {
                              label: "View authorization history",
                              onSelect: () => setHistoryRequest(request),
                            },
                            ...(request.status === "RETURNED_FOR_CORRECTION"
                              ? [
                                  {
                                    label: "Correct and resubmit",
                                    onSelect: () => startCorrection(request),
                                  },
                                ]
                              : []),
                          ]}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {section === "approved-directory" ? (
        directoryVisible ? (
          <section className="user-list-card" aria-label="Approved account directory">
            <h2 className="user-history-title">Approved account directory</h2>
            {loading ? (
              <p className="user-table-message">Loading approved accounts…</p>
            ) : users.length === 0 ? (
              <p className="user-table-message">No approved accounts are available in your authorized scope.</p>
            ) : (
              <div className="user-table-wrap">
                <table className="user-table">
                  <thead>
                    <tr>
                      <th scope="col">Name / username</th>
                      <th scope="col">Email</th>
                      <th scope="col">Role</th>
                      <th scope="col">Campus</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((user) => (
                      <tr key={user.id}>
                        <td>
                          <span className="user-name-cell">
                            <span className="messaging-avatar" aria-hidden="true">
                              <ProfilePhotoImage userId={user.id} hasPhoto={user.hasPhoto} name={user.fullName} size={32} fallback={user.fullName.slice(0, 1).toUpperCase()} />
                            </span>
                            <span><strong>{user.fullName}</strong><span className="user-table-secondary">@{user.username}</span></span>
                          </span>
                        </td>
                        <td>{user.email ?? "—"}</td>
                        <td>{user.roles.map(({ role }) => role.name).join(", ")}</td>
                        <td>{user.campuses.map(({ campus }) => campus.name).join(", ") || "All Campuses"}</td>
                        <td><span className={`user-status user-status-${user.status.toLocaleLowerCase("en-US")}`}>{user.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : (
          <section className="user-list-card" aria-label="Approved account directory">
            <p className="user-table-message">Approved account directory is not available for this account.</p>
          </section>
        )
      ) : null}

      {historyRequest ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setHistoryRequest(null)}>
          <section
            className="user-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="account-request-history-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="user-dialog-header">
              <h2 id="account-request-history-title">Authorization history</h2>
              <button type="button" className="user-icon-button" onClick={() => setHistoryRequest(null)} aria-label="Close dialog">×</button>
            </header>
            <div className="user-detail-content">
              <dl className="user-detail-grid">
                <div><dt>Full name</dt><dd>{historyRequest.fullName}</dd></div>
                <div><dt>Username</dt><dd>@{historyRequest.username}</dd></div>
                <div><dt>Role</dt><dd>{historyRequest.role.name}</dd></div>
                <div><dt>Position</dt><dd>{historyRequest.position?.title ?? "—"}</dd></div>
                <div><dt>Request status</dt><dd>{requestStatus(historyRequest.status)}</dd></div>
                <div><dt>Account status</dt><dd>{historyRequest.approvedUser?.status.replaceAll("_", " ") ?? "—"}</dd></div>
              </dl>
              <h3 className="user-history-title">Decisions</h3>
              {!historyRequest.decisions || historyRequest.decisions.length === 0 ? (
                <p className="user-empty-history">No decisions recorded yet.</p>
              ) : (
                <ol className="user-history-list">
                  {historyRequest.decisions.map((decision) => (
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
              )}
            </div>
          </section>
        </div>
      ) : null}

      {formOpen ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setFormOpen(false)}>
          <section
            className="user-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="account-request-form-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="user-dialog-header">
              <h2 id="account-request-form-title">{editingRequest ? "Correct account request" : "Submit account request"}</h2>
              <button type="button" className="user-icon-button" onClick={() => setFormOpen(false)} aria-label="Close dialog">×</button>
            </header>
            <form className="user-form" onSubmit={submit}>
              <p className="user-dialog-copy">
                Pending accounts cannot sign in or receive roles until authorized by{" "}
                {approverLabelForRole(selectedRole?.name)}.
              </p>
              <div className="user-form-grid">
                <label>Full name<input required minLength={2} maxLength={160} value={form.fullName} onChange={(event) => setField("fullName", event.target.value)} autoComplete="name" /></label>
                <label>Username<input required minLength={3} maxLength={64} pattern="(?:[A-Za-z0-9._]|-)+" value={form.username} onChange={(event) => setField("username", event.target.value)} autoComplete="username" /><span className="user-field-hint">3–64 characters; use letters, numbers, periods, underscores, or hyphens.</span></label>
                <label>Email address<input required type="email" maxLength={254} value={form.email} onChange={(event) => setField("email", event.target.value)} autoComplete="email" /></label>
                <label>Phone number<input type="tel" maxLength={32} value={form.phoneNumber} onChange={(event) => setField("phoneNumber", event.target.value)} autoComplete="tel" /></label>
                <label>Requested role<select required value={form.roleId} onChange={(event) => {
                  const roleId = event.target.value;
                  const roleName = options?.roles.find((role) => role.id === roleId)?.name;
                  const unit = options?.organizationalUnits.find((item) => item.name === roleName);
                  setField("roleId", roleId);
                  setField("organizationalUnitId", unit?.id ?? "");
                  setField("positionId", "");
                  if (roleName && universityWideRoleNames.has(roleName)) {
                    setField("campusId", "");
                  }
                }}><option value="">Select a role</option>{options?.roles.map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
                {requiresPosition ? (
                  <label>
                    University Vice President position
                    <span className="user-required-note">Required - assigned upon University President authorization</span>
                    <select required value={form.positionId} onChange={(event) => setField("positionId", event.target.value)}>
                      <option value="">Select a position</option>
                      {options?.positions?.map((position) => (
                        <option value={position.id} key={position.id}>{position.title}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label>
                  Campus assignment
                  {universityWide ? (
                    <>
                      <span className="user-required-note">This role serves all campuses</span>
                      <select disabled value=""><option value="">All Campuses</option></select>
                    </>
                  ) : (
                    <>
                      {requiresUnit ? <span className="user-required-note">Required for this role</span> : null}
                      <select required={requiresUnit} value={form.campusId} onChange={(event) => setField("campusId", event.target.value)}>
                        <option value="">All Campuses</option>
                        {options?.campuses.map((campus) => <option value={campus.id} key={campus.id}>{campus.name} ({campus.code})</option>)}
                      </select>
                    </>
                  )}
                </label>
                {requiresUnit ? (
                  <label>Organizational unit<select required value={form.organizationalUnitId} onChange={(event) => setField("organizationalUnitId", event.target.value)}><option value="">Select a unit</option>{options?.organizationalUnits.map((unit) => <option value={unit.id} key={unit.id}>{unit.name}</option>)}</select></label>
                ) : null}
                <label>Initial password<span className="user-field-hint">6–12 characters; stored only as a bcrypt hash. The user must change it at first login.</span><PasswordInput required minLength={6} maxLength={12} value={form.password} onChange={(event) => setField("password", event.target.value)} autoComplete="new-password" /></label>
                <label>Confirm password<PasswordInput required minLength={6} maxLength={12} value={form.confirmPassword} onChange={(event) => setField("confirmPassword", event.target.value)} autoComplete="new-password" /></label>
                <div className="user-password-generate"><button type="button" onClick={() => {
                  const generated = generatePassword();
                  setField("password", generated);
                  setField("confirmPassword", generated);
                }}>Generate password</button><span>Generated only in this browser.</span></div>
              </div>
              {error ? <ReadableErrorAlert message={error} /> : null}
              <div className="user-dialog-actions">
                <button type="button" className="user-secondary-button" onClick={() => setFormOpen(false)}>Cancel</button>
                <button type="submit" className="user-primary-button" disabled={saving}>{saving ? "Submitting…" : editingRequest ? "Resubmit request" : <><Plus size={15} /> Submit request</>}</button>
              </div>
            </form>
          </section>
        </div>
      ) : null}
    </section>
  );
}
