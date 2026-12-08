export type StudentRecord = {
  id: string;
  studentId: string;
  fullName: string;
  sex: "MALE" | "FEMALE" | "OTHER";
  phoneNumber: string | null;
  campus: { id: string; name: string; code: string };
  department: string;
  program: string;
  batch: string | null;
  academicYear: string;
  yearOfStudy: number | null;
  block: string | null;
  dormitory: string | null;
  room: string | null;
  userId: string | null;
  accountUsername: string | null;
  createdBy: { id: string; fullName: string } | null;
  updatedBy: { id: string; fullName: string } | null;
  createdAt: string;
  updatedAt: string;
};

export type StudentOptions = {
  campuses: Array<{ id: string; name: string; code: string }>;
  departments: string[];
  programs: string[];
  batches: string[];
  academicYears: string[];
};

export type StudentListResponse = {
  students: StudentRecord[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
};

export type StudentDetail = StudentRecord & {
  history: Array<{
    id: string;
    action: string;
    detail: unknown;
    actor: string | null;
    createdAt: string;
  }>;
  cases: Array<{
    id: string;
    caseNumber: string;
    status: string;
    summary: string;
    createdAt: string;
  }>;
};

export type ImportStudentValues = {
  studentId: string;
  fullName: string;
  sex: "MALE" | "FEMALE" | "OTHER";
  phoneNumber: string | null | undefined;
  campusId: string;
  department: string;
  program: string;
  batch: string | null | undefined;
  academicYear: string;
  yearOfStudy: number | null | undefined;
  block: string | null | undefined;
  dormitory: string | null | undefined;
  room: string | null | undefined;
};

export type ImportPreviewRow = {
  rowNumber: number;
  values: Record<string, string>;
  student?: ImportStudentValues;
  errors: string[];
  duplicate: boolean;
  accountConflict: boolean;
};

export type ImportPreview = {
  headers: string[];
  rows: ImportPreviewRow[];
  validCount: number;
  errors: string[];
  roleName: string;
  roleId: string | null;
  positionIds: string[];
  campusNames: Array<{ id: string; name: string; code: string }>;
};

export type CustomFieldType =
  | "TEXT"
  | "LONG_TEXT"
  | "NUMBER"
  | "DATE"
  | "SELECT"
  | "RADIO"
  | "CHECKBOXES"
  | "FILE_UPLOAD";

export type CustomField = {
  id: string;
  name: string;
  label: string;
  description?: string | null;
  type: CustomFieldType;
  options: string[];
  required: boolean;
  isActive: boolean;
  orderNumber?: number;
  createdAt?: string;
  _count?: { answers: number };
};

export type CustomFieldAnswer = CustomField & {
  value: string | string[];
  file: { fileName: string; mimeType: string | null; size: number | null } | null;
};

export const customFieldTypeLabels: Record<CustomFieldType, string> = {
  TEXT: "Text",
  LONG_TEXT: "Long text",
  NUMBER: "Number",
  DATE: "Date",
  SELECT: "Dropdown",
  RADIO: "Radio",
  CHECKBOXES: "Checkboxes",
  FILE_UPLOAD: "File upload",
};
