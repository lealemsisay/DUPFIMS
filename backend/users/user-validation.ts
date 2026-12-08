import { z } from "zod";

const nullableText = (max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? null : value),
    z.string().trim().max(max).nullable(),
  );

const password = z
  .string()
  .min(6)
  .max(12)
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72);

const username = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/)
  .transform((value) => value.toLocaleLowerCase("en-US"));

export const renameUserSchema = z.object({ username });

export const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((value) => value.toLocaleLowerCase("en-US")),
  phoneNumber: nullableText(32),
  campusId: z.string().min(1).max(64).nullable(),
  organizationalUnitId: z.string().min(1).max(64).nullable(),
});

export const userListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  roleId: z.string().min(1).max(64).optional(),
  campusId: z.string().min(1).max(64).optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED", "LOCKED", "ARCHIVED"]).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

export const userExportQuerySchema = userListQuerySchema.extend({
  format: z.enum(["csv", "xlsx", "pdf"]).optional(),
});

export const roleAssignmentSchema = z.object({
  roleId: z.string().min(1).max(64),
  // Requirement 1: every role change needs explicit confirmation + a reason.
  confirm: z.literal(true),
  reason: z.string().trim().min(1).max(1000),
});

export const accountStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED", "ARCHIVED"]),
});

export const resetPasswordSchema = z.object({
  password,
});

export const passwordResetRedeemSchema = z.object({
  token: z.string().min(20).max(200),
  password,
});
