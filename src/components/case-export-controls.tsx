"use client";

import {
  Braces,
  Check,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FileType2,
  Loader2,
  Printer,
  Search,
  Table2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type CaseExportFormat = "pdf" | "xlsx" | "csv" | "docx" | "json";
export type CaseExportChoice = CaseExportFormat | "print";

export type ExportableCaseOption = {
  id: string;
  caseNumber: string;
  studentName: string;
  studentId: string;
  status?: string;
  statusLabel?: string;
  incidentDate?: string;
  caseType?: string;
  phoneNumber?: string | null;
};

export type CaseExportScope = "all" | "single" | "selected";

type ExportPayloadResponse = {
  format?: string;
  fileName?: string;
  contentType?: string;
  contentBase64?: string;
  count?: number;
  error?: string;
};

type RemoteCaseListResponse = {
  cases?: Array<{
    id: string;
    caseNumber: string;
    status: string;
    caseType?: string;
    incidentDate?: string;
    student: {
      fullName: string;
      studentId: string;
      phoneNumber?: string | null;
    };
  }>;
  total?: number;
  page?: number;
  pageCount?: number;
};

const CASE_STATUS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "", label: "All statuses" },
  { value: "REGISTERED", label: "Registered" },
  { value: "UNDER_REVIEW", label: "Under Review" },
  { value: "INVESTIGATION_IN_PROGRESS", label: "Investigation in Progress" },
  { value: "PENDING_ACTION", label: "Pending Action" },
  { value: "REFERRED", label: "Referred" },
  { value: "RESOLVED", label: "Resolved" },
  { value: "REOPENED", label: "Reopened" },
  { value: "ARCHIVED", label: "Archived" },
];

const CASE_STATUS_LABELS: Record<string, string> = Object.fromEntries(
  CASE_STATUS_OPTIONS.filter((item) => item.value).map((item) => [item.value, item.label]),
);

function formatShortDate(value?: string): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export const EXPORT_FORMAT_OPTIONS: Array<{
  id: CaseExportFormat;
  label: string;
  extension: string;
  description: string;
}> = [
  {
    id: "pdf",
    label: "PDF Document",
    extension: ".pdf",
    description: "Formatted official report or dossier",
  },
  {
    id: "xlsx",
    label: "Excel Workbook",
    extension: ".xlsx",
    description: "Structured workbook for analysis",
  },
  {
    id: "csv",
    label: "CSV Spreadsheet",
    extension: ".csv",
    description: "Universal comma-separated table",
  },
  {
    id: "docx",
    label: "Word Document",
    extension: ".docx",
    description: "Editable Microsoft Word report",
  },
  {
    id: "json",
    label: "JSON Data",
    extension: ".json",
    description: "Complete structured records & history",
  },
];

function formatIcon(format: CaseExportChoice) {
  switch (format) {
    case "pdf":
      return <FileText size={16} aria-hidden="true" />;
    case "xlsx":
      return <FileSpreadsheet size={16} aria-hidden="true" />;
    case "csv":
      return <Table2 size={16} aria-hidden="true" />;
    case "docx":
      return <FileType2 size={16} aria-hidden="true" />;
    case "json":
      return <Braces size={16} aria-hidden="true" />;
    case "print":
      return <Printer size={16} aria-hidden="true" />;
  }
}

export function triggerBase64Download(
  contentBase64: string,
  fileName: string,
  contentType: string,
) {
  const binary = window.atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  const blob = new Blob([bytes], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function CaseExportDialog(props: {
  open: boolean;
  onClose: () => void;
  cases: ExportableCaseOption[];
  totalCount: number;
  hasActiveFilters?: boolean;
  selectedCaseIds?: string[];
  initialScope?: CaseExportScope;
  initialCaseId?: string;
  filterQueryString?: string;
  endpoint?: string;
  title?: string;
  onExported?: (message: string) => void;
}) {
  if (!props.open) return null;
  const resetKey = `${props.initialScope ?? ""}:${props.initialCaseId ?? ""}:${(props.selectedCaseIds ?? []).join(",")}`;
  return <CaseExportDialogBody key={resetKey} {...props} />;
}

const PICKER_PAGE_SIZE = 25;

function CaseExportDialogBody({
  onClose,
  cases,
  totalCount,
  hasActiveFilters = false,
  selectedCaseIds = [],
  initialScope,
  initialCaseId,
  filterQueryString = "",
  endpoint = "/api/cases/export",
  title = "Export Disciplinary Cases",
  onExported,
}: {
  open: boolean;
  onClose: () => void;
  cases: ExportableCaseOption[];
  totalCount: number;
  hasActiveFilters?: boolean;
  selectedCaseIds?: string[];
  initialScope?: CaseExportScope;
  initialCaseId?: string;
  filterQueryString?: string;
  endpoint?: string;
  title?: string;
  onExported?: (message: string) => void;
}) {
  const defaultScope: CaseExportScope = initialCaseId
    ? "single"
    : initialScope
      ? initialScope
      : selectedCaseIds.length === 1
        ? "single"
        : selectedCaseIds.length > 1
          ? "selected"
          : "all";

  const initialSingleOption =
    cases.find((item) => item.id === (initialCaseId ?? "")) ?? cases[0] ?? null;

  const [scope, setScope] = useState<CaseExportScope>(defaultScope);
  const [singleCaseId, setSingleCaseId] = useState<string>(initialSingleOption?.id ?? "");
  const [selectedSnapshot, setSelectedSnapshot] = useState<ExportableCaseOption | null>(
    initialSingleOption,
  );
  const [casePickerSearch, setCasePickerSearch] = useState("");
  const [pickerStatusFilter, setPickerStatusFilter] = useState("");
  const [applyFilters, setApplyFilters] = useState(true);
  const [selectedFormat, setSelectedFormat] = useState<CaseExportChoice>("pdf");
  const [busyFormat, setBusyFormat] = useState<CaseExportFormat | null>(null);
  const [error, setError] = useState<string>();
  const [success, setSuccess] = useState<string>();

  const supportsServerLookup = endpoint === "/api/cases/export";
  const [remoteCases, setRemoteCases] = useState<ExportableCaseOption[] | null>(null);
  const [remoteTotal, setRemoteTotal] = useState<number>(totalCount);
  const [remotePage, setRemotePage] = useState<number>(1);
  const [remoteHasMore, setRemoteHasMore] = useState<boolean>(false);
  const [remoteLoading, setRemoteLoading] = useState<boolean>(false);
  const [remoteLoadingMore, setRemoteLoadingMore] = useState<boolean>(false);
  const [remoteError, setRemoteError] = useState<string>();
  const pickerRequestSeq = useRef(0);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busyFormat) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busyFormat, onClose]);

  const fetchPickerCases = useCallback(
    async (pageNum: number, append: boolean, searchText: string, statusValue: string) => {
      if (!supportsServerLookup) return;
      const seq = ++pickerRequestSeq.current;
      if (append) {
        setRemoteLoadingMore(true);
      } else {
        setRemoteLoading(true);
        setRemoteError(undefined);
      }

      try {
        const params = new URLSearchParams();
        params.set("page", String(pageNum));
        params.set("pageSize", String(PICKER_PAGE_SIZE));
        params.set("sort", "incidentDate");
        params.set("direction", "desc");
        if (searchText.trim()) params.set("search", searchText.trim());
        if (statusValue) params.set("status", statusValue);

        const response = await fetch(`/api/cases?${params.toString()}`, {
          credentials: "include",
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error("Unable to search all cases.");
        }
        const payload = (await response.json()) as RemoteCaseListResponse;
        if (seq !== pickerRequestSeq.current) return;

        const mapped: ExportableCaseOption[] = (payload.cases ?? []).map((item) => ({
          id: item.id,
          caseNumber: item.caseNumber,
          studentName: item.student.fullName,
          studentId: item.student.studentId,
          status: item.status,
          statusLabel: CASE_STATUS_LABELS[item.status] ?? item.status,
          incidentDate: item.incidentDate,
          caseType: item.caseType,
          phoneNumber: item.student.phoneNumber,
        }));

        setRemoteCases((prev) => {
          if (!append || !prev) return mapped;
          const seen = new Set(prev.map((entry) => entry.id));
          return [...prev, ...mapped.filter((entry) => !seen.has(entry.id))];
        });
        setRemoteTotal(payload.total ?? mapped.length);
        setRemotePage(payload.page ?? pageNum);
        setRemoteHasMore((payload.page ?? pageNum) < (payload.pageCount ?? 1));
      } catch (cause) {
        if (seq === pickerRequestSeq.current) {
          setRemoteError(cause instanceof Error ? cause.message : "Unable to search cases.");
        }
      } finally {
        if (seq === pickerRequestSeq.current) {
          setRemoteLoading(false);
          setRemoteLoadingMore(false);
        }
      }
    },
    [supportsServerLookup],
  );

  useEffect(() => {
    if (scope !== "single" || !supportsServerLookup) return;
    const delay = casePickerSearch.trim() ? 220 : 0;
    const timer = window.setTimeout(() => {
      void fetchPickerCases(1, false, casePickerSearch, pickerStatusFilter);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [scope, supportsServerLookup, casePickerSearch, pickerStatusFilter, fetchPickerCases]);

  const localFilteredOptions = useMemo(() => {
    const query = casePickerSearch.trim().toLowerCase();
    return cases.filter((item) => {
      if (pickerStatusFilter) {
        const targetLabel = (CASE_STATUS_LABELS[pickerStatusFilter] ?? "").toLowerCase();
        const matchesStatus =
          item.status === pickerStatusFilter ||
          (item.statusLabel ?? "").toLowerCase() === targetLabel;
        if (!matchesStatus) return false;
      }
      if (!query) return true;
      return (
        item.caseNumber.toLowerCase().includes(query) ||
        item.studentName.toLowerCase().includes(query) ||
        item.studentId.toLowerCase().includes(query) ||
        (item.phoneNumber ?? "").toLowerCase().includes(query)
      );
    });
  }, [cases, casePickerSearch, pickerStatusFilter]);

  const pickerOptions =
    supportsServerLookup && remoteCases !== null ? remoteCases : localFilteredOptions;
  const pickerTotalCount =
    supportsServerLookup && remoteCases !== null ? remoteTotal : localFilteredOptions.length;

  const effectiveSingleCaseId = singleCaseId || pickerOptions[0]?.id || cases[0]?.id || "";
  const selectedSingleCase = useMemo(() => {
    if (selectedSnapshot && selectedSnapshot.id === effectiveSingleCaseId) {
      return selectedSnapshot;
    }
    return (
      pickerOptions.find((item) => item.id === effectiveSingleCaseId) ??
      cases.find((item) => item.id === effectiveSingleCaseId) ??
      null
    );
  }, [selectedSnapshot, effectiveSingleCaseId, pickerOptions, cases]);

  function selectCase(item: ExportableCaseOption) {
    setSingleCaseId(item.id);
    setSelectedSnapshot(item);
    setError(undefined);
  }

  function clearCaseFilters() {
    setCasePickerSearch("");
    setPickerStatusFilter("");
    searchInputRef.current?.focus();
  }

  function handlePickerKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (pickerOptions.length === 0) return;
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const currentIndex = pickerOptions.findIndex((item) => item.id === effectiveSingleCaseId);
    const nextIndex =
      event.key === "ArrowDown"
        ? currentIndex < pickerOptions.length - 1
          ? currentIndex + 1
          : 0
        : currentIndex > 0
          ? currentIndex - 1
          : pickerOptions.length - 1;
    const nextItem = pickerOptions[nextIndex];
    if (nextItem) selectCase(nextItem);
  }

  const selectedFormatMeta = useMemo(() => {
    if (selectedFormat === "print") {
      return {
        label: "Print / Save PDF",
        extension: "Print",
        actionLabel: "Open Print View",
      };
    }
    const found =
      EXPORT_FORMAT_OPTIONS.find((item) => item.id === selectedFormat) ??
      EXPORT_FORMAT_OPTIONS[0]!;
    return {
      label: found.label,
      extension: found.extension,
      actionLabel: `Download ${found.extension.toUpperCase().replace(".", "")}`,
    };
  }, [selectedFormat]);

  const summaryText = useMemo(() => {
    if (scope === "single") {
      if (!selectedSingleCase) return "Choose an individual case to continue";
      return `${selectedSingleCase.caseNumber} · ${selectedSingleCase.studentName} · ${selectedFormatMeta.label}`;
    }
    if (scope === "selected") {
      return `${selectedCaseIds.length} selected case${selectedCaseIds.length === 1 ? "" : "s"} · ${selectedFormatMeta.label}`;
    }
    return `${totalCount} ${hasActiveFilters && applyFilters ? "matching" : "accessible"} case${totalCount === 1 ? "" : "s"} · ${selectedFormatMeta.label}`;
  }, [
    applyFilters,
    hasActiveFilters,
    scope,
    selectedCaseIds.length,
    selectedFormatMeta.label,
    selectedSingleCase,
    totalCount,
  ]);

  async function runExport(format: CaseExportFormat) {
    setError(undefined);
    setSuccess(undefined);

    if (scope === "single" && !effectiveSingleCaseId) {
      setError("Choose an individual case to export.");
      return;
    }
    if (scope === "selected" && selectedCaseIds.length === 0) {
      setError("Select at least one case from the table first.");
      return;
    }

    setBusyFormat(format);
    try {
      const params = new URLSearchParams(
        scope === "all" && applyFilters && filterQueryString ? filterQueryString : "",
      );
      params.set("format", format);
      params.set("scope", scope);
      if (scope === "single") {
        params.set("caseId", effectiveSingleCaseId);
      } else if (scope === "selected") {
        params.set("ids", selectedCaseIds.join(","));
      } else {
        params.set("applyFilters", applyFilters ? "true" : "false");
      }

      const response = await fetch(`${endpoint}?${params.toString()}`, {
        credentials: "include",
        cache: "no-store",
      });
      const result = (await response.json().catch(() => null)) as ExportPayloadResponse | null;
      if (!response.ok || !result?.contentBase64 || !result.fileName) {
        throw new Error(result?.error ?? "Unable to export disciplinary cases.");
      }

      triggerBase64Download(
        result.contentBase64,
        result.fileName,
        result.contentType ?? "application/octet-stream",
      );

      const exportedLabel =
        scope === "single"
          ? "1 individual case"
          : `${result.count ?? totalCount} case${(result.count ?? totalCount) === 1 ? "" : "s"}`;
      const msg = `Exported ${exportedLabel} as ${result.fileName}.`;
      setSuccess(msg);
      onExported?.(msg);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to export disciplinary cases.");
    } finally {
      setBusyFormat(null);
    }
  }

  function handlePrimarySubmit() {
    if (selectedFormat === "print") {
      onClose();
      window.setTimeout(() => window.print(), 120);
      return;
    }
    void runExport(selectedFormat);
  }

  const canSubmit =
    !busyFormat &&
    (scope === "all"
      ? totalCount > 0 || selectedFormat === "print"
      : scope === "selected"
        ? selectedCaseIds.length > 0
        : Boolean(effectiveSingleCaseId));

  const hasPickerQuery = Boolean(casePickerSearch.trim() || pickerStatusFilter);

  return (
    <div className="user-dialog-backdrop no-print" onMouseDown={() => !busyFormat && onClose()}>
      <section
        className="user-dialog case-export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="case-export-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="user-dialog-header case-export-dialog-header">
          <div>
            <h2 id="case-export-dialog-title">{title}</h2>
            <p className="case-export-subtitle">
              Choose the records to include and download a formatted report or structured dataset.
            </p>
          </div>
          <button
            type="button"
            className="user-icon-button"
            onClick={onClose}
            disabled={Boolean(busyFormat)}
            aria-label="Close export dialog"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className="case-export-body">
          {error ? (
            <div className="user-alert is-error case-export-alert" role="alert">
              {error}
            </div>
          ) : null}
          {success ? (
            <div className="user-alert is-success case-export-alert" role="status">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{success}</span>
            </div>
          ) : null}

          <section className="case-export-section" aria-labelledby="export-scope-heading">
            <div className="case-export-section-head">
              <div>
                <h3 id="export-scope-heading">Export scope</h3>
                <p>Select all accessible records or focus on an individual dossier.</p>
              </div>
            </div>

            <div className="case-export-scope-tabs" role="radiogroup" aria-label="Export scope">
              <label className={`case-export-scope-option${scope === "all" ? " is-active" : ""}`}>
                <input
                  type="radio"
                  name="case-export-scope"
                  value="all"
                  checked={scope === "all"}
                  onChange={() => {
                    setScope("all");
                    setError(undefined);
                  }}
                />
                <span className="case-export-scope-title">
                  <span>All Cases</span>
                  <span className="case-export-scope-count">{totalCount}</span>
                </span>
                <small>
                  {hasActiveFilters && applyFilters
                    ? "All records matching active filters"
                    : "Every accessible case record"}
                </small>
              </label>

              <label
                className={`case-export-scope-option${scope === "single" ? " is-active" : ""}`}
              >
                <input
                  type="radio"
                  name="case-export-scope"
                  value="single"
                  checked={scope === "single"}
                  onChange={() => {
                    setScope("single");
                    setError(undefined);
                  }}
                />
                <span className="case-export-scope-title">
                  <span>Individual Case</span>
                  <span className="case-export-scope-count">1</span>
                </span>
                <small>Complete dossier with findings & history</small>
              </label>

              {selectedCaseIds.length > 0 ? (
                <label
                  className={`case-export-scope-option${scope === "selected" ? " is-active" : ""}`}
                >
                  <input
                    type="radio"
                    name="case-export-scope"
                    value="selected"
                    checked={scope === "selected"}
                    onChange={() => {
                      setScope("selected");
                      setError(undefined);
                    }}
                  />
                  <span className="case-export-scope-title">
                    <span>Selected Cases</span>
                    <span className="case-export-scope-count">{selectedCaseIds.length}</span>
                  </span>
                  <small>Checked rows in the current table</small>
                </label>
              ) : null}
            </div>

            {scope === "all" && hasActiveFilters ? (
              <label className="case-export-filter-toggle">
                <input
                  type="checkbox"
                  checked={applyFilters}
                  onChange={(event) => setApplyFilters(event.target.checked)}
                />
                <span>Apply active search and filter criteria to the All Cases export</span>
              </label>
            ) : null}

            {scope === "single" ? (
              <div className="case-export-picker">
                {selectedSingleCase ? (
                  <div className="case-export-selected-banner" aria-live="polite">
                    <div className="case-export-selected-main">
                      <span className="case-export-selected-eyebrow">Selected case</span>
                      <div className="case-export-selected-line">
                        <span className="case-export-case-id">{selectedSingleCase.caseNumber}</span>
                        <strong>{selectedSingleCase.studentName}</strong>
                        <span className="case-export-selected-meta">
                          {selectedSingleCase.studentId}
                          {selectedSingleCase.statusLabel
                            ? ` · ${selectedSingleCase.statusLabel}`
                            : ""}
                          {formatShortDate(selectedSingleCase.incidentDate)
                            ? ` · ${formatShortDate(selectedSingleCase.incidentDate)}`
                            : ""}
                        </span>
                      </div>
                    </div>
                    <CheckCircle2
                      size={16}
                      className="case-export-selected-icon"
                      aria-hidden="true"
                    />
                  </div>
                ) : null}

                <div className="case-export-picker-controls">
                  <div className="case-export-search-wrap">
                    <Search size={14} className="case-export-search-icon" aria-hidden="true" />
                    <input
                      ref={searchInputRef}
                      id="case-export-picker-search"
                      type="search"
                      value={casePickerSearch}
                      onChange={(event) => setCasePickerSearch(event.target.value)}
                      onKeyDown={handlePickerKeyDown}
                      placeholder="Search any case by Case ID, student name, Student ID, or phone…"
                      aria-label="Search individual cases"
                      className="case-export-input"
                    />
                    {casePickerSearch ? (
                      <button
                        type="button"
                        className="case-export-search-clear"
                        onClick={() => {
                          setCasePickerSearch("");
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Clear case search"
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  <select
                    aria-label="Filter cases by status"
                    className="case-export-status-select"
                    value={pickerStatusFilter}
                    onChange={(event) => setPickerStatusFilter(event.target.value)}
                  >
                    {CASE_STATUS_OPTIONS.map((option) => (
                      <option key={option.value || "ALL"} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="case-export-picker-meta">
                  <span>
                    {remoteLoading
                      ? "Searching all cases…"
                      : `Showing ${pickerOptions.length} of ${pickerTotalCount} ${
                          hasPickerQuery ? "matching " : ""
                        }case${pickerTotalCount === 1 ? "" : "s"}`}
                  </span>
                  {hasPickerQuery ? (
                    <button
                      type="button"
                      className="case-export-reset-link"
                      onClick={clearCaseFilters}
                    >
                      Reset filter
                    </button>
                  ) : pickerTotalCount > PICKER_PAGE_SIZE ? (
                    <span className="case-export-picker-tip">
                      Type Case ID or student name to jump directly
                    </span>
                  ) : null}
                </div>

                {remoteError ? (
                  <p className="case-export-hint" role="alert">
                    {remoteError} Showing loaded cases instead.
                  </p>
                ) : null}

                {remoteLoading && pickerOptions.length === 0 ? (
                  <div className="case-export-empty" aria-busy="true">
                    Searching cases…
                  </div>
                ) : pickerOptions.length === 0 ? (
                  <div className="case-export-empty">
                    <p style={{ margin: 0 }}>
                      {hasPickerQuery
                        ? "No cases match that search or status filter."
                        : "No cases available to select."}
                    </p>
                    {hasPickerQuery ? (
                      <button
                        type="button"
                        className="case-export-reset-link"
                        onClick={clearCaseFilters}
                      >
                        Clear search & filters
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div
                    className="case-export-case-list"
                    role="listbox"
                    aria-label="Individual case selection"
                    onKeyDown={handlePickerKeyDown}
                  >
                    {pickerOptions.map((item) => {
                      const isSelected = item.id === effectiveSingleCaseId;
                      const formattedDate = formatShortDate(item.incidentDate);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className={`case-export-case-item${isSelected ? " is-selected" : ""}`}
                          onClick={() => selectCase(item)}
                        >
                          <span className="case-export-case-id">{item.caseNumber}</span>
                          <span className="case-export-case-student">
                            <strong>{item.studentName}</strong>
                            <span>
                              {item.studentId}
                              {formattedDate ? ` · ${formattedDate}` : ""}
                            </span>
                          </span>
                          {item.statusLabel ? (
                            <span className="case-export-case-status">{item.statusLabel}</span>
                          ) : null}
                          <span className="case-export-case-check" aria-hidden="true">
                            {isSelected ? <Check size={14} /> : null}
                          </span>
                        </button>
                      );
                    })}

                    {supportsServerLookup && remoteHasMore ? (
                      <div className="case-export-load-more">
                        <button
                          type="button"
                          className="case-export-load-more-btn"
                          disabled={remoteLoadingMore}
                          onClick={() =>
                            void fetchPickerCases(
                              remotePage + 1,
                              true,
                              casePickerSearch,
                              pickerStatusFilter,
                            )
                          }
                        >
                          {remoteLoadingMore
                            ? "Loading more cases…"
                            : `Load more cases (${Math.max(0, pickerTotalCount - pickerOptions.length)} remaining)`}
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}

                <p className="case-export-hint">
                  Exports student profile, investigators, resolvers, findings, decision, evidence
                  inventory, and audit history.
                </p>
              </div>
            ) : null}
          </section>

          <section className="case-export-section" aria-labelledby="export-format-heading">
            <div className="case-export-section-head">
              <div>
                <h3 id="export-format-heading">File format</h3>
                <p>Pick a document, spreadsheet, data archive, or print output.</p>
              </div>
            </div>

            <div className="case-export-formats-grid" role="radiogroup" aria-label="Export format">
              {EXPORT_FORMAT_OPTIONS.map((option) => {
                const isSelected = selectedFormat === option.id;
                const isBusy = busyFormat === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`case-export-format-option${isSelected ? " is-selected" : ""}`}
                    disabled={Boolean(busyFormat)}
                    onClick={() => setSelectedFormat(option.id)}
                    onDoubleClick={() => void runExport(option.id)}
                  >
                    <span className="case-export-format-icon">{formatIcon(option.id)}</span>
                    <span className="case-export-format-copy">
                      <strong>
                        <span>{isBusy ? "Preparing…" : option.label}</span>
                        <span className="case-export-format-meta">· {option.extension}</span>
                      </strong>
                      <small>{option.description}</small>
                    </span>
                    <span className="case-export-format-indicator" aria-hidden="true">
                      {isSelected ? <Check size={14} /> : null}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                role="radio"
                aria-checked={selectedFormat === "print"}
                className={`case-export-format-option${selectedFormat === "print" ? " is-selected" : ""}`}
                disabled={Boolean(busyFormat)}
                onClick={() => setSelectedFormat("print")}
                onDoubleClick={handlePrimarySubmit}
              >
                <span className="case-export-format-icon">{formatIcon("print")}</span>
                <span className="case-export-format-copy">
                  <strong>
                    <span>Print / Save PDF</span>
                    <span className="case-export-format-meta">· Browser</span>
                  </strong>
                  <small>Open print preview for this view</small>
                </span>
                <span className="case-export-format-indicator" aria-hidden="true">
                  {selectedFormat === "print" ? <Check size={14} /> : null}
                </span>
              </button>
            </div>
          </section>
        </div>

        <footer className="case-export-footer">
          <div className="case-export-summary" title={summaryText}>
            {summaryText}
          </div>
          <div className="case-export-footer-actions">
            <button
              type="button"
              className="user-secondary-button"
              onClick={onClose}
              disabled={Boolean(busyFormat)}
            >
              Close
            </button>
            <button
              type="button"
              className="user-primary-button"
              disabled={!canSubmit}
              onClick={handlePrimarySubmit}
            >
              {busyFormat ? (
                <>
                  <Loader2 size={14} className="case-export-spin" aria-hidden="true" />
                  Exporting…
                </>
              ) : selectedFormat === "print" ? (
                <>
                  <Printer size={14} aria-hidden="true" />
                  {selectedFormatMeta.actionLabel}
                </>
              ) : (
                <>
                  <Download size={14} aria-hidden="true" />
                  {selectedFormatMeta.actionLabel}
                </>
              )}
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}

export function SingleCaseExportMenu({
  caseId,
  caseNumber,
  onExported,
  onError,
}: {
  caseId: string;
  caseNumber: string;
  onExported?: (message: string) => void;
  onError?: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busyFormat, setBusyFormat] = useState<CaseExportFormat | null>(null);
  const [menuError, setMenuError] = useState<string>();
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    function onPointerDown(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  async function downloadFormat(format: CaseExportFormat) {
    setBusyFormat(format);
    setMenuError(undefined);
    try {
      const response = await fetch(
        `/api/cases/${encodeURIComponent(caseId)}/export?format=${format}`,
        {
          credentials: "include",
          cache: "no-store",
        },
      );
      const result = (await response.json().catch(() => null)) as ExportPayloadResponse | null;
      if (!response.ok || !result?.contentBase64 || !result.fileName) {
        throw new Error(result?.error ?? "Unable to export case.");
      }
      triggerBase64Download(
        result.contentBase64,
        result.fileName,
        result.contentType ?? "application/octet-stream",
      );
      setOpen(false);
      onExported?.(`Exported ${caseNumber} as ${result.fileName}.`);
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : "Unable to export case.";
      setMenuError(msg);
      onError?.(msg);
    } finally {
      setBusyFormat(null);
    }
  }

  return (
    <div ref={wrapRef} className="case-detail-export-wrap no-print">
      <button
        type="button"
        className="user-secondary-button"
        onClick={() => {
          setMenuError(undefined);
          setOpen((current) => !current);
        }}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Download size={14} aria-hidden="true" />
        Export Case
      </button>
      {open ? (
        <div className="case-detail-export-menu" role="menu" aria-label={`Export ${caseNumber}`}>
          <div className="case-detail-export-menu-head">
            <strong>Export {caseNumber}</strong>
            <span>Individual case dossier</span>
          </div>
          {menuError ? (
            <div className="user-alert is-error case-detail-export-error" role="alert">
              {menuError}
            </div>
          ) : null}
          <div className="case-detail-export-menu-list">
            {EXPORT_FORMAT_OPTIONS.map((option) => {
              const isBusy = busyFormat === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="menuitem"
                  disabled={Boolean(busyFormat)}
                  onClick={() => void downloadFormat(option.id)}
                >
                  <span className="case-detail-export-menu-icon">{formatIcon(option.id)}</span>
                  <span className="case-detail-export-menu-label">
                    {isBusy ? "Exporting…" : option.label}
                  </span>
                  <span className="case-detail-export-menu-ext">{option.extension}</span>
                </button>
              );
            })}
          </div>
          <div className="case-detail-export-menu-divider" />
          <button
            type="button"
            role="menuitem"
            className="case-detail-export-print-item"
            disabled={Boolean(busyFormat)}
            onClick={() => {
              setOpen(false);
              window.setTimeout(() => window.print(), 100);
            }}
          >
            <span className="case-detail-export-menu-icon">{formatIcon("print")}</span>
            <span className="case-detail-export-menu-label">Print Case Dossier</span>
            <span className="case-detail-export-menu-ext">Print</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
