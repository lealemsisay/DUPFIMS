import { z } from "zod";

const nullableText = (max: number) =>
  z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? null : value),
    z.string().trim().max(max).nullable(),
  );

export const provisionUserSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  username: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/)
    .transform((value) => value.toLocaleLowerCase("en-US")),
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((value) => value.toLocaleLowerCase("en-US")),
  phoneNumber: nullableText(32),
  password: z
    .string()
    .min(6)
    .max(12)
    .refine((value) => Buffer.byteLength(value, "utf8") <= 72),
  roleId: z.string().min(1).max(64),
  campusId: z.string().min(1).max(64).nullable(),
  positionId: z.string().min(1).max(64).nullable(),
});

export const positionUpdateSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  description: nullableText(1000).optional(),
});

export const positionTitleSchema = z.object({
  title: z.string().trim().min(2).max(160),
});

export const positionDescriptionSchema = z.object({
  description: nullableText(1000),
});

export const positionAssignmentSchema = z.object({
  userId: z.string().min(1).max(64),
});

export const positionReassignmentSchema = z.object({
  toPositionId: z.string().min(1).max(64),
});

export const positionStatusSchema = z.object({
  isActive: z.boolean(),
});

export const presidentSuccessionSchema = z.object({
  successorUserId: z.string().min(1).max(64),
  reason: z.string().trim().min(8).max(1000),
});
