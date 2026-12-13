import PDFDocument from "pdfkit";
import { DisciplinaryCaseStatus, type Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { createCsv, createWorkbook } from "../students/spreadsheet";
import {
  caseReadCampusFilter,
  getCaseActor,
  requireCasePermission,
  type CaseActor,
} from "./case-access";
import { CaseModuleError } from "./case-errors";
import type { CaseExportFormat, CaseExportQuery } from "./case-validation";

const activeStatuses: DisciplinaryCaseStatus[] = [
  DisciplinaryCaseStatus.REGISTERED,
  DisciplinaryCaseStatus.UNDER_REVIEW,
  DisciplinaryCaseStatus.INVESTIGATION_IN_PROGRESS,
  DisciplinaryCaseStatus.PENDING_ACTION,
  DisciplinaryCaseStatus.REFERRED,
  DisciplinaryCaseStatus.REOPENED,
];

const statusLabels: Record<string, string> = {
  REGISTERED: "Registered",
  UNDER_REVIEW: "Under Review",
  INVESTIGATION_IN_PROGRESS: "Investigation in Progress",
  PENDING_ACTION: "Pending Action",
  REFERRED: "Referred",
  RESOLVED: "Resolved",
  REOPENED: "Reopened",
  ARCHIVED: "Archived",
};

const exportCaseInclude = {
  student: {
    select: {
      id: true,
      studentId: true,
      fullName: true,
      phoneNumber: true,
      department: true,
      sex: true,
      block: true,
      dormitory: true,
      room: true,
    },
  },
  campus: { select: { id: true, name: true, code: true } },
  createdBy: { select: { id: true, fullName: true } },
  updatedBy: { select: { id: true, fullName: true } },
  evidence: {
    select: {
      id: true,
      fileName: true,
      mimeType: true,
      size: true,
      createdAt: true,
      uploadedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: "desc" as const },
  },
  investigators: {
    include: {
      user: { select: { id: true, fullName: true, username: true } },
      assignedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { assignedAt: "desc" as const },
  },
  resolvers: {
    include: {
      user: { select: { id: true, fullName: true, username: true } },
      assignedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { assignedAt: "asc" as const },
  },
  history: {
    include: { actor: { select: { id: true, fullName: true } } },
    orderBy: { createdAt: "desc" as const },
  },
  forwards: {
    select: {
      id: true,
      note: true,
      readAt: true,
      createdAt: true,
      recipient: { select: { id: true, fullName: true, username: true } },
      forwardedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: "desc" as const },
  },
} satisfies Prisma.DisciplinaryCaseInclude;

type ExportCaseRecord = Prisma.DisciplinaryCaseGetPayload<{
  include: typeof exportCaseInclude;
}>;

export type ExportPayload = {
  format: CaseExportFormat;
  fileName: string;
  contentType: string;
  contentBase64: string;
  count: number;
};

type SerializedExportCase = ReturnType<typeof serializeExportCase>;

function optional(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function prettyStatus(status: string) {
  return statusLabels[status] ?? status.replaceAll("_", " ");
}

function formatDate(iso: string | Date | null | undefined) {
  if (!iso) return "—";
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toISOString().slice(0, 10);
}

function formatDateTime(iso: string | Date | null | undefined) {
  if (!iso) return "—";
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function safeFileSegment(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "cases";
}

function sanitizeSpreadsheetCell(value: string | number | null | undefined): string | number | null {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return value;
  const text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function serializeExportCase(record: ExportCaseRecord) {
  const student = record.student
    ? {
        id: record.student.id,
        studentId: record.student.studentId,
        fullName: record.student.fullName,
        phoneNumber: record.student.phoneNumber ?? record.studentPhone,
        department: record.student.department,
        sex: record.student.sex ?? record.studentSex,
        block: record.student.block ?? record.studentBlock,
        dormitory: record.student.dormitory ?? record.studentDormitory,
        room: record.student.room,
        linked: true,
      }
    : {
        id: null as string | null,
        studentId: record.studentNumber ?? "",
        fullName: record.studentName ?? "Unknown student",
        phoneNumber: record.studentPhone,
        department: null as string | null,
        sex: record.studentSex,
        block: record.studentBlock,
        dormitory: record.studentDormitory,
        room: null as string | null,
        linked: false,
      };

  return {
    id: record.id,
    caseNumber: record.caseNumber,
    status: record.status,
    statusLabel: prettyStatus(record.status),
    caseType: record.caseType,
    description: record.summary,
    notes: record.notes,
    location: record.location,
    incidentDate: record.incidentDate.toISOString(),
    reportedBy: record.reportedBy,
    reportedByPhone: record.reportedByPhone,
    findings: record.findings,
    decision: record.decision,
    reopenReason: record.reopenReason,
    assignedAt: record.assignedAt?.toISOString() ?? null,
    resolvedAt: record.resolvedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    campus: record.campus,
    student,
    createdBy: record.createdBy,
    updatedBy: record.updatedBy,
    resolvers: record.resolvers.map((item) => ({
      userId: item.userId,
      fullName: item.user.fullName,
      username: item.user.username,
      assignedAt: item.assignedAt.toISOString(),
      assignedBy: item.assignedBy?.fullName ?? null,
    })),
    investigators: record.investigators.map((item) => ({
      userId: item.userId,
      fullName: item.user.fullName,
      username: item.user.username,
      assignedAt: item.assignedAt.toISOString(),
      assignedBy: item.assignedBy?.fullName ?? null,
    })),
    evidence: record.evidence.map((item) => ({
      id: item.id,
      fileName: item.fileName,
      mimeType: item.mimeType,
      size: item.size,
      createdAt: item.createdAt.toISOString(),
      uploadedBy: item.uploadedBy?.fullName ?? null,
    })),
    forwards: record.forwards.map((item) => ({
      id: item.id,
      recipientName: item.recipient.fullName,
      recipientUsername: item.recipient.username,
      forwardedBy: item.forwardedBy.fullName,
      note: item.note,
      readAt: item.readAt?.toISOString() ?? null,
      createdAt: item.createdAt.toISOString(),
    })),
    history: record.history.map((item) => ({
      id: item.id,
      action: item.action,
      actor: item.actor?.fullName ?? "System",
      createdAt: item.createdAt.toISOString(),
      detail: item.detail,
    })),
  };
}

function buildCaseTable(cases: SerializedExportCase[]) {
  const headers = [
    "Case ID",
    "Status",
    "Case Type",
    "Incident Date",
    "Campus",
    "Location",
    "Student Name",
    "Student ID",
    "Sex",
    "Student Phone",
    "Department",
    "Block",
    "Dorm / Room",
    "Case Resolvers",
    "Assigned Investigators",
    "Description",
    "Notes",
    "Findings",
    "Decision",
    "Reopen Reason",
    "Evidence Files",
    "Registered By",
    "Created At",
    "Resolved At",
  ];

  const rows = cases.map((item) => {
    const dormRoom = [item.student.dormitory, item.student.room].filter(Boolean).join(" / ");
    const resolvers = item.resolvers.length
      ? item.resolvers.map((r) => r.fullName).join("; ")
      : item.reportedBy;
    const investigators = item.investigators.map((i) => i.fullName).join("; ");
    const evidenceNames = item.evidence.map((e) => e.fileName).join("; ");

    return [
      item.caseNumber,
      item.statusLabel,
      item.caseType,
      formatDate(item.incidentDate),
      item.campus ? `${item.campus.name} (${item.campus.code})` : "—",
      item.location,
      item.student.fullName,
      item.student.studentId,
      item.student.sex ?? "",
      item.student.phoneNumber ?? "",
      item.student.department ?? "",
      item.student.block ?? "",
      dormRoom,
      resolvers,
      investigators,
      item.description,
      item.notes ?? "",
      item.findings ?? "",
      item.decision ?? "",
      item.reopenReason ?? "",
      evidenceNames,
      item.createdBy?.fullName ?? "",
      formatDateTime(item.createdAt),
      item.resolvedAt ? formatDateTime(item.resolvedAt) : "",
    ].map(sanitizeSpreadsheetCell);
  });

  return { headers, rows };
}

// ───────────────────── Pure-Node ZIP + Word (.docx) builder ─────────────────────

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function createZip(files: Array<{ name: string; data: Buffer }>) {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const checksum = crc32(file.data);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    locals.push(local, file.data);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + file.data.length;
  }

  const centralSize = centrals.reduce((total, entry) => total + entry.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, ...centrals, end]);
}

function wParagraph(text: string, options?: { bold?: boolean; sizeHalfPt?: number; color?: string; spaceAfter?: number; spaceBefore?: number }) {
  const rPrParts: string[] = [];
  if (options?.bold) rPrParts.push("<w:b/>");
  if (options?.sizeHalfPt) rPrParts.push(`<w:sz w:val="${options.sizeHalfPt}"/><w:szCs w:val="${options.sizeHalfPt}"/>`);
  if (options?.color) rPrParts.push(`<w:color w:val="${options.color}"/>`);
  const rPr = rPrParts.length ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";

  const pPrParts: string[] = [];
  if (options?.spaceBefore !== undefined || options?.spaceAfter !== undefined) {
    pPrParts.push(
      `<w:spacing${options.spaceBefore !== undefined ? ` w:before="${options.spaceBefore}"` : ""}${options.spaceAfter !== undefined ? ` w:after="${options.spaceAfter}"` : ""}/>`,
    );
  }
  const pPr = pPrParts.length ? `<w:pPr>${pPrParts.join("")}</w:pPr>` : "";

  const lines = text.split(/\r?\n/);
  const runs = lines
    .map((line, index) =>
      `${index > 0 ? "<w:r><w:br/></w:r>" : ""}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`,
    )
    .join("");
  return `<w:p>${pPr}${runs}</w:p>`;
}

function wKeyValueTable(rows: Array<[string, string]>) {
  const rowXml = rows
    .map(([label, value]) => {
      return (
        "<w:tr>" +
        `<w:tc><w:tcPr><w:tcW w:w="2800" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F3F8F5"/></w:tcPr>` +
        `${wParagraph(label, { bold: true, sizeHalfPt: 20, color: "263D35", spaceBefore: 40, spaceAfter: 40 })}</w:tc>` +
        `<w:tc><w:tcPr><w:tcW w:w="6500" w:type="dxa"/></w:tcPr>` +
        `${wParagraph(value || "—", { sizeHalfPt: 20, color: "1E2924", spaceBefore: 40, spaceAfter: 40 })}</w:tc>` +
        "</w:tr>"
      );
    })
    .join("");
  return (
    "<w:tbl>" +
    '<w:tblPr><w:tblW w:w="9300" w:type="dxa"/>' +
    '<w:tblBorders>' +
    '<w:top w:val="single" w:sz="4" w:space="0" w:color="D6E2DC"/>' +
    '<w:left w:val="single" w:sz="4" w:space="0" w:color="D6E2DC"/>' +
    '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D6E2DC"/>' +
    '<w:right w:val="single" w:sz="4" w:space="0" w:color="D6E2DC"/>' +
    '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="E4ECE7"/>' +
    '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="E4ECE7"/>' +
    "</w:tblBorders></w:tblPr>" +
    rowXml +
    "</w:tbl>"
  );
}

function createCasesDocx(cases: SerializedExportCase[], scopeLabel: string): Buffer {
  const blocks: string[] = [
    wParagraph("Dilla University Peace Forum Information Management System", {
      bold: true,
      sizeHalfPt: 32,
      color: "165B3A",
      spaceAfter: 60,
    }),
    wParagraph(`Disciplinary Cases Export — ${scopeLabel}`, {
      bold: true,
      sizeHalfPt: 24,
      color: "263D35",
      spaceAfter: 60,
    }),
    wParagraph(
      `Generated: ${formatDateTime(new Date())} | Total Cases Included: ${cases.length}`,
      { sizeHalfPt: 18, color: "5A6B62", spaceAfter: 200 },
    ),
  ];

  cases.forEach((item, index) => {
    if (index > 0) {
      blocks.push("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
    }
    blocks.push(
      wParagraph(`${item.caseNumber} — ${item.statusLabel}`, {
        bold: true,
        sizeHalfPt: 26,
        color: "165B3A",
        spaceBefore: 100,
        spaceAfter: 80,
      }),
    );

    blocks.push(
      wKeyValueTable([
        ["Case ID", item.caseNumber],
        ["Status", item.statusLabel],
        ["Case Type", item.caseType],
        ["Incident Date", formatDate(item.incidentDate)],
        ["Campus", item.campus ? `${item.campus.name} (${item.campus.code})` : "—"],
        ["Location", item.location],
        ["Student Name", item.student.fullName],
        ["Student ID", item.student.studentId],
        ["Sex", item.student.sex ?? "—"],
        ["Phone Number", item.student.phoneNumber ?? "—"],
        ["Department", item.student.department ?? "—"],
        ["Block / Dorm / Room", [item.student.block, item.student.dormitory, item.student.room].filter(Boolean).join(" / ") || "—"],
        ["Case Resolvers", item.resolvers.length ? item.resolvers.map((r) => r.fullName).join(", ") : item.reportedBy],
        ["Assigned Investigators", item.investigators.length ? item.investigators.map((i) => i.fullName).join(", ") : "None assigned"],
        ["Registered By", item.createdBy?.fullName ?? "—"],
        ["Created At", formatDateTime(item.createdAt)],
        ["Resolved At", item.resolvedAt ? formatDateTime(item.resolvedAt) : "Not resolved"],
      ]),
    );

    blocks.push(
      wParagraph("Case Description", { bold: true, sizeHalfPt: 22, color: "263D35", spaceBefore: 160, spaceAfter: 40 }),
      wParagraph(item.description || "—", { sizeHalfPt: 20, spaceAfter: 100 }),
    );
    if (item.notes) {
      blocks.push(
        wParagraph("Notes", { bold: true, sizeHalfPt: 22, color: "263D35", spaceBefore: 80, spaceAfter: 40 }),
        wParagraph(item.notes, { sizeHalfPt: 20, spaceAfter: 100 }),
      );
    }
    if (item.findings) {
      blocks.push(
        wParagraph("Investigation Findings", { bold: true, sizeHalfPt: 22, color: "1D4ED8", spaceBefore: 80, spaceAfter: 40 }),
        wParagraph(item.findings, { sizeHalfPt: 20, spaceAfter: 100 }),
      );
    }
    if (item.decision) {
      blocks.push(
        wParagraph("Decision", { bold: true, sizeHalfPt: 22, color: "166534", spaceBefore: 80, spaceAfter: 40 }),
        wParagraph(item.decision, { sizeHalfPt: 20, spaceAfter: 100 }),
      );
    }
    if (item.reopenReason) {
      blocks.push(
        wParagraph("Reopen Reason", { bold: true, sizeHalfPt: 22, color: "991B1B", spaceBefore: 80, spaceAfter: 40 }),
        wParagraph(item.reopenReason, { sizeHalfPt: 20, spaceAfter: 100 }),
      );
    }
    if (item.evidence.length > 0) {
      blocks.push(
        wParagraph(`Evidence Attachments (${item.evidence.length})`, {
          bold: true,
          sizeHalfPt: 22,
          color: "263D35",
          spaceBefore: 100,
          spaceAfter: 40,
        }),
      );
      item.evidence.forEach((ev, evIndex) => {
        blocks.push(
          wParagraph(
            `${evIndex + 1}. ${ev.fileName} (${ev.mimeType}, ${(ev.size / 1024).toFixed(1)} KB) — uploaded ${formatDateTime(ev.createdAt)}${ev.uploadedBy ? ` by ${ev.uploadedBy}` : ""}`,
            { sizeHalfPt: 18, spaceAfter: 40 },
          ),
        );
      });
    }
    if (item.history.length > 0) {
      blocks.push(
        wParagraph(`Case Timeline (${item.history.length})`, {
          bold: true,
          sizeHalfPt: 22,
          color: "263D35",
          spaceBefore: 100,
          spaceAfter: 40,
        }),
      );
      item.history.slice(0, 25).forEach((entry) => {
        blocks.push(
          wParagraph(
            `• ${formatDateTime(entry.createdAt)} — ${entry.action.replaceAll("_", " ")} (${entry.actor})`,
            { sizeHalfPt: 18, spaceAfter: 30 },
          ),
        );
      });
    }
  });

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${blocks.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body>` +
    "</w:document>";

  return createZip([
    {
      name: "[Content_Types].xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
          "</Types>",
        "utf8",
      ),
    },
    {
      name: "_rels/.rels",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
          "</Relationships>",
        "utf8",
      ),
    },
    {
      name: "word/document.xml",
      data: Buffer.from(documentXml, "utf8"),
    },
  ]);
}

// ───────────────────── Rich PDF generators (single dossier & multi-case) ─────────────────────

function createSingleCasePdf(item: SerializedExportCase): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "portrait", margin: 42 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const pageWidth = doc.page.width - 84;

    function ensureSpace(height: number) {
      if (doc.y + height > doc.page.height - 46) {
        doc.addPage();
      }
    }

    function sectionHeading(title: string) {
      ensureSpace(34);
      doc.moveDown(0.5);
      doc.font("Helvetica-Bold").fontSize(11).fillColor("#165B3A").text(title.toUpperCase());
      doc
        .moveTo(42, doc.y + 2)
        .lineTo(42 + pageWidth, doc.y + 2)
        .strokeColor("#D6E2DC")
        .lineWidth(0.8)
        .stroke();
      doc.moveDown(0.45);
    }

    function fieldRow(label: string, value: string) {
      ensureSpace(22);
      const startY = doc.y;
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor("#344A40").text(label, 42, startY, { width: 150 });
      const labelBottom = doc.y;
      doc.font("Helvetica").fontSize(9.5).fillColor("#1E2924").text(value || "—", 200, startY, { width: pageWidth - 158 });
      const valueBottom = doc.y;
      doc.y = Math.max(labelBottom, valueBottom) + 3;
    }

    // Banner header
    doc.font("Helvetica-Bold").fontSize(16).fillColor("#165B3A").text("DUPFIMS — Disciplinary Case Dossier");
    doc.font("Helvetica").fontSize(9.5).fillColor("#5A6B62").text(`Generated ${formatDateTime(new Date())}`);
    doc.moveDown(0.6);

    doc.font("Helvetica-Bold").fontSize(14).fillColor("#263D35").text(`${item.caseNumber}  ·  ${item.statusLabel}`);
    doc.font("Helvetica").fontSize(10).fillColor("#5A6B62").text(`${item.student.fullName} (${item.student.studentId}) · ${item.caseType}`);

    sectionHeading("Student Information");
    fieldRow("Full Name", item.student.fullName);
    fieldRow("Student ID", item.student.studentId);
    fieldRow("Sex", item.student.sex ?? "—");
    fieldRow("Phone Number", item.student.phoneNumber ?? "—");
    fieldRow("Department", item.student.department ?? "—");
    fieldRow("Block / Dorm / Room", [item.student.block, item.student.dormitory, item.student.room].filter(Boolean).join(" / ") || "—");
    fieldRow("Campus", item.campus ? `${item.campus.name} (${item.campus.code})` : "—");

    sectionHeading("Case Overview");
    fieldRow("Case ID", item.caseNumber);
    fieldRow("Status", item.statusLabel);
    fieldRow("Case Type", item.caseType);
    fieldRow("Incident Date", formatDate(item.incidentDate));
    fieldRow("Location", item.location);
    fieldRow("Case Resolvers", item.resolvers.length ? item.resolvers.map((r) => r.fullName).join(", ") : item.reportedBy);
    fieldRow("Assigned Investigators", item.investigators.length ? item.investigators.map((i) => i.fullName).join(", ") : "None assigned");
    fieldRow("Registered By", item.createdBy?.fullName ?? "—");
    fieldRow("Last Updated By", item.updatedBy?.fullName ?? "—");
    fieldRow("Created At", formatDateTime(item.createdAt));
    fieldRow("Resolved At", item.resolvedAt ? formatDateTime(item.resolvedAt) : "Not resolved");

    sectionHeading("Case Description & Notes");
    fieldRow("Description", item.description);
    if (item.notes) fieldRow("Notes", item.notes);

    if (item.findings || item.decision || item.reopenReason) {
      sectionHeading("Investigation Findings & Decision");
      if (item.findings) fieldRow("Findings", item.findings);
      if (item.decision) fieldRow("Decision", item.decision);
      if (item.reopenReason) fieldRow("Reopen Reason", item.reopenReason);
    }

    if (item.evidence.length > 0) {
      sectionHeading(`Evidence Attachments (${item.evidence.length})`);
      item.evidence.forEach((ev, index) => {
        ensureSpace(18);
        doc
          .font("Helvetica")
          .fontSize(9)
          .fillColor("#1E2924")
          .text(
            `${index + 1}. ${ev.fileName} (${ev.mimeType}, ${(ev.size / 1024).toFixed(1)} KB) — ${formatDateTime(ev.createdAt)}${ev.uploadedBy ? ` by ${ev.uploadedBy}` : ""}`,
          );
      });
    }

    if (item.forwards.length > 0) {
      sectionHeading(`Forwarding Records (${item.forwards.length})`);
      item.forwards.forEach((fw) => {
        ensureSpace(22);
        doc
          .font("Helvetica")
          .fontSize(9)
          .fillColor("#1E2924")
          .text(
            `• To: ${fw.recipientName} (@${fw.recipientUsername}) · By: ${fw.forwardedBy} · ${formatDateTime(fw.createdAt)} · ${fw.readAt ? "Viewed" : "Unread"}${fw.note ? ` — Note: ${fw.note}` : ""}`,
          );
      });
    }

    if (item.history.length > 0) {
      sectionHeading(`Case Timeline (${item.history.length})`);
      item.history.slice(0, 30).forEach((entry) => {
        ensureSpace(18);
        doc
          .font("Helvetica")
          .fontSize(8.5)
          .fillColor("#344A40")
          .text(`• ${formatDateTime(entry.createdAt)} — ${entry.action.replaceAll("_", " ")} (${entry.actor})`);
      });
    }

    doc.end();
  });
}

function createCasesListPdf(cases: SerializedExportCase[], scopeLabel: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 30 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const margin = 30;
    const columns = [
      { label: "Case ID", width: 82 },
      { label: "Student", width: 96 },
      { label: "Student ID", width: 68 },
      { label: "Campus", width: 72 },
      { label: "Type", width: 62 },
      { label: "Status", width: 76 },
      { label: "Incident Date", width: 64 },
      { label: "Location", width: 72 },
      { label: "Resolvers", width: 76 },
      { label: "Description", width: 114 },
    ];

    function drawTableHeader(y: number) {
      doc.save();
      doc.rect(margin, y, columns.reduce((s, c) => s + c.width, 0), 20).fill("#165B3A");
      doc.restore();
      let x = margin;
      doc.font("Helvetica-Bold").fontSize(7.5).fillColor("#FFFFFF");
      for (const col of columns) {
        doc.text(col.label, x + 4, y + 6, { width: col.width - 8, height: 12, ellipsis: true });
        x += col.width;
      }
      return y + 22;
    }

    doc.font("Helvetica-Bold").fontSize(15).fillColor("#165B3A").text("DUPFIMS — Disciplinary Cases Export", margin, margin);
    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor("#5A6B62")
      .text(`${scopeLabel} · Generated ${formatDateTime(new Date())} · Total: ${cases.length}`, margin, margin + 20);

    let y = drawTableHeader(margin + 38);

    if (cases.length === 0) {
      doc.font("Helvetica").fontSize(10).fillColor("#5A6B62").text("No disciplinary cases matched the export selection.", margin, y + 10);
      doc.end();
      return;
    }

    cases.forEach((item, index) => {
      if (y > doc.page.height - margin - 34) {
        doc.addPage();
        y = drawTableHeader(margin);
      }
      const rowValues = [
        item.caseNumber,
        item.student.fullName,
        item.student.studentId,
        item.campus?.code ?? item.campus?.name ?? "—",
        item.caseType,
        item.statusLabel,
        formatDate(item.incidentDate),
        item.location,
        item.resolvers.length ? item.resolvers.map((r) => r.fullName).join(", ") : item.reportedBy,
        item.description,
      ];

      if (index % 2 === 1) {
        doc.save();
        doc.rect(margin, y, columns.reduce((s, c) => s + c.width, 0), 24).fill("#F7FAF8");
        doc.restore();
      }
      let x = margin;
      doc.font("Helvetica").fontSize(7.5).fillColor("#1E2924");
      rowValues.forEach((val, colIndex) => {
        const col = columns[colIndex]!;
        doc.text(val || "—", x + 4, y + 4, { width: col.width - 8, height: 18, ellipsis: true });
        x += col.width;
      });
      y += 24;
    });

    doc.end();
  });
}

async function formatExportPayload(
  cases: SerializedExportCase[],
  format: CaseExportFormat,
  filePrefix: string,
  scopeLabel: string,
): Promise<ExportPayload> {
  const stamp = new Date().toISOString().slice(0, 10);
  const safePrefix = safeFileSegment(filePrefix);

  if (format === "json") {
    const body = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        scope: scopeLabel,
        total: cases.length,
        cases,
      },
      null,
      2,
    );
    return {
      format: "json",
      fileName: `${safePrefix}-${stamp}.json`,
      contentType: "application/json; charset=utf-8",
      contentBase64: Buffer.from(body, "utf8").toString("base64"),
      count: cases.length,
    };
  }

  if (format === "csv") {
    const { headers, rows } = buildCaseTable(cases);
    return {
      format: "csv",
      fileName: `${safePrefix}-${stamp}.csv`,
      contentType: "text/csv; charset=utf-8",
      contentBase64: Buffer.from(createCsv(headers, rows), "utf8").toString("base64"),
      count: cases.length,
    };
  }

  if (format === "xlsx") {
    const { headers, rows } = buildCaseTable(cases);
    return {
      format: "xlsx",
      fileName: `${safePrefix}-${stamp}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      contentBase64: createWorkbook(headers, rows, "Disciplinary Cases").toString("base64"),
      count: cases.length,
    };
  }

  if (format === "docx") {
    const docxBuffer = createCasesDocx(cases, scopeLabel);
    return {
      format: "docx",
      fileName: `${safePrefix}-${stamp}.docx`,
      contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      contentBase64: docxBuffer.toString("base64"),
      count: cases.length,
    };
  }

  const pdfBuffer =
    cases.length === 1
      ? await createSingleCasePdf(cases[0]!)
      : await createCasesListPdf(cases, scopeLabel);

  return {
    format: "pdf",
    fileName: `${safePrefix}-${stamp}.pdf`,
    contentType: "application/pdf",
    contentBase64: pdfBuffer.toString("base64"),
    count: cases.length,
  };
}

function readCampusWhere(actor: CaseActor): Prisma.DisciplinaryCaseWhereInput {
  const filter = caseReadCampusFilter(actor);
  return "campusId" in filter ? (filter as Prisma.DisciplinaryCaseWhereInput) : {};
}

function buildFilterConditions(actor: CaseActor, query: Partial<CaseExportQuery>) {
  const conditions: Prisma.DisciplinaryCaseWhereInput[] = [
    readCampusWhere(actor),
    { deletedAt: null },
  ];

  const search = optional(query.search);
  if (search) {
    conditions.push({
      OR: [
        { student: { fullName: { contains: search, mode: "insensitive" } } },
        { student: { studentId: { contains: search, mode: "insensitive" } } },
        { student: { phoneNumber: { contains: search, mode: "insensitive" } } },
        { studentName: { contains: search, mode: "insensitive" } },
        { studentNumber: { contains: search, mode: "insensitive" } },
        { studentPhone: { contains: search, mode: "insensitive" } },
        { caseNumber: { contains: search, mode: "insensitive" } },
        { student: { block: { contains: search, mode: "insensitive" } } },
        { student: { dormitory: { contains: search, mode: "insensitive" } } },
        { student: { room: { contains: search, mode: "insensitive" } } },
        { studentBlock: { contains: search, mode: "insensitive" } },
        { studentDormitory: { contains: search, mode: "insensitive" } },
      ],
    });
  }
  if (optional(query.campusId)) conditions.push({ campusId: query.campusId });
  if (optional(query.department)) {
    conditions.push({ student: { department: { equals: query.department, mode: "insensitive" } } });
  }
  if (query.status === "ACTIVE") {
    conditions.push({ status: { in: activeStatuses } });
  } else if (query.status) {
    conditions.push({ status: query.status as DisciplinaryCaseStatus });
  }
  if (optional(query.caseType)) {
    conditions.push({ caseType: { equals: query.caseType, mode: "insensitive" } });
  }
  if (query.incidentFrom || query.incidentTo) {
    conditions.push({
      incidentDate: {
        ...(query.incidentFrom ? { gte: query.incidentFrom } : {}),
        ...(query.incidentTo ? { lte: query.incidentTo } : {}),
      },
    });
  }
  return conditions;
}

function buildOrderBy(sort: CaseExportQuery["sort"], direction: CaseExportQuery["direction"]): Prisma.DisciplinaryCaseOrderByWithRelationInput[] {
  switch (sort) {
    case "caseNumber":
      return [{ caseNumber: direction }];
    case "fullName":
      return [{ studentName: direction }, { student: { fullName: direction } }];
    case "studentId":
      return [{ studentNumber: direction }, { student: { studentId: direction } }];
    case "status":
      return [{ status: direction }];
    case "createdAt":
      return [{ createdAt: direction }];
    default:
      return [{ incidentDate: direction }];
  }
}

export async function exportCases(actorId: string, query: CaseExportQuery): Promise<ExportPayload> {
  const actor = await getCaseActor(actorId);
  requireCasePermission(actor, "case:read");

  if (query.scope === "single") {
    const targetId = optional(query.caseId);
    if (!targetId) {
      throw new CaseModuleError(
        "Select an individual case to export.",
        400,
        "CASE_SELECTION_REQUIRED",
      );
    }
    return exportSingleCase(actorId, targetId, query.format);
  }

  let conditions: Prisma.DisciplinaryCaseWhereInput[];
  let scopeLabel = "All Accessible Cases";
  let filePrefix = "disciplinary-cases-all";

  if (query.scope === "selected") {
    const ids = (query.ids ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    const uniqueIds = [...new Set(ids)].slice(0, 500);
    if (uniqueIds.length === 0) {
      throw new CaseModuleError(
        "Select at least one case to export.",
        400,
        "CASE_SELECTION_REQUIRED",
      );
    }
    conditions = [readCampusWhere(actor), { deletedAt: null }, { id: { in: uniqueIds } }];
    scopeLabel = `Selected Cases (${uniqueIds.length})`;
    filePrefix = uniqueIds.length === 1 ? "disciplinary-case" : "disciplinary-cases-selected";
  } else {
    conditions = query.applyFilters
      ? buildFilterConditions(actor, query)
      : [readCampusWhere(actor), { deletedAt: null }];
    const hasFilter =
      query.applyFilters &&
      Boolean(
        optional(query.search) ||
          optional(query.campusId) ||
          optional(query.department) ||
          query.status ||
          optional(query.caseType) ||
          query.incidentFrom ||
          query.incidentTo,
      );
    scopeLabel = hasFilter ? "Filtered Disciplinary Cases" : "All Accessible Disciplinary Cases";
    filePrefix = hasFilter ? "disciplinary-cases-filtered" : "disciplinary-cases-all";
  }

  const records = await prisma.disciplinaryCase.findMany({
    where: { AND: conditions },
    include: exportCaseInclude,
    orderBy: buildOrderBy(query.sort, query.direction),
  });

  if (query.scope === "selected" && records.length === 0) {
    throw new CaseModuleError("No matching accessible cases were found to export.", 404, "CASE_NOT_FOUND");
  }

  const serialized = records.map(serializeExportCase);
  if (serialized.length === 1 && query.scope === "selected") {
    filePrefix = `case-${serialized[0]!.caseNumber}`;
  }

  await prisma.auditLog.create({
    data: {
      actorId: actor.id,
      action: "DISCIPLINARY_CASES_EXPORTED",
      entityType: "DisciplinaryCase",
      detail: {
        format: query.format,
        scope: query.scope,
        count: serialized.length,
      },
    },
  });

  return formatExportPayload(serialized, query.format, filePrefix, scopeLabel);
}

export async function exportSingleCase(
  actorId: string,
  caseId: string,
  format: CaseExportFormat,
): Promise<ExportPayload> {
  const actor = await getCaseActor(actorId);
  let scope: Prisma.DisciplinaryCaseWhereInput;

  if (actor.permissions.has("case:read")) {
    scope = readCampusWhere(actor);
  } else {
    const forward = actor.permissions.has("case:forwarded:read")
      ? await prisma.caseForward.findFirst({
          where: { caseId, recipientId: actor.id },
          select: { id: true },
        })
      : null;
    if (!forward) {
      throw new CaseModuleError(
        "You are not authorized to export this disciplinary case.",
        403,
        "CASE_PERMISSION_DENIED",
      );
    }
    scope = {};
  }

  const record = await prisma.disciplinaryCase.findFirst({
    where: { id: caseId, deletedAt: null, ...scope },
    include: exportCaseInclude,
  });

  if (!record) {
    throw new CaseModuleError("Disciplinary case not found.", 404, "CASE_NOT_FOUND");
  }

  const serialized = serializeExportCase(record);

  await prisma.$transaction([
    prisma.caseHistory.create({
      data: {
        caseId: record.id,
        actorId: actor.id,
        action: "CASE_EXPORTED",
        detail: { format, caseNumber: record.caseNumber },
      },
    }),
    prisma.auditLog.create({
      data: {
        actorId: actor.id,
        campusId: record.campusId,
        action: "DISCIPLINARY_CASE_EXPORTED",
        entityType: "DisciplinaryCase",
        entityId: record.id,
        detail: { format, scope: "single", caseNumber: record.caseNumber },
      },
    }),
  ]);

  return formatExportPayload(
    [serialized],
    format,
    `case-${record.caseNumber}`,
    `Individual Case (${record.caseNumber})`,
  );
}

export async function exportForwardedCases(
  actorId: string,
  options: { format: CaseExportFormat; scope: "all" | "single"; caseId?: string },
): Promise<ExportPayload> {
  const actor = await getCaseActor(actorId);
  if (!actor.permissions.has("case:forwarded:read")) {
    throw new CaseModuleError(
      "You are not authorized to export forwarded cases.",
      403,
      "CASE_PERMISSION_DENIED",
    );
  }

  if (options.scope === "single") {
    const targetId = optional(options.caseId);
    if (!targetId) {
      throw new CaseModuleError("Select an individual forwarded case to export.", 400, "CASE_SELECTION_REQUIRED");
    }
    return exportSingleCase(actorId, targetId, options.format);
  }

  const forwards = await prisma.caseForward.findMany({
    where: { recipientId: actor.id, case: { deletedAt: null } },
    include: {
      case: { include: exportCaseInclude },
    },
    orderBy: { createdAt: "desc" },
  });

  const serialized = forwards.map((forward) => serializeExportCase(forward.case as ExportCaseRecord));

  await prisma.auditLog.create({
    data: {
      actorId: actor.id,
      action: "DISCIPLINARY_CASES_EXPORTED",
      entityType: "CaseForward",
      detail: {
        format: options.format,
        scope: "forwarded-all",
        count: serialized.length,
      },
    },
  });

  return formatExportPayload(
    serialized,
    options.format,
    "forwarded-cases-all",
    "All Forwarded Disciplinary Cases",
  );
}
