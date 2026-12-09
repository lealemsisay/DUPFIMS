import { prisma } from "../prisma";
import { getStudentActor } from "../students/student-access";

export type AnalyticsFilters = {
  from?: Date;
  to?: Date;
  campusId?: string;
};

function monthKey(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function monthSeries(dates: Date[], from: Date, to: Date) {
  const counts = new Map<string, number>();
  for (const date of dates) {
    const key = monthKey(date);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const series: Array<{ month: string; count: number }> = [];
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  const end = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), 1));
  while (cursor <= end) {
    const key = monthKey(cursor);
    series.push({ month: key, count: counts.get(key) ?? 0 });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return series;
}

function statusCounts<T extends string>(
  rows: Array<{ status: T; _count: { _all: number } }>,
) {
  return rows.map((row) => ({ status: row.status, count: row._count._all }));
}

export async function getAnalytics(userId: string, filters: AnalyticsFilters) {
  const actor = await getStudentActor(userId);
  if (
    !actor.permissions.has("reports:read") &&
    !actor.permissions.has("reports:manage")
  ) {
    throw new Error("You are not authorized to view reports.");
  }

  const now = new Date();
  const to = filters.to ?? now;
  const from =
    filters.from ??
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29));

  const accessibleCampuses = await prisma.campus.findMany({
    where: {
      isActive: true,
      ...(actor.campusIds === null ? {} : { id: { in: actor.campusIds } }),
    },
    select: { id: true, name: true, code: true },
    orderBy: { name: "asc" },
  });
  const accessibleIds = accessibleCampuses.map(({ id }) => id);
  const selectedCampus =
    filters.campusId && accessibleIds.includes(filters.campusId)
      ? accessibleCampuses.find(({ id }) => id === filters.campusId) ?? null
      : null;
  const campusIds = selectedCampus ? [selectedCampus.id] : accessibleIds;
  const campusFilter =
    actor.campusIds === null && !selectedCampus ? undefined : { in: campusIds };
  const canRead = (key: string) => actor.permissions.has(key);

  const canReadStudents = canRead("student:read");
  const canReadCases = canRead("case:read");
  const canReadInformation = canRead("information:read");
  const canReadUsers = canRead("users:read");
  const canReadMessages = canRead("messages:read");
  const canReadAudit = canRead("audit:read");

  const inRange = { gte: from, lte: to };

  const [
    studentTotal,
    studentNew,
    studentByCampus,
    caseTotal,
    caseNew,
    caseByStatus,
    caseByCampus,
    caseDates,
    reportTotal,
    reportNew,
    reportByStatus,
    reportDates,
    informationTotal,
    informationPending,
    conversationTotal,
    chatMessageTotal,
    pendingApprovals,
    userTotal,
    userActive,
    userSuspended,
    userByRole,
    campusReportCounts,
    recentCases,
    recentReports,
    recentAudit,
  ] = await Promise.all([
    canReadStudents
      ? prisma.student.count({ where: { campusId: campusFilter } })
      : Promise.resolve(null),
    canReadStudents
      ? prisma.student.count({ where: { campusId: campusFilter, createdAt: inRange } })
      : Promise.resolve(null),
    canReadStudents
      ? prisma.student.groupBy({
          by: ["campusId"],
          where: { campusId: campusFilter },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    canReadCases
      ? prisma.disciplinaryCase.count({ where: { campusId: campusFilter } })
      : Promise.resolve(null),
    canReadCases
      ? prisma.disciplinaryCase.count({
          where: { campusId: campusFilter, createdAt: inRange },
        })
      : Promise.resolve(null),
    canReadCases
      ? prisma.disciplinaryCase.groupBy({
          by: ["status"],
          where: { campusId: campusFilter },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    canReadCases
      ? prisma.disciplinaryCase.groupBy({
          by: ["campusId"],
          where: { campusId: campusFilter },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    canReadCases
      ? prisma.disciplinaryCase.findMany({
          where: { campusId: campusFilter, createdAt: inRange },
          select: { createdAt: true },
        })
      : Promise.resolve([]),
    prisma.publicReport.count({ where: { campusId: campusFilter } }),
    prisma.publicReport.count({ where: { campusId: campusFilter, createdAt: inRange } }),
    prisma.publicReport.groupBy({
      by: ["status"],
      where: { campusId: campusFilter },
      _count: { _all: true },
    }),
    prisma.publicReport.findMany({
      where: { campusId: campusFilter, createdAt: inRange },
      select: { createdAt: true },
    }),
    canReadInformation
      ? prisma.informationSubmission.count({ where: { campusId: campusFilter } })
      : Promise.resolve(null),
    canReadInformation
      ? prisma.informationSubmission.count({
          where: { campusId: campusFilter, status: "PENDING" },
        })
      : Promise.resolve(null),
    canReadMessages
      ? prisma.conversation.count({
          where: { participants: { some: { userId } } },
        })
      : Promise.resolve(null),
    canReadMessages
      ? prisma.chatMessage.count({
          where: { conversation: { participants: { some: { userId } } } },
        })
      : Promise.resolve(null),
    canReadMessages ? prisma.chatMessage.count({ where: { status: "PENDING" } }) : Promise.resolve(null),
    canReadUsers ? prisma.user.count() : Promise.resolve(null),
    canReadUsers ? prisma.user.count({ where: { status: "ACTIVE" } }) : Promise.resolve(null),
    canReadUsers ? prisma.user.count({ where: { status: "SUSPENDED" } }) : Promise.resolve(null),
    canReadUsers
      ? prisma.userRole.groupBy({
          by: ["roleId"],
          _count: { _all: true },
        })
      : Promise.resolve([]),
    prisma.publicReport.groupBy({
      by: ["campusId"],
      where: { campusId: campusFilter },
      _count: { _all: true },
    }),
    canReadCases
      ? prisma.disciplinaryCase.findMany({
          where: { campusId: campusFilter },
          select: {
            id: true,
            caseNumber: true,
            status: true,
            caseType: true,
            incidentDate: true,
            createdAt: true,
            studentName: true,
            studentNumber: true,
            campus: { select: { name: true } },
            student: { select: { fullName: true, studentId: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 8,
        })
      : Promise.resolve([]),
    prisma.publicReport.findMany({
      where: { campusId: campusFilter },
      select: {
        id: true,
        referenceNumber: true,
        fullName: true,
        studentId: true,
        status: true,
        createdAt: true,
        campusId: true,
      },
      orderBy: { createdAt: "desc" },
      take: 8,
    }),
    canReadAudit
      ? prisma.auditLog.findMany({
          where: { createdAt: inRange },
          select: {
            id: true,
            action: true,
            entityType: true,
            createdAt: true,
            actor: { select: { fullName: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 10,
        })
      : Promise.resolve([]),
  ]);

  const roleNames = canReadUsers
    ? new Map(
        (
          await prisma.role.findMany({
            where: { id: { in: userByRole.map(({ roleId }) => roleId) } },
            select: { id: true, name: true },
          })
        ).map((role) => [role.id, role.name]),
      )
    : new Map<string, string>();

  const studentCounts = new Map(
    studentByCampus.map((row) => [row.campusId, row._count._all]),
  );
  const caseCounts = new Map(caseByCampus.map((row) => [row.campusId, row._count._all]));
  const reportCounts = new Map(
    campusReportCounts.map((row) => [row.campusId ?? "", row._count._all]),
  );

  const casesByStatus = statusCounts(caseByStatus);
  const reportsByStatus = statusCounts(reportByStatus);
  const openCaseStatuses = new Set([
    "OPEN",
    "REGISTERED",
    "UNDER_REVIEW",
    "INVESTIGATION_IN_PROGRESS",
    "PENDING_ACTION",
    "REFERRED",
    "REOPENED",
  ]);
  const openCases = casesByStatus
    .filter((row) => openCaseStatuses.has(row.status))
    .reduce((total, row) => total + row.count, 0);
  const resolvedCases = casesByStatus
    .filter((row) => row.status === "RESOLVED")
    .reduce((total, row) => total + row.count, 0);

  return {
    generatedAt: now.toISOString(),
    range: { from: from.toISOString(), to: to.toISOString() },
    campus: selectedCampus,
    campuses: accessibleCampuses,
    permissions: {
      students: canReadStudents,
      cases: canReadCases,
      publicReports: true,
      information: canReadInformation,
      users: canReadUsers,
      messages: canReadMessages,
      audit: canReadAudit,
    },
    cards: {
      students:
        studentTotal === null
          ? null
          : { total: studentTotal, newInRange: studentNew ?? 0 },
      cases:
        caseTotal === null
          ? null
          : {
              total: caseTotal,
              newInRange: caseNew ?? 0,
              open: openCases,
              resolved: resolvedCases,
            },
      publicReports: {
        total: reportTotal,
        newInRange: reportNew,
        byStatus: reportsByStatus,
      },
      information:
        informationTotal === null
          ? null
          : { total: informationTotal, pending: informationPending ?? 0 },
      users:
        userTotal === null
          ? null
          : {
              total: userTotal,
              active: userActive ?? 0,
              suspended: userSuspended ?? 0,
              byRole: userByRole
                .map((row) => ({
                  role: roleNames.get(row.roleId) ?? "Unknown",
                  count: row._count._all,
                }))
                .sort((a, b) => b.count - a.count),
            },
      messages:
        conversationTotal === null
          ? null
          : {
              conversations: conversationTotal,
              messages: chatMessageTotal ?? 0,
              pendingApprovals: pendingApprovals ?? 0,
            },
    },
    caseStatusBreakdown: casesByStatus,
    reportStatusBreakdown: reportsByStatus,
    monthlyCases: canReadCases ? monthSeries(caseDates.map(({ createdAt }) => createdAt), from, to) : [],
    monthlyReports: monthSeries(reportDates.map(({ createdAt }) => createdAt), from, to),
    campusBreakdown: accessibleCampuses.map((campus) => ({
      ...campus,
      students: canReadStudents ? studentCounts.get(campus.id) ?? 0 : null,
      cases: canReadCases ? caseCounts.get(campus.id) ?? 0 : null,
      reports: reportCounts.get(campus.id) ?? 0,
    })),
    recentCases: recentCases.map((record) => ({
      id: record.id,
      caseNumber: record.caseNumber,
      status: record.status,
      caseType: record.caseType,
      studentName: record.student?.fullName ?? record.studentName ?? "Unknown student",
      studentId: record.student?.studentId ?? record.studentNumber ?? "",
      campus: record.campus.name,
      incidentDate: record.incidentDate.toISOString(),
      createdAt: record.createdAt.toISOString(),
    })),
    recentReports: recentReports.map((report) => ({
      id: report.id,
      referenceNumber: report.referenceNumber,
      fullName: report.fullName,
      studentId: report.studentId,
      status: report.status,
      campusId: report.campusId,
      createdAt: report.createdAt.toISOString(),
    })),
    recentAudit: recentAudit.map((entry) => ({
      id: entry.id,
      action: entry.action,
      entityType: entry.entityType,
      actor: entry.actor?.fullName ?? "System",
      createdAt: entry.createdAt.toISOString(),
    })),
  };
}

export function analyticsExportTable(
  analytics: Awaited<ReturnType<typeof getAnalytics>>,
) {
  const headers = ["Section", "Item", "Value", "Detail"];
  const rows: Array<Array<string | number | null>> = [];
  const add = (
    section: string,
    item: string,
    value: string | number | null,
    detail = "",
  ) => rows.push([section, item, value, detail]);
  add(
    "Report",
    "Range",
    `${analytics.range.from.slice(0, 10)} to ${analytics.range.to.slice(0, 10)}`,
  );
  add("Report", "Campus", analytics.campus?.name ?? "All accessible campuses");
  if (analytics.cards.students) {
    add("Students", "Total students", analytics.cards.students.total);
    add("Students", "Registered in range", analytics.cards.students.newInRange);
  }
  if (analytics.cards.cases) {
    add("Discipline", "Total cases", analytics.cards.cases.total);
    add("Discipline", "Open cases", analytics.cards.cases.open);
    add("Discipline", "Resolved cases", analytics.cards.cases.resolved);
    add("Discipline", "Registered in range", analytics.cards.cases.newInRange);
  }
  add("Public reports", "Total reports", analytics.cards.publicReports.total);
  add("Public reports", "Reports in range", analytics.cards.publicReports.newInRange);
  if (analytics.cards.information) {
    add("Information", "Total submissions", analytics.cards.information.total);
    add("Information", "Pending submissions", analytics.cards.information.pending);
  }
  if (analytics.cards.users) {
    add("Users", "Total users", analytics.cards.users.total);
    add("Users", "Active users", analytics.cards.users.active);
    add("Users", "Suspended users", analytics.cards.users.suspended);
  }
  if (analytics.cards.messages) {
    add("Communication", "Conversations", analytics.cards.messages.conversations);
    add("Communication", "Chat messages", analytics.cards.messages.messages);
    add("Communication", "Awaiting approval", analytics.cards.messages.pendingApprovals);
  }
  for (const campus of analytics.campusBreakdown) {
    add(
      "Campus",
      campus.name,
      `Students: ${campus.students ?? "restricted"} | Cases: ${campus.cases ?? "restricted"} | Reports: ${campus.reports}`,
      campus.code,
    );
  }
  for (const row of analytics.caseStatusBreakdown) {
    add("Case status", row.status, row.count);
  }
  for (const row of analytics.reportStatusBreakdown) {
    add("Report status", row.status, row.count);
  }
  for (const record of analytics.recentCases) {
    add(
      "Recent case",
      record.caseNumber,
      record.status,
      `${record.studentName} (${record.studentId}) · ${record.campus} · ${record.createdAt.slice(0, 10)}`,
    );
  }
  return { headers, rows };
}
