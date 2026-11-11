"use client";

import {
  Plus,
  RefreshCw,
  Search,
  Shield,
  UserPlus,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RowActionMenu } from "./row-action-menu";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";

type UserStatus = "ACTIVE" | "INACTIVE" | "SUSPENDED" | "LOCKED";
type Assignment = {
  id: string;
  name: string;
  code?: string;
  createAllowed?: boolean;
  changeAllowed?: boolean;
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
};
type UserOptions = {
  roles: Assignment[];
  campuses: Assignment[];
  organizationalUnits: Assignment[];
  positions?: UniversityVicePresidentPosition[];
};
type UserManagerRole = "System Administrator" | "Peace Forum President";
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
  fullName: string;
  email: string;
  phoneNumber: string;
  campusId: string;
  organizationalUnitId: string;
};
type Panel = "view" | "edit" | "role" | "reset" | null;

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

const pageSize = 100;

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : "Never";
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
      .join(", ") || "All campuses / not assigned"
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
    throw new Error(payload?.error ?? `Request failed (${response.status}).`);
  }
  if (!payload) throw new Error("The server returned an invalid response.");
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
}: {
  managerRole: UserManagerRole;
}) {
  const systemAdministrator = managerRole === "System Administrator";
  const [options, setOptions] = useState<UserOptions>();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [requests, setRequests] = useState<AccountRequestSummary[]>([]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [campusFilter, setCampusFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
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
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirmation, setResetConfirmation] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>(emptyCreateForm);
  const [positionPanel, setPositionPanel] = useState<PositionPanel>(null);
  const [activePosition, setActivePosition] = useState<UniversityVicePresidentPosition>();
  const [positionForm, setPositionForm] = useState({ title: "", description: "" });
  const [positionHistory, setPositionHistory] = useState<AuditEntry[]>([]);
  const [assignUserId, setAssignUserId] = useState("");
  const [requestPanel, setRequestPanel] = useState<AccountRequestSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const router = useRouter();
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

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({
        page: "1",
        pageSize: String(pageSize),
      });
      if (search.trim()) query.set("search", search.trim());
      if (roleFilter) query.set("roleId", roleFilter);
      if (campusFilter) query.set("campusId", campusFilter);
      if (statusFilter) query.set("status", statusFilter);
      const result = await requestJson<{
        users: ManagedUser[];
        pagination: { total: number };
      }>(`/api/users?${query}`);
      setUsers(result.users);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load users.");
    } finally {
      setLoading(false);
    }
  }, [campusFilter, roleFilter, search, statusFilter]);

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

  async function changeRole() {
    if (!activeUser || !roleValue || roleValue === activeUser.roles[0]?.role.id) {
      closePanel();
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
        body: JSON.stringify({ roleId: roleValue }),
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

  async function setStatus(user: ManagedUser, status: "ACTIVE" | "INACTIVE" | "SUSPENDED") {
    const label =
      status === "ACTIVE"
        ? "reactivate"
        : status === "INACTIVE"
          ? "deactivate"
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
          ? "Account reactivated."
          : status === "INACTIVE"
            ? "Account deactivated."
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
        "Leadership account created. The user must change the temporary password at first login.",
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

  const filteredUsers = users;
  const sectionDefinitions = systemAdministrator
    ? [
        {
          key: "peace-forum-president",
          title: "Peace Forum President",
          roleNames: ["Peace Forum President"],
        },
        {
          key: "peace-forum-executive",
          title: "Peace Forum Executive Members",
          roleNames: ["Peace Forum Vice President", "Secretary"],
        },
        {
          key: "university-president",
          title: "University President",
          roleNames: ["University President"],
        },
        {
          key: "university-vice-presidents",
          title: "University Vice Presidents",
          roleNames: ["University Vice President"],
        },
        {
          key: "presidents-office-staff",
          title: "President's Office Staff",
          roleNames: ["President's Office Staff"],
        },
        {
          key: "other-authorized-users",
          title: "Other Authorized Users",
          roleNames: null,
        },
      ]
    : [
        {
          key: "peace-forum-president",
          title: "Peace Forum President",
          roleNames: ["Peace Forum President"],
        },
        {
          key: "peace-forum-executive",
          title: "Peace Forum Executive Members",
          roleNames: ["Peace Forum Vice President", "Secretary"],
        },
        {
          key: "other-authorized-users",
          title: "Other Authorized Users",
          roleNames: null,
        },
      ];

  function usersInSection(roleNames: string[] | null) {
    const assigned = new Set<string>();
    for (const definition of sectionDefinitions) {
      if (definition.roleNames) {
        for (const name of definition.roleNames) assigned.add(name);
      }
    }
    return filteredUsers.filter((user) => {
      const names = user.roles.map(({ role }) => role.name);
      if (roleNames === null) return !names.some((name) => assigned.has(name));
      return names.some((name) => roleNames.includes(name));
    });
  }

  function renderUserSection(
    definition: (typeof sectionDefinitions)[number],
  ) {
    const sectionUsers = usersInSection(definition.roleNames);
    return (
      <section
        className="user-list-card"
        aria-label={definition.title}
        key={definition.key}
      >
        <header className="user-section-header">
          <h2>{definition.title}</h2>
          <span>
            {sectionUsers.length} account{sectionUsers.length === 1 ? "" : "s"}
          </span>
        </header>
        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th scope="col">Full name / username</th>
                <th scope="col">Role</th>
                <th scope="col">Campus / unit</th>
                <th scope="col">Status</th>
                <th scope="col">Created</th>
                <th scope="col">Last login</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="user-table-message">Loading accounts…</td></tr>
              ) : sectionUsers.length === 0 ? (
                <tr><td colSpan={7} className="user-table-message">No accounts match these filters.</td></tr>
              ) : sectionUsers.map((user) => {
                const protectedAccount =
                  user.isProtectedAccount ||
                  user.roles.some(({ role }) => role.name === "System Administrator");
                const inManagedScope =
                  user.roles.length > 0 &&
                  user.roles.every(({ role }) => manageableRoleNames.has(role.name));
                const canManageAccount = inManagedScope && !protectedAccount;
                const actions = [
                  {
                    label: "View account and history",
                    onSelect: () => void viewUser(user),
                  },
                  ...(canManageAccount
                    ? [
                        {
                          label: "Edit account",
                          onSelect: () => startEdit(user),
                        },
                        ...(managerRole === "Peace Forum President" &&
                        roleName(user) !== "Peace Forum President"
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
                        {
                          label:
                            user.status === "ACTIVE"
                              ? "Suspend account"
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
                      ]
                    : []),
                ];
                return (
                  <tr key={user.id}>
                    <td>
                      <strong>{user.fullName}</strong>
                      <span className="user-table-secondary">@{user.username} · {user.email ?? "No email"}</span>
                      {protectedAccount ? <span className="user-protected-label"><Shield size={12} /> Protected</span> : null}
                    </td>
                    <td>
                      <span>{roleName(user)}</span>
                      {user.universityVicePresidentPosition ? (
                        <span className="user-table-secondary">
                          {user.universityVicePresidentPosition.title}
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <span>{campusName(user)}</span>
                      <span className="user-table-secondary">{unitName(user)}</span>
                    </td>
                    <td><span className={`user-status user-status-${user.status.toLocaleLowerCase("en-US")}`}>{user.status}</span></td>
                    <td>{new Date(user.createdAt).toLocaleDateString()}</td>
                    <td>{formatDate(user.lastLoginAt)}</td>
                    <td>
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
    const canDecide = sectionRequests.some(
      (request) => request.status === "PENDING_APPROVAL",
    );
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
                  ...(canDecide && request.status === "PENDING_APPROVAL"
                    ? [
                        {
                          label: "Review in account approval",
                          onSelect: () => {
                            router.push("/dashboard/account-approvals");
                          },
                        },
                      ]
                    : []),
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
                        {request.status.replaceAll("_", " ").toLocaleLowerCase("en-US")}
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

  return (
    <section className="user-management" aria-labelledby="users-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="users-title">
            {managerRole === "Peace Forum President"
              ? "Peace Forum Executive Accounts"
              : "User Management"}
          </h1>
          <p>
            {managerRole === "Peace Forum President"
              ? "Manage authorized Peace Forum representative and organizational-unit accounts."
              : "Manage institutional leadership accounts and University Vice President positions."}
          </p>
        </div>
        <div className="user-management-heading-actions">
          {managerRole === "Peace Forum President" ? (
            <Link className="user-primary-button" href="/dashboard/account-requests">
              <UserPlus size={16} aria-hidden="true" />
              Submit account request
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

      {error && !panel && !positionPanel && !createOpen ? <p className="user-alert is-error" role="alert">{error}</p> : null}
      {notice ? <p className="user-alert is-success" role="status">{notice}</p> : null}

      <section className="user-list-card" aria-label="Account filters">
        <div className="user-filters">
          <label className="user-search">
            <Search size={16} aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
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
            }}
          >
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="LOCKED">Locked</option>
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

      <div className="user-sections">
        {managerRole === "Peace Forum President"
          ? renderRequestSection(
              "pending-account-requests",
              "Pending Account Requests",
              pendingRequests,
            )
          : null}
        {systemAdministrator ? (
          <section className="user-list-card" aria-label="University Vice President positions">
            <header className="user-section-header">
              <h2>University Vice President Positions</h2>
              <span>
                {(options?.positions?.length ?? 0)} position{(options?.positions?.length ?? 0) === 1 ? "" : "s"}
              </span>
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
        {sectionDefinitions.map((definition) => renderUserSection(definition))}
        {managerRole === "Peace Forum President" ? (
          <>
            {renderRequestSection(
              "approved-accounts",
              "Approved Accounts",
              approvedRequests,
            )}
            {renderRequestSection(
              "rejected-account-requests",
              "Rejected Account Requests",
              rejectedRequests,
            )}
          </>
        ) : null}
      </div>

      {createOpen ? (
        <Dialog
          title="Create leadership account"
          onClose={() => setCreateOpen(false)}
        >
          <form className="user-form" onSubmit={submitCreateUser}>
            <p className="user-dialog-copy">
              Initial institutional leadership accounts are provisioned directly by
              the System Administrator. The user must change the temporary
              password at first login.
            </p>
            <div className="user-form-grid">
              <label>Full name<input required minLength={2} maxLength={160} value={createForm.fullName} onChange={(event) => setCreateField("fullName", event.target.value)} autoComplete="name" /></label>
              <label>Username<input required minLength={3} maxLength={60} pattern="[A-Za-z0-9._-]+" value={createForm.username} onChange={(event) => setCreateField("username", event.target.value)} autoComplete="off" /></label>
              <label>Email address<input required type="email" maxLength={254} value={createForm.email} onChange={(event) => setCreateField("email", event.target.value)} autoComplete="email" /></label>
              <label>Phone number<input type="tel" maxLength={32} value={createForm.phoneNumber} onChange={(event) => setCreateField("phoneNumber", event.target.value)} autoComplete="tel" /></label>
              <label>Role<select required value={createForm.roleId} onChange={(event) => { setCreateField("roleId", event.target.value); setCreateField("positionId", ""); }}>{provisionableRoles.map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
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
              <label>Campus assignment<select value={createForm.campusId} onChange={(event) => setCreateField("campusId", event.target.value)}><option value="">No campus assignment</option>{options?.campuses.map((campus) => <option value={campus.id} key={campus.id}>{campus.name} ({campus.code})</option>)}</select></label>
              <label>Temporary password<input required type="password" minLength={6} maxLength={12} value={createForm.password} onChange={(event) => setCreateField("password", event.target.value)} autoComplete="new-password" /></label>
              <label>Confirm temporary password<input required type="password" minLength={6} maxLength={12} value={createForm.passwordConfirmation} onChange={(event) => setCreateField("passwordConfirmation", event.target.value)} autoComplete="new-password" /></label>
            </div>
            <div className="user-password-generate"><button type="button" onClick={() => {
              const generated = generatePassword();
              setCreateField("password", generated);
              setCreateField("passwordConfirmation", generated);
            }}>Generate password</button></div>
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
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
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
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
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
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
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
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
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePositionPanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy || !assignUserId}>{busy ? "Assigning…" : "Assign position"}</button>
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
                {positionHistory.map((entry) => (
                  <li key={entry.id}>
                    <strong>{entry.action.replaceAll("_", " ").toLocaleLowerCase("en-US")}</strong>
                    <span>{entry.actor ? `${entry.actor.fullName} (@${entry.actor.username})` : "System"}</span>
                    <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
                    {entry.detail ? <code>{JSON.stringify(entry.detail)}</code> : null}
                  </li>
                ))}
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
                      {decision.reason ? <code>{decision.reason}</code> : null}
                    </li>
                  ))}
                </ol>
              </>
            ) : null}
            {requestPanel.status === "PENDING_APPROVAL" ? (
              <p className="user-dialog-copy">
                Pending requests are reviewed in the Account Approval workspace.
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
              <label>Username<input value={activeUser?.username ?? ""} readOnly /></label>
              <label>Email address<input required type="email" maxLength={254} value={form.email} onChange={(event) => setField("email", event.target.value)} autoComplete="email" /></label>
              <label>Phone number<input type="tel" maxLength={32} value={form.phoneNumber} onChange={(event) => setField("phoneNumber", event.target.value)} autoComplete="tel" /></label>
              <label>Campus assignment{unitRequired ? <span className="user-required-note">Required for this role</span> : null}<select required={unitRequired} value={form.campusId} onChange={(event) => setField("campusId", event.target.value)}><option value="">No campus assignment</option>{options?.campuses.map((campus) => <option value={campus.id} key={campus.id}>{campus.name} ({campus.code})</option>)}</select></label>
              {unitRequired ? (
                <label>Organizational unit<select required value={form.organizationalUnitId} onChange={(event) => setField("organizationalUnitId", event.target.value)}><option value="">Select a unit</option>{options?.organizationalUnits.map((unit) => <option value={unit.id} key={unit.id}>{unit.name}</option>)}</select></label>
              ) : panel === "edit" && form.organizationalUnitId ? (
                <label>Organizational unit<input value={activeUser?.organizationalUnits[0]?.organizationalUnit.name ?? ""} readOnly /></label>
              ) : null}
            </div>
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
            <div className="user-dialog-actions">
              <button type="button" className="user-secondary-button" onClick={closePanel}>Cancel</button>
              <button type="submit" className="user-primary-button" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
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
                {auditEntries.map((entry) => (
                  <li key={entry.id}>
                    <strong>{entry.action.replaceAll("_", " ").toLocaleLowerCase("en-US")}</strong>
                    <span>{entry.actor ? `${entry.actor.fullName} (@${entry.actor.username})` : "System"}</span>
                    <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
                    {entry.detail ? <code>{JSON.stringify(entry.detail)}</code> : null}
                  </li>
                ))}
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
                <label>Campus<select required value={delegationCampusId} onChange={(event) => setDelegationCampusId(event.target.value)}><option value="">Select a campus</option>{options?.campuses.map((campus) => <option value={campus.id} key={campus.id}>{campus.name}</option>)}</select></label>
                <label>Starts at<input required type="datetime-local" value={delegationStartsAt} onChange={(event) => setDelegationStartsAt(event.target.value)} /></label>
                <label>Ends at<input required type="datetime-local" value={delegationEndsAt} onChange={(event) => setDelegationEndsAt(event.target.value)} /></label>
                {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
                <div className="user-dialog-actions">
                  <button type="button" className="user-secondary-button" onClick={() => setDelegationOpen(false)}>Cancel</button>
                  <button type="submit" className="user-primary-button" disabled={busy || !delegationCampusId}>{busy ? "Granting…" : "Grant delegation"}</button>
                </div>
              </form>
            ) : null}
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
          </div>
        </Dialog>
      ) : null}

      {panel === "role" && activeUser ? (
        <Dialog title="Change assigned role" onClose={closePanel}>
          <div className="user-form">
            <p className="user-dialog-copy">Changing the role immediately changes this account’s permissions. The System Administrator role cannot be assigned here.</p>
            <label>User role<select value={roleValue} onChange={(event) => setRoleValue(event.target.value)}>{options?.roles.filter((role) => role.changeAllowed).map((role) => <option value={role.id} key={role.id}>{role.name}</option>)}</select></label>
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
            <div className="user-dialog-actions"><button type="button" className="user-secondary-button" onClick={closePanel}>Cancel</button><button type="button" className="user-primary-button" disabled={busy || !roleValue} onClick={() => void changeRole()}>{busy ? "Updating…" : "Change role"}</button></div>
          </div>
        </Dialog>
      ) : null}

      {panel === "reset" && activeUser ? (
        <Dialog title="Reset account password" onClose={closePanel}>
          <form className="user-form" onSubmit={submitPasswordReset}>
            <p className="user-dialog-copy">All existing sessions for {activeUser.fullName} will be revoked. The user must change this password at their next login.</p>
            <label>New temporary password<input required type="password" minLength={6} maxLength={12} value={resetPassword} onChange={(event) => setResetPassword(event.target.value)} autoComplete="new-password" /></label>
            <label>Confirm temporary password<input required type="password" minLength={6} maxLength={12} value={resetConfirmation} onChange={(event) => setResetConfirmation(event.target.value)} autoComplete="new-password" /></label>
            <div className="user-password-generate"><button type="button" onClick={() => {
              const generated = generatePassword();
              setResetPassword(generated);
              setResetConfirmation(generated);
            }}>Generate password</button></div>
            {error ? <p className="user-alert is-error" role="alert">{error}</p> : null}
            <div className="user-dialog-actions"><button type="button" className="user-secondary-button" onClick={closePanel}>Cancel</button><button type="submit" className="user-primary-button" disabled={busy}>{busy ? "Resetting…" : "Reset password"}</button></div>
          </form>
        </Dialog>
      ) : null}
    </section>
  );
}
