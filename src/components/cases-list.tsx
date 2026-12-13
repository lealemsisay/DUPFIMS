"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Download,
  FileX2,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { CaseExportDialog, type CaseExportScope } from "./case-export-controls";
import { InfiniteScrollSentinel } from "./infinite-scroll-sentinel";
import { RowActionMenu } from "./row-action-menu";

// ─────────────────────────── Types ───────────────────────────

type CaseStatus =
  | "REGISTERED"
  | "UNDER_REVIEW"
  | "INVESTIGATION_IN_PROGRESS"
  | "PENDING_ACTION"
  | "REFERRED"
  | "RESOLVED"
  | "REOPENED"
  | "ARCHIVED";

type CaseStudent = {
  id: string | null;
  studentId: string;
  fullName: string;
  phoneNumber: string | null;
  department: string | null;
  sex: "MALE" | "FEMALE" | "OTHER" | null;
  block: string | null;
  dormitory: string | null;
  room: string | null;
  linked: boolean;
};

type CaseSummary = {
  id: string;
  caseNumber: string;
  status: CaseStatus;
  caseType: string;
  description: string;
  notes: string | null;
  location: string;
  incidentDate: string;
  reportedBy: string;
  reportedByPhone: string | null;
  student: CaseStudent;
  studentLinked: boolean;
  campus: { id: string; name: string; code: string } | null;
  createdBy: { id: string; fullName: string } | null;
  updatedBy: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
};

type CaseListResponse = {
  cases: CaseSummary[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

type CampusOption = { id: string; name: string; code: string };

type ResolverOption = {
  id: string;
  fullName: string;
  username: string;
  roles: string[];
  campusIds: string[] | null;
  hasPhoto: boolean;
};

type CaseOptions = { campuses: CampusOption[]; resolvers: ResolverOption[] };

type StudentMatch = {
  exists: boolean;
  student: {
    id: string;
    studentId: string;
    fullName: string;
    phoneNumber: string | null;
    sex: "MALE" | "FEMALE" | "OTHER";
    block: string | null;
    dormitory: string | null;
    campus: { id: string; name: string; code: string };
  } | null;
};

type SortKey = "incidentDate" | "caseNumber" | "fullName" | "studentId" | "status" | "createdAt";
type SortDir = "asc" | "desc";

type EvidenceFile = {
  file: File;
  fileName: string;
  mimeType: string;
  contentBase64: string;
};

const statusLabels: Record<CaseStatus, string> = {
  REGISTERED: "Registered",
  UNDER_REVIEW: "Under Review",
  INVESTIGATION_IN_PROGRESS: "Investigation in Progress",
  PENDING_ACTION: "Pending Action",
  REFERRED: "Referred",
  RESOLVED: "Resolved",
  REOPENED: "Reopened",
  ARCHIVED: "Archived",
};

const statusClass: Record<CaseStatus, string> = {
  REGISTERED: "cases-status-registered",
  UNDER_REVIEW: "cases-status-under-review",
  INVESTIGATION_IN_PROGRESS: "cases-status-investigation",
  PENDING_ACTION: "cases-status-pending-action",
  REFERRED: "cases-status-referred",
  RESOLVED: "cases-status-resolved",
  REOPENED: "cases-status-reopened",
  ARCHIVED: "cases-status-archived",
};

const allStatuses: Array<{ value: string; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "ACTIVE", label: "Active (all open)" },
  { value: "REGISTERED", label: "Registered" },
  { value: "UNDER_REVIEW", label: "Under Review" },
  { value: "INVESTIGATION_IN_PROGRESS", label: "Investigation in Progress" },
  { value: "PENDING_ACTION", label: "Pending Action" },
  { value: "REFERRED", label: "Referred" },
  { value: "RESOLVED", label: "Resolved" },
  { value: "REOPENED", label: "Reopened" },
  { value: "ARCHIVED", label: "Archived" },
];

// ─────────────────────────── Helpers ───────────────────────────

/** Chunk size for safe incremental loading; every matching record is appended. */
const CHUNK_SIZE = 10;

function mergeCases(existing: CaseSummary[], incoming: CaseSummary[]) {
  const seen = new Set(existing.map((c) => c.id));
  return [...existing, ...incoming.filter((c) => !seen.has(c.id))];
}

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: "include", ...init });
  const data = (await response.json()) as T & { error?: string };
  if (!response.ok) throw new Error((data as { error?: string }).error ?? "The request could not be completed.");
  return data;
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// ─────────────────────────── Status Badge ───────────────────────────

function StatusBadge({ status }: { status: CaseStatus }) {
  return (
    <span className={`cases-status-badge ${statusClass[status] ?? "cases-status-registered"}`}>
      {statusLabels[status] ?? status.replaceAll("_", " ")}
    </span>
  );
}

// ─────────────────────────── Sort Icon ───────────────────────────

function SortIcon({ col, sort, dir }: { col: SortKey; sort: SortKey; dir: SortDir }) {
  if (sort !== col) return <ArrowUpDown size={12} className="inline ml-1 opacity-30" />;
  return dir === "asc"
    ? <ArrowUp size={12} className="inline ml-1" style={{ color: "var(--du-green)" }} />
    : <ArrowDown size={12} className="inline ml-1" style={{ color: "var(--du-green)" }} />;
}

// ─────────────────────────── Main Component ───────────────────────────

export function CasesList({ canManage }: { canManage: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialStatus = searchParams.get("status") ?? "";
  const initialCampus = searchParams.get("campusId") ?? "";
  const initialSearch = searchParams.get("search") ?? "";

  // List state (continuous scroll: accumulated matching records, no paging)
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadedPage, setLoadedPage] = useState(1);
  const [campuses, setCampuses] = useState<CampusOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();

  // Filter state
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [search, setSearch] = useState(initialSearch);
  const [campusId, setCampusId] = useState(initialCampus);
  const [status, setStatus] = useState(initialStatus);
  const [department, setDepartment] = useState("");
  const [caseType, setCaseType] = useState("");
  const [incidentFrom, setIncidentFrom] = useState("");
  const [incidentTo, setIncidentTo] = useState("");
  const [sort, setSort] = useState<SortKey>("incidentDate");
  const [dir, setDir] = useState<SortDir>("desc");

  // Form state
  const [formOpen, setFormOpen] = useState(false);

  // Export & selection state
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportInitialScope, setExportInitialScope] = useState<CaseExportScope>("all");
  const [exportInitialCaseId, setExportInitialCaseId] = useState<string | undefined>(undefined);

  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requestSeq = useRef(0);

  // ── Load campuses once ──
  useEffect(() => {
    apiJson<{ campuses?: CampusOption[] }>("/api/campuses")
      .then((d) => setCampuses(d.campuses ?? []))
      .catch(() => {/* campuses may not be accessible to all */});
  }, []);

  // ── Debounce search ──
  useEffect(() => {
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      setSearch(searchInput);
    }, 400);
    return () => clearTimeout(searchTimer.current);
  }, [searchInput]);

  // ── Load cases (incremental chunks; filters/sort changes reset to chunk 1) ──
  const filterQuery = useCallback(() => {
    const qs = new URLSearchParams();
    qs.set("sort", sort);
    qs.set("direction", dir);
    if (search) qs.set("search", search);
    if (campusId) qs.set("campusId", campusId);
    if (status) qs.set("status", status);
    if (department) qs.set("department", department);
    if (caseType) qs.set("caseType", caseType);
    if (incidentFrom) qs.set("incidentFrom", incidentFrom);
    if (incidentTo) qs.set("incidentTo", incidentTo);
    return qs.toString();
  }, [sort, dir, search, campusId, status, department, caseType, incidentFrom, incidentTo]);

  const fetchChunk = useCallback(async (pageNum: number, reset: boolean) => {
    const seq = ++requestSeq.current;
    if (reset) { setLoading(true); setLoadingMore(false); setError(undefined); }
    else { setLoadingMore(true); }
    const qs = new URLSearchParams(filterQuery());
    qs.set("page", String(pageNum));
    qs.set("pageSize", String(CHUNK_SIZE));
    try {
      const result = await apiJson<CaseListResponse>(`/api/cases?${qs.toString()}`);
      if (seq !== requestSeq.current) return;
      setCases((prev) => reset ? result.cases : mergeCases(prev, result.cases));
      setTotal(result.total);
      setLoadedPage(result.page);
      setHasMore(result.page < result.pageCount);
    } catch (e) {
      if (seq === requestSeq.current) setError(e instanceof Error ? e.message : "Failed to load cases.");
    } finally {
      if (seq === requestSeq.current) { if (reset) setLoading(false); else setLoadingMore(false); }
    }
  }, [filterQuery]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on filters change
    void fetchChunk(1, true);
  }, [fetchChunk]);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return;
    void fetchChunk(loadedPage + 1, false);
  }, [fetchChunk, hasMore, loadedPage, loading, loadingMore]);

  // ── Sorting ──
  function handleSort(col: SortKey) {
    if (sort === col) {
      setDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSort(col);
      setDir("desc");
    }
  }

  // ── Clear filters ──
  function clearFilters() {
    setSearchInput("");
    setSearch("");
    setCampusId("");
    setStatus("");
    setDepartment("");
    setCaseType("");
    setIncidentFrom("");
    setIncidentTo("");
  }

  const hasFilters = !!(search || campusId || status || department || caseType || incidentFrom || incidentTo);

  const allLoadedSelected =
    cases.length > 0 && cases.every((item) => selectedCaseIds.includes(item.id));

  function toggleSelectAllLoaded() {
    if (allLoadedSelected) {
      const loadedIds = new Set(cases.map((item) => item.id));
      setSelectedCaseIds((current) => current.filter((id) => !loadedIds.has(id)));
    } else {
      setSelectedCaseIds((current) => [...new Set([...current, ...cases.map((item) => item.id)])]);
    }
  }

  function toggleCaseSelection(id: string) {
    setSelectedCaseIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  }

  function openExportDialog(scope?: CaseExportScope, targetCaseId?: string) {
    setExportInitialScope(scope ?? (selectedCaseIds.length === 1 ? "single" : selectedCaseIds.length > 1 ? "selected" : "all"));
    setExportInitialCaseId(targetCaseId);
    setExportOpen(true);
  }

  return (
    <div>
      {/* ── Toolbar ── */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 16,
          flexWrap: "wrap",
        }}
      >
        {/* Search */}
        <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 340 }}>
          <Search
            size={15}
            style={{
              position: "absolute",
              left: 10,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--muted)",
              pointerEvents: "none",
            }}
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search name, ID, phone, case number…"
            style={{
              width: "100%",
              paddingLeft: 32,
              paddingRight: 10,
              paddingTop: 8,
              paddingBottom: 8,
              border: "1px solid var(--line)",
              borderRadius: 4,
              fontSize: 13,
              fontFamily: "Arial, Helvetica, sans-serif",
              outline: "none",
            }}
          />
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {/* Campus filter */}
          {campuses.length > 0 && (
            <select
              value={campusId}
              onChange={(e) => { setCampusId(e.target.value); }}
              style={{
                border: "1px solid var(--line)",
                borderRadius: 4,
                padding: "7px 10px",
                fontSize: 12,
                fontFamily: "Arial, Helvetica, sans-serif",
                color: campusId ? "#263d35" : "var(--muted)",
                background: "#fff",
              }}
            >
              <option value="">All campuses</option>
              {campuses.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}

          {/* Status filter */}
          <select
            value={status}
            onChange={(e) => { setStatus(e.target.value); }}
            style={{
              border: "1px solid var(--line)",
              borderRadius: 4,
              padding: "7px 10px",
              fontSize: 12,
              fontFamily: "Arial, Helvetica, sans-serif",
              color: status ? "#263d35" : "var(--muted)",
              background: "#fff",
            }}
          >
            {allStatuses.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>

          {/* Department filter */}
          <input
            type="text"
            value={department}
            onChange={(e) => { setDepartment(e.target.value); }}
            placeholder="Department…"
            title="Filter by student department"
            style={{
              border: "1px solid var(--line)",
              borderRadius: 4,
              padding: "7px 10px",
              fontSize: 12,
              fontFamily: "Arial, Helvetica, sans-serif",
              width: 120,
            }}
          />

          {/* Case type filter */}
          <input
            type="text"
            value={caseType}
            onChange={(e) => { setCaseType(e.target.value); }}
            placeholder="Case type…"
            style={{
              border: "1px solid var(--line)",
              borderRadius: 4,
              padding: "7px 10px",
              fontSize: 12,
              fontFamily: "Arial, Helvetica, sans-serif",
              width: 110,
            }}
          />

          {/* Date range */}
          <input
            type="date"
            value={incidentFrom}
            onChange={(e) => { setIncidentFrom(e.target.value); }}
            title="Incident from"
            style={{
              border: "1px solid var(--line)",
              borderRadius: 4,
              padding: "7px 8px",
              fontSize: 12,
              fontFamily: "Arial, Helvetica, sans-serif",
            }}
          />
          <span style={{ fontSize: 12, color: "var(--muted)" }}>–</span>
          <input
            type="date"
            value={incidentTo}
            onChange={(e) => { setIncidentTo(e.target.value); }}
            title="Incident to"
            style={{
              border: "1px solid var(--line)",
              borderRadius: 4,
              padding: "7px 8px",
              fontSize: 12,
              fontFamily: "Arial, Helvetica, sans-serif",
            }}
          />

          {/* Clear filters */}
          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              title="Clear filters"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                border: "1px solid var(--line)",
                borderRadius: 4,
                padding: "7px 10px",
                fontSize: 12,
                background: "#fff",
                color: "var(--muted)",
                cursor: "pointer",
              }}
            >
              <X size={12} /> Clear
            </button>
          )}

          {/* Refresh */}
          <button
            type="button"
            onClick={() => void fetchChunk(1, true)}
            title="Refresh"
            style={{
              display: "inline-flex",
              alignItems: "center",
              border: "1px solid var(--line)",
              borderRadius: 4,
              padding: "7px 10px",
              background: "#fff",
              color: "var(--muted)",
              cursor: "pointer",
            }}
          >
            <RefreshCw size={14} />
          </button>

          {/* Export cases button */}
          <button
            type="button"
            className="user-secondary-button no-print"
            onClick={() => openExportDialog()}
            style={{ fontSize: 12.5, minHeight: 34, whiteSpace: "nowrap", flexShrink: 0 }}
          >
            <Download size={14} aria-hidden="true" />
            {selectedCaseIds.length > 0
              ? `Export (${selectedCaseIds.length})`
              : "Export Cases"}
          </button>

          {/* Register case button */}
          {canManage && (
            <button
              type="button"
              className="user-primary-button"
              onClick={() => setFormOpen((o) => !o)}
              style={{ whiteSpace: "nowrap", flexShrink: 0 }}
            >
              <Plus size={15} />
              {formOpen ? "Cancel" : "Register Case"}
            </button>
          )}
        </div>
      </div>

      {/* ── Notices ── */}
      {notice && (
        <div className="user-alert" style={{ borderColor: "#a7d8b8", background: "#f0faf4", color: "#166534", marginBottom: 14 }}>
          {notice}
          <button type="button" onClick={() => setNotice(undefined)} style={{ float: "right", background: "none", border: "none", cursor: "pointer", color: "inherit" }}>
            <X size={14} />
          </button>
        </div>
      )}
      {error && (
        <div className="user-alert is-error" style={{ marginBottom: 14 }}>
          {error}
          <button type="button" onClick={() => void fetchChunk(1, true)} style={{ marginLeft: 10, textDecoration: "underline", background: "none", border: "none", cursor: "pointer", color: "inherit", fontSize: 12 }}>
            Retry
          </button>
        </div>
      )}

      {/* ── Case Registration Form ── */}
      {canManage && formOpen && (
        <RegisterCaseForm
          onSuccess={(msg) => {
            setFormOpen(false);
            setNotice(msg);
            void fetchChunk(1, true);
          }}
          onCancel={() => setFormOpen(false)}
        />
      )}

      {/* ── Contextual selection bar ── */}
      {selectedCaseIds.length > 0 && (
        <div className="case-selection-bar no-print" role="region" aria-label="Selected cases actions">
          <div className="case-selection-bar-info">
            <strong>
              {selectedCaseIds.length} {selectedCaseIds.length === 1 ? "case" : "cases"} selected
            </strong>
            <button
              type="button"
              className="case-selection-clear"
              onClick={() => setSelectedCaseIds([])}
            >
              Clear selection
            </button>
          </div>
          <div className="case-selection-bar-actions">
            {selectedCaseIds.length === 1 ? (
              <button
                type="button"
                className="user-primary-button"
                style={{ minHeight: 34, padding: "6px 12px", fontSize: 12.5, whiteSpace: "nowrap", flexShrink: 0 }}
                onClick={() => openExportDialog("single", selectedCaseIds[0])}
              >
                <Download size={14} aria-hidden="true" />
                Export Individual Case
              </button>
            ) : (
              <button
                type="button"
                className="user-primary-button"
                style={{ minHeight: 34, padding: "6px 12px", fontSize: 12.5, whiteSpace: "nowrap", flexShrink: 0 }}
                onClick={() => openExportDialog("selected")}
              >
                <Download size={14} aria-hidden="true" />
                Export Selected ({selectedCaseIds.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Table ── */}
      <div style={{ overflowX: "auto", border: "1px solid var(--line)", borderRadius: 5, background: "#fff" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, fontFamily: "Arial, Helvetica, sans-serif" }}>
          <thead>
            <tr style={{ background: "#f7faf8", borderBottom: "2px solid var(--line)" }}>
              <th className="no-print" style={{ padding: "10px 8px 10px 12px", textAlign: "center", width: 34 }}>
                <input
                  type="checkbox"
                  aria-label="Select all loaded cases for export"
                  checked={allLoadedSelected}
                  onChange={toggleSelectAllLoaded}
                  style={{ accentColor: "var(--du-green)", cursor: "pointer" }}
                />
              </th>
              {/* Full Name */}
              <th
                style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40", cursor: "pointer", whiteSpace: "nowrap" }}
                onClick={() => handleSort("fullName")}
              >
                Full Name <SortIcon col="fullName" sort={sort} dir={dir} />
              </th>
              {/* Student ID */}
              <th
                style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40", cursor: "pointer", whiteSpace: "nowrap" }}
                onClick={() => handleSort("studentId")}
              >
                Student ID <SortIcon col="studentId" sort={sort} dir={dir} />
              </th>
              <th style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40", whiteSpace: "nowrap" }}>Phone Number</th>
              <th style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40" }}>Case Description</th>
              <th style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40" }}>Notes</th>
              <th style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40", whiteSpace: "nowrap" }}>Block Number</th>
              <th style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40", whiteSpace: "nowrap" }}>Dorm/Room Number</th>
              {/* Case ID */}
              <th
                style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40", cursor: "pointer", whiteSpace: "nowrap" }}
                onClick={() => handleSort("caseNumber")}
              >
                Case ID <SortIcon col="caseNumber" sort={sort} dir={dir} />
              </th>
              {/* Incident Date */}
              <th
                style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40", cursor: "pointer", whiteSpace: "nowrap" }}
                onClick={() => handleSort("incidentDate")}
              >
                Incident Date <SortIcon col="incidentDate" sort={sort} dir={dir} />
              </th>
              {/* Status */}
              <th
                style={{ padding: "10px 12px", textAlign: "left", fontWeight: 600, fontSize: 12, color: "#344a40", cursor: "pointer", whiteSpace: "nowrap" }}
                onClick={() => handleSort("status")}
              >
                Status <SortIcon col="status" sort={sort} dir={dir} />
              </th>
              <th className="no-print" style={{ padding: "10px 12px", textAlign: "center", fontWeight: 600, fontSize: 12, color: "#344a40", whiteSpace: "nowrap" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} style={{ borderBottom: "1px solid var(--line)" }}>
                  {Array.from({ length: 12 }).map((__, j) => (
                    <td key={j} style={{ padding: "12px 12px" }}>
                      <div style={{ height: 14, background: "#f0f0f0", borderRadius: 3, width: j === 4 ? "80%" : "60%", animation: "pulse 1.5s infinite" }} />
                    </td>
                  ))}
                </tr>
              ))
            ) : cases.length === 0 ? (
              <tr>
                <td colSpan={12} style={{ padding: "60px 20px", textAlign: "center", color: "var(--muted)" }}>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
                    <FileX2 size={36} style={{ opacity: 0.3 }} />
                    <span style={{ fontSize: 14 }}>
                      {hasFilters ? "No cases match the current filters." : "No disciplinary cases have been registered yet."}
                    </span>
                    {hasFilters && (
                      <button type="button" onClick={clearFilters} className="user-secondary-button" style={{ fontSize: 12 }}>
                        Clear filters
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : (
              cases.map((c) => (
                <tr
                  key={c.id}
                  style={{
                    borderBottom: "1px solid var(--line)",
                    background: selectedCaseIds.includes(c.id) ? "#f1f8f4" : undefined,
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = selectedCaseIds.includes(c.id) ? "#eaf5ee" : "#f9fbf9")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = selectedCaseIds.includes(c.id) ? "#f1f8f4" : "")}
                >
                  <td className="no-print" style={{ padding: "10px 8px 10px 12px", textAlign: "center" }}>
                    <input
                      type="checkbox"
                      aria-label={`Select case ${c.caseNumber} for export`}
                      checked={selectedCaseIds.includes(c.id)}
                      onChange={() => toggleCaseSelection(c.id)}
                      style={{ accentColor: "var(--du-green)", cursor: "pointer" }}
                    />
                  </td>
                  <td style={{ padding: "10px 12px", fontWeight: 500, color: "#263d35" }}>{c.student.fullName}</td>
                  <td style={{ padding: "10px 12px", fontFamily: "monospace", fontSize: 12, color: "#263d35" }}>{c.student.studentId}</td>
                  <td style={{ padding: "10px 12px", color: "var(--muted)", whiteSpace: "nowrap" }}>{c.student.phoneNumber ?? "—"}</td>
                  <td style={{ padding: "10px 12px", maxWidth: 180 }}>
                    <span title={c.description} style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                      {c.description}
                    </span>
                  </td>
                  <td style={{ padding: "10px 12px", maxWidth: 140, color: "var(--muted)" }}>
                    {c.notes ? (
                      <span title={c.notes} style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                        {c.notes}
                      </span>
                    ) : "—"}
                  </td>
                  <td style={{ padding: "10px 12px", color: "var(--muted)", whiteSpace: "nowrap" }}>{c.student.block ?? "—"}</td>
                  <td style={{ padding: "10px 12px", color: "var(--muted)", whiteSpace: "nowrap" }}>
                    {[c.student.dormitory, c.student.room].filter(Boolean).join(" / ") || "—"}
                  </td>
                  <td style={{ padding: "10px 12px", whiteSpace: "nowrap" }}>
                    <span style={{ fontFamily: "monospace", fontSize: 12, color: "var(--du-green-dark)", fontWeight: 600 }}>{c.caseNumber}</span>
                  </td>
                  <td style={{ padding: "10px 12px", whiteSpace: "nowrap", color: "var(--muted)" }}>{formatDate(c.incidentDate)}</td>
                  <td style={{ padding: "10px 12px", whiteSpace: "nowrap" }}>
                    <StatusBadge status={c.status} />
                  </td>
                  <td className="no-print" style={{ padding: "10px 12px", textAlign: "center" }}>
                    <RowActionMenu
                      label={c.caseNumber}
                      actions={[
                        {
                          label: "View Details",
                          onSelect: () => router.push(`/dashboard/cases/${c.id}`),
                        },
                        {
                          label: "Export Case",
                          onSelect: () => openExportDialog("single", c.id),
                        },
                        ...(canManage
                          ? [
                              {
                                label: "Edit Case",
                                onSelect: () => router.push(`/dashboard/cases/${c.id}`),
                              },
                            ]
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
        loadedCount={cases.length}
        totalCount={total}
      />

      <CaseExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        cases={cases.map((item) => ({
          id: item.id,
          caseNumber: item.caseNumber,
          studentName: item.student.fullName,
          studentId: item.student.studentId,
          status: item.status,
          statusLabel: statusLabels[item.status] ?? item.status,
          incidentDate: item.incidentDate,
          caseType: item.caseType,
          phoneNumber: item.student.phoneNumber,
        }))}
        totalCount={total}
        hasActiveFilters={hasFilters}
        selectedCaseIds={selectedCaseIds}
        initialScope={exportInitialScope}
        initialCaseId={exportInitialCaseId}
        filterQueryString={filterQuery()}
        onExported={(message) => setNotice(message)}
      />
    </div>
  );
}

// ─────────────────────────── Register Case Form ───────────────────────────

function RegisterCaseForm({
  onSuccess,
  onCancel,
}: {
  onSuccess: (msg: string) => void;
  onCancel: () => void;
}) {
  // Student identity. The Student ID is matched against existing records; when
  // no record exists the entered details are stored with the case.
  const [studentForm, setStudentForm] = useState({
    fullName: "",
    studentId: "",
    phoneNumber: "",
    sex: "",
    block: "",
    dormitory: "",
  });
  const [existingStudent, setExistingStudent] = useState<StudentMatch["student"]>(null);

  // Form fields
  const [caseType, setCaseType] = useState("General");
  const [description, setDescription] = useState("");
  const [incidentDate, setIncidentDate] = useState("");
  const [location, setLocation] = useState("");
  const [campusId, setCampusId] = useState("");
  const [options, setOptions] = useState<CaseOptions>({ campuses: [], resolvers: [] });
  const [resolverSlots, setResolverSlots] = useState<string[]>([""]);
  const [notes, setNotes] = useState("");
  const [evidenceFiles, setEvidenceFiles] = useState<EvidenceFile[]>([]);

  // Submit state
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string>();

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    apiJson<CaseOptions>("/api/cases/options")
      .then((data) => setOptions({ campuses: data.campuses ?? [], resolvers: data.resolvers ?? [] }))
      .catch(() => {
        /* options may be unavailable until the account has case management access */
      });
  }, []);

  const availableResolvers = options.resolvers.filter(
    (resolver) =>
      !campusId ||
      resolver.campusIds === null ||
      resolver.campusIds.includes(campusId),
  );

  function setResolverAt(index: number, userId: string) {
    setResolverSlots((current) =>
      current.map((value, position) => (position === index ? userId : value)),
    );
  }

  function addResolverSlot() {
    setResolverSlots((current) => [...current, ""]);
  }

  function removeResolverSlot(index: number) {
    setResolverSlots((current) =>
      current.length === 1 ? [""] : current.filter((_, position) => position !== index),
    );
  }

  // ── Student identity fields (records are never created here) ──
  function updateStudentField(key: keyof typeof studentForm, value: string) {
    setStudentForm((current) => ({ ...current, [key]: value }));
    if (key === "studentId" || key === "fullName") setExistingStudent(null);
  }

  async function handleFileAdd(files: FileList | null) {
    if (!files) return;
    const added: EvidenceFile[] = [];
    const errors: string[] = [];
    for (const file of Array.from(files)) {
      if (file.size > 5 * 1024 * 1024) {
        errors.push(`"${file.name}" exceeds 5 MB.`);
        continue;
      }
      const contentBase64 = await fileToBase64(file);
      added.push({ file, fileName: file.name, mimeType: file.type, contentBase64 });
    }
    if (errors.length) setFormError(errors.join(" "));
    setEvidenceFiles((prev) => [...prev, ...added].slice(0, 5));
  }

  async function registerCase(confirmedExisting = false) {
    setFormError(undefined);

    const studentId = studentForm.studentId.trim();
    const fullName = studentForm.fullName.trim();
    const studentSex = studentForm.sex as "MALE" | "FEMALE" | "";
    if (!fullName) {
      setFormError("Enter the student's full name.");
      return;
    }
    if (!studentId) {
      setFormError("Enter the student's Student ID.");
      return;
    }
    if (!studentSex) {
      setFormError("Select the student's sex.");
      return;
    }
    if (incidentDate) {
      const selected = new Date(`${incidentDate}T00:00:00`);
      const today = new Date();
      today.setHours(23, 59, 59, 999);
      if (selected.getTime() > today.getTime()) {
        setFormError("Incident date cannot be in the future.");
        return;
      }
    }

    const resolverIds = [...new Set(resolverSlots.filter(Boolean))];
    if (!campusId) {
      setFormError("Select the campus where the case will be handled.");
      return;
    }

    setSubmitting(true);
    try {
      if (!confirmedExisting) {
        const match = await apiJson<StudentMatch>(
          `/api/cases/student-match?studentId=${encodeURIComponent(studentId)}`,
        );
        if (match.exists && match.student) {
          // Ask before adding another case to an existing student record.
          setExistingStudent(match.student);
          return;
        }
      }

      await apiJson("/api/cases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId,
          studentName: fullName,
          studentPhone: studentForm.phoneNumber.trim() || undefined,
          studentSex,
          studentBlock: studentForm.block.trim() || undefined,
          studentDormitory: studentForm.dormitory.trim() || undefined,
          campusId,
          caseType: caseType.trim() || "General",
          description: description.trim(),
          incidentDate,
          location: location.trim(),
          resolverIds,
          notes: notes.trim() || undefined,
          evidence: evidenceFiles.map((f) => ({
            fileName: f.fileName,
            mimeType: f.mimeType,
            contentBase64: f.contentBase64,
          })),
        }),
      });
      onSuccess(`Case registered successfully for student ID ${studentId}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to register case.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void registerCase(false);
  }

  const todayInputValue = (() => {
    const today = new Date();
    today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
    return today.toISOString().slice(0, 10);
  })();

  const fieldStyle: React.CSSProperties = {
    width: "100%",
    border: "1px solid var(--line)",
    borderRadius: 4,
    padding: "8px 10px",
    fontSize: 13,
    fontFamily: "Arial, Helvetica, sans-serif",
    boxSizing: "border-box",
  };
  const labelStyle: React.CSSProperties = {
    display: "block",
    marginBottom: 4,
    fontSize: 12,
    fontWeight: 600,
    color: "#344a40",
    fontFamily: "Arial, Helvetica, sans-serif",
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      style={{
        border: "1px solid var(--line)",
        borderRadius: 5,
        background: "#fff",
        padding: 20,
        marginBottom: 20,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: "#263d35", display: "flex", alignItems: "center", gap: 8 }}>
          <ShieldAlert size={16} style={{ color: "var(--du-green)" }} />
          Register Disciplinary Case
        </h3>
        <button type="button" onClick={onCancel} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)" }}>
          <X size={18} />
        </button>
      </div>

      {formError && (
        <div className="user-alert is-error" style={{ marginBottom: 14 }}>{formError}</div>
      )}

      {/* ── Student identity: verified against existing records, never created here ── */}
      <fieldset style={{ border: "1px solid var(--line)", borderRadius: 5, padding: 14, marginBottom: 16 }}>
        <legend style={{ ...labelStyle, padding: "0 6px", marginBottom: 0 }}>Student information</legend>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <label style={labelStyle} htmlFor="case-student-full-name">Student full name</label>
            <input
              id="case-student-full-name"
              type="text"
              value={studentForm.fullName}
              onChange={(e) => updateStudentField("fullName", e.target.value)}
              placeholder="Student full name"
              style={fieldStyle}
              autoComplete="off"
              required
            />
          </div>
          <div>
            <label style={labelStyle} htmlFor="case-student-id">Student ID <span style={{ color: "#c0392b" }}>*</span></label>
            <input
              id="case-student-id"
              type="text"
              value={studentForm.studentId}
              onChange={(e) => updateStudentField("studentId", e.target.value)}
              placeholder="Enter the Student ID"
              style={fieldStyle}
              autoComplete="off"
              required
            />
            <span className="user-field-hint">
              If the ID already exists you will be asked before another case is added. Otherwise these details are stored with the case; no student record is created here.
            </span>
          </div>
          <div>
            <label style={labelStyle} htmlFor="case-student-sex">Sex <span style={{ color: "#c0392b" }}>*</span></label>
            <select
              id="case-student-sex"
              value={studentForm.sex}
              onChange={(e) => updateStudentField("sex", e.target.value)}
              required
              style={fieldStyle}
            >
              <option value="">Select sex</option>
              <option value="MALE">Male</option>
              <option value="FEMALE">Female</option>
            </select>
          </div>
          <div>
            <label style={labelStyle} htmlFor="case-student-phone">Phone number</label>
            <input
              id="case-student-phone"
              type="text"
              value={studentForm.phoneNumber}
              onChange={(e) => updateStudentField("phoneNumber", e.target.value)}
              placeholder="Phone number"
              style={fieldStyle}
              autoComplete="off"
            />
          </div>
          <div>
            <label style={labelStyle} htmlFor="case-student-block">Block number</label>
            <input
              id="case-student-block"
              type="text"
              value={studentForm.block}
              onChange={(e) => updateStudentField("block", e.target.value)}
              placeholder="Block number"
              style={fieldStyle}
              autoComplete="off"
            />
          </div>
          <div>
            <label style={labelStyle} htmlFor="case-student-dorm">Dorm number</label>
            <input
              id="case-student-dorm"
              type="text"
              value={studentForm.dormitory}
              onChange={(e) => updateStudentField("dormitory", e.target.value)}
              placeholder="Dorm / room number"
              style={fieldStyle}
              autoComplete="off"
            />
          </div>
        </div>
      </fieldset>

      {/* ── Form fields row 1 ── */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14 }}>
        <div>
          <label style={labelStyle}>Campus <span style={{ color: "#c0392b" }}>*</span></label>
          <select
            value={campusId}
            onChange={(e) => setCampusId(e.target.value)}
            required
            style={fieldStyle}
          >
            <option value="">Select a campus</option>
            {options.campuses.map((campus) => (
              <option key={campus.id} value={campus.id}>
                {campus.name} ({campus.code})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label style={labelStyle}>Case Type</label>
          <input type="text" value={caseType} onChange={(e) => setCaseType(e.target.value)} style={fieldStyle} placeholder="e.g. General, Violence, Theft…" />
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14 }}>
        <div>
          <label style={labelStyle}>Incident Date <span style={{ color: "#c0392b" }}>*</span></label>
          <input type="date" value={incidentDate} onChange={(e) => setIncidentDate(e.target.value)} required max={todayInputValue} style={fieldStyle} />
        </div>
        <div>
          <label style={labelStyle}>Location <span style={{ color: "#c0392b" }}>*</span></label>
          <input type="text" value={location} onChange={(e) => setLocation(e.target.value)} required style={fieldStyle} placeholder="Where did the incident occur?" />
        </div>
      </div>

      <div style={{ marginBottom: 14 }}>
        <label style={labelStyle}>Case Resolver <span style={{ color: "#c0392b" }}>*</span></label>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {resolverSlots.map((value, index) => (
            <div key={index} style={{ display: "flex", gap: 8 }}>
              <select
                value={value}
                onChange={(e) => setResolverAt(index, e.target.value)}
                required={index === 0}
                style={{ ...fieldStyle, flex: 1 }}
              >
                <option value="">Select a case resolver</option>
                {availableResolvers.map((resolver) => (
                  <option
                    key={resolver.id}
                    value={resolver.id}
                    disabled={resolverSlots.includes(resolver.id) && value !== resolver.id}
                  >
                    {resolver.fullName} — {resolver.roles.join(", ")}
                  </option>
                ))}
              </select>
              {resolverSlots.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeResolverSlot(index)}
                  style={{ background: "none", border: "1px solid var(--line)", borderRadius: 4, cursor: "pointer", color: "var(--muted)", padding: "0 10px" }}
                  aria-label="Remove case resolver"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          ))}
          {resolverSlots.length < 20 && (
            <button
              type="button"
              className="user-secondary-button"
              onClick={addResolverSlot}
              style={{ alignSelf: "flex-start", fontSize: 12 }}
            >
              <Plus size={13} /> Add Case Resolver
            </button>
          )}
        </div>
        {availableResolvers.length === 0 ? (
          <p className="user-field-hint" style={{ marginTop: 6 }}>
            No eligible case resolvers are available{campusId ? " for this campus" : ""}.
          </p>
        ) : null}
      </div>

      <div style={{ marginBottom: 14 }}>
        <label style={labelStyle}>Case Description <span style={{ color: "#c0392b" }}>*</span></label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          required
          rows={3}
          placeholder="Briefly describe the disciplinary incident…"
          style={{ ...fieldStyle, resize: "vertical" }}
        />
      </div>

      <div style={{ marginBottom: 14 }}>
        <label style={labelStyle}>Notes</label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          placeholder="Additional notes or context (optional)…"
          style={{ ...fieldStyle, resize: "vertical" }}
        />
      </div>

      {/* ── Evidence upload ── */}
      <div style={{ marginBottom: 18 }}>
        <label style={labelStyle}>
          <Paperclip size={13} style={{ marginRight: 4, verticalAlign: "middle" }} />
          Evidence Files <span style={{ color: "var(--muted)", fontWeight: 400 }}>(up to 5 files, max 5 MB each)</span>
        </label>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {evidenceFiles.map((ef, i) => (
            <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, background: "#f7faf8", border: "1px solid var(--line)", borderRadius: 4, padding: "6px 10px", fontSize: 12, fontFamily: "Arial, Helvetica, sans-serif" }}>
              <Paperclip size={12} style={{ color: "var(--muted)" }} />
              <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ef.fileName}</span>
              <span style={{ color: "var(--muted)" }}>{(ef.file.size / 1024).toFixed(1)} KB</span>
              <button type="button" onClick={() => setEvidenceFiles((prev) => prev.filter((_, j) => j !== i))} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted)" }}>
                <X size={13} />
              </button>
            </div>
          ))}
          {evidenceFiles.length < 5 && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/webm,application/pdf,text/plain,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                style={{ display: "none" }}
                onChange={(e) => void handleFileAdd(e.target.files)}
              />
              <button
                type="button"
                className="user-secondary-button"
                onClick={() => fileInputRef.current?.click()}
                style={{ alignSelf: "flex-start", fontSize: 12 }}
              >
                <Paperclip size={13} /> Add Evidence File
              </button>
            </>
          )}
        </div>
      </div>

      {existingStudent ? (
        <div
          className="user-alert"
          style={{ marginBottom: 16, borderColor: "var(--du-green)", background: "#f3f8f5" }}
          role="status"
        >
          <strong>This student already exists in the system.</strong> You can add another
          disciplinary case to this student&apos;s record.
          <dl
            style={{
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              gap: "6px 14px",
              margin: "10px 0 0",
              fontSize: 13,
            }}
          >
            <dt>Full name</dt>
            <dd style={{ margin: 0 }}>{existingStudent.fullName}</dd>
            <dt>Student ID</dt>
            <dd style={{ margin: 0 }}>{existingStudent.studentId}</dd>
            <dt>Sex</dt>
            <dd style={{ margin: 0 }}>{existingStudent.sex}</dd>
            <dt>Phone</dt>
            <dd style={{ margin: 0 }}>{existingStudent.phoneNumber ?? "Not provided"}</dd>
            <dt>Campus</dt>
            <dd style={{ margin: 0 }}>{existingStudent.campus.name || "Not provided"}</dd>
            <dt>Block / Dorm</dt>
            <dd style={{ margin: 0 }}>
              {[existingStudent.block, existingStudent.dormitory].filter(Boolean).join(" / ") || "Not provided"}
            </dd>
          </dl>
        </div>
      ) : null}

      {/* ── Submit ── */}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
        <button
          type="button"
          className="user-secondary-button"
          onClick={() => (existingStudent ? setExistingStudent(null) : onCancel())}
          disabled={submitting}
        >
          {existingStudent ? "Back to details" : "Cancel"}
        </button>
        {existingStudent ? (
          <button
            type="button"
            className="user-primary-button"
            onClick={() => void registerCase(true)}
            disabled={submitting}
          >
            {submitting ? "Adding case…" : "Add Case"}
          </button>
        ) : (
          <button type="submit" className="user-primary-button" disabled={submitting}>
            {submitting ? "Registering…" : "Register Case"}
          </button>
        )}
      </div>
    </form>
  );
}
