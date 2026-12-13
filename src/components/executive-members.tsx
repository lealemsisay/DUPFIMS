"use client";

import { Search, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ProfilePhotoImage } from "./profile-photo-image";
import { ReadableErrorAlert } from "./readable-error-alert";
import { apiError } from "@/lib/readable-errors";
import { EXECUTIVE_MEMBER_ROLES } from "@/lib/executive-roles";

type Campus = { id: string; name: string; code: string };
type MemberStudentRecord = {
  id: string;
  studentId: string;
  department: string;
  block: string | null;
  dormitory: string | null;
  room: string | null;
  program?: string;
  academicYear?: string;
};
type Member = {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  phoneNumber: string | null;
  status?: string;
  hasPhoto: boolean;
  photoUpdatedAt: string | null;
  studentId?: string | null;
  department?: string | null;
  block?: string | null;
  dormitory?: string | null;
  room?: string | null;
  roles: Array<{ name: string; description?: string | null }>;
  campuses: Array<{ id: string; name: string; code: string; isPrimary?: boolean }>;
  organizationalUnits: Array<{ id: string; name: string }>;
  position: { id: string; positionNumber: number; title: string; description: string | null } | null;
  studentRecords?: MemberStudentRecord[];
};

async function requestJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", credentials: "include" });
  const result = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw apiError(response.status, result, result?.error ?? `Request failed (${response.status}).`);
  if (!result) throw apiError(response.status, null, "The server returned an invalid response.", "Server Error");
  return result;
}

function memberRole(member: Member) {
  return member.roles.map(({ name }) => name).join(", ") || "Peace Forum Member";
}
function memberCampus(member: Member) {
  return member.campuses.map(({ name }) => name).join(", ") || "All Campuses";
}
function memberDepartment(member: Member) {
  const studentDept = member.department ?? member.studentRecords?.[0]?.department;
  const units = member.organizationalUnits.map(({ name }) => name).join(", ");
  if (studentDept && units && studentDept !== units) return `${studentDept} · ${units}`;
  return studentDept || units || "—";
}
function memberBlock(member: Member) {
  return member.block ?? member.studentRecords?.[0]?.block ?? "—";
}
function memberDorm(member: Member) {
  const dorm = member.dormitory ?? member.studentRecords?.[0]?.dormitory;
  const room = member.room ?? member.studentRecords?.[0]?.room;
  if (dorm && room) return `${dorm} (${room})`;
  return dorm || room || "—";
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
      const data = await requestJson<{ members: Member[]; campuses?: Campus[] }>(
        `/api/profile/peace-forum-members?${params}`,
      );
      setMembers(data.members ?? []);
      if (data.campuses && data.campuses.length > 0) {
        setCampuses(data.campuses);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load Peace Forum members.");
    } finally {
      setLoading(false);
    }
  }, [campusId, query, role]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const visibleRoles = useMemo(() => [...EXECUTIVE_MEMBER_ROLES], []);

  async function openMember(member: Member) {
    setOpeningId(member.id);
    setError("");
    try {
      setViewing(
        await requestJson<{ profile: Member }>(`/api/profile/${encodeURIComponent(member.id)}`).then(
          (data) => data.profile,
        ),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to open member profile.");
    } finally {
      setOpeningId("");
    }
  }

  return (
    <section className="user-management" aria-labelledby="executive-members-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="executive-members-title">Peace Forum Executive Directory</h1>
          <p>Approved Peace Forum leadership, representatives, and executive members.</p>
        </div>
      </div>

      <section className="user-list-card" aria-label="Peace Forum executive directory">
        <form
          className="user-filters"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(search);
          }}
        >
          <label className="user-search">
            <Search size={14} aria-hidden="true" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name, username, role, department, block, or dorm"
            />
          </label>
          <select
            aria-label="Filter by campus"
            value={campusId}
            onChange={(event) => setCampusId(event.target.value)}
          >
            <option value="">All Campuses</option>
            {campuses.map((campus) => (
              <option value={campus.id} key={campus.id}>
                {campus.name} ({campus.code})
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by role"
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            <option value="">All roles</option>
            {visibleRoles.map((name) => (
              <option value={name} key={name}>
                {name}
              </option>
            ))}
          </select>
          <button type="submit" className="user-primary-button">Search</button>
        </form>

        {error ? <ReadableErrorAlert message={error} /> : null}

        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th>Member</th>
                <th>Role / position</th>
                <th>Campus</th>
                <th>Department</th>
                <th>Block</th>
                <th>Dorm</th>
                <th>Contact</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={9} className="user-table-message">Loading Peace Forum members…</td></tr>
              ) : members.length === 0 ? (
                <tr><td colSpan={9} className="user-table-message">No approved Peace Forum members match these filters.</td></tr>
              ) : (
                members.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <div className="user-name-cell">
                        <span className="messaging-avatar">
                          <ProfilePhotoImage
                            userId={member.id}
                            hasPhoto={member.hasPhoto}
                            name={member.fullName}
                            version={member.photoUpdatedAt}
                            size={36}
                            fallback={<UserRound size={18} />}
                          />
                        </span>
                        <span>
                          <strong>{member.fullName}</strong>
                          <span className="user-table-secondary">@{member.username}</span>
                        </span>
                      </div>
                    </td>
                    <td>
                      {memberRole(member)}
                      {member.position ? (
                        <span className="user-table-secondary">{member.position.title}</span>
                      ) : null}
                    </td>
                    <td>{memberCampus(member)}</td>
                    <td>{memberDepartment(member)}</td>
                    <td>{memberBlock(member)}</td>
                    <td>{memberDorm(member)}</td>
                    <td>
                      {member.email ? (
                        <span>
                          {member.email}
                          {member.phoneNumber ? (
                            <span className="user-table-secondary">{member.phoneNumber}</span>
                          ) : null}
                        </span>
                      ) : (
                        "Permission restricted"
                      )}
                    </td>
                    <td>
                      <span className={`user-status user-status-${(member.status ?? "ACTIVE").toLocaleLowerCase("en-US")}`}>
                        {member.status ?? "ACTIVE"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="user-secondary-button"
                        onClick={() => void openMember(member)}
                        disabled={openingId === member.id}
                      >
                        {openingId === member.id ? "Opening…" : "View profile"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {viewing ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setViewing(null)}>
          <section
            className="user-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="member-profile-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="user-dialog-header">
              <h2 id="member-profile-title">{viewing.fullName}</h2>
              <button
                type="button"
                className="user-icon-button"
                onClick={() => setViewing(null)}
                aria-label="Close profile"
              >
                ×
              </button>
            </header>
            <div className="user-detail-content">
              <div className="pf-member-modal-avatar">
                <div className="profile-avatar-large">
                  <ProfilePhotoImage
                    userId={viewing.id}
                    hasPhoto={viewing.hasPhoto}
                    name={viewing.fullName}
                    version={viewing.photoUpdatedAt}
                    size={96}
                    fallback={<UserRound size={36} />}
                  />
                </div>
              </div>
              <dl className="user-detail-grid">
                <div><dt>Full name</dt><dd>{viewing.fullName}</dd></div>
                <div><dt>Username</dt><dd>@{viewing.username}</dd></div>
                <div><dt>Role and position</dt><dd>{memberRole(viewing)}{viewing.position ? ` · ${viewing.position.title}` : ""}</dd></div>
                <div><dt>Campus</dt><dd>{memberCampus(viewing)}</dd></div>
                <div><dt>Department</dt><dd>{memberDepartment(viewing)}</dd></div>
                <div><dt>Block</dt><dd>{memberBlock(viewing)}</dd></div>
                <div><dt>Dorm</dt><dd>{memberDorm(viewing)}</dd></div>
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
