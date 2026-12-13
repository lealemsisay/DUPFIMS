import { Router, type NextFunction, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { InformationModuleError } from "./information-errors";
import {
  createSubmission,
  forwardSubmission,
  getOptions,
  getSubmission,
  listSubmissions,
  reviewSubmission,
  universityApproveSubmission,
  updateSubmission,
} from "./information-service";
import {
  createInformationSchema,
  forwardInformationSchema,
  informationQuerySchema,
  reviewInformationSchema,
  universityApproveInformationSchema,
  updateInformationSchema,
} from "./information-validation";

type Middleware = (request: Request, response: Response, next: NextFunction) => void;

function paramValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export function createInformationRouter({
  requireSession,
  requirePasswordChanged,
  requireSameOrigin,
}: {
  requireSession: Middleware;
  requirePasswordChanged: Middleware;
  requireSameOrigin: Middleware;
}) {
  const router = Router();
  router.use(requireSession, requirePasswordChanged);

  function run(handler: (request: Request, response: Response) => Promise<void> | void) {
    return async (request: Request, response: Response, next: NextFunction) => {
      try {
        await handler(request, response);
      } catch (error) {
        if (error instanceof ZodError) {
          response.status(400).json({
            error: error.issues[0]?.message ?? "Invalid information.",
            code: "VALIDATION_FAILED",
            details: error.issues.map((issue) => ({
              field: issue.path.join("."),
              message: issue.message,
            })),
          });
          return;
        }
        if (error instanceof InformationModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2025"
        ) {
          response.status(404).json({
            error: "Information submission not found.",
            code: "INFORMATION_NOT_FOUND",
          });
          return;
        }
        next(error);
      }
    };
  }

  router.get(
    "/options",
    run(async (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      response.json(await getOptions(request.authenticatedUser!.id));
    }),
  );

  router.get(
    "/",
    run(async (request, response) => {
      const query = informationQuerySchema.parse(request.query);
      response.setHeader("Cache-Control", "no-store");
      response.json(await listSubmissions(request.authenticatedUser!.id, query));
    }),
  );

  router.get(
    "/:submissionId",
    run(async (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      response.json(
        await getSubmission(request.authenticatedUser!.id, paramValue(request.params.submissionId)),
      );
    }),
  );

  router.post(
    "/",
    requireSameOrigin,
    run(async (request, response) => {
      const input = createInformationSchema.parse(request.body);
      response.status(201).json(await createSubmission(request.authenticatedUser!.id, input));
    }),
  );

  router.patch(
    "/:submissionId",
    requireSameOrigin,
    run(async (request, response) => {
      const input = updateInformationSchema.parse(request.body);
      response.json(
        await updateSubmission(
          request.authenticatedUser!.id,
          paramValue(request.params.submissionId),
          input,
        ),
      );
    }),
  );

  router.post(
    "/:submissionId/review",
    requireSameOrigin,
    run(async (request, response) => {
      const input = reviewInformationSchema.parse(request.body);
      response.json(
        await reviewSubmission(
          request.authenticatedUser!.id,
          paramValue(request.params.submissionId),
          input,
        ),
      );
    }),
  );

  router.post(
    "/:submissionId/forward",
    requireSameOrigin,
    run(async (request, response) => {
      const input = forwardInformationSchema.parse(request.body ?? {});
      response.json(
        await forwardSubmission(
          request.authenticatedUser!.id,
          paramValue(request.params.submissionId),
          input,
        ),
      );
    }),
  );

  router.post(
    "/:submissionId/university-approve",
    requireSameOrigin,
    run(async (request, response) => {
      const input = universityApproveInformationSchema.parse(request.body ?? {});
      response.json(
        await universityApproveSubmission(
          request.authenticatedUser!.id,
          paramValue(request.params.submissionId),
          input,
        ),
      );
    }),
  );

  return router;
}