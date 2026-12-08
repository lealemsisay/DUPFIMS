import { Router, type NextFunction, type Request, type Response } from "express";
import { createPdf } from "../students/pdf";
import { createCsv, createWorkbook } from "../students/spreadsheet";
import { prisma } from "../prisma";
import { analyticsExportTable, getAnalytics } from "./analytics-service";

type AnalyticsMiddleware = {
  requireSession: (request: Request, response: Response, next: NextFunction) => void;
  requirePasswordChanged: (request: Request, response: Response, next: NextFunction) => void;
};

function parseDate(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Enter a valid ${label} date.`);
  }
  return date;
}

function parseFilters(request: Request) {
  const from = parseDate(request.query.from, "from");
  const to = parseDate(request.query.to, "to");
  if (from && to && from > to) {
    throw new Error("The start date must be before the end date.");
  }
  const campusId =
    typeof request.query.campusId === "string" && request.query.campusId.trim()
      ? request.query.campusId.trim()
      : undefined;
  return { from, to, campusId };
}

export function createAnalyticsRouter(middleware: AnalyticsMiddleware) {
  const router = Router();
  router.use(middleware.requireSession, middleware.requirePasswordChanged);

  function requireReportsRead(request: Request, response: Response, next: NextFunction) {
    const granted = request.authenticatedUser?.roles.some(({ permissions }) =>
      permissions.includes("reports:read") || permissions.includes("reports:manage"),
    );
    if (!granted) {
      response.status(403).json({ error: "You are not authorized to view reports." });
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
        if (error instanceof Error && error.message.startsWith("Enter a valid")) {
          response.status(400).json({ error: error.message });
          return;
        }
        if (
          error instanceof Error &&
          error.message === "The start date must be before the end date."
        ) {
          response.status(400).json({ error: error.message });
          return;
        }
        if (error instanceof Error && error.message.includes("not authorized")) {
          response.status(403).json({ error: error.message });
          return;
        }
        next(error);
      }
    };
  }

  router.get(
    "/",
    requireReportsRead,
    run(async (request, response) => {
      const analytics = await getAnalytics(
        request.authenticatedUser!.id,
        parseFilters(request),
      );
      response.setHeader("Cache-Control", "private, no-store");
      response.json(analytics);
    }),
  );

  router.get(
    "/export",
    requireReportsRead,
    run(async (request, response) => {
      const analytics = await getAnalytics(
        request.authenticatedUser!.id,
        parseFilters(request),
      );
      const format = request.query.format === "xlsx" || request.query.format === "pdf"
        ? request.query.format
        : "csv";
      const { headers, rows } = analyticsExportTable(analytics);
      const stamp = new Date().toISOString().slice(0, 10);
      await prisma.auditLog.create({
        data: {
          actorId: request.authenticatedUser!.id,
          action: "REPORTS_EXPORTED",
          entityType: "Analytics",
          detail: { format, rowCount: rows.length },
        },
      });
      if (format === "xlsx") {
        response.json({
          format,
          fileName: `reports-analytics-${stamp}.xlsx`,
          contentType:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          contentBase64: createWorkbook(headers, rows, "Analytics").toString("base64"),
        });
        return;
      }
      if (format === "pdf") {
        const pdf = await createPdf("DUPFIMS Reports and Analytics", headers, rows);
        response.json({
          format,
          fileName: `reports-analytics-${stamp}.pdf`,
          contentType: "application/pdf",
          contentBase64: pdf.toString("base64"),
        });
        return;
      }
      response.json({
        format: "csv",
        fileName: `reports-analytics-${stamp}.csv`,
        contentType: "text/csv; charset=utf-8",
        contentBase64: Buffer.from(createCsv(headers, rows), "utf8").toString("base64"),
      });
    }),
  );

  return router;
}
