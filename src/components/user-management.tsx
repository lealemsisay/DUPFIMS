"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ChevronRight,
  Download,
  Plus,
  RefreshCw,
  Search,
  Shield,
  UserPlus,
  X,
} from "lucide-react";
import Link from "next/link";
import { InfiniteScrollSentinel } from "./infinite-scroll-sentinel";
import { PasswordInput } from "./password-input";
import { ProfilePhotoImage } from "./profile-photo-image";
import { ReadableErrorAlert } from "./readable-error-alert";
import { RowActionMenu } from "./row-action-menu";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { formatAuditEntry } from "@/lib/audit-formatter";
import { apiError } from "@/lib/readable-errors";

type UserStatus = "ACTIVE" | "INACTIVE" | "SUSPENDED" | "LOCKED" | "ARCHIVED";
type ManageableStatus = Exclude<UserStatus, "LOCKED">;

const userStatusLabels: Record<UserStatus, string> = {
  ACTIVE: "Active",
  INACTIVE: "Deactivated",
  SUSPENDED: "Suspended",
  LOCKED: "Locked",
  ARCHIVED: "Archived",
};

const requestStatusLabels: Record<string, string> = {
  PENDING_APPROVAL: "Pending",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  RETURNED_FOR_CORRECTION: "Returned for correction",
};
type Assignment = {
  id: string;
  name: string;
  code?: string;
  createAllowed?: boolean;
  changeAllowed?: boolean;
  isActive?: boolean;
};
type ManagedUser = {
  id: string;
  username: string;
  email: string | null;
  fullName: string;
  phoneNumber: string | null;
  status: UserStatus;
  mustChangePassword: boolean;
  isProtectedAccount: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  roles: Array<{ role: Assignment }>;
  campuses: Array<{ campus: Assignment }>;
  organizationalUnits: Array<{ organizationalUnit: Assignment }>;
  universityVicePresidentPosition: {
    id: string;
    title: string;
    isActive: boolean;
  } | null;
  hasPhoto?: boolean;
};
type UserOptions = {
  roles: Assignment[];
  campuses: Assignment[];
  organizationalUnits: Assignment[];
  positions?: UniversityVicePresidentPosition[];
};
type UserManagerRole =
  | "System Administrator"
  | "Peace Forum President"
  | "University President";
export type UserManagementSection =
  | "authorized"
  | "approved-accounts"
  | "pending-requests"
  | "rejected-requests"
  | "positions";
type AuditEntry = {
  id: string;
  action: string;
  detail: unknown;
  createdAt: string;
  actor: { id: string; username: string; fullName: string } | null;
};
type Delegation = {
  id: string;
  startsAt: string;
  endsAt: string;
  revokedAt: string | null;
  campus: Assignment;
  grantor: { fullName: string; username: string };
};
type UserForm = {
  username: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  campusId: string;
  organizationalUnitId: string;
};
type Panel = "view" | "edit" | "username" | "role" | "reset" | null;
type SortKey =
  | "name"
  | "role"
  | "campus"
  | "status"
  | "createdAt"
  | "lastLogin";
type SortDirection = "asc" | "desc";

type UniversityVicePresidentPosition = {
  id: string;
  title: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  assignedUser: {
    id: string;
    username: string;
    fullName: string;
    email: string | null;
    status: string;
  } | null;
};

type PositionPanel =
  | "view"
  | "edit"
  | "assign"
  | "reassign"
  | "succession"
  | "title"
  | "description"
  | "history"
  | null;

type CreateForm = {
  fullName: string;
  username: string;
  email: string;
  phoneNumber: string;
  roleId: string;
  campusId: string;
  positionId: string;
  password: string;
  passwordConfirmation: string;
};

type AccountRequestSummary = {
  id: string;
  username: string;
  email: string;
  fullName: string;
  phoneNumber: string | null;
  role: { id: string; name: string };
  campus: { id: string; name: string; code: string } | null;
  organizationalUnit: { id: string; name: string } | null;
  status: string;
  decisionReason: string | null;
  createdAt: string;
  requester: { id: string; username: string; fullName: string; email: string | null };
  decisions: Array<{
    id: string;
    action: string;
    reason: string;
    createdAt: string;
    actor: { id: string; username: string; fullName: string };
  }>;
};

const emptyForm: UserForm = {
  username: "",
  fullName: "",
  email: "",
  phoneNumber: "",
  campusId: "",
  organizationalUnitId: "",
};

const emptyCreateForm: CreateForm = {
  fullName: "",
  username: "",
  email: "",
  phoneNumber: "",
  roleId: "",
  campusId: "",
  positionId: "",
  password: "",
  passwordConfirmation: "",
};

const fetchPageSize = 50; // server chunk size for safe incremental loading (not a paging UI)

const universityWideRoleNames = new Set([
  "Peace Forum President",
  "Peace Forum Vice President",
  "University President",
  "President's Office Chairman",
  "University Vice President",
]);

const campusSpecificRoleNames = new Set([
  "Peace Forum Secretary",
  "Secretary",
]);

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : "Never";
}

function CampusOptions({
  campuses,
  emptyLabel,
}: {
  campuses: Assignment[];
  emptyLabel: string;
}) {
  return (
    <>
      <option value="">{emptyLabel}</option>
      {campuses.map((campus) => (
        <option
          value={campus.id}
          key={campus.id}
          disabled={campus.isActive === false}
        >
          {campus.name} ({campus.code})
          {campus.isActive === false ? " — inactive" : ""}
        </option>
      ))}
    </>
  );
}

function roleName(user: ManagedUser) {
  return user.roles.map(({ role }) => role.name).join(", ") || "No role";
}

function unitName(user: ManagedUser) {
  return (
    user.organizationalUnits
      .map(({ organizationalUnit }) => organizationalUnit.name)
      .join(", ") || "—"
  );
}

function campusName(user: ManagedUser) {
  return (
    user.campuses
      .map(({ campus }) => campus.name)
      .join(", ") || "All Campuses"
  );
}

function generatePassword() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#";
  const random = new Uint32Array(12);
  crypto.getRandomValues(random);
  return Array.from(random, (value) => alphabet[value % alphabet.length]).join("");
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
  const payload = (await response.json().catch(() => null)) as
    | ({ error?: string } & T)
    | null;
  if (!response.ok) {
    throw apiError(response.status, payload, payload?.error ?? `Request failed (${response.status}).`, response.status === 409 ? "Account Conflict" : undefined);
  }
  if (!payload) throw apiError(response.status, null, "The server returned an invalid response.", "Server Error");
  return payload;
}

function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="user-dialog-backdrop" onMouseDown={onClose}>
      <section
        className="user-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="user-dialog-header">
          <h2 id="user-dialog-title">{title}</h2>
          <button
            type="button"
            className="user-icon-button"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function UserManagement({
  managerRole,
  section = "authorized",
}: {
  managerRole: UserManagerRole;
  section?: UserManagementSection;
}) {
  const systemAdministrator = managerRole === "System Administrator";
  const universityPresident = managerRole === "University President";
  const [options, setOptions] = useState<UserOptions>();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [requests, setRequests] = useState<AccountRequestSummary[]>([]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [campusFilter, setCampusFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");
  const [page, setPage] = useState(1); // last loaded server chunk
  const [hasMore, setHasMore] = useState(true);
  const [totalUsers, setTotalUsers] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [activeUser, setActiveUser] = useState<ManagedUser>();
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [delegations, setDelegations] = useState<Delegation[]>([]);
  const [delegationOpen, setDelegationOpen] = useState(false);
  const [delegationCampusId, setDelegationCampusId] = useState("");
  const [delegationStartsAt, setDelegationStartsAt] = useState("");
  const [delegationEndsAt, setDelegationEndsAt] = useState("");
  const [form, setForm] = useState<UserForm>(emptyForm);
  const [roleValue, setRoleValue] = useState("");
  const [roleReason, setRoleReason] = useState("");
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirmation, setResetConfirmation] = useState("");
  const [resetTokenResult, setResetTokenResult] = useState<{
    token: string;
    expiresAt: string;
    username: string;
  } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>(emptyCreateForm);
  const [positionPanel, setPositionPanel] = useState<PositionPanel>(null);
  const [activePosition, setActivePosition] = useState<UniversityVicePresidentPosition>();
  const [positionForm, setPositionForm] = useState({ title: "", description: "" });
  const [positionHistory, setPositionHistory] = useState<AuditEntry[]>([]);
  const [assignUserId, setAssignUserId] = useState("");
  const [reassignToPositionId, setReassignToPositionId] = useState("");
  const [successionUserId, setSuccessionUserId] = useState("");
  const [successionReason, setSuccessionReason] = useState("");
  const [requestPanel, setRequestPanel] = useState<AccountRequestSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const organizationalRoleNames = useMemo(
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
  const manageableRoleNames = useMemo(
    () =>
      new Set(
        managerRole === "System Administrator"
          ? [
              "Peace Forum President",
              "Peace Forum Vice President",
              "Secretary",
              "University President",
              "University Vice President",
              "President's Office Chairman",
              "President's Office Staff",
            ]
          : managerRole === "University President"
            ? [
                "Peace Forum President",
                "Peace Forum Vice President",
                "Secretary",
                "President's Representative",
                "Peace Values Education",
                "Women Affairs",
                "Media and Communication",
                "Rapid Response and Early Warning",
                "Command Post",
                "Campus Police",
                "University Vice President",
                "President's Office Chairman",
                "President's Office Staff",
              ]
            : [
                "President's Representative",
                "Peace Values Education",
                "Women Affairs",
                "Media and Communication",
                "Rapid Response and Early Warning",
                "Command Post",
                "Campus Police",
              ],
      ),
    [managerRole],
  );

  const requestSeq = useRef(0);
  const loadUsers = useCallback(async (pageNum = 1, reset = true) => {
    const seq = ++requestSeq.current;
    if (reset) { setLoading(true); setLoadingMore(false); }
    else { setLoadingMore(true); }
    setError("");
    try {
      const query = new URLSearchParams({
        page: String(pageNum),
        pageSize: String(fetchPageSize),
      });
      if (search.trim()) query.set("search", search.trim());
      if (roleFilter) query.set("roleId", roleFilter);
      if (campusFilter) query.set("campusId", campusFilter);
      if (statusFilter) query.set("status", statusFilter);
      const result = await requestJson<{
        users: ManagedUser[];
        pagination: { total: number; totalPages?: number; page?: number; pageCount?: number };
      }>(`/api/users?${query}`);
      if (seq !== requestSeq.current) return;
      const totalPages = result.pagination.totalPages ?? result.pagination.pageCount ?? 1;
      const currentPageNum = result.pagination.page ?? pageNum;
      setUsers((current) => {
        if (reset) return result.users;
        const seen = new Set(current.map((user) => user.id));
        return [...current, ...result.users.filter((user) => !seen.has(user.id))];
      });
      setTotalUsers(result.pagination.total);
      setPage(currentPageNum);
      setHasMore(currentPageNum < totalPages);
    } catch (cause) {
      if (seq === requestSeq.current) {
        setError(cause instanceof Error ? cause.message : "Unable to load users.");
      }
    } finally {
      if (seq === requestSeq.current) { if (reset) setLoading(false); else setLoadingMore(false); }
    }
  }, [campusFilter, roleFilter, search, statusFilter]);

  const loadMoreUsers = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    void loadUsers(page + 1, false);
  }, [hasMore, loadUsers, loading, loadingMore, page]);

  const loadOptions = useCallback(async () => {
    try {
      setOptions(await requestJson<UserOptions>("/api/users/options"));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to load user options.",
      );
    }
  }, []);

  const loadRequests = useCallback(async () => {
    if (managerRole !== "Peace Forum President") return;
    try {
      const result = await requestJson<{ requests: AccountRequestSummary[] }>(
        "/api/account-requests",
      );
      setRequests(result.requests);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to load account requests.",
      );
    }
  }, [managerRole]);

  useEffect(() => {
    void (async () => {
      await loadOptions();
      await loadRequests();
    })();
  }, [loadOptions, loadRequests]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadUsers(), 180);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  async function refreshData() {
    await Promise.all([loadUsers(), loadOptions(), loadRequests()]);
  }

  async function exportAccounts(format: "csv" | "xlsx" | "pdf") {
    setError("");
    setExporting(true);
    const params = new URLSearchParams({ format });
    if (search.trim()) params.set("search", search.trim());
    if (roleFilter) params.set("roleId", roleFilter);
    if (campusFilter) params.set("campusId", campusFilter);
    if (statusFilter) params.set("status", statusFilter);
    try {
      const result = await requestJson<{
        contentBase64: string;
        contentType: string;
        fileName: string;
      }>(`/api/users/export?${params.toString()}`);
      const bytes = Uint8Array.from(atob(result.contentBase64), (character) =>
        character.charCodeAt(0),
      );
      const url = URL.createObjectURL(new Blob([bytes], { type: result.contentType }));
      const link = document.createElement("a");
      link.href = url;
      link.download = result.fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to export accounts.");
    } finally {
      setExporting(false);
    }
  }

  function closePanel() {
    setPanel(null);
    setActiveUser(undefined);
    setAuditEntries([]);
    setError("");
  }

  function startEdit(user: ManagedUser) {
    setError("");
    setActiveUser(user);
    setForm({
      ...emptyForm,
      username: user.username,
      fullName: user.fullName,
      email: user.email ?? "",
      phoneNumber: user.phoneNumber ?? "",
      campusId: user.campuses[0]?.campus.id ?? "",
      organizationalUnitId: organizationalRoleNames.has(roleName(user))
        ? user.organizationalUnits[0]?.organizationalUnit.id ?? ""
        : "",
    });
    setPanel("edit");
  }

  async function viewUser(user: ManagedUser) {
    setError("");
    setActiveUser(user);
    setPanel("view");
    try {
      const requests: Promise<unknown>[] = [
        requestJson<{ entries: AuditEntry[] }>(
          `/api/users/${encodeURIComponent(user.id)}/audit`,
        ).then((result) => setAuditEntries(result.entries)),
      ];
      if (
        managerRole === "Peace Forum President" &&
        roleName(user) === "President's Representative"
      ) {
        requests.push(
          requestJson<{ delegations: Delegation[] }>(
            `/api/users/${encodeURIComponent(user.id)}/delegations`,
          ).then((result) => setDelegations(result.delegations)),
        );
      }
      await Promise.all(requests);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load history.");
    }
  }

  function localDateTimeValue(value: Date) {
    const localDate = new Date(value.getTime() - value.getTimezoneOffset() * 60_000);
    return localDate.toISOString().slice(0, 16);
  }

  function openDelegationForm() {
    const now = new Date();
    const end = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    setDelegationCampusId(options?.campuses[0]?.id ?? "");
    setDelegationStartsAt(localDateTimeValue(now));
    setDelegationEndsAt(localDateTimeValue(end));
    setDelegationOpen(true);
    setError("");
  }

  async function grantDelegation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUser) return;
    setBusy(true);
    setError("");
    try {
      const result = await requestJson<{ delegation: Delegation }>(
        `/api/users/${encodeURIComponent(activeUser.id)}/delegations`,
        {
          method: "POST",
          body: JSON.stringify({
            campusId: delegationCampusId,
            startsAt: new Date(delegationStartsAt).toISOString(),
            endsAt: new Date(delegationEndsAt).toISOString(),
          }),
        },
      );
      setDelegations((current) => [result.delegation, ...current]);
      setDelegationOpen(false);
      setNotice("Time-limited campus delegation granted.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to grant delegation.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeDelegation(delegation: Delegation) {
    if (!activeUser) return;
    if (
      !window.confirm(
        `Revoke ${activeUser.fullName}'s delegation for ${delegation.campus.name}?`,
      )
    ) {
      return;
    }
    setError("");
    try {
      await requestJson(
        `/api/users/${encodeURIComponent(activeUser.id)}/delegations/${encodeURIComponent(delegation.id)}`,
        { method: "DELETE" },
      );
      setDelegations((current) =>
        current.map((item) =>
          item.id === delegation.id
            ? { ...item, revokedAt: new Date().toISOString() }
            : item,
        ),
      );
      setNotice("Delegation revoked.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to revoke delegation.");
    }
  }

  function setField<K extends keyof UserForm>(key: K, value: UserForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submitUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const body = {
        fullName: form.fullName,
        email: form.email,
        phoneNumber: form.phoneNumber,
        campusId: form.campusId || null,
        organizationalUnitId: form.organizationalUnitId || null,
      };
      if (activeUser) {
        const nextUsername = form.username.trim();
        if (
          systemAdministrator &&
          nextUsername &&
          nextUsername !== activeUser.username
        ) {
          await requestJson(
            `/api/users/${encodeURIComponent(activeUser.id)}/username`,
            {
              method: "PATCH",
              body: JSON.stringify({ username: nextUsername }),
            },
          );
        }
        await requestJson(`/api/users/${encodeURIComponent(activeUser.id)}`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
        setNotice("Account details were updated.");
      } else {
        throw new Error("Select an account before saving changes.");
      }
      closePanel();
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save the account.");
    } finally {
      setBusy(false);
    }
  }

  function startUsernameChange(user: ManagedUser) {
    setError("");
    setNotice("");
    setActiveUser(user);
    setForm({ ...emptyForm, username: user.username });
    setPanel("username");
  }

  async function submitUsernameChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUser) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const result = await requestJson<{ user: ManagedUser }>(
        `/api/users/${encodeURIComponent(activeUser.id)}/username`,
        {
          method: "PATCH",
          body: JSON.stringify({ username: form.username.trim() }),
        },
      );
      setUsers((current) =>
        current.map((user) =>
          user.id === activeUser.id ? result.user : user,
        ),
      );
      setNotice("The username was changed. Existing sessions remain active.");
      closePanel();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Unable to change the username.",
      );
    } finally {
      setBusy(false);
    }
  }

  function toggleSort(key: SortKey) {
    if (key === sortKey) {
      setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection("asc");
    }
  }

  function sortValue(user: ManagedUser, key: SortKey) {
    const value =
      key === "name"
        ? user.fullName
        : key === "role"
          ? roleName(user)
          : key === "campus"
            ? `${campusName(user)} ${unitName(user)}`
            : key === "status"
              ? user.status
              : key === "createdAt"
                ? user.createdAt
                : user.lastLoginAt ?? "";
    return value.toLocaleLowerCase("en-US");
  }

  async function changeRole() {
    if (!activeUser || !roleValue || roleValue === activeUser.roles[0]?.role.id) {
      closePanel();
      return;
    }
    const reason = roleReason.trim();
    if (!reason) {
      setError("Enter a reason before changing this user's role.");
      return;
    }
    if (!window.confirm("Change this user's assigned role? Their permissions will change immediately.")) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await requestJson(`/api/users/${encodeURIComponent(activeUser.id)}/role`, {
        method: "PATCH",
        body: JSON.stringify({ roleId: roleValue, confirm: true, reason }),
      });
      setNotice("The user's role was changed.");
      closePanel();
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to change role.");
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(user: ManagedUser, status: ManageableStatus) {
    const label =
      status === "ACTIVE"
        ? "reactivate"
        : status === "INACTIVE"
          ? "deactivate"
          : status === "ARCHIVED"
            ? "archive"
            : "suspend";
    if (!window.confirm(`Are you sure you want to ${label} ${user.fullName}?`)) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await requestJson(`/api/users/${encodeURIComponent(user.id)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setNotice(
        status === "ACTIVE"
          ? user.status === "ARCHIVED"
            ? "Archived account restored."
            : "Account reactivated."
          : status === "INACTIVE"
            ? "Account deactivated."
            : status === "ARCHIVED"
              ? "Account archived."
              : "Account suspended.",
      );
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to change account status.");
    }
  }

  function startRoleChange(user: ManagedUser) {
    setActiveUser(user);
    setRoleValue(user.roles[0]?.role.id ?? "");
    setRoleReason("");
    setError("");
    setPanel("role");
  }

  function startPasswordReset(user: ManagedUser) {
    setActiveUser(user);
    setResetPassword("");
    setResetConfirmation("");
    setError("");
    setPanel("reset");
  }

  async function submitPasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUser || resetPassword !== resetConfirmation) {
      setError("Password and confirmation must match.");
      return;
    }
    if (!window.confirm(`Reset the password for ${activeUser.fullName}? Their active sessions will be revoked.`)) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await requestJson(
        `/api/users/${encodeURIComponent(activeUser.id)}/reset-password`,
        {
          method: "POST",
          body: JSON.stringify({ password: resetPassword }),
        },
      );
      setNotice("Password reset. The user must change it at their next login.");
      closePanel();
      await loadUsers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to reset the password.");
    } finally {
      setBusy(false);
    }
  }

  async function issueResetToken(user: ManagedUser) {
    if (
      !window.confirm(
        `Issue a one-time password reset token for ${user.fullName}? Any earlier unused token will be cancelled.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await requestJson<{
        reset: { token: string; expiresAt: string; username: string };
      }>(`/api/users/${encodeURIComponent(user.id)}/password-reset-token`, {
        method: "POST",
      });
      setResetTokenResult(result.reset);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to issue a reset token.");
    } finally {
      setBusy(false);
    }
  }

  function openCreateForm() {
    setCreateForm({
      ...emptyCreateForm,
      roleId: options?.roles.find((role) => role.createAllowed)?.id ?? "",
    });
    setCreateOpen(true);
    setError("");
  }

  function setCreateField<K extends keyof CreateForm>(key: K, value: CreateForm[K]) {
    setCreateForm((current) => ({ ...current, [key]: value }));
  }

  async function submitCreateUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (createForm.password !== createForm.passwordConfirmation) {
      setError("Password and confirmation must match.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestJson("/api/users", {
        method: "POST",
        body: JSON.stringify({
          fullName: createForm.fullName,
          username: createForm.username,
          email: createForm.email,
          phoneNumber: createForm.phoneNumber || null,
          roleId: createForm.roleId,
          campusId: createForm.campusId || null,
          positionId: createForm.positionId || null,
          password: createForm.password,
        }),
      });
      setCreateOpen(false);
      setNotice(
        "Leadership account request submitted. It remains pending until authorized by the President's Office Chairman.",
      );
      await refreshData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create the account.");
    } finally {
      setBusy(false);
    }
  }

  function openPositionPanel(
    position: UniversityVicePresidentPosition,
    next: Exclude<PositionPanel, null>,
  ) {
    setError("");
    setActivePosition(position);
    setPositionForm({
      title: position.title,
      description: position.description ?? "",
    });
    setAssignUserId("");
    setReassignToPositionId("");
    setSuccessionUserId("");
    setSuccessionReason("");
    setPositionHistory([]);
    setPositionPanel(next);
  }

  function closePositionPanel() {
    setPositionPanel(null);
    setActivePosition(undefined);
    setPositionHistory([]);
    setError("");
  }

  async function viewPositionHistory(position: UniversityVicePresidentPosition) {
    openPositionPanel(position, "history");
    try {
      const result = await requestJson<{ entries: AuditEntry[] }>(
        `/api/university-vice-president-positions/${encodeURIComponent(position.id)}/history`,
      );
      setPositionHistory(result.entries);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load position history.");
    }
  }

  async function submitPositionUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePosition) return;
    setBusy(true);
    setError("");
    try {
      await requestJson(
        `/api/university-vice-president-positions/${encodeURIComponent(activePosition.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            title: positionForm.title,
            description: positionForm.description || null,
          }),
        },
      );
      setNotice("Position details were updated.");
      closePositionPanel();
      await refreshData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the position.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPositionTitle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePosition) return;
    setBusy(true);
    setError("");
    try {
      await requestJson(
        `/api/university-vice-president-positions/${encodeURIComponent(activePosition.id)}/title`,
        {
          method: "PATCH",
          body: JSON.stringify({ title: positionForm.title }),
        },
      );
      setNotice("Position title was updated.");
      closePositionPanel();
      await refreshData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the position title.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPositionDescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePosition) return;
    setBusy(true);
    setError("");
    try {
      await requestJson(
        `/api/university-vice-president-positions/${encodeURIComponent(activePosition.id)}/description`,
        {
          method: "PATCH",
          body: JSON.stringify({ description: positionForm.description || null }),
        },
      );
      setNotice("Position description was updated.");
      closePositionPanel();
      await refreshData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update the position description.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPositionAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePosition || !assignUserId) return;
    setBusy(true);
    setError("");
    try {
      await requestJson(
        `/api/university-vice-president-positions/${encodeURIComponent(activePosition.id)}/assign`,
        {
          method: "POST",
          body: JSON.stringify({ userId: assignUserId }),
        },
      );
      setNotice("University Vice President position was assigned.");
      closePositionPanel();
      await refreshData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to assign the position.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPositionReassignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activePosition || !reassignToPositionId) return;
    setBusy(true);
    setError("");
    try {
      await requestJson(
        `/api/university-vice-president-positions/${encodeURIComponent(activePosition.id)}/reassign`,
        {
          method: "POST",
          body: JSON.stringify({ toPositionId: reassignToPositionId }),
        },
      );
      setNotice("University Vice President was reassigned; position history was preserved.");
      closePositionPanel();
      await refreshData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to reassign the position.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPresidentSuccession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!successionUserId || successionReason.trim().length < 8) return;
    if (
      !window.confirm(
        "Transfer the Peace Forum Presidency to the selected account? The current president will be deactivated immediately.",
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      await requestJson("/api/users/president-succession", {
        method: "POST",
        body: JSON.stringify({
          successorUserId: successionUserId,
          reason: successionReason.trim(),
        }),
      });
      setNotice("Peace Forum Presidency was transferred; prior approval history remains intact.");
      closePositionPanel();
      await refreshData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to transfer the presidency.");
    } finally {
      setBusy(false);
    }
  }

  async function togglePositionStatus(
    position: UniversityVicePresidentPosition,
    isActive: boolean,
  ) {
    if (
      !window.confirm(
        `${isActive ? "Activate" : "Deactivate"} the position "${position.title}"?`,
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await requestJson(
        `/api/university-vice-president-positions/${encodeURIComponent(position.id)}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ isActive }),
        },
      );
      setNotice(
        isActive ? "Position activated." : "Position deactivated.",
      );
      await refreshData();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to change the position status.");
    }
  }

  const unitRequired =
    Boolean(activeUser && organizationalRoleNames.has(roleName(activeUser)));
  const editUserUniversityWide =
    Boolean(activeUser && universityWideRoleNames.has(roleName(activeUser)));

  const sortedUsers = useMemo(() => {
    const sorted = [...users].sort((left, right) => {
      const leftValue = sortValue(left, sortKey);
      const rightValue = sortValue(right, sortKey);
      const comparison = leftValue.localeCompare(rightValue, "en-US");
      return sortDirection === "asc" ? comparison : -comparison;
    });
    return sorted;
  }, [sortDirection, sortKey, users]);
// rendered records are appended; nothing is sliced away
  const visibleUsers = useMemo(
    () =>
      systemAdministrator
        ? sortedUsers
        : sortedUsers.filter(
            (user) => !user.roles.some(({ role }) => role.name === "System Administrator"),
          ),
    [sortedUsers, systemAdministrator],
  );

  function renderUnifiedAccountsTable() {
    return (
      <section className="user-list-card" aria-label="Authorized User Accounts">
        <header className="user-section-header">
          <h2>Authorized Accounts</h2>
          <span>
            {totalUsers || visibleUsers.length} account{(totalUsers || visibleUsers.length) === 1 ? "" : "s"}
          </span>
        </header>
        <div className="user-table-wrap">
          <table className="user-table user-table-compact">
            <colgroup>
              <col className="user-col-name" />
              <col className="user-col-role" />
              <col className="user-col-campus" />
              <col className="user-col-status" />
              <col className="user-col-date" />
              <col className="user-col-date" />
              <col className="user-col-actions" />
            </colgroup>
            <thead>
              <tr>
                {(
                  [
                    ["name", "Full name / username"],
                    ["role", "Role"],
                    ["campus", "Campus / unit"],
                    ["status", "Status"],
                    ["createdAt", "Created"],
                    ["lastLogin", "Last login"],
                  ] as Array<[SortKey, string]>
                ).map(([key, label]) => {
                  const active = sortKey === key;
                  const Icon = active
                    ? sortDirection === "asc"
                      ? ArrowUp
                      : ArrowDown
                    : ArrowUpDown;
                  return (
                    <th
                      scope="col"
                      key={key}
                      aria-sort={
                        active
                          ? sortDirection === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      <button
                        type="button"
                        className="user-sort-button"
                        onClick={() => toggleSort(key)}
                      >
                        {label}
                        <Icon aria-hidden="true" size={12} />
                      </button>
                    </th>
                  );
                })}
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="user-table-message">Loading accounts…</td></tr>
              ) : visibleUsers.length === 0 ? (
                <tr><td colSpan={7} className="user-table-message">No accounts match these filters.</td></tr>
              ) : visibleUsers.map((user) => {
                const protectedAccount =
                  user.isProtectedAccount ||
                  user.roles.some(({ role }) => role.name === "System Administrator");
                const inManagedScope =
                  user.roles.length > 0 &&
                  user.roles.every(({ role }) => manageableRoleNames.has(role.name));
                const canManageAccount = inManagedScope && !protectedAccount;
                const canChangeUserRole =
                  (managerRole === "Peace Forum President" &&
                    roleName(user) !== "Peace Forum President") ||
                  (universityPresident && roleName(user) !== "University President");
                const actions = [
                  {
                    label: "View account and history",
                    onSelect: () => void viewUser(user),
                  },
                  ...(systemAdministrator
                    ? [
                        {
                          label: "Change username",
                          onSelect: () => startUsernameChange(user),
                        },
                      ]
                    : []),
                  ...(canManageAccount
                    ? [
                        {
                          label: "Edit account",
                          onSelect: () => startEdit(user),
                        },
                        ...(canChangeUserRole
                          ? [
                              {
                                label: "Change role",
                                onSelect: () => startRoleChange(user),
                              },
                            ]
                          : []),
                        {
                          label: "Reset password",
                          onSelect: () => startPasswordReset(user),
                        },
                        ...(systemAdministrator
                          ? [
                              {
                                label: "Issue reset token",
                                onSelect: () => void issueResetToken(user),
                              },
                            ]
                          : []),
                        {
                          label:
                            user.status === "ACTIVE"
                              ? "Suspend account"
                              : user.status === "ARCHIVED"
                                ? "Restore archived account"
                                : "Activate account",
                          onSelect: () =>
                            void setStatus(
                              user,
                              user.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE",
                            ),
                        },
                        ...(user.status === "ACTIVE"
                          ? [
                              {
                                label: "Deactivate account",
                                onSelect: () => void setStatus(user, "INACTIVE"),
                                destructive: true,
                              },
                            ]
                          : []),
                        ...(user.status !== "ARCHIVED"
                          ? [
                              {
                                label: "Archive account",
                                onSelect: () => void setStatus(user, "ARCHIVED"),
                                destructive: true,
                              },
                            ]
                          : []),
                      ]
                    : []),
                ];
                return (
                  <tr key={user.id}>
                    <td data-label="Full name / username">
                      <span className="user-name-cell">
                        <span className="messaging-avatar">
                          <ProfilePhotoImage userId={user.id} hasPhoto={user.hasPhoto} name={user.fullName} size={32} fallback={user.fullName.slice(0, 1).toUpperCase()} />
                        </span>
                        <span>
                          <strong>{user.fullName}</strong>
                          <span className="user-table-secondary">@{user.username} · {user.email ?? "No email"}</span>
                          {protectedAccount ? <span className="user-protected-label"><Shield size={12} /> Protected</span> : null}
                        </span>
                      </span>
                    </td>
                    <td data-label="Role">
                      <span>{roleName(user)}</span>
                      {user.universityVicePresidentPosition ? (
                        <span className="user-table-secondary">
                          {user.universityVicePresidentPosition.title}
                        </span>
                      ) : null}
                    </td>
                    <td data-label="Campus / unit">
                      <span>{campusName(user)}</span>
                      <span className="user-table-secondary">{unitName(user)}</span>
                    </td>
                    <td data-label="Status"><span className={`user-status user-status-${user.status.toLocaleLowerCase("en-US")}`}>{userStatusLabels[user.status]}</span></td>
                    <td data-label="Created">{new Date(user.createdAt).toLocaleDateString()}</td>
                    <td data-label="Last login">{formatDate(user.lastLoginAt)}</td>
                    <td data-label="Actions">
                      <RowActionMenu label={user.fullName} actions={actions} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  function renderRequestSection(
    key: string,
    title: string,
    sectionRequests: AccountRequestSummary[],
  ) {
    return (
      <section className="user-list-card" aria-label={title} key={key}>
        <header className="user-section-header">
          <h2>{title}</h2>
          <span>
            {sectionRequests.length} request{sectionRequests.length === 1 ? "" : "s"}
          </span>
        </header>
        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th scope="col">Requested account</th>
                <th scope="col">Role</th>
                <th scope="col">Requested by</th>
                <th scope="col">Submitted</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="user-table-message">Loading requests…</td></tr>
              ) : sectionRequests.length === 0 ? (
                <tr><td colSpan={6} className="user-table-message">No requests in this section.</td></tr>
              ) : sectionRequests.map((request) => {
                const actions = [
                  {
                    label: "View request details",
                    onSelect: () => setRequestPanel(request),
                  },
                ];
                return (
                  <tr key={request.id}>
                    <td>
                      <strong>{request.fullName}</strong>
                      <span className="user-table-secondary">@{request.username} · {request.email}</span>
                    </td>
                    <td>{request.role.name}</td>
                    <td>
                      <strong>{request.requester.fullName}</strong>
                      <span className="user-table-secondary">@{request.requester.username}</span>
                    </td>
                    <td>{new Date(request.createdAt).toLocaleDateString()}</td>
                    <td>
                      <span className={`user-status user-status-${request.status.toLocaleLowerCase("en-US")}`}>
                        {requestStatusLabels[request.status] ?? request.status}
                      </span>
                    </td>
                    <td>
                      <RowActionMenu label={request.fullName} actions={actions} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  const pendingRequests = requests.filter(
    (request) =>
      request.status === "PENDING_APPROVAL" ||
      request.status === "RETURNED_FOR_CORRECTION",
  );
  const approvedRequests = requests.filter(
    (request) => request.status === "APPROVED",
  );
  const rejectedRequests = requests.filter(
    (request) => request.status === "REJECTED",
  );

  const provisionableRoles = options?.roles.filter((role) => role.createAllowed) ?? [];
  const selectedRoleName =
    options?.roles.find((role) => role.id === createForm.roleId)?.name ?? "";
  const positionRequired = selectedRoleName === "University Vice President";
  const availablePositions =
    options?.positions?.filter(
      (position) => position.isActive && !position.assignedUser,
    ) ?? [];
  const assignableVicePresidents = users.filter(
    (user) =>
      roleName(user) === "University Vice President" &&
      !user.universityVicePresidentPosition &&
      user.status === "ACTIVE",
  );
  const reassignablePositions =
    options?.positions?.filter(
      (position) =>
        position.id !== activePosition?.id &&
        position.isActive &&
        !position.assignedUser,
    ) ?? [];
  const successionCandidates = users.filter(
    (user) => user.status === "ACTIVE" && roleName(user) !== "Peace Forum President",
  );

  const nestedLinks =
    managerRole === "Peace Forum President"
      ? [
          {
            key: "authorized" as const,
            href: "/dashboard/users",
            title: "Authorized Accounts",
            subtitle: "Active & managed user accounts",
            count: totalUsers || visibleUsers.length,
          },
          {
            key: "approved-accounts" as const,
            href: "/dashboard/users/approved-accounts",
            title: "Approved Accounts",
            subtitle: "Approved leadership & forum requests",
            count: approvedRequests.length,
          },
          {
            key: "pending-requests" as const,
            href: "/dashboard/users/pending-requests",
            title: "Pending Account Requests",
            subtitle: "Requests awaiting authorization",
            count: pendingRequests.length,
          },
          {
            key: "rejected-requests" as const,
            href: "/dashboard/users/rejected-requests",
            title: "Rejected Account Requests",
            subtitle: "Declined account requests",
            count: rejectedRequests.length,
          },
        ]
      : systemAdministrator
        ? [
            {
              key: "authorized" as const,
              href: "/dashboard/users",
              title: "Authorized Accounts",
              subtitle: "Institutional & leadership accounts",
              count: totalUsers || visibleUsers.length,
            },
            {
              key: "positions" as const,
              href: "/dashboard/users/positions",
              title: "University Vice President Positions",
              subtitle: "Position assignments & succession",
              count: options?.positions?.length ?? 0,
            },
          ]
        : [];

  const activeNestedMeta = nestedLinks.find((item) => item.key === section);

  return (
    <section className="user-management" aria-labelledby="users-title">
      {section !== "authorized" ? (
        <nav className="nested-breadcrumb" aria-label="Breadcrumb">
          <Link className="nested-breadcrumb-link" href="/dashboard/users">
            <ArrowLeft size={14} aria-hidden="true" />
            User Management · Authorized Accounts
          </Link>
          <span aria-hidden="true">/</span>
          <span className="nested-breadcrumb-current">
            {activeNestedMeta?.title ?? "Details"}
          </span>
        </nav>
      ) : null}

      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="users-title">
            {section !== "authorized" && activeNestedMeta
              ? activeNestedMeta.title
              : managerRole === "Peace Forum President"
                ? "Peace Forum Executive Accounts"
                : "User Management"}
          </h1>
          <p>
            {section !== "authorized" && activeNestedMeta
              ? activeNestedMeta.subtitle
              : managerRole === "Peace Forum President"
                ? "Manage authorized Peace Forum representative and organizational-unit accounts."
                : universityPresident
                  ? "View authorized institutional and Peace Forum accounts, filter profiles, and perform permitted governance actions."
                  : "Manage institutional leadership accounts and University Vice President positions."}
          </p>
        </div>
        <div className="user-management-heading-actions">
          {section === "authorized" ? (
            <>
              <button
                type="button"
                className="user-secondary-button"
                disabled={exporting}
                onClick={() => void exportAccounts("csv")}
                title="Download filtered accounts as CSV"
              >
                <Download size={14} aria-hidden="true" /> CSV
              </button>
              <button
                type="button"
                className="user-secondary-button"
                disabled={exporting}
                onClick={() => void exportAccounts("xlsx")}
                title="Download filtered accounts as Excel"
              >
                <Download size={14} aria-hidden="true" /> Excel
              </button>
              <button
                type="button"
                className="user-secondary-button"
                disabled={exporting}
                onClick={() => void exportAccounts("pdf")}
                title="Download filtered accounts as PDF"
              >
                <Download size={14} aria-hidden="true" /> PDF
              </button>
            </>
          ) : (
            <button
              type="button"
              className="user-secondary-button"
              onClick={() => void refreshData()}
            >
              <RefreshCw size={14} aria-hidden="true" /> Refresh
            </button>
          )}
          {managerRole === "Peace Forum President" ? (
            <Link className="user-primary-button" href="/dashboard/account-requests">
              <UserPlus size={16} aria-hidden="true" />
              Submit account request
            </Link>
          ) : universityPresident ? (
            <Link className="user-primary-button" href="/dashboard/account-approvals">
              <Shield size={16} aria-hidden="true" />
              Account approvals
            </Link>
          ) : (
            <button
              type="button"
              className="user-primary-button"
              onClick={openCreateForm}
            >
              <UserPlus size={16} aria-hidden="true" />
              Create leadership account
            </button>
          )}
        </div>
      </div>

      {nestedLinks.length > 0 ? (
        <nav className="nested-page-nav" aria-label="User management pages">
          {nestedLinks.map((item) => {
            const isCurrent = item.key === section;
            return (
              <Link
                key={item.key}
                href={item.href}
                className={`nested-page-card${isCurrent ? " is-active" : ""}`}
                aria-current={isCurrent ? "page" : undefined}
              >
                <span className="nested-page-card-copy">
                  <span className="nested-page-card-title">{item.title}</span>
                  <span className="nested-page-card-subtitle">{item.subtitle}</span>
                </span>
                <span className="nested-page-card-meta">
                  <span className="nested-page-count">{item.count}</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </span>
              </Link>
            );
          })}
        </nav>
      ) : null}

      {error && !panel && !positionPanel && !createOpen ? <ReadableErrorAlert message={error} /> : null}
      {notice ? <p className="user-alert is-success" role="status">{notice}</p> : null}

      {section === "authorized" ? (
        <section className="user-list-card" aria-label="Account filters">
          <div className="user-filters">
            <label className="user-search">
              <Search size={16} aria-hidden="true" />
              <input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="Search name, username, or email"
                aria-label="Search users"
              />
            </label>
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(event) => {
                setRoleFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All roles</option>
              {options?.roles.map((role) => (
                <option value={role.id} key={role.id}>{role.name}</option>
              ))}
            </select>
            <select
              aria-label="Filter by campus"
              value={campusFilter}
              onChange={(event) => {
                setCampusFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All campuses</option>
              {options?.campuses.map((campus) => (
                <option value={campus.id} key={campus.id}>{campus.name}</option>
              ))}
            </select>
            <select
              aria-label="Filter by account status"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Deactivated</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="LOCKED">Locked</option>
              <option value="ARCHIVED">Archived</option>
            </select>
            <button
              type="button"
              className="user-icon-button user-refresh-button"
              onClick={() => void refreshData()}
              aria-label="Refresh user list"
            >
              <RefreshCw size={16} />
            </button>
          </div>
        </section>
      ) : null}

      <div className="user-sections">
        {section === "authorized" ? renderUnifiedAccountsTable() : null}

        {section === "pending-requests" && managerRole === "Peace Forum President"
          ? renderRequestSection(
              "pending-account-requests",
              "Pending Account Requests",
              pendingRequests,
            )
          : null}

        {section === "approved-accounts" && managerRole === "Peace Forum President"
          ? renderRequestSection(
              "approved-accounts",
              "Approved Accounts",
              approvedRequests,
            )
          : null}

        {section === "rejected-requests" && managerRole === "Peace Forum President"
          ? renderRequestSection(
              "rejected-account-requests",
              "Rejected Account Requests",
              rejectedRequests,
            )
          : null}

        {section === "positions" && systemAdministrator ? (
          <section className="user-list-card" aria-label="University Vice President positions">
            <header className="user-section-header">
              <h2>University Vice President Positions</h2>
              <span>
                {(options?.positions?.length ?? 0)} position{(options?.positions?.length ?? 0) === 1 ? "" : "s"}
              </span>
              <button
                type="button"
                className="user-secondary-button"
                onClick={() => {
                  setError("");
                  setSuccessionUserId("");
                  setSuccessionReason("");
                  setPositionPanel("succession");
                }}
              >
                Transfer presidency
              </button>
            </header>
            <div className="user-table-wrap">
              <table className="user-table">
                <thead>
                  <tr>
                    <th scope="col">Position</th>
                    <th scope="col">Assigned vice president</th>
                    <th scope="col">Status</th>
                    <th scope="col">Last updated</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr><td colSpan={5} className="user-table-message">Loading positions…</td></tr>
                  ) : !options?.positions || options.positions.length === 0 ? (
                    <tr><td colSpan={5} className="user-table-message">No University Vice President positions found.</td></tr>
                  ) : options.positions.map((position) => {
                    const actions = [
                      {
                        label: "View position",
                        onSelect: () => openPositionPanel(position, "view"),
                      },
                      {
                        label: "Edit position",
                        onSelect: () => openPositionPanel(position, "edit"),
                      },
                      {
                        label: "Assign vice president",
                        onSelect: () => openPositionPanel(position, "assign"),
                        disabled:
                          !position.isActive || Boolean(position.assignedUser),
                      },
                      {
                        label: "Reassign vice president",
                        onSelect: () => openPositionPanel(position, "reassign"),
                        disabled:
                          !position.assignedUser ||
                          !(options?.positions ?? []).some(
                            (candidate) =>
                              candidate.id !== position.id &&
                              candidate.isActive &&
                              !candidate.assignedUser,
                          ),
                      },
                      {
                        label: "Change position title",
                        onSelect: () => openPositionPanel(position, "title"),
                      },
                      {
                        label: "Change description",
                        onSelect: () => openPositionPanel(position, "description"),
                      },
                      {
                        label: position.isActive
                          ? "Deactivate position"
                          : "Activate position",
                        onSelect: () =>
                          void togglePositionStatus(position, !position.isActive),
                        destructive: position.isActive,
                      },
                      {
                        label: "View position history",
                        onSelect: () => void viewPositionHistory(position),
                      },
                    ];
                    return (
                      <tr key={position.id}>
                        <td>
                          <strong>{position.title}</strong>
                          {position.description ? (
                            <span className="user-table-secondary">{position.description}</span>
                          ) : (
                            <span className="user-table-secondary">No description</span>
                          )}
                        </td>
                        <td>
                          {position.assignedUser ? (
                            <>
                              <strong>{position.assignedUser.fullName}</strong>
                              <span className="user-table-secondary">@{position.assignedUser.username} · {position.assignedUser.email ?? "No email"}</span>
                            </>
                          ) : (
                            "Not assigned"
                          )}
                        </td>
                        <td>
                          <span className={`user-status ${position.isActive ? "user-status-active" : "user-status-inactive"}`}>
                            {position.isActive ? "ACTIVE" : "INACTIVE"}
                          </span>
                        </td>
                        <td>{formatDate(position.updatedAt)}</td>
                        <td>
                          <RowActionMenu label={position.title} actions={actions} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>

      {section === "authorized" ? (
        <InfiniteScrollSentinel
          hasMore={hasMore}
          loading={loadingMore}
          onLoadMore={loadMoreUsers}
          loadedCount={visibleUsers.length}
          totalCount={totalUsers || visibleUsers.length}
        />
      ) : null}

      {createOpen ? (
        <Dialog
          title="Create leadership account"
          onClose={() => setCreateOpen(false)}
        >
          <form className="user-form" onSubmit={submitCreateUser}>
            <p className="user-dialog-copy">
              Initial institutional leadership accounts are submitted as pending
              requests by the System Administrator and remain inactive until
              authorized by the President&apos;s Office Chairman. The user must
              change the temporary password at first login after activation.
            </p>
            <div className="user-form-grid">
              <label>Full name<input required minLength={2} maxLength={160} value={createForm.fullName} onChange={(event) => setCreateField("fullName", event.target.value)} autoComplete="name" /></label>
              <label>Username<input required minLength={3} maxLength={60} pattern="[A-Za-z0-9._-]+" value={createForm.username} onChange={(event) => setCreateField("username", event.target.value)} autoComplete="off" /></label>
              <label>Email address<input required type="email" maxLength={254} value={createForm.email} onChange={(event) => setCreateField("email", event.target.value)} autoComplete="email" /></label>
              <label>Phone number<input type="tel" maxLength={32} value={createForm.phoneNumber} onChange={(event) => setCreateField("phoneNumber", event.target.value)} autoComplete="tel" /></label>
              <label>Role<select required value={createForm.roleId} onChange={(event) => { setCreateField("roleId", event.target.value); setCreateField("positionId", ""); setCreateField("campusId", ""); }}>{provisionableRoles.map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
              {positionRequired ? (
                <label>
                  University Vice President position
                  <span className="user-required-note">Required for this role · one account per position</span>
                  <select required value={createForm.positionId} onChange={(event) => setCreateField("positionId", event.target.value)}>
                    <option value="">Select a position</option>
                    {availablePositions.map((position) => (
                      <option value={position.id} key={position.id}>{position.title}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label>
                Campus Assignment
                {universityWideRoleNames.has(selectedRoleName) ? (
                  <>
                    <span className="user-required-note">This role serves all campuses</span>
                    <select disabled value=""><option value="">All Campuses</option></select>
                  </>
                ) : (
                  <select value={createForm.campusId} onChange={(event) => setCreateField("campusId", event.target.value)}>
                    <CampusOptions
                      campuses={options?.campuses ?? []}
                      emptyLabel={campusSpecificRoleNames.has(selectedRoleName) ? "Select a campus" : "All Campuses"}
                    />
                  </select>
                )}
              </label>
              <label>Temporary password<PasswordInput required minLength={6} maxLength={12} value={createForm.password} onChange={(event) => setCreateField("password", event.target.value)} autoComplete="new-password" /></label>
              <label>Confirm temporary password<PasswordInput required minLength={6} maxLength={12} value={createForm.passwordConfirmation} onChange={(event) => setCreateField("passwordConfirmation", event.target.value)} autoComplete="new-password" /></label>
            </div>
            <div className="user-password-generate"><button type="button" onClick={() => {
              const generated = generatePassword();
              setCreateField("password", generated);
              setCreateField("passwordConfirmation", generated);
            }}>Generate password</button></div>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {positionPanel === "view" && activePosition ? (
        <Dialog title="University Vice President position" onClose={closePositionPanel}>
          <div className="user-detail-content">
            <dl className="user-detail-grid">
              <div><dt>Position title</dt><dd>{activePosition.title}</dd></div>
              <div><dt>Description</dt><dd>{activePosition.description ?? "—"}</dd></div>
              <div><dt>Assigned vice president</dt><dd>{activePosition.assignedUser ? `${activePosition.assignedUser.fullName} (@${activePosition.assignedUser.username})` : "Not assigned"}</dd></div>
              <div><dt>Status</dt><dd>{activePosition.isActive ? "ACTIVE" : "INACTIVE"}</dd></div>
              <div><dt>Created</dt><dd>{formatDate(activePosition.createdAt)}</dd></div>
              <div><dt>Last updated</dt><dd>{formatDate(activePosition.updatedAt)}</dd></div>
            </dl>
          </div>
        </Dialog>
      ) : null}

      {positionPanel === "edit" && activePosition ? (
        <Dialog title="Edit position details" onClose={closePositionPanel}>
          <form className="user-form" onSubmit={submitPositionUpdate}>
            <p className="user-dialog-copy">Changes to the position title do not change the assigned role or its permissions.</p>
            <div className="user-form-grid">
              <label>Position title<input required minLength={2} maxLength={200} value={positionForm.title} onChange={(event) => setPositionForm((current) => ({ ...current, title: event.target.value }))} /></label>
              <label>Description<textarea required maxLength={600} rows={4} value={positionForm.description} onChange={(event) => setPositionForm((current) => ({ ...current, description: event.target.value }))} /></label>
            </div>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePositionPanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {positionPanel === "title" && activePosition ? (
        <Dialog title="Change position title" onClose={closePositionPanel}>
          <form className="user-form" onSubmit={submitPositionTitle}>
            <p className="user-dialog-copy">The position title is the official designation shown throughout the system.</p>
            <label>Position title<input required minLength={2} maxLength={200} value={positionForm.title} onChange={(event) => setPositionForm((current) => ({ ...current, title: event.target.value }))} /></label>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePositionPanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy}>{busy ? "Saving…" : "Change title"}</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {positionPanel === "description" && activePosition ? (
        <Dialog title="Change position description" onClose={closePositionPanel}>
          <form className="user-form" onSubmit={submitPositionDescription}>
            <label>Description<textarea required maxLength={600} rows={6} value={positionForm.description} onChange={(event) => setPositionForm((current) => ({ ...current, description: event.target.value }))} /></label>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePositionPanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy}>{busy ? "Saving…" : "Change description"}</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {positionPanel === "assign" && activePosition ? (
        <Dialog title="Assign vice president" onClose={closePositionPanel}>
          <form className="user-form" onSubmit={submitPositionAssignment}>
            <p className="user-dialog-copy">
              Only active University Vice President accounts without an existing
              position can be assigned to &quot;{activePosition.title}&quot;.
            </p>
            <label>University Vice President account<select required value={assignUserId} onChange={(event) => setAssignUserId(event.target.value)}>
              <option value="">Select an account</option>
              {assignableVicePresidents.map((user) => (
                <option value={user.id} key={user.id}>{user.fullName} (@{user.username})</option>
              ))}
            </select></label>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePositionPanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy || !assignUserId}>{busy ? "Assigning…" : "Assign position"}</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {positionPanel === "reassign" && activePosition ? (
        <Dialog title="Reassign vice president" onClose={closePositionPanel}>
          <form className="user-form" onSubmit={submitPositionReassignment}>
            <p className="user-dialog-copy">
              Move {activePosition.assignedUser?.fullName ?? "the current vice president"} from
              &quot;{activePosition.title}&quot; to a vacant active position. Both position
              histories retain the change.
            </p>
            <label>Destination position<select required value={reassignToPositionId} onChange={(event) => setReassignToPositionId(event.target.value)}>
              <option value="">Select a position</option>
              {reassignablePositions.map((position) => (
                <option value={position.id} key={position.id}>{position.title}</option>
              ))}
            </select></label>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePositionPanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy || !reassignToPositionId}>{busy ? "Reassigning…" : "Reassign"}</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {positionPanel === "succession" ? (
        <Dialog title="Transfer Peace Forum Presidency" onClose={closePositionPanel}>
          <form className="user-form" onSubmit={submitPresidentSuccession}>
            <p className="user-dialog-copy">
              Transfer the exclusive Peace Forum President role to an active account. The
              previous president is deactivated and all approval/audit history is preserved.
            </p>
            <label>Successor<select required value={successionUserId} onChange={(event) => setSuccessionUserId(event.target.value)}>
              <option value="">Select an active account</option>
              {successionCandidates.map((user) => (
                <option value={user.id} key={user.id}>{user.fullName} (@{user.username})</option>
              ))}
            </select></label>
            <label>Reason<textarea required minLength={8} maxLength={1000} value={successionReason} onChange={(event) => setSuccessionReason(event.target.value)} /></label>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePositionPanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy || !successionUserId || successionReason.trim().length < 8}>{busy ? "Transferring…" : "Transfer presidency"}</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {positionPanel === "history" && activePosition ? (
        <Dialog title="Position history" onClose={closePositionPanel}>
          <div className="user-detail-content">
            <dl className="user-detail-grid">
              <div><dt>Position title</dt><dd>{activePosition.title}</dd></div>
              <div><dt>Assigned vice president</dt><dd>{activePosition.assignedUser ? `${activePosition.assignedUser.fullName} (@${activePosition.assignedUser.username})` : "Not assigned"}</dd></div>
            </dl>
            <h3 className="user-history-title">Position history</h3>
            {positionHistory.length === 0 ? <p className="user-empty-history">No position changes have been recorded.</p> : (
              <ol className="user-history-list">
                {positionHistory.map((entry) => {
                  const formatted = formatAuditEntry(entry.action, entry.detail, "Position");
                  return (
                    <li key={entry.id}>
                      <strong>{formatted.actionLabel}</strong>
                      <span>{entry.actor ? `${entry.actor.fullName} (@${entry.actor.username})` : "System"}</span>
                      <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
                      <p>{formatted.summary}</p>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </Dialog>
      ) : null}

      {requestPanel ? (
        <Dialog title="Account request details" onClose={() => setRequestPanel(null)}>
          <div className="user-detail-content">
            <dl className="user-detail-grid">
              <div><dt>Full name</dt><dd>{requestPanel.fullName}</dd></div>
              <div><dt>Username</dt><dd>{requestPanel.username}</dd></div>
              <div><dt>Email</dt><dd>{requestPanel.email}</dd></div>
              <div><dt>Phone</dt><dd>{requestPanel.phoneNumber ?? "—"}</dd></div>
              <div><dt>Role</dt><dd>{requestPanel.role.name}</dd></div>
              <div><dt>Campus</dt><dd>{requestPanel.campus?.name ?? "—"}</dd></div>
              <div><dt>Organizational unit</dt><dd>{requestPanel.organizationalUnit?.name ?? "—"}</dd></div>
              <div><dt>Status</dt><dd>{requestPanel.status.replaceAll("_", " ")}</dd></div>
              <div><dt>Requested by</dt><dd>{requestPanel.requester.fullName} (@{requestPanel.requester.username})</dd></div>
              <div><dt>Submitted</dt><dd>{formatDate(requestPanel.createdAt)}</dd></div>
              {requestPanel.decisionReason ? <div><dt>Decision reason</dt><dd>{requestPanel.decisionReason}</dd></div> : null}
            </dl>
            {requestPanel.decisions.length > 0 ? (
              <>
                <h3 className="user-history-title">Request decisions</h3>
                <ol className="user-history-list">
                  {requestPanel.decisions.map((decision) => (
                    <li key={decision.id}>
                      <strong>{decision.action.replaceAll("_", " ").toLocaleLowerCase("en-US")}</strong>
                      <span>{decision.actor ? `${decision.actor.fullName} (@${decision.actor.username})` : "System"}</span>
                      <time dateTime={decision.createdAt}>{formatDate(decision.createdAt)}</time>
                      {decision.reason ? <p>{decision.reason}</p> : null}
                    </li>
                  ))}
                </ol>
              </>
            ) : null}
            {requestPanel.status === "PENDING_APPROVAL" ? (
              <p className="user-dialog-copy">
                This account request is pending authorization from the designated approving authority.
              </p>
            ) : null}
          </div>
        </Dialog>
      ) : null}

      {panel === "edit" ? (
        <Dialog title="Edit user account" onClose={closePanel}>
          <form className="user-form" onSubmit={submitUser}>
            <div className="user-form-grid">
              <label>Full name<input required minLength={2} maxLength={160} value={form.fullName} onChange={(event) => setField("fullName", event.target.value)} autoComplete="name" /></label>
              <label>
                Username
                <input
                  required={systemAdministrator}
                  minLength={3}
                  maxLength={64}
                  pattern="[A-Za-z0-9._-]+"
                  value={form.username}
                  onChange={(event) => setField("username", event.target.value)}
                  readOnly={!systemAdministrator}
                  autoComplete="off"
                />
              </label>
              <label>Email address<input required type="email" maxLength={254} value={form.email} onChange={(event) => setField("email", event.target.value)} autoComplete="email" /></label>
              <label>Phone number<input type="tel" maxLength={32} value={form.phoneNumber} onChange={(event) => setField("phoneNumber", event.target.value)} autoComplete="tel" /></label>
              <label>
                Campus assignment
                {editUserUniversityWide ? (
                  <>
                    <span className="user-required-note">This role serves all campuses</span>
                    <select disabled value=""><option value="">All Campuses</option></select>
                  </>
                ) : (
                  <>
                    {unitRequired ? <span className="user-required-note">Required for this role</span> : null}
                    <select required={unitRequired} value={form.campusId} onChange={(event) => setField("campusId", event.target.value)}>
                      <CampusOptions campuses={options?.campuses ?? []} emptyLabel="All Campuses" />
                    </select>
                  </>
                )}
              </label>
              {unitRequired ? (
                <label>Organizational unit<select required value={form.organizationalUnitId} onChange={(event) => setField("organizationalUnitId", event.target.value)}><option value="">Select a unit</option>{options?.organizationalUnits.map((unit) => <option value={unit.id} key={unit.id}>{unit.name}</option>)}</select></label>
              ) : panel === "edit" && form.organizationalUnitId ? (
                <label>Organizational unit<input value={activeUser?.organizationalUnits[0]?.organizationalUnit.name ?? ""} readOnly /></label>
              ) : null}
            </div>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {panel === "username" && activeUser ? (
        <Dialog title="Change username" onClose={closePanel}>
          <form className="user-form" onSubmit={submitUsernameChange}>
            <p className="user-dialog-copy">
              Change the sign-in username for {activeUser.fullName}. Usernames are
              case-insensitive and must be unique across accounts and pending requests.
            </p>
            <label>
              New username
              <input
                required
                minLength={3}
                maxLength={64}
                pattern="[A-Za-z0-9._-]+"
                value={form.username}
                onChange={(event) => setField("username", event.target.value)}
                autoComplete="off"
              />
            </label>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy}>
                {busy ? "Saving…" : "Change username"}
              </button>
            </div>
          </form>
        </Dialog>
      ) : null}

      {panel === "view" && activeUser ? (
        <Dialog title="Account details and history" onClose={closePanel}>
          <div className="user-detail-content">
            <dl className="user-detail-grid">
              <div><dt>Full name</dt><dd>{activeUser.fullName}</dd></div>
              <div><dt>Username</dt><dd>{activeUser.username}</dd></div>
              <div><dt>Email</dt><dd>{activeUser.email ?? "—"}</dd></div>
              <div><dt>Phone</dt><dd>{activeUser.phoneNumber ?? "—"}</dd></div>
              <div><dt>Role</dt><dd>{roleName(activeUser)}</dd></div>
              <div><dt>Position</dt><dd>{activeUser.universityVicePresidentPosition?.title ?? "—"}</dd></div>
              <div><dt>Campus</dt><dd>{campusName(activeUser)}</dd></div>
              <div><dt>Organizational unit</dt><dd>{unitName(activeUser)}</dd></div>
              <div><dt>Status</dt><dd>{activeUser.status}</dd></div>
              <div><dt>Created</dt><dd>{formatDate(activeUser.createdAt)}</dd></div>
              <div><dt>Last modified</dt><dd>{formatDate(activeUser.updatedAt)}</dd></div>
              <div><dt>Last login</dt><dd>{formatDate(activeUser.lastLoginAt)}</dd></div>
              <div><dt>First-login password change</dt><dd>{activeUser.mustChangePassword ? "Required" : "Complete"}</dd></div>
            </dl>
            <h3 className="user-history-title">Account history</h3>
            {auditEntries.length === 0 ? <p className="user-empty-history">No account changes have been recorded.</p> : (
              <ol className="user-history-list">
                {auditEntries.map((entry) => {
                  const formatted = formatAuditEntry(entry.action, entry.detail, "User");
                  return (
                    <li key={entry.id}>
                      <strong>{formatted.actionLabel}</strong>
                      <span>{entry.actor ? `${entry.actor.fullName} (@${entry.actor.username})` : "System"}</span>
                      <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
                      <p>{formatted.summary}</p>
                    </li>
                  );
                })}
              </ol>
            )}
            {managerRole === "Peace Forum President" &&
            roleName(activeUser) === "President's Representative" ? (
              <>
                <h3 className="user-history-title">Campus delegations</h3>
                <p className="user-dialog-copy">
                  Delegations are campus-specific, time-limited, and auditable.
                  An expired or revoked delegation grants no access.
                </p>
                <button
                  type="button"
                  className="user-primary-button"
                  onClick={openDelegationForm}
                >
                  <Plus size={14} /> Grant delegation
                </button>
                {delegations.length === 0 ? (
                  <p className="user-empty-history">No campus delegations recorded.</p>
                ) : (
                  <ol className="user-history-list">
                    {delegations.map((delegation) => {
                      const currentlyActive =
                        !delegation.revokedAt &&
                        new Date(delegation.startsAt) <= new Date() &&
                        new Date(delegation.endsAt) >= new Date();
                      return (
                        <li key={delegation.id}>
                          <strong>{delegation.campus.name} ({delegation.campus.code})</strong>
                          <span>{new Date(delegation.startsAt).toLocaleString()} – {new Date(delegation.endsAt).toLocaleString()}</span>
                          <span>{delegation.revokedAt ? "Revoked" : currentlyActive ? "Active" : "Scheduled / expired"}</span>
                          {!delegation.revokedAt ? (
                            <button
                              className="user-secondary-button"
                              type="button"
                              onClick={() => void revokeDelegation(delegation)}
                            >
                              Revoke
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ol>
                )}
              </>
            ) : null}
            {delegationOpen ? (
              <form className="user-delegation-form" onSubmit={grantDelegation}>
                <h4>Grant campus delegation</h4>
                <label>Campus<select required value={delegationCampusId} onChange={(event) => setDelegationCampusId(event.target.value)}><CampusOptions campuses={options?.campuses ?? []} emptyLabel="Select a campus" /></select></label>
                <label>Starts at<input required type="datetime-local" value={delegationStartsAt} onChange={(event) => setDelegationStartsAt(event.target.value)} /></label>
                <label>Ends at<input required type="datetime-local" value={delegationEndsAt} onChange={(event) => setDelegationEndsAt(event.target.value)} /></label>
                {error ? <ReadableErrorAlert message={error} /> : null}
                <div className="user-dialog-actions">
                  <button type="button" className="user-secondary-button" onClick={() => setDelegationOpen(false)}>Cancel</button>
                  <button type="submit" className="user-primary-button" disabled={busy || !delegationCampusId}>{busy ? "Granting…" : "Grant delegation"}</button>
                </div>
              </form>
            ) : null}
            {error ? <ReadableErrorAlert message={error} /> : null}
          </div>
        </Dialog>
      ) : null}

      {panel === "role" && activeUser ? (
        <Dialog title="Change assigned role" onClose={closePanel}>
          <div className="user-form">
            <p className="user-dialog-copy">Changing the role immediately changes this account’s permissions. The System Administrator role cannot be assigned here.</p>
            <label>User role<select value={roleValue} onChange={(event) => setRoleValue(event.target.value)}>{options?.roles.filter((role) => role.changeAllowed).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
            <label>Reason for role change<textarea required rows={3} maxLength={1000} value={roleReason} onChange={(event) => setRoleReason(event.target.value)} placeholder="Record the official reason for this role change." /></label>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions"><button type="button" className="user-secondary-button" onClick={closePanel}>Cancel</button><button type="button" className="user-primary-button" disabled={busy || !roleValue || !roleReason.trim()} onClick={() => void changeRole()}>{busy ? "Updating…" : "Change role"}</button></div>
          </div>
        </Dialog>
      ) : null}

      {panel === "reset" && activeUser ? (
        <Dialog title="Reset account password" onClose={closePanel}>
          <form className="user-form" onSubmit={submitPasswordReset}>
            <p className="user-dialog-copy">All existing sessions for {activeUser.fullName} will be revoked. The user must change this password at their next login.</p>
            <label>New temporary password<PasswordInput required minLength={6} maxLength={12} value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} autoComplete="new-password" /></label>
            <label>Confirm temporary password<PasswordInput required minLength={6} maxLength={12} value={resetConfirmation} onChange={(event) => setResetConfirmation(event.target.value)} autoComplete="new-password" /></label>
            <div className="user-password-generate"><button type="button" onClick={() => {
              const generated = generatePassword();
              setResetPassword(generated);
              setResetConfirmation(generated);
            }}>Generate password</button></div>
            {error ? <ReadableErrorAlert message={error} /> : null}
            <div className="user-dialog-actions"><button type="button" className="user-secondary-button" onClick={closePanel}>Cancel</button><button type="submit" className="user-primary-button" disabled={busy}>{busy ? "Resetting…" : "Reset password"}</button></div>
          </form>
        </Dialog>
      ) : null}

      {resetTokenResult ? (
        <Dialog title="Password reset token" onClose={() => setResetTokenResult(null)}>
          <div className="user-form">
            <p className="user-dialog-copy">
              Give this one-time token to @{resetTokenResult.username}. It expires at{" "}
              {new Date(resetTokenResult.expiresAt).toLocaleString()} and can be entered at{" "}
              <a href="/reset-password">/reset-password</a>.
            </p>
            <label>One-time token<textarea readOnly rows={4} value={resetTokenResult.token} onFocus={(event) => event.currentTarget.select()} /></label>
            <div className="user-dialog-actions">
              <button
                type="button"
                className="user-secondary-button"
                onClick={() => void navigator.clipboard.writeText(resetTokenResult.token)}
              >
                Copy token
              </button>
              <button type="button" className="user-primary-button" onClick={() => setResetTokenResult(null)}>Done</button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}
