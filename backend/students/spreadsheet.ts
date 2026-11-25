import { inflateRawSync } from "node:zlib";

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_ROWS = 5000;

export type SpreadsheetTable = {
  headers: string[];
  rows: Array<Record<string, string>>;
  rowNumbers: number[];
};

function decodeXml(value: string) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, decimal: string) => String.fromCodePoint(Number(decimal)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function textRuns(xml: string) {
  const results: string[] = [];
  const regex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml))) results.push(decodeXml(match[1]));
  return results.join("");
}

function buildTable(matrix: string[][]): SpreadsheetTable {
  const headerIndex = matrix.findIndex((row) =>
    row.some((cell) => cell.trim().length > 0),
  );
  if (headerIndex < 0) {
    throw new Error("The uploaded file has no header row.");
  }

  const headers = matrix[headerIndex].map((cell, index) => {
    const base = cell.trim() || `Column ${index + 1}`;
    const occurrences = matrix[headerIndex]
      .slice(0, index)
      .filter((value, position) => (value.trim() || `Column ${position + 1}`) === base).length;
    return occurrences === 0 ? base : `${base} (${occurrences + 1})`;
  });

  const rows: Array<Record<string, string>> = [];
  const rowNumbers: number[] = [];
  for (let index = headerIndex + 1; index < matrix.length; index += 1) {
    const cells = matrix[index];
    if (!cells.some((cell) => cell.trim().length > 0)) continue;
    if (rows.length >= MAX_ROWS) {
      throw new Error(`The uploaded file exceeds the ${MAX_ROWS}-row import limit.`);
    }
    const row: Record<string, string> = {};
    headers.forEach((header, position) => {
      row[header] = (cells[position] ?? "").trim();
    });
    rows.push(row);
    rowNumbers.push(index + 1);
  }

  return { headers, rows, rowNumbers };
}

function parseCsv(text: string): SpreadsheetTable {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && field.length === 0) {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char === "\r") {
      if (text[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return buildTable(rows);
}

function findEndOfCentralDirectory(buffer: Buffer) {
  for (let offset = buffer.length - 22; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error("The .xlsx file is not a valid workbook.");
}

type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
};

function readZip(buffer: Buffer) {
  const eocd = findEndOfCentralDirectory(buffer);
  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();

  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("The .xlsx file has a damaged directory.");
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + nameLength);
    const entry: ZipEntry = { name, method, compressedSize, localOffset };

    if (buffer.readUInt32LE(entry.localOffset) !== 0x04034b50) {
      throw new Error("The .xlsx file has a damaged entry.");
    }
    const localNameLength = buffer.readUInt16LE(entry.localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(entry.localOffset + 28);
    const dataStart = entry.localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + entry.compressedSize);
    files.set(
      entry.name,
      entry.method === 8 ? inflateRawSync(compressed) : Buffer.from(compressed),
    );

    offset += 46 + nameLength + extraLength + commentLength;
  }

  return files;
}

function columnIndex(reference: string) {
  const letters = (reference.match(/^[A-Z]+/) ?? ["A"])[0];
  let value = 0;
  for (const letter of letters) value = value * 26 + (letter.charCodeAt(0) - 64);
  return value - 1;
}

function fileText(files: Map<string, Buffer>, name: string) {
  return (files.get(name) ?? Buffer.alloc(0)).toString("utf8");
}

function parseXlsx(buffer: Buffer): SpreadsheetTable {
  const files = readZip(buffer);
  const workbook = fileText(files, "xl/workbook.xml");
  const relationships = fileText(files, "xl/_rels/workbook.xml.rels");
  const relationshipRegex = /<Relationship\b([^>]*)\/>/g;
  let worksheetPath: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = relationshipRegex.exec(relationships))) {
    if (!/worksheet/.test(match[1])) continue;
    const target = /Target="([^"]+)"/.exec(match[1])?.[1];
    if (!target) continue;
    worksheetPath = target.startsWith("/")
      ? target.slice(1)
      : `xl/${target.replace(/^\.\//, "")}`;
    break;
  }
  if (!worksheetPath || !files.has(worksheetPath)) {
    throw new Error("The workbook must contain at least one worksheet.");
  }
  if (!/sheets/.test(workbook)) {
    throw new Error("The workbook sheet list could not be read.");
  }

  const sharedXml = fileText(files, "xl/sharedStrings.xml");
  const sharedStrings = [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((entry) =>
    textRuns(entry[1]),
  );
  const sheet = fileText(files, worksheetPath);
  const matrix: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  while ((match = rowRegex.exec(sheet))) {
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cell: RegExpExecArray | null;
    let nextColumn = 0;
    while ((cell = cellRegex.exec(match[1]))) {
      const attributes = cell[1];
      const reference = /r="([A-Z]+\d+)"/.exec(attributes)?.[1];
      const position = reference ? columnIndex(reference) : nextColumn;
      const type = /t="([^"]+)"/.exec(attributes)?.[1] ?? "n";
      let value = "";
      if (type === "s") {
        const index = Number(/<v>([\s\S]*?)<\/v>/.exec(cell[2] ?? "")?.[1] ?? -1);
        value = sharedStrings[index] ?? "";
      } else if (type === "inlineStr") {
        value = textRuns(cell[2] ?? "");
      } else {
        value = decodeXml(/<v>([\s\S]*?)<\/v>/.exec(cell[2] ?? "")?.[1] ?? "");
      }
      cells[position] = value;
      nextColumn = position + 1;
    }
    matrix.push(cells);
  }

  return buildTable(matrix);
}

export function parseSpreadsheet(fileName: string, base64: string): SpreadsheetTable {
  const buffer = Buffer.from(base64, "base64");
  if (buffer.length === 0) throw new Error("The uploaded file is empty.");
  if (buffer.length > MAX_FILE_BYTES) {
    throw new Error("The uploaded file must be smaller than 8 MB.");
  }
  if (fileName.toLowerCase().endsWith(".csv") || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    return parseCsv(buffer.toString("utf8").replace(/^\uFEFF/, ""));
  }
  return parseXlsx(buffer);
}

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
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(file.data.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    locals.push(local, file.data);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(file.data.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centrals.push(central);
    offset += local.length + file.data.length;
  }

  const centralSize = centrals.reduce((total, entry) => total + entry.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, ...centrals, end]);
}

function excelColumn(index: number) {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

export function createWorkbook(
  headers: string[],
  rows: Array<Array<string | number | null>>,
  sheetName = "Students",
) {
  const xmlRows = [headers, ...rows]
    .map((cells, rowIndex) => {
      const rowNumber = rowIndex + 1;
      const cellXml = cells
        .map((cell, column) => {
          const reference = `${excelColumn(column)}${rowNumber}`;
          const value = cell === null || cell === undefined ? "" : String(cell);
          return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${rowNumber}">${cellXml}</row>`;
    })
    .join("");

  const files = [
    {
      name: "[Content_Types].xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
          '<Default Extension="xml" ContentType="application/xml"/>' +
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
          '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          "</Types>",
        "utf8",
      ),
    },
    {
      name: "_rels/.rels",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
          "</Relationships>",
        "utf8",
      ),
    },
    {
      name: "xl/workbook.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          `<sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets>` +
          "</workbook>",
        "utf8",
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
          "</Relationships>",
        "utf8",
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      data: Buffer.from(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
          `<sheetData>${xmlRows}</sheetData>` +
          "</worksheet>",
        "utf8",
      ),
    },
  ];

  return createZip(files);
}

export function createCsv(headers: string[], rows: Array<Array<string | number | null>>) {
  const escapeCell = (cell: string | number | null) => {
    const value = cell === null || cell === undefined ? "" : String(cell);
    return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  };
  return [headers, ...rows].map((row) => row.map(escapeCell).join(",")).join("\r\n");
}
