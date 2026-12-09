"use client";

import {
  ArrowDown,
  ArrowUp,
  Download,
  Plus,
  RefreshCw,
  Search,
  Upload,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { InfiniteScrollSentinel } from "./infinite-scroll-sentinel";
import { RowActionMenu } from "./row-action-menu";
import { StudentForm } from "./student-form";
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

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  const data = (await response.json()) as T & { error?: string };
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

/** Chunk size for safe incremental loading; every matching record is appended. */
const CHUNK_SIZE = 10;

export function StudentManagement({
  canManage,
  canImport,
}: {
  canManage: boolean;
  canImport: boolean;
}) {
  const router = useRouter();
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
        setError(cause instanceof Error ? cause.message : "Unable to load student records.");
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
      setError(cause instanceof Error ? cause.message : "Unable to export students.");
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
        `${result.imported} student${result.imported === 1 ? "" : "s"} imported; ${result.accountsCreated} account${result.accountsCreated === 1 ? "" : "s"} created.`,
      );
      void load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to import students.");
    } finally {
      setImportBusy(false);
    }
  }

  return (
    <section className="module-page user-management" aria-labelledby="students-title">
      <div className="dashboard-welcome user-management-heading">
        <div>
          <h1 id="students-title">Student Management</h1>
          <p>Registered students in your authorized campuses</p>
        </div>
        <div className="user-management-heading-actions">
          <button className="user-secondary-button" type="button" onClick={() => void load()}>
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
              <Plus aria-hidden="true" size={14} /> Register student
            </button>
          ) : null}
        </div>
      </div>

      {error ? <p className="user-alert is-error">{error}</p> : null}
      {notice ? <p className="user-alert is-success">{notice}</p> : null}

      <div className="user-list-card">
        <div className="user-filters">
          <form className="user-search" onSubmit={applySearch}>
            <Search aria-hidden="true" size={14} />
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search name, ID, department, or program"
              aria-label="Search students"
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
                <th>Program</th>
                <th><button type="button" className="student-sort" onClick={() => toggleSort("academicYear")}>Academic year {sortIcon("academicYear")}</button></th>
                <th>Account</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td className="user-table-message" colSpan={8}>Loading students…</td></tr>
              ) : data.students.length === 0 ? (
                <tr><td className="user-table-message" colSpan={8}>No student records match these filters.</td></tr>
              ) : (
                data.students.map((student) => (
                  <tr key={student.id}>
                    <td><strong>{student.studentId}</strong><span className="user-table-secondary">{student.sex}</span></td>
                    <td>{student.fullName}</td>
                    <td>{student.campus.name}<span className="user-table-secondary">{student.campus.code}</span></td>
                    <td>{student.department}</td>
                    <td>{student.program}</td>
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
      </div>

      {formOpen ? (
        <div className="user-dialog-backdrop">
          <div className="user-dialog" role="dialog" aria-modal="true" aria-label={editing ? "Edit student" : "Register student"}>
            <div className="user-dialog-header">
              <h2>{editing ? "Edit student record" : "Register student"}</h2>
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
              }}
            />
          </div>
        </div>
      ) : null}

      {importOpen ? (
        <div className="user-dialog-backdrop">
          <div className="user-dialog" role="dialog" aria-modal="true" aria-label="Import students">
            <div className="user-dialog-header">
              <h2>Import students</h2>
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
                  {importBusy ? "Working..." : `Import ${preview?.validCount ?? 0} student(s)`}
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
