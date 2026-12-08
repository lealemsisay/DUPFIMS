import { Router, type NextFunction, type Request, type Response } from "express";
/* eslint-disable @typescript-eslint/no-explicit-any -- report field values and query filters are dynamic JSON payloads. */
import { ZodError } from "zod";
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

export function createReportRouter({
  requireSameOrigin,
  requireSession,
  requirePasswordChanged,
}: {
  requireSameOrigin: Middleware;
  requireSession?: Middleware;
  requirePasswordChanged?: Middleware;
}) {
  const router = Router();

  // ==========================================
  // PUBLIC REPORT SUBMISSION (no authentication required)
  // ==========================================

  router.post(
    "/",
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const body = request.body;

        if (
          !body?.studentId ||
          !body?.fullName ||
          !body?.problemDescription
        ) {
          response.status(400).json({
            error:
              "Missing mandatory fields: studentId, fullName, problemDescription are required.",
          });
          return;
        }

        const studentIdRegex = /^[A-Za-z0-9._/-]{2,64}$/;
        if (!studentIdRegex.test(String(body.studentId))) {
          response.status(400).json({ error: "Invalid student ID format." });
          return;
        }

        if (!String(body.problemDescription).trim()) {
          response.status(400).json({
            error: "Problem description is required and cannot be empty.",
          });
          return;
        }

        if (
          body?.phoneNumber &&
          !/^[+]*[0-9\-\(\) ]+$/.test(String(body.phoneNumber))
        ) {
          response.status(400).json({
            error: "Invalid phone number format.",
          });
          return;
        }

        const report = await createReport({
          studentId: String(body.studentId),
          fullName: String(body.fullName),
          phoneNumber:
            body?.phoneNumber != null ? String(body.phoneNumber) : undefined,
          campusId: body?.campusId != null ? String(body.campusId) : undefined,
          department:
            body?.department != null ? String(body.department) : undefined,
          problemDescription: String(body.problemDescription),
          fieldValues:
            typeof body?.fieldValues === "object"
              ? Object.fromEntries(
                  Object.entries(body.fieldValues).map(
                    ([k, v]: [string, any]) => [k, String(v)],
                  ),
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
        const status = request.query.status as string | undefined;
        const campusId = request.query.campusId as string | undefined;
        const search = request.query.search as string | undefined;
        const page = request.query.page ? Number(request.query.page) : 1;
        const pageSize = request.query.pageSize ? Number(request.query.pageSize) : 50;

        const filters: Record<string, any> = { status, campusId, search, page, pageSize };
        const result = await getReports(request.authenticatedUser!.id, filters);
        response.setHeader("Cache-Control", "private, no-store");
        response.json(result);
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/:reportId",
    requireReportsPermission("reports:read"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const rid = request.params.reportId as string;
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
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const rid = request.params.reportId as string;
        const status = request.body.status as string;
        const report = await updateReportStatus(rid, status, request.authenticatedUser!.id);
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
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const comment = await addComment(
          request.params.reportId as string,
          request.authenticatedUser!.id,
          request.body.text,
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
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const rid = request.params.reportId as string;
        const executiveId = paramValue(request.body.executiveId);
        const report = await assignExecutive(rid, executiveId, request.authenticatedUser!.id);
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
  // CUSTOMIZABLE REPORTING FIELDS (President, VP, Secretary)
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
        const field = await createReportField({
  name: (request.body as any).name,
  label: (request.body as any).label,
  description: (request.body as any).description,
  type: (request.body as any).type,
  isRequired: (request.body as any).isRequired,
  isActive: (request.body as any).isActive,
  options: (request.body as any).options,
});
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
    requireReportFieldsPermission,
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
    requireReportFieldsPermission,
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const fid = paramValue(request.params.fieldId);
        const field = await updateReportField(fid, request.body as Record<string, any>);
        response.json({ field });
      } catch (error) {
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
    requireReportFieldsPermission,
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

  // ==========================================
  // REPORT ANSWERS / SUBMISSION DATA
  // ==========================================

  // Router-level session middleware is intentionally not applied here
// so that public report submission at /api/reports works without authentication.
// Authentication is handled per-route via requireReportsPermission below.
  router.post(
    "/:reportId/answers",
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const body = request.body as Array<{ fieldId: string; value: string }>;
        const answers = body || [];
        const result = await saveReportAnswers(
          request.params.reportId as string,
          request.authenticatedUser!.id,
          answers,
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
          request.params.reportId as string,
          fieldIds,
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
    requireReportsPermission("reports:manage"),
    async (request: Request, response: Response, next: NextFunction) => {
      try {
        const attachments = await getReportAttachments(
          request.params.reportId as string,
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
          request.params.reportId as string,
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