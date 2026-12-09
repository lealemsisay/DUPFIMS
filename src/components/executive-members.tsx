"use client";

import { Search, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ProfilePhotoImage } from "./profile-photo-image";
import { ReadableErrorAlert } from "./readable-error-alert";
import { apiError } from "@/lib/readable-errors";
import { EXECUTIVE_MEMBER_ROLES } from "@/lib/executive-roles";

type Campus = { id: string; name: string; code: string };
type Member = {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  phoneNumber: string | null;
  status?: string;
  hasPhoto: boolean;
  photoUpdatedAt: string | null;
  roles: Array<{ name: string; description?: string | null }>;
  campuses: Array<{ id: string; name: string; code: string; isPrimary?: boolean }>;
  organizationalUnits: Array<{ id: string; name: string }>;
  position: { id: string; positionNumber: number; title: string; description: string | null } | null;
};
type Options = { campuses?: Campus[] };

async function requestJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", credentials: "include" });
  const result = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw apiError(response.status, result, result?.error ?? `Request failed (${response.status}).`);
  if (!result) throw apiError(response.status, null, "The server returned an invalid response.", "Server Error");
  return result;
}

function memberRole(member: Member) {
  return member.roles.map(({ name }) => name).join(", ") || "Executive member";
}
function memberCampus(member: Member) {
  return member.campuses.map(({ name }) => name).join(", ") || "All Campuses";
}

export function ExecutiveMembers() {
  const [members, setMembers] = useState<Member[]>([]);
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [campusId, setCampusId] = useState("");
  const [role, setRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [viewing, setViewing] = useState<Member | null>(null);
  const [openingId, setOpeningId] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("search", query.trim());
      if (campusId) params.set("campusId", campusId);
      if (role) params.set("role", role);
      const data = await requestJson<{ members: Member[] }>(`/api/profile/executive-members?${params}`);
      setMembers(data.members ?? []);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to load PF executive members."); }
    finally { setLoading(false); }
  }, [campusId, query, role]);

  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/campuses", { cache: "no-store", credentials: "include" });
        if (!response.ok) return;
        const data = (await response.json()) as Options;
        if (!cancelled) setCampuses((data.campuses ?? []).filter((campus) => (campus as Campus & { isActive?: boolean }).isActive !== false));
      } catch { /* filters still work without campus options */ }
    })();
    return () => { cancelled = true; };
  }, []);

  const visibleRoles = useMemo(() => [...EXECUTIVE_MEMBER_ROLES], []);

  async function openMember(member: Member) {
    setOpeningId(member.id); setError("");
    try { setViewing(await requestJson<{ profile: Member }>(`/api/profile/${encodeURIComponent(member.id)}`).then((data) => data.profile)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to open member profile."); }
    finally { setOpeningId(""); }
  }

  return (
    <section className="user-management" aria-labelledby="executive-members-title">
      <div className="dashboard-welcome user-management-heading"><div><h1 id="executive-members-title">PF Executive Members</h1><p>Approved Peace Forum leadership and executive directory.</p></div></div>

      <form className="user-filters" role="search" onSubmit={(event) => { event.preventDefault(); setQuery(search); }}>
        <label className="user-search"><span>Search</span><div><Search size={14} aria-hidden="true" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, username, or executive position" /></div></label>
        <label><span>Campus</span><select value={campusId} onChange={(event) => setCampusId(event.target.value)}><option value="">All Campuses</option>{campuses.map((campus) => <option value={campus.id} key={campus.id}>{campus.name} ({campus.code})</option>)}</select></label>
        <label><span>Role</span><select value={role} onChange={(event) => setRole(event.target.value)}><option value="">All roles</option>{visibleRoles.map((name) => <option value={name} key={name}>{name}</option>)}</select></label>
        <button type="submit" className="user-primary-button">Search</button>
      </form>

      {error ? <ReadableErrorAlert message={error} /> : null}
      {loading ? <p className="user-table-message">Loading PF executive members…</p> : null}
      {!loading && members.length === 0 ? <p className="user-table-message">No approved PF executive members match these filters.</p> : null}

      <div className="user-table-wrap"><table className="user-table"><thead><tr><th>Member</th><th>Role / position</th><th>Campus</th><th>Department</th><th>Contact</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{members.map((member) => <tr key={member.id}>
          <td><button type="button" className="member-name-button" onClick={() => void openMember(member)}><span className="messaging-avatar" aria-hidden="true"><ProfilePhotoImage userId={member.id} hasPhoto={member.hasPhoto} name={member.fullName} version={member.photoUpdatedAt} size={36} fallback={<UserRound size={18} />} /></span><span><strong>{member.fullName}</strong><span className="user-table-secondary">@{member.username}</span></span></button></td>
          <td>{memberRole(member)}{member.position ? <span className="user-table-secondary">{member.position.title}</span> : null}</td>
          <td>{memberCampus(member)}</td>
          <td>{member.organizationalUnits.map(({ name }) => name).join(", ") || "—"}</td>
          <td>{member.email ? <span>{member.email}<span className="user-table-secondary">{member.phoneNumber ?? ""}</span></span> : "Permission restricted"}</td>
          <td>{member.status ?? "ACTIVE"}</td>
          <td><button type="button" className="user-secondary-button" onClick={() => void openMember(member)} disabled={openingId === member.id}>{openingId === member.id ? "Opening…" : "View profile"}</button></td>
        </tr>)}</tbody></table></div>

      {viewing ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setViewing(null)}>
          <section className="user-dialog" role="dialog" aria-modal="true" aria-labelledby="member-profile-title" onMouseDown={(event) => event.stopPropagation()}>
            <header className="user-dialog-header"><h2 id="member-profile-title">{viewing.fullName}</h2><button type="button" className="user-icon-button" onClick={() => setViewing(null)} aria-label="Close profile">×</button></header>
            <div className="profile-workspace">
              <div className="profile-avatar-large"><ProfilePhotoImage userId={viewing.id} hasPhoto={viewing.hasPhoto} name={viewing.fullName} version={viewing.photoUpdatedAt} size={96} fallback={<UserRound size={36} />} /></div>
              <dl className="user-detail-grid">
                <div><dt>Full name</dt><dd>{viewing.fullName}</dd></div>
                <div><dt>Username / account identifier</dt><dd>@{viewing.username}</dd></div>
                <div><dt>Role and position</dt><dd>{memberRole(viewing)}{viewing.position ? ` · ${viewing.position.title}` : ""}</dd></div>
                <div><dt>Campus</dt><dd>{memberCampus(viewing)}</dd></div>
                <div><dt>Department</dt><dd>{viewing.organizationalUnits.map(({ name }) => name).join(", ") || "—"}</dd></div>
                <div><dt>Institutional email</dt><dd>{viewing.email ?? "Permission restricted"}</dd></div>
                <div><dt>Phone</dt><dd>{viewing.phoneNumber ?? "Permission restricted"}</dd></div>
                <div><dt>Account status</dt><dd>{viewing.status ?? "ACTIVE"}</dd></div>
              </dl>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
