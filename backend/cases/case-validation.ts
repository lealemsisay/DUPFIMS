import { z } from "zod";

export const caseStatusValues = [
  "REGISTERED",
  "UNDER_REVIEW",
  "INVESTIGATION_IN_PROGRESS",
  "PENDING_ACTION",
  "REFERRED",
  "RESOLVED",
  "REOPENED",
  "ARCHIVED",
] as const;

export const caseQueryStatusValues = ["ACTIVE", ...caseStatusValues] as const;

export const evidenceMimeTypes = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "video/mp4",
  "video/webm",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

const requiredText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();

/** Today is allowed; any future incident date is rejected in the backend. */
function endOfToday() {
  const date = new Date();
  date.setHours(23, 59, 59, 999);
  return date.getTime();
}
const incidentDateSchema = z.coerce
  .date()
  .refine((date) => date.getTime() <= endOfToday(), {
    message: "Incident date cannot be in the future.",
  });

export const evidenceFileSchema = z.object({
  fileName: requiredText(255),
  mimeType: z.enum(evidenceMimeTypes),
  contentBase64: z
    .string()
    .min(1)
    .max(7_000_000)
    .regex(/^[A-Za-z0-9+/=\s]+$/, "Upload a valid base64-encoded evidence file."),
});

export const createCaseSchema = z.object({
  studentId: requiredText(64),
  // Details entered by the registrar. They are stored with the case when the
  // Student ID does not match an existing student record.
  studentName: optionalText(160).nullable().optional(),
  studentPhone: optionalText(32).nullable().optional(),
  studentSex: z.enum(["MALE", "FEMALE"]).nullable().optional(),
  studentBlock: optionalText(32).nullable().optional(),
  studentDormitory: optionalText(64).nullable().optional(),
  campusId: optionalText(64),
  caseType: requiredText(80).default("General"),
  description: requiredText(4000),
  incidentDate: incidentDateSchema,
  location: requiredText(160),
  notes: optionalText(8000).nullable().optional(),
  reportedBy: optionalText(160).nullable().optional(),
  reportedByPhone: optionalText(32).nullable().optional(),
  resolverIds: z.array(requiredText(64)).max(20).default([]),
  evidence: z.array(evidenceFileSchema).max(5).default([]),
});

export const updateCaseSchema = z
  .object({
    caseType: requiredText(80).optional(),
    description: requiredText(4000).optional(),
    incidentDate: incidentDateSchema.optional(),
    location: requiredText(160).optional(),
    notes: optionalText(8000).nullable().optional(),
    reportedBy: requiredText(160).optional(),
    reportedByPhone: optionalText(32).nullable().optional(),
    status: z.enum(caseStatusValues).optional(),
    statusReason: optionalText(500).optional(),
    findings: optionalText(8000).nullable().optional(),
    decision: optionalText(8000).nullable().optional(),
    investigatorIds: z.array(requiredText(64)).max(10).optional(),
    resolverIds: z.array(requiredText(64)).max(20).optional(),
    evidence: z.array(evidenceFileSchema).max(5).optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update.",
  });

export const caseQuerySchema = z.object({
  search: optionalText(160),
  campusId: optionalText(64),
  department: optionalText(120),
  status: z.enum(caseQueryStatusValues).optional(),
  caseType: optionalText(80),
  incidentFrom: z.coerce.date().optional(),
  incidentTo: z.coerce.date().optional(),
  sort: z
    .enum(["incidentDate", "caseNumber", "fullName", "studentId", "status", "createdAt"])
    .default("incidentDate"),
  direction: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

export const studentLookupSchema = z.object({
  query: requiredText(120),
});

export const studentVerifySchema = z.object({
  studentId: requiredText(64),
});

export const forwardCaseSchema = z.object({
  recipientIds: z.array(requiredText(64)).min(1).max(20),
  note: optionalText(1000),
});

export const deleteCaseSchema = z.object({
  reason: z.string().trim().min(4).max(500),
});

export const caseExportFormatValues = ["pdf", "xlsx", "csv", "docx", "json"] as const;
export const caseExportScopeValues = ["all", "single", "selected"] as const;

export const caseExportQuerySchema = caseQuerySchema
  .omit({ page: true, pageSize: true })
  .extend({
    format: z.enum(caseExportFormatValues).default("pdf"),
    scope: z.enum(caseExportScopeValues).default("all"),
    caseId: optionalText(64),
    ids: optionalText(4000),
    applyFilters: z
      .enum(["true", "false", "1", "0"])
      .optional()
      .transform((value) => value !== "false" && value !== "0"),
  });

export const singleCaseExportQuerySchema = z.object({
  format: z.enum(caseExportFormatValues).default("pdf"),
});

export const forwardedCaseExportQuerySchema = z.object({
  format: z.enum(caseExportFormatValues).default("pdf"),
  scope: z.enum(["all", "single"]).default("all"),
  caseId: optionalText(64),
});

export type CreateCaseInput = z.infer<typeof createCaseSchema>;
export type UpdateCaseInput = z.infer<typeof updateCaseSchema>;
export type CaseQuery = z.infer<typeof caseQuerySchema>;
export type CaseExportFormat = (typeof caseExportFormatValues)[number];
export type CaseExportScope = (typeof caseExportScopeValues)[number];
export type CaseExportQuery = z.infer<typeof caseExportQuerySchema>;
export type EvidenceFileInput = z.infer<typeof evidenceFileSchema>;
