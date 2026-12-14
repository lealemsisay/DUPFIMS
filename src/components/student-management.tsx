"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  Download,
  Plus,
  RefreshCw,
  Search,
  Upload,
  UserRound,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { InfiniteScrollSentinel } from "./infinite-scroll-sentinel";
import { ProfilePhotoImage } from "./profile-photo-image";
import { RowActionMenu } from "./row-action-menu";
import { StudentForm } from "./student-form";
import { EXECUTIVE_MEMBER_ROLES } from "@/lib/executive-roles";
import type {
  ImportPreview,
  StudentListResponse,
  StudentOptions,
  StudentRecord,
} from "@/lib/student-types";

const importRoles = [
  "Peace Forum President",
  "Peace Forum Vice President",
  "University Vice President",
  "President's Office Chairman",
  "President's Office Staff",
] as const;

type Filters = {
  search: string;
  campusId: string;
  department: string;
  academicYear: string;
  sex: string;
  sort: string;
  direction: "asc" | "desc";
};

type Position = { id: string; title: string; assignedUser: unknown };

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

type PeaceForumMember = {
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

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: "include", cache: "no-store", ...init });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? "The request could not be completed.");
  return data;
}

async function fileToBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

function memberRole(member: PeaceForumMember) {
  return member.roles.map(({ name }) => name).join(", ") || "Peace Forum Member";
}

function memberCampus(member: PeaceForumMember) {
  return member.campuses.map(({ name }) => name).join(", ") || "All Campuses";
}

function memberDepartment(member: PeaceForumMember) {
  const studentDept = member.department ?? member.studentRecords?.[0]?.department;
  const units = member.organizationalUnits.map(({ name }) => name).join(", ");
  if (studentDept && units && studentDept !== units) return `${studentDept} · ${units}`;
  return studentDept || units || "—";
}

function memberBlock(member: PeaceForumMember) {
  return member.block ?? member.studentRecords?.[0]?.block ?? "—";
}

function memberDorm(member: PeaceForumMember) {
  const dorm = member.dormitory ?? member.studentRecords?.[0]?.dormitory;
  const room = member.room ?? member.studentRecords?.[0]?.room;
  if (dorm && room) return `${dorm} (${room})`;
  return dorm || room || "—";
}

/** Chunk size for safe incremental loading; every matching record is appended. */
const CHUNK_SIZE = 10;

export type StudentManagementSection = "members" | "records";

export function StudentManagement({
  canManage,
  canImport,
  section = "members",
}: {
  canManage: boolean;
  canImport: boolean;
  section?: StudentManagementSection;
}) {
  const router = useRouter();

  // Approved Peace Forum Members directory state
  const [members, setMembers] = useState<PeaceForumMember[]>([]);
  const [memberCampuses, setMemberCampuses] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [memberQuery, setMemberQuery] = useState("");
  const [memberCampusId, setMemberCampusId] = useState("");
  const [memberRoleFilter, setMemberRoleFilter] = useState("");
  const [membersLoading, setMembersLoading] = useState(true);
  const [membersError, setMembersError] = useState<string>();
  const [viewingMember, setViewingMember] = useState<PeaceForumMember | null>(null);
  const [openingMemberId, setOpeningMemberId] = useState("");

  // Student & housing records state
  const [options, setOptions] = useState<StudentOptions>({
    campuses: [],
    departments: [],
    programs: [],
    batches: [],
    academicYears: [],
  });
  const [data, setData] = useState<StudentListResponse>({
    students: [],
    total: 0,
    page: 1,
    pageSize: 10,
    pageCount: 1,
  });
  const [searchInput, setSearchInput] = useState("");
  const [filters, setFilters] = useState<Filters>({
    search: "",
    campusId: "",
    department: "",
    academicYear: "",
    sex: "",
    sort: "fullName",
    direction: "asc",
  });
  const [page, setPage] = useState(1); // last loaded chunk; accumulate, no paging UI
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<StudentRecord>();
  const [importOpen, setImportOpen] = useState(false);
  const [positions, setPositions] = useState<Position[]>([]);

  const [importFile, setImportFile] = useState<File>();
  const [importRole, setImportRole] = useState<string>(importRoles[0]);
  const [createAccounts, setCreateAccounts] = useState(true);
  const [positionId, setPositionId] = useState("");
  const [preview, setPreview] = useState<ImportPreview>();
  const [importBusy, setImportBusy] = useState(false);

  const visibleRoleOptions = useMemo(() => [...EXECUTIVE_MEMBER_ROLES], []);

  const loadMembers = useCallback(async () => {
    setMembersLoading(true);
    setMembersError(undefined);
    try {
      const params = new URLSearchParams();
      if (memberQuery.trim()) params.set("search", memberQuery.trim());
      if (memberCampusId) params.set("campusId", memberCampusId);
      if (memberRoleFilter) params.set("role", memberRoleFilter);
      const result = await apiJson<{
        members: PeaceForumMember[];
        campuses?: Array<{ id: string; name: string; code: string }>;
      }>(`/api/profile/peace-forum-members?${params.toString()}`);
      setMembers(
        (result.members ?? []).filter(
          (member) => !member.roles.some((role) => role.name === "System Administrator"),
        ),
      );
      if (result.campuses && result.campuses.length > 0) {
        setMemberCampuses(result.campuses);
      }
    } catch (cause) {
      setMembersError(
        cause instanceof Error ? cause.message : "Unable to load Peace Forum members.",
      );
    } finally {
      setMembersLoading(false);
    }
  }, [memberCampusId, memberQuery, memberRoleFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadMembers(), 0);
    return () => window.clearTimeout(timer);
  }, [loadMembers]);

  async function openMemberProfile(member: PeaceForumMember) {
    setOpeningMemberId(member.id);
    setMembersError(undefined);
    try {
      const result = await apiJson<{ profile: PeaceForumMember }>(
        `/api/profile/${encodeURIComponent(member.id)}`,
      );
      setViewingMember(result.profile);
    } catch (cause) {
      setMembersError(
        cause instanceof Error ? cause.message : "Unable to open member profile.",
      );
    } finally {
      setOpeningMemberId("");
    }
  }

  const requestSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    const isReset = page === 1;
    if (isReset) { setLoading(true); setLoadingMore(false); }
    else { setLoadingMore(true); }
    setError(undefined);
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(CHUNK_SIZE),
      sort: filters.sort,
      direction: filters.direction,
    });
    for (const key of ["search", "campusId", "department", "academicYear", "sex"] as const) {
      if (filters[key]) params.set(key, filters[key]);
    }
    try {
      const result = await apiJson<StudentListResponse>(`/api/students?${params.toString()}`);
      if (seq !== requestSeq.current) return;
      if (isReset) { setData(result); }
      else {
        setData((prev) => {
          const seen = new Set(prev.students.map((s) => s.id));
          return {
            ...result,
            students: [...prev.students, ...result.students.filter((s) => !seen.has(s.id))],
          };
        });
      }
      setHasMore(page < result.pageCount);
    } catch (cause) {
      if (seq === requestSeq.current) {
        setError(cause instanceof Error ? cause.message : "Unable to load member records.");
      }
    } finally {
      if (seq === requestSeq.current) { if (isReset) setLoading(false); else setLoadingMore(false); }
    }
  }, [filters, page]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    setPage((current) => current + 1);
  }, [hasMore, loading, loadingMore]);

  useEffect(() => {
    apiJson<StudentOptions>("/api/students/options")
      .then(setOptions)
      .catch(() => undefined);
  }, []);

  async function openImport() {
    setImportOpen(true);
    setPreview(undefined);
    setError(undefined);
    if (positions.length === 0) {
      try {
        const result = await apiJson<{ positions: Position[] }>(
          "/api/university-vice-president-positions",
        );
        setPositions(result.positions.filter((position) => !position.assignedUser));
      } catch {
        setPositions([]);
      }
    }
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setFilters((current) => ({ ...current, search: searchInput.trim() }));
  }

  function setFilter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setPage(1);
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function toggleSort(key: "fullName" | "studentId" | "department" | "academicYear" | "campus") {
    setPage(1);
    setFilters((current) => ({
      ...current,
      sort: key,
      direction: current.sort === key && current.direction === "asc" ? "desc" : "asc",
    }));
  }

  function sortIcon(key: string) {
    if (filters.sort !== key) return null;
    return filters.direction === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
  }

  async function exportStudents(format: "csv" | "xlsx") {
    setNotice(undefined);
    const params = new URLSearchParams({ format });
    for (const key of ["search", "campusId", "department", "academicYear", "sex"] as const) {
      if (filters[key]) params.set(key, filters[key]);
    }
    try {
      const result = await apiJson<{
        contentBase64: string;
        contentType: string;
        fileName: string;
      }>(`/api/students/export?${params.toString()}`);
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
      setError(cause instanceof Error ? cause.message : "Unable to export member records.");
    }
  }

  async function validateImport() {
    if (!importFile) {
      setError("Choose a CSV or XLSX file first.");
      return;
    }
    setImportBusy(true);
    setError(undefined);
    setPreview(undefined);
    try {
      const result = await apiJson<ImportPreview>("/api/students/import/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: importFile.name,
          contentBase64: await fileToBase64(importFile),
          roleName: importRole,
          createAccounts,
          ...(positionId ? { positionId } : {}),
        }),
      });
      setPreview(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to validate the import file.");
    } finally {
      setImportBusy(false);
    }
  }

  async function runImport() {
    if (!importFile || !preview) return;
    setImportBusy(true);
    setError(undefined);
    try {
      const result = await apiJson<{ imported: number; accountsCreated: number }>(
        "/api/students/import",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: importFile.name,
            contentBase64: await fileToBase64(importFile),
            roleName: importRole,
            createAccounts,
            ...(positionId ? { positionId } : {}),
          }),
        },
      );
      setImportOpen(false);
      setPreview(undefined);
      setNotice(
        `${result.imported} member record${result.imported === 1 ? "" : "s"} imported; ${result.accountsCreated} account${result.accountsCreated === 1 ? "" : "s"} created.`,
      );
      void load();
      void loadMembers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to import records.");
    } finally {
      setImportBusy(false);
    }
  }

  const campusFilterOptions = memberCampuses.length > 0 ? memberCampuses : options.campuses;

  return (
    <section className="module-page user-management" aria-labelledby="students-title">
      {section !== "members" ? (
        <nav className="nested-breadcrumb" aria-label="Breadcrumb">
          <Link className="nested-breadcrumb-link" href="/dashboard/students">
            <ArrowLeft size={14} aria-hidden="true" />
            Peace Forum Members · Approved Members
          </Link>
          <span aria-hidden="true">/</span>
          <span className="nested-breadcrumb-current">Campus Student &amp; Housing Records</span>
        </nav>
      ) : null}

      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="students-title">
            {section === "records"
              ? "Campus Student & Housing Records"
              : "Peace Forum Members"}
          </h1>
          <p>
            {section === "records"
              ? "Registered campus student profiles, departments, block/dorm housing assignments, and linked accounts."
              : "Approved Peace Forum members, leadership roles, and housing details (block and dorm)."}
          </p>
        </div>
        <div className="user-management-heading-actions">
          <button
            className="user-secondary-button"
            type="button"
            onClick={() => {
              void loadMembers();
              void load();
            }}
          >
            <RefreshCw aria-hidden="true" size={14} /> Refresh
          </button>
          <button className="user-secondary-button" type="button" onClick={() => void exportStudents("csv")}>
            <Download aria-hidden="true" size={14} /> CSV
          </button>
          <button className="user-secondary-button" type="button" onClick={() => void exportStudents("xlsx")}>
            <Download aria-hidden="true" size={14} /> Excel
          </button>
          {canImport ? (
            <button className="user-secondary-button" type="button" onClick={() => void openImport()}>
              <Upload aria-hidden="true" size={14} /> Import
            </button>
          ) : null}
          {canManage ? (
            <button
              className="user-primary-button"
              type="button"
              onClick={() => {
                setEditing(undefined);
                setFormOpen(true);
              }}
            >
              <Plus aria-hidden="true" size={14} /> Register member
            </button>
          ) : null}
        </div>
      </div>

      <nav className="nested-page-nav" aria-label="Peace Forum member pages">
        <Link
          href="/dashboard/students"
          className={`nested-page-card${section === "members" ? " is-active" : ""}`}
          aria-current={section === "members" ? "page" : undefined}
        >
          <span className="nested-page-card-copy">
            <span className="nested-page-card-title">Approved Peace Forum Members</span>
            <span className="nested-page-card-subtitle">Active leadership &amp; executive members</span>
          </span>
          <span className="nested-page-card-meta">
            <span className="nested-page-count">{members.length}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </span>
        </Link>
        <Link
          href="/dashboard/students/records"
          className={`nested-page-card${section === "records" ? " is-active" : ""}`}
          aria-current={section === "records" ? "page" : undefined}
        >
          <span className="nested-page-card-copy">
            <span className="nested-page-card-title">Campus Student &amp; Housing Records</span>
            <span className="nested-page-card-subtitle">Registered student &amp; dorm directory</span>
          </span>
          <span className="nested-page-card-meta">
            <span className="nested-page-count">{data.total}</span>
            <ChevronRight size={15} aria-hidden="true" />
          </span>
        </Link>
      </nav>

      {error ? <p className="user-alert is-error">{error}</p> : null}
      {membersError ? <p className="user-alert is-error">{membersError}</p> : null}
      {notice ? <p className="user-alert is-success">{notice}</p> : null}

      {/* Section 1: Approved Peace Forum Members */}
      {section === "members" ? (
      <section className="user-list-card pf-members-section" aria-label="Approved Peace Forum Members">
        <header className="user-section-header">
          <h2>Approved Peace Forum Members</h2>
          <span>
            {members.length} member{members.length === 1 ? "" : "s"}
          </span>
        </header>
        <form
          className="user-filters"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            setMemberQuery(memberSearch);
          }}
        >
          <div className="user-search">
            <Search aria-hidden="true" size={14} />
            <input
              value={memberSearch}
              onChange={(event) => setMemberSearch(event.target.value)}
              placeholder="Search name, username, role, department, block, or dorm"
              aria-label="Search Peace Forum members"
            />
          </div>
          <select
            aria-label="Filter members by campus"
            value={memberCampusId}
            onChange={(event) => setMemberCampusId(event.target.value)}
          >
            <option value="">All campuses</option>
            {campusFilterOptions.map((campus) => (
              <option key={campus.id} value={campus.id}>
                {campus.name} ({campus.code})
              </option>
            ))}
          </select>
          <select
            aria-label="Filter members by role"
            value={memberRoleFilter}
            onChange={(event) => setMemberRoleFilter(event.target.value)}
          >
            <option value="">All Peace Forum roles</option>
            {visibleRoleOptions.map((roleName) => (
              <option key={roleName} value={roleName}>{roleName}</option>
            ))}
          </select>
          <button type="submit" className="user-secondary-button">Search</button>
        </form>

        <div className="user-table-wrap">
          <table className="user-table">
            <thead>
              <tr>
                <th scope="col">Member</th>
                <th scope="col">Role &amp; position</th>
                <th scope="col">Campus</th>
                <th scope="col">Department</th>
                <th scope="col">Block</th>
                <th scope="col">Dorm</th>
                <th scope="col">Contact</th>
                <th scope="col">Account status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {membersLoading ? (
                <tr><td className="user-table-message" colSpan={9}>Loading Peace Forum members…</td></tr>
              ) : members.length === 0 ? (
                <tr><td className="user-table-message" colSpan={9}>No approved Peace Forum members match these filters.</td></tr>
              ) : (
                members.map((member) => (
                  <tr key={member.id}>
                    <td>
                      <div className="user-name-cell pf-member-avatar-cell">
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
                      <span
                        className={`user-status user-status-${(member.status ?? "ACTIVE").toLocaleLowerCase("en-US")}`}
                      >
                        {member.status ?? "ACTIVE"}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="user-secondary-button"
                        disabled={openingMemberId === member.id}
                        onClick={() => void openMemberProfile(member)}
                      >
                        {openingMemberId === member.id ? "Opening…" : "View profile"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
      ) : null}

      {/* Section 2: Campus Student & Housing Records */}
      {section === "records" ? (
      <section className="user-list-card" aria-label="Registered student and housing records">
        <header className="user-section-header">
          <h2>Campus Student &amp; Housing Records</h2>
          <span>
            {data.total} record{data.total === 1 ? "" : "s"}
          </span>
        </header>
        <div className="user-filters">
          <form className="user-search" onSubmit={applySearch}>
            <Search aria-hidden="true" size={14} />
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search name, ID, department, or program"
              aria-label="Search student records"
            />
          </form>
          <select
            aria-label="Filter by campus"
            value={filters.campusId}
            onChange={(event) => setFilter("campusId", event.target.value)}
          >
            <option value="">All campuses</option>
            {options.campuses.map((campus) => (
              <option key={campus.id} value={campus.id}>{campus.name}</option>
            ))}
          </select>
          <select
            aria-label="Filter by department"
            value={filters.department}
            onChange={(event) => setFilter("department", event.target.value)}
          >
            <option value="">All departments</option>
            {options.departments.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select
            aria-label="Filter by academic year"
            value={filters.academicYear}
            onChange={(event) => setFilter("academicYear", event.target.value)}
          >
            <option value="">All academic years</option>
            {options.academicYears.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select
            aria-label="Filter by sex"
            value={filters.sex}
            onChange={(event) => setFilter("sex", event.target.value)}
          >
            <option value="">All sexes</option>
            <option value="MALE">Male</option>
            <option value="FEMALE">Female</option>
            <option value="OTHER">Other</option>
          </select>
        </div>

        <div className="user-table-wrap">
          <table className="user-table student-table">
            <thead>
              <tr>
                <th><button type="button" className="student-sort" onClick={() => toggleSort("studentId")}>Student ID {sortIcon("studentId")}</button></th>
                <th><button type="button" className="student-sort" onClick={() => toggleSort("fullName")}>Name {sortIcon("fullName")}</button></th>
                <th><button type="button" className="student-sort" onClick={() => toggleSort("campus")}>Campus {sortIcon("campus")}</button></th>
                <th><button type="button" className="student-sort" onClick={() => toggleSort("department")}>Department {sortIcon("department")}</button></th>
                <th>Block / Dorm</th>
                <th><button type="button" className="student-sort" onClick={() => toggleSort("academicYear")}>Academic year {sortIcon("academicYear")}</button></th>
                <th>Account</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="user-table-message" colSpan={8}>Loading member records…</td></tr>
              ) : data.students.length === 0 ? (
                <tr><td className="user-table-message" colSpan={8}>No records match these filters.</td></tr>
              ) : (
                data.students.map((student) => (
                  <tr key={student.id}>
                    <td><strong>{student.studentId}</strong><span className="user-table-secondary">{student.sex}</span></td>
                    <td>
                      <strong>{student.fullName}</strong>
                      <span className="user-table-secondary">{student.program}</span>
                    </td>
                    <td>{student.campus.name}<span className="user-table-secondary">{student.campus.code}</span></td>
                    <td>{student.department}</td>
                    <td>
                      {student.block ?? "—"}
                      <span className="user-table-secondary">
                        {[student.dormitory, student.room].filter(Boolean).join(" / ") || "—"}
                      </span>
                    </td>
                    <td>{student.academicYear}</td>
                    <td>{student.accountUsername ? `@${student.accountUsername}` : "Not provisioned"}</td>
                    <td>
                      <RowActionMenu
                        label={student.fullName}
                        actions={[
                          {
                            label: "View profile",
                            onSelect: () => router.push(`/dashboard/students/${encodeURIComponent(student.id)}`),
                          },
                          ...(canManage
                            ? [{
                                label: "Edit record",
                                onSelect: () => {
                                  setEditing(student);
                                  setFormOpen(true);
                                },
                              }]
                            : []),
                        ]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <InfiniteScrollSentinel
          hasMore={hasMore}
          loading={loadingMore}
          onLoadMore={loadMore}
          loadedCount={data.students.length}
          totalCount={data.total}
        />
      </section>
      ) : null}

      {viewingMember ? (
        <div className="user-dialog-backdrop" onMouseDown={() => setViewingMember(null)}>
          <section
            className="user-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pf-member-profile-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header className="user-dialog-header">
              <h2 id="pf-member-profile-title">{viewingMember.fullName}</h2>
              <button
                type="button"
                className="user-icon-button"
                onClick={() => setViewingMember(null)}
                aria-label="Close member profile"
              >
                ×
              </button>
            </header>
            <div className="user-detail-content">
              <div className="pf-member-modal-avatar">
                <div className="profile-avatar-large">
                  <ProfilePhotoImage
                    userId={viewingMember.id}
                    hasPhoto={viewingMember.hasPhoto}
                    name={viewingMember.fullName}
                    version={viewingMember.photoUpdatedAt}
                    size={96}
                    fallback={<UserRound size={36} />}
                  />
                </div>
              </div>
              <dl className="user-detail-grid">
                <div><dt>Full name</dt><dd>{viewingMember.fullName}</dd></div>
                <div><dt>Username</dt><dd>@{viewingMember.username}</dd></div>
                <div><dt>Role and position</dt><dd>{memberRole(viewingMember)}{viewingMember.position ? ` · ${viewingMember.position.title}` : ""}</dd></div>
                <div><dt>Campus</dt><dd>{memberCampus(viewingMember)}</dd></div>
                <div><dt>Department</dt><dd>{memberDepartment(viewingMember)}</dd></div>
                <div><dt>Block</dt><dd>{memberBlock(viewingMember)}</dd></div>
                <div><dt>Dorm</dt><dd>{memberDorm(viewingMember)}</dd></div>
                <div><dt>Institutional email</dt><dd>{viewingMember.email ?? "Permission restricted"}</dd></div>
                <div><dt>Phone</dt><dd>{viewingMember.phoneNumber ?? "Permission restricted"}</dd></div>
                <div><dt>Account status</dt><dd>{viewingMember.status ?? "ACTIVE"}</dd></div>
              </dl>
            </div>
          </section>
        </div>
      ) : null}

      {formOpen ? (
        <div className="user-dialog-backdrop">
          <div className="user-dialog" role="dialog" aria-modal="true" aria-label={editing ? "Edit member record" : "Register member"}>
            <div className="user-dialog-header">
              <h2>{editing ? "Edit member record" : "Register member"}</h2>
              <button className="user-icon-button" type="button" onClick={() => setFormOpen(false)} aria-label="Close">×</button>
            </div>
            <StudentForm
              options={options}
              student={editing}
              onCancel={() => setFormOpen(false)}
              onSaved={(student) => {
                setFormOpen(false);
                setNotice(`${student.fullName} was saved.`);
                void load();
                void loadMembers();
              }}
            />
          </div>
        </div>
      ) : null}

      {importOpen ? (
        <div className="user-dialog-backdrop">
          <div className="user-dialog" role="dialog" aria-modal="true" aria-label="Import members">
            <div className="user-dialog-header">
              <h2>Import Peace Forum member records</h2>
              <button className="user-icon-button" type="button" onClick={() => setImportOpen(false)} aria-label="Close">×</button>
            </div>
            <div className="user-form">
              <p className="user-dialog-copy">
                Upload a CSV or XLSX file with Student ID (or ID), Full name (or Name), and Department columns. Campus defaults to your first authorized campus when omitted.
              </p>
              <div className="user-form-grid student-import-options">
                <label>
                  Spreadsheet file
                  <input
                    type="file"
                    accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={(event) => {
                      setImportFile(event.target.files?.[0]);
                      setPreview(undefined);
                    }}
                  />
                </label>
                <label>
                  Role for created accounts
                  <select value={importRole} onChange={(event) => setImportRole(event.target.value)}>
                    {importRoles.map((role) => <option key={role} value={role}>{role}</option>)}
                  </select>
                </label>
                {importRole === "University Vice President" ? (
                  <label>
                    Position (optional)
                    <select value={positionId} onChange={(event) => setPositionId(event.target.value)}>
                      <option value="">Auto-assign a free position</option>
                      {positions.map((position) => (
                        <option key={position.id} value={position.id}>{position.title}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="user-checkbox-field">
                  <input
                    type="checkbox"
                    checked={createAccounts}
                    onChange={(event) => setCreateAccounts(event.target.checked)}
                  />
                  Create login accounts (username and initial password are the student ID)
                </label>
              </div>
              <div className="user-dialog-actions">
                <button className="user-secondary-button" type="button" onClick={() => void validateImport()} disabled={importBusy}>
                  Validate file
                </button>
                <button
                  className="user-primary-button"
                  type="button"
                  onClick={() => void runImport()}
                  disabled={importBusy || !preview || preview.errors.length > 0 || preview.validCount === 0}
                >
                  {importBusy ? "Working..." : `Import ${preview?.validCount ?? 0} record(s)`}
                </button>
              </div>
              {preview ? (
                <div className="student-import-preview">
                  <h3>{preview.validCount} valid row(s) of {preview.rows.length}</h3>
                  {preview.errors.length ? (
                    <ul className="student-preview-errors">
                      {preview.errors.map((message) => <li key={message}>{message}</li>)}
                    </ul>
                  ) : null}
                  <div className="user-table-wrap">
                    <table className="user-table">
                      <thead>
                        <tr>
                          <th>Row</th>
                          <th>Student ID</th>
                          <th>Name</th>
                          <th>Department</th>
                          <th>Campus</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.rows.slice(0, 100).map((row) => (
                          <tr key={row.rowNumber}>
                            <td>{row.rowNumber}</td>
                            <td>{row.values.studentId ?? row.student?.studentId ?? "—"}</td>
                            <td>{row.values.fullName ?? row.student?.fullName ?? "—"}</td>
                            <td>{row.values.department ?? row.student?.department ?? "—"}</td>
                            <td>{row.values.campus ?? preview.campusNames.find((campus) => campus.id === row.student?.campusId)?.name ?? "Default"}</td>
                            <td>
                              {row.errors.length ? (
                                <span className="user-status user-status-rejected">{row.errors.join("; ")}</span>
                              ) : (
                                <span className="user-status user-status-approved">Ready</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
