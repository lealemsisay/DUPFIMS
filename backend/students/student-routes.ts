import { Router, type NextFunction, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { prisma } from "../prisma";
import { campusScopeFilter, getStudentActor } from "./student-access";
import {
  createStudent,
  exportHeaders,
  exportStudents,
  getPeaceForumMemberPhoto,
  getStudent,
  importStudents,
  listPeaceForumMembers,
  listStudents,
  updateStudent,
  validateImport,
} from "./student-service";
import { StudentModuleError } from "./student-errors";
import {
  createStudentSchema,
  importAccountsSchema,
  studentQuerySchema,
  updateStudentSchema,
} from "./student-validation";
import { createCsv, createWorkbook } from "./spreadsheet";

type Middleware = (request: Request, response: Response, next: NextFunction) => void;

function paramValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

export function createStudentRouter({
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
            error: error.issues[0]?.message ?? "Invalid student information.",
            code: "VALIDATION_FAILED",
            details: error.issues.map((issue) => ({
              field: issue.path.join("."),
              message: issue.message,
            })),
          });
          return;
        }
        if (error instanceof StudentModuleError) {
          response.status(error.status).json({ error: error.message, code: error.code });
          return;
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          response.status(409).json({
            error: "A student or account with this ID already exists.",
            code: "DUPLICATE_STUDENT_ID",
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
      const actor = await getStudentActor(request.authenticatedUser!.id);
      const campuses = await prisma.campus.findMany({
        where:
          actor.campusIds === null
            ? { isActive: true }
            : { id: { in: actor.campusIds }, isActive: true },
        select: { id: true, name: true, code: true },
        orderBy: { name: "asc" },
        
      });
      const [departments, programs, batches, academicYears] = await Promise.all([
        prisma.student.findMany({
          where: campusScopeFilter(actor),
          select: { department: true },
          distinct: ["department"],
          orderBy: { department: "asc" },
          take: 200,
        }),
        prisma.student.findMany({
          where: campusScopeFilter(actor),
          select: { program: true },
          distinct: ["program"],
          orderBy: { program: "asc" },
          take: 200,
        }),
        prisma.student.findMany({
          where: campusScopeFilter(actor),
          select: { batch: true },
          distinct: ["batch"],
          orderBy: { batch: "asc" },
          take: 200,
        }),
        prisma.student.findMany({
          where: campusScopeFilter(actor),
          select: { academicYear: true },
          distinct: ["academicYear"],
          orderBy: { academicYear: "asc" },
          take: 200,
        }),
      ]);
      const values = (rows: Array<Record<string, string | null>>) =>
        rows
          .map((row) => Object.values(row)[0])
          .filter((value): value is string => typeof value === "string" && value.length > 0);
      response.json({
        campuses,
        departments: values(departments),
        programs: values(programs),
        batches: values(batches),
        academicYears: values(academicYears),
      });
    }),
  );

  router.get(
    "/members/:memberId/photo",
    run(async (request, response) => {
      const photo = await getPeaceForumMemberPhoto(
        request.authenticatedUser!.id,
        paramValue(request.params.memberId),
      );
      response.setHeader("Content-Type", photo.profilePhotoMimeType!);
      response.setHeader("Cache-Control", "private, no-store");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader(
        "Last-Modified",
        (photo.profilePhotoUpdatedAt ?? new Date()).toUTCString(),
      );
      response.send(photo.profilePhoto);
    }),
  );

  router.get(
    "/members",
    run(async (request, response) => {
      response.setHeader("Cache-Control", "private, no-store");
      response.json(
        await listPeaceForumMembers(request.authenticatedUser!.id, {
          search: typeof request.query.search === "string" ? request.query.search : undefined,
          campusId: typeof request.query.campusId === "string" ? request.query.campusId : undefined,
        }),
      );
    }),
  );

  router.get(
    "/",
    run(async (request, response) => {
      const query = studentQuerySchema.parse(request.query);
      response.json(await listStudents(request.authenticatedUser!.id, query));
    }),
  );

  router.get(
    "/export",
    run(async (request, response) => {
      const query = studentQuerySchema.parse(request.query);
      const rows = await exportStudents(request.authenticatedUser!.id, query);
      const format = query.format ?? "csv";
      const stamp = new Date().toISOString().slice(0, 10);
      await prisma.auditLog.create({
        data: {
          actorId: request.authenticatedUser!.id,
          action: "STUDENTS_EXPORTED",
          entityType: "Student",
          detail: { format, rowCount: rows.length },
        },
      });
      if (format === "xlsx") {
        response.json({
          format,
          fileName: `students-${stamp}.xlsx`,
          contentType:
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          contentBase64: createWorkbook(exportHeaders, rows).toString("base64"),
        });
        return;
      }
      response.json({
        format,
        fileName: `students-${stamp}.csv`,
        contentType: "text/csv; charset=utf-8",
        contentBase64: Buffer.from(createCsv(exportHeaders, rows), "utf8").toString("base64"),
      });
    }),
  );

  router.post(
    "/import/validate",
    requireSameOrigin,
    run(async (request, response) => {
      const input = importAccountsSchema.parse(request.body);
      response.json(await validateImport(request.authenticatedUser!.id, input));
    }),
  );

  router.post(
    "/import",
    requireSameOrigin,
    run(async (request, response) => {
      const input = importAccountsSchema.parse(request.body);
      response.status(201).json(await importStudents(request.authenticatedUser!.id, input));
    }),
  );

  router.get(
    "/:studentId",
    run(async (request, response) => {
      response.json(await getStudent(request.authenticatedUser!.id, paramValue(request.params.studentId)));
    }),
  );

  router.post(
    "/",
    requireSameOrigin,
    run(async (request, response) => {
      const input = createStudentSchema.parse(request.body);
      response.status(201).json({ student: await createStudent(request.authenticatedUser!.id, input) });
    }),
  );

  router.put(
    "/:studentId",
    requireSameOrigin,
    run(async (request, response) => {
      const input = updateStudentSchema.parse(request.body);
      response.json({
        student: await updateStudent(
          request.authenticatedUser!.id,
          paramValue(request.params.studentId),
          input,
        ),
      });
    }),
  );

  return router;
}
