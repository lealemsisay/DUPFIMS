/**
 * Converts API / unknown failures into readable user-facing errors.
 * Technical details are preserved on `original` / `technical`, but ordinary
 * workspaces render only title + category + plain-language message + recovery.
 */

export type ReadableErrorCategory =
  | "Permission Denied"
  | "Account Conflict"
  | "Validation Error"
  | "Server Error"
  | "Request Error"
  | "Not Found"
  | "Authentication Required";

export type ReadableError = {
  title: string;
  category: ReadableErrorCategory;
  message: string;
  recovery: string;
  original?: unknown;
  technical?: string;
};

export class ApiRequestError extends Error {
  readonly title: string;
  readonly category: ReadableErrorCategory;
  readonly recovery: string;
  readonly status?: number;
  readonly code?: string;
  readonly original?: unknown;
  readonly technical?: string;

  constructor(info: ReadableError & { status?: number; code?: string }) {
    super(info.message);
    this.name = "ApiRequestError";
    this.title = info.title;
    this.category = info.category;
    this.recovery = info.recovery;
    this.original = info.original;
    this.technical = info.technical;
    this.status = info.status;
    this.code = info.code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function stringifyTechnical(value: unknown): string | undefined {
  try { return JSON.stringify(value, null, 2); } catch { return undefined; }
}

function clean(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const extracted = extractMessage(parsed);
      if (extracted) return extracted;
    } catch { /* fall back to readable text, never raw JSON */ }
  }
  // Never let raw JSON through to the UI.
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return undefined;
  return trimmed;
}

function extractMessage(payload: unknown, depth = 0): string | undefined {
  if (depth > 4) return undefined;
  if (payload === null || payload === undefined) return undefined;
  if (typeof payload === "string") return clean(payload);
  if (typeof payload === "number" || typeof payload === "boolean") return String(payload);
  if (!isRecord(payload)) return undefined;

  for (const key of ["message", "error", "detail", "details", "reason", "title"]) {
    if (key in payload) {
      const value = payload[key];
      if (typeof value === "string") { const v = clean(value); if (v) return v; }
      if (isRecord(value)) { const v = extractMessage(value, depth + 1); if (v) return v; }
      if (Array.isArray(value)) {
        const v = value.map((item) => extractMessage(item, depth + 1)).filter(Boolean).join("; ");
        if (v) return v;
      }
    }
  }
  if (Array.isArray(payload.fields)) {
    const fields = payload.fields.map((field) => clean(String(field)) ?? String(field)).join(", ");
    if (fields) return `Check these fields: ${fields}.`;
  }
  return undefined;
}

function extractCode(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined;
  const code = payload.code ?? payload.errorCode ?? payload.type;
  return typeof code === "string" ? code : undefined;
}

export function categoryFor(status: number | undefined, message: string, hint?: ReadableErrorCategory): ReadableErrorCategory {
  if (hint) return hint;
  if (status === 401) return "Authentication Required";
  if (status === 403) return "Permission Denied";
  if (status === 409) return "Account Conflict";
  if (status === 400 || status === 422) return "Validation Error";
  if (status === 404) return "Not Found";
  if (status && status >= 500) return "Server Error";
  if (/forbidden|not authorized|permission denied|only .* can/i.test(message)) return "Permission Denied";
  if (/conflict|already (assigned|in use|exists)|no longer pending|in progress/i.test(message)) return "Account Conflict";
  if (/invalid|check these fields|required|validation/i.test(message)) return "Validation Error";
  if (/server returned invalid response/i.test(message)) return "Server Error";
  return "Request Error";
}

export function recoveryFor(category: ReadableErrorCategory): string {
  switch (category) {
    case "Permission Denied": return "Ask the University President or another authorized administrator to grant access, or return to a page your role permits.";
    case "Account Conflict": return "Refresh the list, check whether another user already holds the requested role or position, or return the request for correction.";
    case "Validation Error": return "Correct the highlighted fields and try again.";
    case "Authentication Required": return "Sign in again, then retry your request.";
    case "Not Found": return "Refresh the page. If the record still cannot be found, contact an administrator.";
    case "Server Error": return "Try again in a moment. If it continues, contact an administrator with the time and action attempted.";
    default: return "Review the message, correct any issue, and try again. Contact an administrator if it continues.";
  }
}

export function titleFor(category: ReadableErrorCategory): string {
  switch (category) {
    case "Permission Denied": return "Permission Denied";
    case "Account Conflict": return "Account Conflict";
    case "Validation Error": return "Validation Error";
    case "Server Error": return "Server Error";
    case "Authentication Required": return "Authentication Required";
    case "Not Found": return "Not Found";
    default: return "Request Error";
  }
}

export function readableError(cause: unknown, fallback = "The request could not be completed.", categoryHint?: ReadableErrorCategory): ReadableError {
  if (cause instanceof ApiRequestError) {
    return { title: cause.title, category: cause.category, message: cause.message, recovery: cause.recovery, original: cause.original, technical: cause.technical };
  }
  const status = isRecord(cause) && typeof cause.status === "number" ? cause.status : undefined;
  const rawMessage = extractMessage(cause) ?? (cause instanceof Error ? clean(cause.message) : clean(cause)) ?? fallback;
  const message = rawMessage || fallback;
  const category = categoryFor(status, message, categoryHint);
  return {
    title: titleFor(category),
    category,
    message,
    recovery: recoveryFor(category),
    original: cause,
    technical: stringifyTechnical(cause),
  };
}

export function apiError(status: number, payload: unknown, fallback: string, contextCategory?: ReadableErrorCategory): ApiRequestError {
  const message = extractMessage(payload) ?? clean(payload) ?? fallback;
  const category = categoryFor(status, message, contextCategory);
  const extra = isRecord(payload)
    ? [clean(payload.recovery) ?? clean(payload.action) ?? clean(payload.instructions)].filter(Boolean).join(" ")
    : "";
  return new ApiRequestError({
    title: titleFor(category),
    category,
    message,
    recovery: extra || recoveryFor(category),
    status,
    code: extractCode(payload),
    original: payload,
    technical: stringifyTechnical(payload),
  });
}

export function readableErrorText(cause: unknown, fallback?: string, contextCategory?: ReadableErrorCategory): string {
  const info = readableError(cause, fallback, contextCategory);
  return `${info.title} — ${info.category}\n${info.message}\nWhat to do next: ${info.recovery}`;
}
