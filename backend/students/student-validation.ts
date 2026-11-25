import { z } from "zod";

export const studentSexValues = ["MALE", "FEMALE", "OTHER"] as const;

export const importAccountRoleNames = [
  "Peace Forum President",
  "Peace Forum Vice President",
  "University Vice President",
  "President's Office Chairman",
  "President's Office Staff",
] as const;

const requiredText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).optional();

export const studentIdSchema = requiredText(64).regex(
  /^[A-Za-z0-9._\/-]{2,64}$/,
  "Use 2–64 letters, numbers, periods, underscores, hyphens, or slashes.",
);

export const createStudentSchema = z.object({
  studentId: studentIdSchema,
  fullName: requiredText(160),
  sex: z.enum(studentSexValues),
  phoneNumber: optionalText(32).nullable().optional(),
  campusId: requiredText(64),
  department: requiredText(120),
  program: requiredText(120),
  batch: optionalText(40).nullable().optional(),
  academicYear: requiredText(40),
  yearOfStudy: z.number().int().min(1).max(10).nullable().optional(),
  block: optionalText(60).nullable().optional(),
  dormitory: optionalText(80).nullable().optional(),
  room: optionalText(40).nullable().optional(),
});

export const updateStudentSchema = createStudentSchema.partial();

export const importStudentSchema = z.object({
  studentId: studentIdSchema,
  fullName: requiredText(160),
  sex: z.enum(studentSexValues).default("OTHER"),
  phoneNumber: optionalText(32).nullable().optional(),
  campusId: requiredText(64),
  department: requiredText(120),
  program: requiredText(120).default("Not specified"),
  batch: optionalText(40).nullable().optional(),
  academicYear: requiredText(40).default("Not specified"),
  yearOfStudy: z.number().int().min(1).max(10).nullable().optional(),
  block: optionalText(60).nullable().optional(),
  dormitory: optionalText(80).nullable().optional(),
  room: optionalText(40).nullable().optional(),
});

export const importAccountsSchema = z.object({
  fileName: requiredText(255),
  contentBase64: z
    .string()
    .min(1)
    .max(11_000_000)
    .regex(/^[A-Za-z0-9+/=\s]+$/, "Upload a valid base64-encoded file."),
  roleName: z.enum(importAccountRoleNames),
  createAccounts: z.boolean().default(true),
  positionId: requiredText(64).optional(),
});

export const studentQuerySchema = z.object({
  search: optionalText(160),
  campusId: optionalText(64),
  department: optionalText(120),
  academicYear: optionalText(40),
  sex: z.enum(studentSexValues).optional(),
  sort: z
    .enum(["fullName", "studentId", "department", "academicYear", "campus", "createdAt"])
    .default("fullName"),
  direction: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
  format: z.enum(["csv", "xlsx"]).optional(),
});

export const customFieldSchema = z.object({
  name: requiredText(64).regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, "Use letters, numbers, and underscores."),
  label: requiredText(120),
  type: z.enum(["TEXT", "NUMBER", "DATE", "SELECT"]),
  options: z.array(requiredText(120)).max(50).default([]),
  required: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

export const customFieldUpdateSchema = customFieldSchema.partial();

export const customFieldAnswersSchema = z.object({
  answers: z.record(z.string(), z.string().max(1000)),
});

export type CreateStudentInput = z.infer<typeof createStudentSchema>;
export type ImportStudentInput = z.infer<typeof importStudentSchema>;
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;
export type ImportAccountsInput = z.infer<typeof importAccountsSchema>;
export type StudentQuery = z.infer<typeof studentQuerySchema>;
