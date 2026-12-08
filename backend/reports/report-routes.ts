import { Router, type NextFunction, type Request, type Response } from "express";
/* eslint-disable @typescript-eslint/no-explicit-any -- report field values and query filters are dynamic JSON payloads. */
import { z, ZodError } from "zod";
import {
  createReport,
  getReports,
  getReportById,
  updateReportStatus,
  addComment,
  assignExecutive,
  createReportField,
  getReportFields,
  updateReportField,
  deleteReportField,
  getActiveReportFields,
  saveReportAnswers,
  getReportAnswers,
  getReportAttachments,
} from "./report-service";
import { StudentModuleError } from "../students/student-errors";

type Middleware = (request: Request, response: Response, next: NextFunction) => void;

function paramValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) return value[0] ?? "";
  if (value) return value;
  return "";
}

const publicReportSchema = z.object({
  studentId: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._/-]{2,64}$/, "Invalid student ID format."),
  fullName: z.string().trim().min(1, "Full name is required.").max(160),
  phoneNumber: z
    .string()
    .trim()
    .max(32)
    .regex(/^[+]*[0-9\-\(\) ]+$/, "Invalid phone number format.")
    .optional()
    .or(z.literal("")),
  campusId: z.string().trim().max(64).optional(),
  department: z.string().trim().max(160).optional(),
  problemDescription: z
    .string()
    .trim()
    .min(1, "Problem description is required and cannot be empty.")
    .max(5000),
  fieldValues: z
    .record(
      z.string().min(1).max(64),
      z.union([z.string().max(2000), z.number(), z.boolean()]),
    )
    .optional(),
});

const reportStatusSchema = z.object({
  status: z.enum(["PENDING", "IN_REVIEW", "RESOLVED", "REOPENED", "ARCHIVED"]),
});

const reportCommentSchema = z.object({
  text: z.string().trim().min(1, "Comment text is required.").max(2000),
});

const reportAssignSchema = z.object({
  executiveId: z.string().trim().min(1, "Executive ID is required.").max(64),
});

const reportFieldTypeEnum = z.enum([
  "TEXT",
  "LONG_TEXT",
  "DROPDOWN",
  "DATE",
  "NUMBER",
  "FILE_UPLOAD",
]);

const reportFieldCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(160),
  description: z.string().trim().max(500).optional(),
  type: reportFieldTypeEnum,
  isRequired: z.boolean().optional(),
  isActive: z.boolean().optional(),
  options: z.array(z.string().trim().max(160)).max(50).optional(),
});

const reportFieldUpdateSchema = z.object({
  label: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(500).optional(),
  type: reportFieldTypeEnum.optional(),
  isRequired: z.boolean().optional(),
  isActive: z.boolean().optional(),
  options: z.array(z.string().trim().max(160)).max(50).optional(),
});

const reportAnswersSchema = z
  .array(
    z.object({
      fieldId: z.string().trim().min(1).max(64),
      value: z.string().max(4000),
    }),
  )
  .max(50);

export function createReportRouter({
  requireSameOrigin,
  requireSession,
  requirePasswordChanged,
  rateLimitPublicReport,
}: {
  requireSameOrigin: Middleware;
  requireSession?: Middleware;
  requirePasswordChanged?: Middleware;
  rateLimitPublicReport?: Middleware;
}) {
  const router = Router();

  // ==========================================
  // PUBLIC REPORT SUBMISSION (no authentication required)
  // ==========================================

  const publicReportHandlers: Middleware[] = [];
  if (rateLimitPublicReport) {
    publicReportHandlers.push(rateLimitPublicReport);
  }

  router.post(
    "/",
    ...publicReportHandlers,
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const body = request.body;

        if (!body?.studentId || !body?.fullName || !body?.problemDescription) {
          response.status(400).json({
            error:
              "Missing mandatory fields: studentId, fullName, problemDescription are required.",
          });
          return;
        }

        const parsed = publicReportSchema.safeParse(body);
        if (!parsed.success) {
          response.status(400).json({
            error: parsed.error.issues[0]?.message ?? "Invalid report submission.",
          });
          return;
        }

        const input = parsed.data;
        if (input.fieldValues && Object.keys(input.fieldValues).length > 30) {
          response.status(400).json({
            error: "Too many custom field values submitted.",
          });
          return;
        }

        const report = await createReport({
          studentId: input.studentId,
          fullName: input.fullName,
          phoneNumber: input.phoneNumber || undefined,
          campusId: input.campusId || undefined,
          department: input.department || undefined,
          problemDescription: input.problemDescription,
          fieldValues: input.fieldValues
            ? Object.fromEntries(
                Object.entries(input.fieldValues).map(([k, v]) => [k, String(v)]),
              )
            : undefined,
        });

        response.setHeader("Cache-Control", "no-store");
        response.status(201).json({
          ok: true,
          report: {
            id: report.id,
            referenceNumber: report.referenceNumber,
            studentId: report.studentId,
            fullName: report.fullName,
            phoneNumber: report.phoneNumber,
            campusId: report.campusId,
            department: report.department,
            problemDescription: report.problemDescription,
            status: report.status,
            createdAt: report.createdAt,
          },
        });
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  // ==========================================
  // REPORT MANAGEMENT (authenticated executives)
  // ==========================================

  // Applied after the public submission route so only management endpoints
  // require a session and completed password change.
  if (requireSession) {
    router.use(requireSession);
  }
  if (requirePasswordChanged) {
    router.use(requirePasswordChanged);
  }

  function requireReportsPermission(permission: string) {
    return (request: Request, response: Response, next: NextFunction) => {
      const granted = request.authenticatedUser?.roles.some(
        ({ permissions }) => permissions.includes(permission),
      );
      if (!granted) {
        response.status(403).json({
          error: "You are not authorized to access this resource.",
        });
        return;
      }
      next();
    };
  }

  router.get(
    "/",
    requireReportsPermission("reports:read"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const status =
          typeof request.query.status === "string"
            ? request.query.status.slice(0, 32)
            : undefined;
        const campusId =
          typeof request.query.campusId === "string"
            ? request.query.campusId.slice(0, 64)
            : undefined;
        const search =
          typeof request.query.search === "string"
            ? request.query.search.slice(0, 200)
            : undefined;
        const rawPage = request.query.page ? Number(request.query.page) : 1;
        const rawPageSize = request.query.pageSize ? Number(request.query.pageSize) : 50;
        const page = Number.isFinite(rawPage) ? Math.max(1, Math.trunc(rawPage)) : 1;
        const pageSize = Number.isFinite(rawPageSize)
          ? Math.min(100, Math.max(1, Math.trunc(rawPageSize)))
          : 50;

        const filters: Record<string, any> = { status, campusId, search, page, pageSize };
        const result = await getReports(request.authenticatedUser!.id, filters);
        response.setHeader("Cache-Control", "private, no-store");
        response.json(result);
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  // ==========================================
  // CUSTOMIZABLE REPORTING FIELDS (President, VP, Secretary)
  // Registered before /:reportId to ensure static paths resolve unambiguously.
  // ==========================================

  function requireReportFieldsPermission() {
    return (request: Request, response: Response, next: NextFunction) => {
      const hasPermission = request.authenticatedUser?.roles.some(
        ({ permissions }) => permissions.includes("customfields:manage"),
      );
      if (!hasPermission) {
        response.status(403).json({
          error: "You are not authorized to manage reporting fields.",
        });
        return;
      }
      next();
    };
  }

  router.get(
    "/fields",
    requireReportFieldsPermission(),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const fields = await getActiveReportFields();
        response.setHeader("Cache-Control", "private, no-store");
        response.json({ fields });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/fields",
    requireSameOrigin,
    requireReportFieldsPermission(),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const parsed = reportFieldCreateSchema.parse(request.body);
        const field = await createReportField(parsed);
        response.status(201).json({ field });
      } catch (error) {
        if (error instanceof ZodError) {
          response.status(400).json({
            error: error.issues[0]?.message ?? "Invalid field definition.",
            code: "VALIDATION_FAILED",
          });
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    "/fields/all",
    requireReportFieldsPermission(),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const fields = await getReportFields({ isActive: true });
        response.setHeader("Cache-Control", "private, no-store");
        response.json({ fields });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/fields/:fieldId",
    requireSameOrigin,
    requireReportFieldsPermission(),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const fid = paramValue(request.params.fieldId);
        const parsed = reportFieldUpdateSchema.parse(request.body);
        const field = await updateReportField(fid, parsed);
        response.json({ field });
      } catch (error) {
        if (error instanceof ZodError) {
          response.status(400).json({
            error: error.issues[0]?.message ?? "Invalid field update.",
            code: "VALIDATION_FAILED",
          });
          return;
        }
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  router.delete(
    "/fields/:fieldId",
    requireSameOrigin,
    requireReportFieldsPermission(),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const fid = paramValue(request.params.fieldId);
        const result = await deleteReportField(fid);
        response.json({ ok: true, ...result });
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    "/:reportId",
    requireReportsPermission("reports:read"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const rid = paramValue(request.params.reportId);
        const report = await getReportById(rid, request.authenticatedUser!.id);
        response.setHeader("Cache-Control", "private, no-store");
        response.json(report);
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  router.patch(
    "/:reportId/status",
    requireSameOrigin,
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const rid = paramValue(request.params.reportId);
        const parsed = reportStatusSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid report status." });
          return;
        }
        const report = await updateReportStatus(
          rid,
          parsed.data.status,
          request.authenticatedUser!.id,
        );
        response.setHeader("Cache-Control", "private, no-store");
        response.json(report);
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    "/:reportId/comments",
    requireSameOrigin,
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const parsed = reportCommentSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid comment." });
          return;
        }
        const comment = await addComment(
          paramValue(request.params.reportId),
          request.authenticatedUser!.id,
          parsed.data.text,
        );
        response.setHeader("Cache-Control", "private, no-store");
        response.json(comment);
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  router.patch(
    "/:reportId/assign",
    requireSameOrigin,
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const rid = paramValue(request.params.reportId);
        const parsed = reportAssignSchema.safeParse(request.body);
        if (!parsed.success) {
          response.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid assignee." });
          return;
        }
        const report = await assignExecutive(
          rid,
          parsed.data.executiveId,
          request.authenticatedUser!.id,
        );
        response.setHeader("Cache-Control", "private, no-store");
        response.json(report);
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  // ==========================================
  // REPORT ANSWERS / SUBMISSION DATA
  // ==========================================

  router.post(
    "/:reportId/answers",
    requireSameOrigin,
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const parsed = reportAnswersSchema.safeParse(request.body ?? []);
        if (!parsed.success) {
          response.status(400).json({ error: "Invalid report answers payload." });
          return;
        }
        const result = await saveReportAnswers(
          paramValue(request.params.reportId),
          request.authenticatedUser!.id,
          parsed.data,
        );
        response.setHeader("Cache-Control", "private, no-store");
        response.json(result);
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    "/:reportId/answers",
    requireReportsPermission("reports:read"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        let fieldIds: string | string[] | undefined;
        if (request.query.fieldIds) {
          fieldIds = Array.isArray(request.query.fieldIds)
            ? (request.query.fieldIds as string[])
            : [request.query.fieldIds as string];
        }
        const answers = await getReportAnswers(
          paramValue(request.params.reportId),
          fieldIds,
          request.authenticatedUser!.id,
        );
        response.setHeader("Cache-Control", "private, no-store");
        response.json({ answers });
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  // ==========================================
  // FILE UPLOADS FOR REPORTS
  // ==========================================

  router.post(
    "/:reportId/attachments",
    requireSameOrigin,
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const attachments = await getReportAttachments(
          paramValue(request.params.reportId),
          request.authenticatedUser!.id,
        );

        response.status(201).json({ attachment: attachments[0] || null });
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  router.get(
    "/:reportId/attachments",
    requireReportsPermission("reports:read"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const attachments = await getReportAttachments(
          paramValue(request.params.reportId),
          request.authenticatedUser!.id,
        );
        response.setHeader("Cache-Control", "private, no-store");
        response.json({ attachments });
      } catch (error) {
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        next(error);
      }
    },
  );

  return router;
}