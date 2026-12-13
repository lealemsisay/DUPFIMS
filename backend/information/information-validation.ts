import { z } from "zod";

export const informationCategories = [
  "Student concern",
  "Peace and conflict report",
  "Campus security information",
  "Early warning",
  "Peace education report",
  "Women's affairs report",
  "Media and communication report",
  "Rapid response report",
  "General organizational report",
  "Recommendation or request",
] as const;

export const informationPriorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;

export const informationStatusValues = [
  "PENDING",
  "RETURNED",
  "DETAILS_REQUESTED",
  "APPROVED",
  "REJECTED",
  "REVIEWED",
  "ACTIONED",
  "ARCHIVED",
] as const;

const requiredText = (max: number, label: string) =>
  z.string().trim().min(1, `${label} is required.`).max(max, `${label} is too long.`);

export const createInformationSchema = z.object({
  title: requiredText(200, "Title"),
  content: requiredText(10000, "Description"),
  category: z.enum(informationCategories),
  priority: z.enum(informationPriorities).default("NORMAL"),
  campusId: requiredText(64, "Campus"),
});

export const updateInformationSchema = createInformationSchema.omit({ campusId: true });

export const reviewInformationSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED", "RETURNED", "DETAILS_REQUESTED"]),
    note: z.string().trim().max(2000).optional(),
  })
  .superRefine((value, context) => {
    if (value.decision !== "APPROVED" && !value.note) {
      context.addIssue({
        code: "custom",
        path: ["note"],
        message: "A note is required to reject, return or request details.",
      });
    }
  });

export const informationQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(informationStatusValues).optional(),
  category: z.enum(informationCategories).optional(),
  priority: z.enum(informationPriorities).optional(),
  campusId: z.string().trim().max(64).optional(),
  scope: z.enum(["all", "mine"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

export const forwardInformationSchema = z.object({
  note: z.string().trim().max(2000).optional(),
});

export const distributeInformationSchema = z.object({
  recipientIds: z
    .array(z.string().trim().min(1).max(64))
    .min(1, "Select at least one intended recipient.")
    .max(50),
  note: z.string().trim().max(2000).optional(),
});

export type CreateInformationInput = z.infer<typeof createInformationSchema>;
export type UpdateInformationInput = z.infer<typeof updateInformationSchema>;
export type ReviewInformationInput = z.infer<typeof reviewInformationSchema>;
export type ForwardInformationInput = z.infer<typeof forwardInformationSchema>;
export type DistributeInformationInput = z.infer<typeof distributeInformationSchema>;
export type InformationQuery = z.infer<typeof informationQuerySchema>;