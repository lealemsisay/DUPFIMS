import { Router, type NextFunction, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import {
  createCase,
  deleteCase,
  forwardCase,
  getCase,
  getCaseEvidence,
  listCases,
  listCaseOptions,
  listForwardedCases,
  listForwardRecipients,
  lookupInvestigators,
  lookupStudents,
  matchCaseStudent,
  updateCase,
  verifyCaseStudent,
} from "./case-service";
import { CaseModuleError } from "./case-errors";
import { getCaseActor, requireCasePermission } from "./case-access";
import {
  caseQuerySchema,
  caseExportQuerySchema,
  createCaseSchema,
  deleteCaseSchema,
  forwardCaseSchema,
  forwardedCaseExportQuerySchema,
  singleCaseExportQuerySchema,
  studentLookupSchema,
  studentVerifySchema,
  updateCaseSchema,
} from "./case-validation";
import {
  exportCases,
  exportForwardedCases,
  exportSingleCase,
} from "./case-export";

type Middleware = (request: Request, response: Response, next: NextFunction) => void;

function paramValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

function safeFileName(fileName: string) {
  return fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function createCaseRouter({
  requireSession,
  requirePasswordChanged,
  requireCustomFields,
  requireSameOrigin,
}: {
  requireSession: Middleware;
  requirePasswordChanged: Middleware;
  requireCustomFields: Middleware;
  requireSameOrigin: Middleware;
}) {
  const router = Router();
  router.use(requireSession, requirePasswordChanged, requireCustomFields);

  function run(
    handler: (request: Request, response: Response) => Promise<void> | void,
  ) {
    return async (request: Request, response: Response, next: NextFunction) => {
      try {
        await handler(request, response);
      } catch (error) {
        if (error instanceof ZodError) {
          response.status(400).json({
            error: error.issues[0]?.message ?? "Invalid case information.",
            code: "VALIDATION_FAILED",
            details: error.issues.map((issue) => ({
              field: issue.path.join("."),
              message: issue.message,
            })),
          });
          return;
        }
        if (error instanceof CaseModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === "P2002") {
            response.status(409).json({
              error: "A case with this Case ID already exists.",
              code: "DUPLICATE_CASE_NUMBER",
            });
            return;
          }
          if (error.code === "P2025") {
            response.status(404).json({ error: "Disciplinary case not found.", code: "CASE_NOT_FOUND" });
            return;
          }
        }
        next(error);
      }
    };
  }

  router.get(
    "/options",
    run(async (request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      response.json(await listCaseOptions(request.authenticatedUser!.id));
    }),
  );

  router.get(
    "/student-lookup",
    run(async (request, response) => {
      const { query } = studentLookupSchema.parse({ query: (request.query?.query as string | undefined)?.trim() ?? "" });
      response.json({ students: await lookupStudents(request.authenticatedUser!.id, query) });
    }),
  );

  router.get(
    "/student-verify",
    run(async (request, response) => {
      const { studentId } = studentVerifySchema.parse({
        studentId: (request.query?.studentId as string | undefined)?.trim() ?? "",
      });
      response.json({
        student: await verifyCaseStudent(request.authenticatedUser!.id, studentId),
      });
    }),
  );

  router.get(
    "/student-match",
    run(async (request, response) => {
      const { studentId } = studentVerifySchema.parse({
        studentId: (request.query?.studentId as string | undefined)?.trim() ?? "",
      });
      response.json(await matchCaseStudent(request.authenticatedUser!.id, studentId));
    }),
  );

  router.get(
    "/investigator-lookup",
    run(async (request, response) => {
      const { query } = studentLookupSchema.parse({ query: (request.query?.query as string | undefined)?.trim() ?? "" });
      response.json({ users: await lookupInvestigators(request.authenticatedUser!.id, query) });
    }),
  );

  router.get(
    "/",
    run(async (request, response) => {
      const query = caseQuerySchema.parse(request.query);
      response.json(await listCases(request.authenticatedUser!.id, query));
    }),
  );

  router.get(
    "/export",
    run(async (request, response) => {
      const query = caseExportQuerySchema.parse(request.query);
      const payload = await exportCases(request.authenticatedUser!.id, query);
      response.setHeader("Cache-Control", "private, no-store");
      response.json(payload);
    }),
  );

  router.get(
    "/forwarded",
    run(async (request, response) => {
      response.json({
        forwards: await listForwardedCases(request.authenticatedUser!.id),
      });
    }),
  );

  router.get(
    "/forwarded/export",
    run(async (request, response) => {
      const query = forwardedCaseExportQuerySchema.parse(request.query);
      const payload = await exportForwardedCases(request.authenticatedUser!.id, query);
      response.setHeader("Cache-Control", "private, no-store");
      response.json(payload);
    }),
  );

  router.get(
    "/forward-options",
    run(async (request, response) => {
      response.json({
        recipients: await listForwardRecipients(request.authenticatedUser!.id),
      });
    }),
  );

  router.get(
    "/:caseId/evidence/:evidenceId",
    run(async (request, response) => {
      const evidence = await getCaseEvidence(
        request.authenticatedUser!.id,
        paramValue(request.params.caseId),
        paramValue(request.params.evidenceId),
      );
      const previewable =
        evidence.mimeType.startsWith("image/") || evidence.mimeType === "application/pdf";
      const wantsPreview = request.query?.preview === "1" || request.query?.preview === "true";
      response.setHeader("Content-Type", evidence.mimeType);
      response.setHeader(
        "Content-Disposition",
        `${wantsPreview && previewable ? "inline" : "attachment"}; filename="${safeFileName(evidence.fileName)}"`,
      );
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cache-Control", "no-store");
      response.send(evidence.data);
    }),
  );

  router.get(
    "/:caseId/export",
    run(async (request, response) => {
      const query = singleCaseExportQuerySchema.parse(request.query);
      const payload = await exportSingleCase(
        request.authenticatedUser!.id,
        paramValue(request.params.caseId),
        query.format,
      );
      response.setHeader("Cache-Control", "private, no-store");
      response.json(payload);
    }),
  );

  router.get(
    "/:caseId",
    run(async (request, response) => {
      response.json(await getCase(request.authenticatedUser!.id, paramValue(request.params.caseId)));
    }),
  );

  router.post(
    "/",
    requireSameOrigin,
    run(async (request, response) => {
      // Enforce authorization before validating the payload so unauthorized
      // users cannot probe case fields.
      const actor = await getCaseActor(request.authenticatedUser!.id);
      requireCasePermission(actor, "case:manage");
      const input = createCaseSchema.parse(request.body);
      response.status(201).json({ case: await createCase(request.authenticatedUser!.id, input) });
    }),
  );

  router.patch(
    "/:caseId",
    requireSameOrigin,
    run(async (request, response) => {
      const input = updateCaseSchema.parse(request.body);
      response.json({
        case: await updateCase(
          request.authenticatedUser!.id,
          paramValue(request.params.caseId),
          input,
        ),
      });
    }),
  );

  router.post(
    "/:caseId/forward",
    requireSameOrigin,
    run(async (request, response) => {
      const input = forwardCaseSchema.parse(request.body);
      response.json({
        ...(await forwardCase(
          request.authenticatedUser!.id,
          paramValue(request.params.caseId),
          input,
        )),
      });
    }),
  );

  router.delete(
    "/:caseId",
    requireSameOrigin,
    run(async (request, response) => {
      const input = deleteCaseSchema.parse(request.body ?? {});
      response.json(
        await deleteCase(
          request.authenticatedUser!.id,
          paramValue(request.params.caseId),
          input.reason,
        ),
      );
    }),
  );

  return router;
}
