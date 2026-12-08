import { Router, type NextFunction, type Request, type Response } from "express";
import { ZodError } from "zod";
import {
  createCustomField,
  deleteCustomField,
  getMyCustomFieldFile,
  getMyCustomFields,
  listCustomFields,
  saveCustomFieldAnswers,
  updateCustomField,
} from "./custom-field-service";
import { StudentModuleError } from "../students/student-errors";

type Middleware = (request: Request, response: Response, next: NextFunction) => void;

function paramValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export function createCustomFieldRouter({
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

  function requireManager(request: Request, response: Response, next: NextFunction) {
    const authorized = request.authenticatedUser?.roles.some(({ permissions }) =>
      permissions.includes("customfields:manage"),
    );
    if (!authorized) {
      response.status(403).json({ error: "You are not authorized to manage registration fields." });
      return;
    }
    next();
  }

  function run(
    handler: (request: Request, response: Response) => Promise<void> | void,
  ) {
    return async (request: Request, response: Response, next: NextFunction) => {
      try {
        await handler(request, response);
      } catch (error) {
        if (error instanceof ZodError) {
          response.status(400).json({
            error: error.issues[0]?.message ?? "Invalid registration field.",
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
    };
  }

  router.get(
    "/",
    requireManager,
    run(async (_request, response) => {
      response.json({ fields: await listCustomFields() });
    }),
  );

  router.post(
    "/",
    requireSameOrigin,
    requireManager,
    run(async (request, response) => {
      response.status(201).json({ field: await createCustomField(request.authenticatedUser!.id, request.body) });
    }),
  );

  router.patch(
    "/:fieldId",
    requireSameOrigin,
    requireManager,
    run(async (request, response) => {
      response.json({
        field: await updateCustomField(
          request.authenticatedUser!.id,
          paramValue(request.params.fieldId),
          request.body,
        ),
      });
    }),
  );

  router.delete(
    "/:fieldId",
    requireSameOrigin,
    requireManager,
    run(async (request, response) => {
      response.json({
        ...(await deleteCustomField(
          request.authenticatedUser!.id,
          paramValue(request.params.fieldId),
        )),
      });
    }),
  );

  router.get(
    "/me",
    run(async (request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      response.json({ fields: await getMyCustomFields(request.authenticatedUser!.id) });
    }),
  );

  router.get(
    "/me/answers/:fieldId/file",
    run(async (request, response) => {
      const file = await getMyCustomFieldFile(
        request.authenticatedUser!.id,
        paramValue(request.params.fieldId),
      );
      response.setHeader("Content-Type", file.mimeType);
      response.setHeader(
        "Content-Disposition",
        `attachment; filename="${file.fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
      );
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Cache-Control", "private, no-store");
      response.send(file.data);
    }),
  );

  router.put(
    "/me/answers",
    requireSameOrigin,
    run(async (request, response) => {
      response.json({
        ...(await saveCustomFieldAnswers(request.authenticatedUser!.id, request.body)),
        redirectTo: "/dashboard",
      });
    }),
  );

  return router;
}
