import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

type RecordRow = Record<string, unknown>;

type RelationDef =
  | { kind: "many"; target: string; foreignKey: string; localKey?: string }
  | { kind: "one"; target: string; foreignKey: string; localKey?: string };

const MODEL_RELATIONS: Record<string, Record<string, RelationDef>> = {
  user: {
    roles: { kind: "many", target: "userRole", foreignKey: "userId" },
    campuses: { kind: "many", target: "userCampus", foreignKey: "userId" },
    organizationalUnits: { kind: "many", target: "userOrganizationalUnit", foreignKey: "userId" },
    notifications: { kind: "many", target: "notification", foreignKey: "recipientId" },
    notificationOutbox: { kind: "many", target: "notificationOutbox", foreignKey: "recipientId" },
    passwordResetTokens: { kind: "many", target: "passwordResetToken", foreignKey: "userId" },
    sessions: { kind: "many", target: "userSession", foreignKey: "userId" },
    sentMessages: { kind: "many", target: "message", foreignKey: "senderId" },
    receivedMessages: { kind: "many", target: "message", foreignKey: "recipientId" },
    submissions: { kind: "many", target: "informationSubmission", foreignKey: "createdById" },
    auditEntries: { kind: "many", target: "auditLog", foreignKey: "actorId" },
    delegationsGiven: { kind: "many", target: "delegation", foreignKey: "grantorId" },
    delegationsReceived: { kind: "many", target: "delegation", foreignKey: "delegateId" },
    submittedAccountRequests: { kind: "many", target: "userAccountRequest", foreignKey: "requesterId" },
    approvedAccountRequest: { kind: "one", target: "userAccountRequest", foreignKey: "approvedUserId" },
    accountApprovalDecisions: { kind: "many", target: "accountRequestDecision", foreignKey: "actorId" },
    universityVicePresidentPosition: { kind: "one", target: "universityVicePresidentPosition", foreignKey: "assignedUserId" },
    studentRecords: { kind: "many", target: "student", foreignKey: "userId" },
    createdStudents: { kind: "many", target: "student", foreignKey: "createdById" },
    updatedStudents: { kind: "many", target: "student", foreignKey: "updatedById" },
    studentHistoryEntries: { kind: "many", target: "studentHistory", foreignKey: "actorId" },
    createdCases: { kind: "many", target: "disciplinaryCase", foreignKey: "createdById" },
    updatedCases: { kind: "many", target: "disciplinaryCase", foreignKey: "updatedById" },
    forwardedCases: { kind: "many", target: "disciplinaryCase", foreignKey: "forwardedToPresidentById" },
    deletedCases: { kind: "many", target: "disciplinaryCase", foreignKey: "deletedById" },
    caseForwardsSent: { kind: "many", target: "caseForward", foreignKey: "forwardedById" },
    caseForwardsReceived: { kind: "many", target: "caseForward", foreignKey: "recipientId" },
    caseHistoryEntries: { kind: "many", target: "caseHistory", foreignKey: "actorId" },
    caseEvidenceUploads: { kind: "many", target: "caseEvidence", foreignKey: "uploadedById" },
    caseInvestigations: { kind: "many", target: "caseInvestigator", foreignKey: "userId" },
    caseAssignments: { kind: "many", target: "caseInvestigator", foreignKey: "assignedById" },
    caseResolutions: { kind: "many", target: "caseResolver", foreignKey: "userId" },
    caseResolverAssignments: { kind: "many", target: "caseResolver", foreignKey: "assignedById" },
    createdConversations: { kind: "many", target: "conversation", foreignKey: "createdById" },
    conversationParticipants: { kind: "many", target: "conversationParticipant", foreignKey: "userId" },
    chatMessages: { kind: "many", target: "chatMessage", foreignKey: "senderId" },
    approvedChatMessages: { kind: "many", target: "chatMessage", foreignKey: "approvedById" },
    createdCustomFields: { kind: "many", target: "registrationCustomField", foreignKey: "createdById" },
    customFieldAnswers: { kind: "many", target: "customFieldAnswer", foreignKey: "userId" },
    informationHistory: { kind: "many", target: "informationHistory", foreignKey: "actorId" },
    approvedInformation: { kind: "many", target: "informationSubmission", foreignKey: "approvedById" },
    forwardedInformation: { kind: "many", target: "informationSubmission", foreignKey: "forwardedById" },
    presidentApprovedInformation: { kind: "many", target: "informationSubmission", foreignKey: "presidentApprovedById" },
  },
  universityVicePresidentPosition: {
    assignedUser: { kind: "one", target: "user", foreignKey: "id", localKey: "assignedUserId" },
    accountRequests: { kind: "many", target: "userAccountRequest", foreignKey: "positionId" },
  },
  userSession: {
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
  },
  role: {
    users: { kind: "many", target: "userRole", foreignKey: "roleId" },
    permissions: { kind: "many", target: "rolePermission", foreignKey: "roleId" },
    accountRequests: { kind: "many", target: "userAccountRequest", foreignKey: "roleId" },
  },
  permission: {
    roles: { kind: "many", target: "rolePermission", foreignKey: "permissionId" },
  },
  userRole: {
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
    role: { kind: "one", target: "role", foreignKey: "id", localKey: "roleId" },
  },
  rolePermission: {
    role: { kind: "one", target: "role", foreignKey: "id", localKey: "roleId" },
    permission: { kind: "one", target: "permission", foreignKey: "id", localKey: "permissionId" },
  },
  campus: {
    users: { kind: "many", target: "userCampus", foreignKey: "campusId" },
    students: { kind: "many", target: "student", foreignKey: "campusId" },
    cases: { kind: "many", target: "disciplinaryCase", foreignKey: "campusId" },
    submissions: { kind: "many", target: "informationSubmission", foreignKey: "campusId" },
    messages: { kind: "many", target: "message", foreignKey: "campusId" },
    auditEntries: { kind: "many", target: "auditLog", foreignKey: "campusId" },
    delegations: { kind: "many", target: "delegation", foreignKey: "campusId" },
    accountRequests: { kind: "many", target: "userAccountRequest", foreignKey: "campusId" },
  },
  userCampus: {
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
    campus: { kind: "one", target: "campus", foreignKey: "id", localKey: "campusId" },
  },
  organizationalUnit: {
    parent: { kind: "one", target: "organizationalUnit", foreignKey: "id", localKey: "parentId" },
    children: { kind: "many", target: "organizationalUnit", foreignKey: "parentId" },
    members: { kind: "many", target: "userOrganizationalUnit", foreignKey: "organizationalUnitId" },
    accountRequests: { kind: "many", target: "userAccountRequest", foreignKey: "organizationalUnitId" },
  },
  userAccountRequest: {
    requester: { kind: "one", target: "user", foreignKey: "id", localKey: "requesterId" },
    role: { kind: "one", target: "role", foreignKey: "id", localKey: "roleId" },
    campus: { kind: "one", target: "campus", foreignKey: "id", localKey: "campusId" },
    organizationalUnit: { kind: "one", target: "organizationalUnit", foreignKey: "id", localKey: "organizationalUnitId" },
    position: { kind: "one", target: "universityVicePresidentPosition", foreignKey: "id", localKey: "positionId" },
    approvedUser: { kind: "one", target: "user", foreignKey: "id", localKey: "approvedUserId" },
    decisions: { kind: "many", target: "accountRequestDecision", foreignKey: "requestId" },
  },
  accountRequestDecision: {
    request: { kind: "one", target: "userAccountRequest", foreignKey: "id", localKey: "requestId" },
    actor: { kind: "one", target: "user", foreignKey: "id", localKey: "actorId" },
  },
  userOrganizationalUnit: {
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
    organizationalUnit: { kind: "one", target: "organizationalUnit", foreignKey: "id", localKey: "organizationalUnitId" },
  },
  student: {
    campus: { kind: "one", target: "campus", foreignKey: "id", localKey: "campusId" },
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
    createdBy: { kind: "one", target: "user", foreignKey: "id", localKey: "createdById" },
    updatedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "updatedById" },
    cases: { kind: "many", target: "disciplinaryCase", foreignKey: "studentId" },
    history: { kind: "many", target: "studentHistory", foreignKey: "recordId" },
  },
  studentHistory: {
    record: { kind: "one", target: "student", foreignKey: "id", localKey: "recordId" },
    actor: { kind: "one", target: "user", foreignKey: "id", localKey: "actorId" },
  },
  registrationCustomField: {
    createdBy: { kind: "one", target: "user", foreignKey: "id", localKey: "createdById" },
    answers: { kind: "many", target: "customFieldAnswer", foreignKey: "fieldId" },
  },
  customFieldAnswer: {
    field: { kind: "one", target: "registrationCustomField", foreignKey: "id", localKey: "fieldId" },
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
  },
  disciplinaryCase: {
    student: { kind: "one", target: "student", foreignKey: "id", localKey: "studentId" },
    campus: { kind: "one", target: "campus", foreignKey: "id", localKey: "campusId" },
    createdBy: { kind: "one", target: "user", foreignKey: "id", localKey: "createdById" },
    updatedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "updatedById" },
    forwardedToPresidentBy: { kind: "one", target: "user", foreignKey: "id", localKey: "forwardedToPresidentById" },
    deletedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "deletedById" },
    history: { kind: "many", target: "caseHistory", foreignKey: "caseId" },
    evidence: { kind: "many", target: "caseEvidence", foreignKey: "caseId" },
    investigators: { kind: "many", target: "caseInvestigator", foreignKey: "caseId" },
    resolvers: { kind: "many", target: "caseResolver", foreignKey: "caseId" },
    forwards: { kind: "many", target: "caseForward", foreignKey: "caseId" },
  },
  caseForward: {
    case: { kind: "one", target: "disciplinaryCase", foreignKey: "id", localKey: "caseId" },
    forwardedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "forwardedById" },
    recipient: { kind: "one", target: "user", foreignKey: "id", localKey: "recipientId" },
  },
  caseHistory: {
    case: { kind: "one", target: "disciplinaryCase", foreignKey: "id", localKey: "caseId" },
    actor: { kind: "one", target: "user", foreignKey: "id", localKey: "actorId" },
  },
  caseEvidence: {
    case: { kind: "one", target: "disciplinaryCase", foreignKey: "id", localKey: "caseId" },
    uploadedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "uploadedById" },
  },
  caseInvestigator: {
    case: { kind: "one", target: "disciplinaryCase", foreignKey: "id", localKey: "caseId" },
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
    assignedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "assignedById" },
  },
  caseResolver: {
    case: { kind: "one", target: "disciplinaryCase", foreignKey: "id", localKey: "caseId" },
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
    assignedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "assignedById" },
  },
  informationSubmission: {
    campus: { kind: "one", target: "campus", foreignKey: "id", localKey: "campusId" },
    createdBy: { kind: "one", target: "user", foreignKey: "id", localKey: "createdById" },
    approvedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "approvedById" },
    forwardedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "forwardedById" },
    presidentApprovedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "presidentApprovedById" },
    history: { kind: "many", target: "informationHistory", foreignKey: "submissionId" },
  },
  informationHistory: {
    submission: { kind: "one", target: "informationSubmission", foreignKey: "id", localKey: "submissionId" },
    actor: { kind: "one", target: "user", foreignKey: "id", localKey: "actorId" },
  },
  notification: {
    recipient: { kind: "one", target: "user", foreignKey: "id", localKey: "recipientId" },
  },
  notificationOutbox: {
    recipient: { kind: "one", target: "user", foreignKey: "id", localKey: "recipientId" },
  },
  passwordResetToken: {
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
  },
  message: {
    sender: { kind: "one", target: "user", foreignKey: "id", localKey: "senderId" },
    recipient: { kind: "one", target: "user", foreignKey: "id", localKey: "recipientId" },
    campus: { kind: "one", target: "campus", foreignKey: "id", localKey: "campusId" },
  },
  conversation: {
    createdBy: { kind: "one", target: "user", foreignKey: "id", localKey: "createdById" },
    participants: { kind: "many", target: "conversationParticipant", foreignKey: "conversationId" },
    messages: { kind: "many", target: "chatMessage", foreignKey: "conversationId" },
  },
  conversationParticipant: {
    conversation: { kind: "one", target: "conversation", foreignKey: "id", localKey: "conversationId" },
    user: { kind: "one", target: "user", foreignKey: "id", localKey: "userId" },
  },
  chatMessage: {
    conversation: { kind: "one", target: "conversation", foreignKey: "id", localKey: "conversationId" },
    sender: { kind: "one", target: "user", foreignKey: "id", localKey: "senderId" },
    approvedBy: { kind: "one", target: "user", foreignKey: "id", localKey: "approvedById" },
    replyTo: { kind: "one", target: "chatMessage", foreignKey: "id", localKey: "replyToId" },
    replies: { kind: "many", target: "chatMessage", foreignKey: "replyToId" },
    attachments: { kind: "many", target: "chatAttachment", foreignKey: "messageId" },
  },
  chatAttachment: {
    message: { kind: "one", target: "chatMessage", foreignKey: "id", localKey: "messageId" },
  },
  auditLog: {
    actor: { kind: "one", target: "user", foreignKey: "id", localKey: "actorId" },
    campus: { kind: "one", target: "campus", foreignKey: "id", localKey: "campusId" },
  },
  delegation: {
    grantor: { kind: "one", target: "user", foreignKey: "id", localKey: "grantorId" },
    delegate: { kind: "one", target: "user", foreignKey: "id", localKey: "delegateId" },
    campus: { kind: "one", target: "campus", foreignKey: "id", localKey: "campusId" },
  },
  publicReport: {
    answers: { kind: "many", target: "reportAnswer", foreignKey: "reportId" },
    attachments: { kind: "many", target: "reportAttachment", foreignKey: "reportId" },
  },
  reportField: {
    answers: { kind: "many", target: "reportAnswer", foreignKey: "fieldId" },
  },
  reportAnswer: {
    report: { kind: "one", target: "publicReport", foreignKey: "id", localKey: "reportId" },
    field: { kind: "one", target: "reportField", foreignKey: "id", localKey: "fieldId" },
  },
  reportAttachment: {
    report: { kind: "one", target: "publicReport", foreignKey: "id", localKey: "reportId" },
  },
};

const COMPOSITE_KEYS: Record<string, string[]> = {
  userRole: ["userId", "roleId"],
  rolePermission: ["roleId", "permissionId"],
  userCampus: ["userId", "campusId"],
  userOrganizationalUnit: ["userId", "organizationalUnitId"],
  customFieldAnswer: ["fieldId", "userId"],
  caseInvestigator: ["caseId", "userId"],
  caseResolver: ["caseId", "userId"],
  caseForward: ["caseId", "recipientId"],
  conversationParticipant: ["conversationId", "userId"],
  reportAnswer: ["reportId", "fieldId", "studentId"],
};

const MODEL_DEFAULTS: Record<string, () => RecordRow> = {
  user: () => ({
    id: randomUUID(),
    email: null,
    phoneNumber: null,
    profilePhoto: null,
    profilePhotoMimeType: null,
    profilePhotoUpdatedAt: null,
    status: "ACTIVE",
    mustChangePassword: true,
    isProtectedAccount: false,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  universityVicePresidentPosition: () => ({
    id: randomUUID(),
    description: null,
    isActive: true,
    assignedUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  userSession: () => ({
    id: randomUUID(),
    createdAt: new Date(),
  }),
  role: () => ({
    id: randomUUID(),
    description: null,
    isGlobal: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  permission: () => ({
    id: randomUUID(),
    description: null,
  }),
  userRole: () => ({
    exclusiveKey: null,
    assignedAt: new Date(),
  }),
  rolePermission: () => ({}),
  campus: () => ({
    id: randomUUID(),
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  userCampus: () => ({
    isPrimary: false,
    assignedAt: new Date(),
  }),
  organizationalUnit: () => ({
    id: randomUUID(),
    parentId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  userAccountRequest: () => ({
    id: randomUUID(),
    phoneNumber: null,
    passwordHash: null,
    campusId: null,
    organizationalUnitId: null,
    positionId: null,
    status: "PENDING_APPROVAL",
    decisionReason: null,
    approvedUserId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    decidedAt: null,
  }),
  accountRequestDecision: () => ({
    id: randomUUID(),
    previousStatus: null,
    newStatus: null,
    createdAt: new Date(),
  }),
  userOrganizationalUnit: () => ({
    assignedAt: new Date(),
  }),
  student: () => ({
    id: randomUUID(),
    phoneNumber: null,
    batch: null,
    yearOfStudy: null,
    block: null,
    dormitory: null,
    room: null,
    userId: null,
    createdById: null,
    updatedById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  studentHistory: () => ({
    id: randomUUID(),
    actorId: null,
    detail: null,
    createdAt: new Date(),
  }),
  registrationCustomField: () => ({
    id: randomUUID(),
    description: null,
    type: "TEXT",
    options: [],
    required: true,
    isActive: true,
    orderNumber: 0,
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  customFieldAnswer: () => ({
    id: randomUUID(),
    fileName: null,
    mimeType: null,
    size: null,
    data: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  disciplinaryCase: () => ({
    id: randomUUID(),
    studentId: null,
    studentName: null,
    studentNumber: null,
    studentPhone: null,
    studentSex: null,
    studentBlock: null,
    studentDormitory: null,
    status: "REGISTERED",
    caseType: "General",
    notes: null,
    location: "Not specified",
    incidentDate: new Date(),
    reportedBy: "Not specified",
    reportedByPhone: null,
    findings: null,
    decision: null,
    reopenReason: null,
    assignedAt: null,
    resolvedAt: null,
    createdById: null,
    updatedById: null,
    forwardedToPresidentAt: null,
    forwardedToPresidentById: null,
    forwardReason: null,
    deletedAt: null,
    deletedById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  caseForward: () => ({
    id: randomUUID(),
    note: null,
    readAt: null,
    createdAt: new Date(),
  }),
  caseHistory: () => ({
    id: randomUUID(),
    actorId: null,
    detail: null,
    createdAt: new Date(),
  }),
  caseEvidence: () => ({
    id: randomUUID(),
    uploadedById: null,
    createdAt: new Date(),
  }),
  caseInvestigator: () => ({
    assignedById: null,
    assignedAt: new Date(),
  }),
  caseResolver: () => ({
    assignedById: null,
    assignedAt: new Date(),
  }),
  informationSubmission: () => ({
    id: randomUUID(),
    category: "General",
    priority: "NORMAL",
    status: "PENDING",
    approvedById: null,
    approvedAt: null,
    forwardedToLeadership: false,
    forwardedAt: null,
    forwardedById: null,
    forwardNote: null,
    presidentApprovedAt: null,
    presidentApprovedById: null,
    presidentApprovalNote: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  informationHistory: () => ({
    id: randomUUID(),
    actorId: null,
    detail: null,
    createdAt: new Date(),
  }),
  notification: () => ({
    id: randomUUID(),
    message: null,
    readAt: null,
    outboxKey: null,
    createdAt: new Date(),
  }),
  notificationOutbox: () => ({
    id: randomUUID(),
    message: null,
    status: "PENDING",
    attempts: 0,
    nextAttemptAt: new Date(),
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    processedAt: null,
  }),
  passwordResetToken: () => ({
    id: randomUUID(),
    createdAt: new Date(),
    usedAt: null,
  }),
  message: () => ({
    id: randomUUID(),
    campusId: null,
    readAt: null,
    createdAt: new Date(),
  }),
  conversation: () => ({
    id: randomUUID(),
    type: "DIRECT",
    title: null,
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  conversationParticipant: () => ({
    joinedAt: new Date(),
    lastReadAt: null,
    isAdmin: false,
  }),
  chatMessage: () => ({
    id: randomUUID(),
    replyToId: null,
    status: "APPROVED",
    approvalReason: null,
    approvedById: null,
    approvedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  chatAttachment: () => ({
    id: randomUUID(),
    createdAt: new Date(),
  }),
  auditLog: () => ({
    id: randomUUID(),
    actorId: null,
    campusId: null,
    entityId: null,
    detail: null,
    createdAt: new Date(),
  }),
  delegation: () => ({
    id: randomUUID(),
    revokedAt: null,
    createdAt: new Date(),
  }),
  publicReport: () => ({
    id: randomUUID(),
    phoneNumber: null,
    campusId: null,
    department: null,
    status: "PENDING",
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  reportField: () => ({
    id: randomUUID(),
    description: null,
    type: "TEXT",
    isRequired: true,
    isActive: true,
    orderNumber: 0,
    options: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  }),
  reportAnswer: () => ({
    id: randomUUID(),
    fileUrl: null,
    createdAt: new Date(),
  }),
  reportAttachment: () => ({
    id: randomUUID(),
    uploadedById: null,
    createdAt: new Date(),
  }),
};

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  return String(a).localeCompare(String(b));
}

function isPlainObject(v: unknown): v is RecordRow {
  return (
    typeof v === "object" &&
    v !== null &&
    !(v instanceof Date) &&
    !Array.isArray(v) &&
    !Buffer.isBuffer(v) &&
    !(v instanceof Uint8Array)
  );
}

class InMemoryPrismaStore {
  tables = new Map<string, RecordRow[]>();

  constructor() {
    for (const model of Object.keys(MODEL_DEFAULTS)) {
      this.tables.set(model, []);
    }
    this.seedDemoData();
  }

  private table(model: string): RecordRow[] {
    let rows = this.tables.get(model);
    if (!rows) {
      rows = [];
      this.tables.set(model, rows);
    }
    return rows;
  }

  private getRelatedRows(model: string, row: RecordRow, relName: string): RecordRow[] {
    const def = MODEL_RELATIONS[model]?.[relName];
    if (!def) return [];
    const localKey = def.localKey ?? "id";
    const localVal = row[localKey];
    if (localVal === undefined || localVal === null) return [];
    return this.table(def.target).filter((targetRow) => targetRow[def.foreignKey] === localVal);
  }

  matchesWhere(model: string, row: RecordRow, where?: RecordRow): boolean {
    if (!where) return true;
    for (const [key, condition] of Object.entries(where)) {
      if (condition === undefined) continue;
      if (key === "AND") {
        const list = Array.isArray(condition) ? condition : [condition];
        if (!list.every((sub) => this.matchesWhere(model, row, sub as RecordRow))) return false;
        continue;
      }
      if (key === "OR") {
        const list = Array.isArray(condition) ? condition : [condition];
        if (!list.some((sub) => this.matchesWhere(model, row, sub as RecordRow))) return false;
        continue;
      }
      if (key === "NOT") {
        const list = Array.isArray(condition) ? condition : [condition];
        if (list.some((sub) => this.matchesWhere(model, row, sub as RecordRow))) return false;
        continue;
      }

      // Composite key lookup in findUnique (e.g. userId_roleId: { userId, roleId })
      if (
        COMPOSITE_KEYS[model] &&
        key === COMPOSITE_KEYS[model].join("_") &&
        isPlainObject(condition)
      ) {
        if (!this.matchesWhere(model, row, condition)) return false;
        continue;
      }
      // Also support arbitrary compound unique names like fieldId_userId, reportId_fieldId_studentId, studentId_campusId
      if (key.includes("_") && !(key in row) && isPlainObject(condition)) {
        if (!this.matchesWhere(model, row, condition)) return false;
        continue;
      }

      const relDef = MODEL_RELATIONS[model]?.[key];
      if (relDef) {
        const related = this.getRelatedRows(model, row, key);
        if (condition === null) {
          if (related.length > 0) return false;
          continue;
        }
        if (isPlainObject(condition)) {
          if ("some" in condition) {
            const sub = condition.some as RecordRow | undefined;
            if (!related.some((r) => this.matchesWhere(relDef.target, r, sub))) return false;
            continue;
          }
          if ("every" in condition) {
            const sub = condition.every as RecordRow | undefined;
            if (!related.every((r) => this.matchesWhere(relDef.target, r, sub))) return false;
            continue;
          }
          if ("none" in condition) {
            const sub = condition.none as RecordRow | undefined;
            if (related.some((r) => this.matchesWhere(relDef.target, r, sub))) return false;
            continue;
          }
          if ("is" in condition) {
            const sub = condition.is as RecordRow | null;
            if (sub === null) {
              if (related.length > 0) return false;
            } else if (!related[0] || !this.matchesWhere(relDef.target, related[0], sub)) {
              return false;
            }
            continue;
          }
          if ("isNot" in condition) {
            const sub = condition.isNot as RecordRow | null;
            if (sub === null) {
              if (related.length === 0) return false;
            } else if (related[0] && this.matchesWhere(relDef.target, related[0], sub)) {
              return false;
            }
            continue;
          }
          // Implicit to-one relation filter
          if (related.length === 0 || !this.matchesWhere(relDef.target, related[0], condition)) {
            return false;
          }
          continue;
        }
      }

      const value = row[key];
      if (!this.matchesScalarFilter(value, condition)) return false;
    }
    return true;
  }

  private matchesScalarFilter(value: unknown, filter: unknown): boolean {
    if (filter === null) return value === null || value === undefined;
    if (!isPlainObject(filter)) {
      if (value instanceof Date && filter instanceof Date) {
        return value.getTime() === filter.getTime();
      }
      return value === filter;
    }
    const modeInsensitive = filter.mode === "insensitive";
    const norm = (v: unknown) =>
      modeInsensitive && typeof v === "string" ? v.toLowerCase() : v;

    if ("equals" in filter) {
      if (filter.equals === null) return value === null || value === undefined;
      if (value instanceof Date && filter.equals instanceof Date) {
        if (value.getTime() !== filter.equals.getTime()) return false;
      } else if (norm(value) !== norm(filter.equals)) {
        return false;
      }
    }
    if ("not" in filter) {
      if (this.matchesScalarFilter(value, filter.not)) return false;
    }
    if ("in" in filter && Array.isArray(filter.in)) {
      const target = norm(value);
      if (!filter.in.some((item) => norm(item) === target)) return false;
    }
    if ("notIn" in filter && Array.isArray(filter.notIn)) {
      const target = norm(value);
      if (filter.notIn.some((item) => norm(item) === target)) return false;
    }
    if ("lt" in filter && filter.lt !== undefined) {
      if (value == null || compareValues(value, filter.lt) >= 0) return false;
    }
    if ("lte" in filter && filter.lte !== undefined) {
      if (value == null || compareValues(value, filter.lte) > 0) return false;
    }
    if ("gt" in filter && filter.gt !== undefined) {
      if (value == null || compareValues(value, filter.gt) <= 0) return false;
    }
    if ("gte" in filter && filter.gte !== undefined) {
      if (value == null || compareValues(value, filter.gte) < 0) return false;
    }
    if ("contains" in filter && typeof filter.contains === "string") {
      if (typeof value !== "string") return false;
      const needle = modeInsensitive ? filter.contains.toLowerCase() : filter.contains;
      const hay = modeInsensitive ? value.toLowerCase() : value;
      if (!hay.includes(needle)) return false;
    }
    if ("startsWith" in filter && typeof filter.startsWith === "string") {
      if (typeof value !== "string") return false;
      const needle = modeInsensitive ? filter.startsWith.toLowerCase() : filter.startsWith;
      const hay = modeInsensitive ? value.toLowerCase() : value;
      if (!hay.startsWith(needle)) return false;
    }
    if ("endsWith" in filter && typeof filter.endsWith === "string") {
      if (typeof value !== "string") return false;
      const needle = modeInsensitive ? filter.endsWith.toLowerCase() : filter.endsWith;
      const hay = modeInsensitive ? value.toLowerCase() : value;
      if (!hay.endsWith(needle)) return false;
    }
    if ("has" in filter) {
      if (!Array.isArray(value) || !value.includes(filter.has)) return false;
    }
    if ("hasSome" in filter && Array.isArray(filter.hasSome)) {
      if (!Array.isArray(value) || !filter.hasSome.some((item) => value.includes(item))) {
        return false;
      }
    }
    if ("isEmpty" in filter && typeof filter.isEmpty === "boolean") {
      const empty = !Array.isArray(value) || value.length === 0;
      if (filter.isEmpty !== empty) return false;
    }
    return true;
  }

  private sortRows(model: string, rows: RecordRow[], orderBy?: unknown): RecordRow[] {
    if (!orderBy) return rows;
    const specs = Array.isArray(orderBy) ? orderBy : [orderBy];
    return [...rows].sort((a, b) => {
      for (const spec of specs) {
        if (!isPlainObject(spec)) continue;
        for (const [key, dirOrObj] of Object.entries(spec)) {
          if (dirOrObj === "asc" || dirOrObj === "desc") {
            const cmp = compareValues(a[key], b[key]);
            if (cmp !== 0) return dirOrObj === "desc" ? -cmp : cmp;
          } else if (isPlainObject(dirOrObj)) {
            const relDef = MODEL_RELATIONS[model]?.[key];
            if (relDef && relDef.kind === "one") {
              const relA = this.getRelatedRows(model, a, key)[0];
              const relB = this.getRelatedRows(model, b, key)[0];
              for (const [subKey, subDir] of Object.entries(dirOrObj)) {
                const cmp = compareValues(relA?.[subKey], relB?.[subKey]);
                if (cmp !== 0) return subDir === "desc" ? -cmp : cmp;
              }
            } else if ("sort" in dirOrObj) {
              const cmp = compareValues(a[key], b[key]);
              if (cmp !== 0) return dirOrObj.sort === "desc" ? -cmp : cmp;
            }
          }
        }
      }
      return 0;
    });
  }

  private shapeRow(
    model: string,
    row: RecordRow,
    args?: { select?: RecordRow; include?: RecordRow },
  ): RecordRow {
    const base: RecordRow = {};
    if (args?.select) {
      for (const [key, spec] of Object.entries(args.select)) {
        if (!spec) continue;
        if (key === "_count" && isPlainObject(spec)) {
          base._count = this.computeCount(model, row, spec);
          continue;
        }
        const relDef = MODEL_RELATIONS[model]?.[key];
        if (relDef) {
          base[key] = this.resolveRelation(model, row, key, spec === true ? {} : (spec as RecordRow));
        } else {
          base[key] = row[key] ?? null;
        }
      }
      return base;
    }

    Object.assign(base, row);
    if (args?.include) {
      for (const [key, spec] of Object.entries(args.include)) {
        if (!spec) continue;
        if (key === "_count") {
          base._count = this.computeCount(
            model,
            row,
            spec === true ? {} : (spec as RecordRow),
          );
          continue;
        }
        if (MODEL_RELATIONS[model]?.[key]) {
          base[key] = this.resolveRelation(model, row, key, spec === true ? {} : (spec as RecordRow));
        }
      }
    }
    return base;
  }

  private computeCount(model: string, row: RecordRow, spec: RecordRow): RecordRow {
    const out: RecordRow = {};
    const selectMap = isPlainObject(spec.select) ? spec.select : undefined;
    const rels = MODEL_RELATIONS[model] ?? {};
    for (const [relName, relDef] of Object.entries(rels)) {
      if (relDef.kind !== "many") continue;
      if (selectMap && !selectMap[relName]) continue;
      const related = this.getRelatedRows(model, row, relName);
      const subSpec = selectMap?.[relName];
      if (isPlainObject(subSpec) && isPlainObject(subSpec.where)) {
        out[relName] = related.filter((r) =>
          this.matchesWhere(relDef.target, r, subSpec.where as RecordRow),
        ).length;
      } else {
        out[relName] = related.length;
      }
    }
    return out;
  }

  private resolveRelation(
    model: string,
    row: RecordRow,
    relName: string,
    spec: RecordRow,
  ): unknown {
    const relDef = MODEL_RELATIONS[model]?.[relName];
    if (!relDef) return null;
    let related = this.getRelatedRows(model, row, relName);
    if (relDef.kind === "one") {
      const targetRow = related[0];
      if (!targetRow) return null;
      return this.shapeRow(relDef.target, targetRow, spec as { select?: RecordRow; include?: RecordRow });
    }
    if (isPlainObject(spec.where)) {
      related = related.filter((r) =>
        this.matchesWhere(relDef.target, r, spec.where as RecordRow),
      );
    }
    if (spec.orderBy) {
      related = this.sortRows(relDef.target, related, spec.orderBy);
    }
    if (typeof spec.skip === "number") {
      related = related.slice(spec.skip);
    }
    if (typeof spec.take === "number") {
      related = related.slice(0, spec.take);
    }
    return related.map((r) =>
      this.shapeRow(relDef.target, r, spec as { select?: RecordRow; include?: RecordRow }),
    );
  }

  private insertRow(model: string, data: RecordRow): RecordRow {
    const defaults = MODEL_DEFAULTS[model]?.() ?? {};
    const row: RecordRow = { ...defaults };
    const nestedAfter: Array<() => void> = [];

    for (const [key, val] of Object.entries(data)) {
      if (val === undefined) continue;
      const relDef = MODEL_RELATIONS[model]?.[key];
      if (relDef && isPlainObject(val)) {
        if (relDef.kind === "one" && "connect" in val && isPlainObject(val.connect)) {
          const targetRow = this.findMatchingRows(relDef.target, { where: val.connect })[0];
          if (targetRow && relDef.localKey) {
            row[relDef.localKey] = targetRow[relDef.foreignKey];
          }
        } else if (relDef.kind === "many" && "create" in val) {
          const creates = Array.isArray(val.create) ? val.create : [val.create];
          nestedAfter.push(() => {
            for (const item of creates) {
              if (isPlainObject(item)) {
                const localVal = row[relDef.localKey ?? "id"];
                this.insertRow(relDef.target, { ...item, [relDef.foreignKey]: localVal });
              }
            }
          });
        } else if (relDef.kind === "many" && "createMany" in val && isPlainObject(val.createMany)) {
          const items = Array.isArray(val.createMany.data) ? val.createMany.data : [];
          nestedAfter.push(() => {
            for (const item of items) {
              if (isPlainObject(item)) {
                const localVal = row[relDef.localKey ?? "id"];
                this.insertRow(relDef.target, { ...item, [relDef.foreignKey]: localVal });
              }
            }
          });
        }
        continue;
      }
      row[key] = val;
    }

    this.table(model).push(row);
    for (const fn of nestedAfter) fn();
    return row;
  }

  private applyUpdate(model: string, row: RecordRow, data: RecordRow) {
    for (const [key, val] of Object.entries(data)) {
      if (val === undefined) continue;
      const relDef = MODEL_RELATIONS[model]?.[key];
      if (relDef && isPlainObject(val)) {
        if (relDef.kind === "one") {
          if ("connect" in val && isPlainObject(val.connect)) {
            const targetRow = this.findMatchingRows(relDef.target, { where: val.connect })[0];
            if (targetRow && relDef.localKey) {
              row[relDef.localKey] = targetRow[relDef.foreignKey];
            }
          } else if (val.disconnect === true && relDef.localKey) {
            row[relDef.localKey] = null;
          }
        } else if (relDef.kind === "many") {
          const localVal = row[relDef.localKey ?? "id"];
          if ("deleteMany" in val) {
            const delWhere = isPlainObject(val.deleteMany) ? val.deleteMany : {};
            this.deleteManyRows(relDef.target, {
              ...delWhere,
              [relDef.foreignKey]: localVal,
            });
          }
          if ("create" in val) {
            const creates = Array.isArray(val.create) ? val.create : [val.create];
            for (const item of creates) {
              if (isPlainObject(item)) {
                this.insertRow(relDef.target, { ...item, [relDef.foreignKey]: localVal });
              }
            }
          }
          if ("createMany" in val && isPlainObject(val.createMany)) {
            const items = Array.isArray(val.createMany.data) ? val.createMany.data : [];
            for (const item of items) {
              if (isPlainObject(item)) {
                this.insertRow(relDef.target, { ...item, [relDef.foreignKey]: localVal });
              }
            }
          }
        }
        continue;
      }

      if (isPlainObject(val)) {
        if ("increment" in val && typeof val.increment === "number") {
          row[key] = (typeof row[key] === "number" ? (row[key] as number) : 0) + val.increment;
          continue;
        }
        if ("decrement" in val && typeof val.decrement === "number") {
          row[key] = (typeof row[key] === "number" ? (row[key] as number) : 0) - val.decrement;
          continue;
        }
        if ("set" in val) {
          row[key] = val.set;
          continue;
        }
      }
      row[key] = val;
    }
    if ("updatedAt" in row) {
      row.updatedAt = new Date();
    }
  }

  private findMatchingRows(
    model: string,
    args?: { where?: RecordRow; orderBy?: unknown; take?: number; skip?: number; distinct?: string[] },
  ): RecordRow[] {
    let rows = this.table(model).filter((r) => this.matchesWhere(model, r, args?.where));
    if (args?.orderBy) {
      rows = this.sortRows(model, rows, args.orderBy);
    }
    if (args?.distinct && args.distinct.length > 0) {
      const seen = new Set<string>();
      rows = rows.filter((r) => {
        const key = args.distinct!.map((d) => String(r[d] ?? "")).join("|");
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (typeof args?.skip === "number") {
      rows = rows.slice(args.skip);
    }
    if (typeof args?.take === "number") {
      rows = rows.slice(0, args.take);
    }
    return rows;
  }

  private deleteManyRows(model: string, where?: RecordRow): number {
    const tbl = this.table(model);
    const keep: RecordRow[] = [];
    let removed = 0;
    for (const row of tbl) {
      if (this.matchesWhere(model, row, where)) {
        removed += 1;
      } else {
        keep.push(row);
      }
    }
    this.tables.set(model, keep);
    return removed;
  }

  createModelDelegate(model: string) {
    return {
      findUnique: async (args: { where: RecordRow; select?: RecordRow; include?: RecordRow }) => {
        const row = this.findMatchingRows(model, { where: args.where, take: 1 })[0];
        return row ? this.shapeRow(model, row, args) : null;
      },
      findUniqueOrThrow: async (args: { where: RecordRow; select?: RecordRow; include?: RecordRow }) => {
        const row = this.findMatchingRows(model, { where: args.where, take: 1 })[0];
        if (!row) throw new Error(`No ${model} found`);
        return this.shapeRow(model, row, args);
      },
      findFirst: async (args: { where?: RecordRow; orderBy?: unknown; skip?: number; select?: RecordRow; include?: RecordRow } = {}) => {
        const row = this.findMatchingRows(model, { ...args, take: 1 })[0];
        return row ? this.shapeRow(model, row, args) : null;
      },
      findFirstOrThrow: async (args: { where?: RecordRow; orderBy?: unknown; skip?: number; select?: RecordRow; include?: RecordRow } = {}) => {
        const row = this.findMatchingRows(model, { ...args, take: 1 })[0];
        if (!row) throw new Error(`No ${model} found`);
        return this.shapeRow(model, row, args);
      },
      findMany: async (args: { where?: RecordRow; orderBy?: unknown; take?: number; skip?: number; distinct?: string[]; select?: RecordRow; include?: RecordRow } = {}) => {
        const rows = this.findMatchingRows(model, args);
        return rows.map((row) => this.shapeRow(model, row, args));
      },
      count: async (args: { where?: RecordRow } = {}) => {
        return this.findMatchingRows(model, { where: args.where }).length;
      },
      groupBy: async (args: { by: string[]; where?: RecordRow; _count?: unknown }) => {
        const rows = this.findMatchingRows(model, { where: args.where });
        const groups = new Map<string, { fields: RecordRow; count: number }>();
        for (const row of rows) {
          const key = args.by.map((f) => String(row[f] ?? "")).join("|");
          const existing = groups.get(key);
          if (existing) {
            existing.count += 1;
          } else {
            const fields: RecordRow = {};
            for (const f of args.by) fields[f] = row[f] ?? null;
            groups.set(key, { fields, count: 1 });
          }
        }
        return [...groups.values()].map(({ fields, count }) => ({
          ...fields,
          _count: args._count === true ? count : { _all: count },
        }));
      },
      create: async (args: { data: RecordRow; select?: RecordRow; include?: RecordRow }) => {
        const created = this.insertRow(model, args.data);
        return this.shapeRow(model, created, args);
      },
      createMany: async (args: { data: RecordRow[]; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const item of args.data) {
          this.insertRow(model, item);
          count += 1;
        }
        return { count };
      },
      update: async (args: { where: RecordRow; data: RecordRow; select?: RecordRow; include?: RecordRow }) => {
        const row = this.findMatchingRows(model, { where: args.where, take: 1 })[0];
        if (!row) throw new Error(`No ${model} found to update`);
        this.applyUpdate(model, row, args.data);
        return this.shapeRow(model, row, args);
      },
      updateMany: async (args: { where?: RecordRow; data: RecordRow }) => {
        const rows = this.findMatchingRows(model, { where: args.where });
        for (const row of rows) {
          this.applyUpdate(model, row, args.data);
        }
        return { count: rows.length };
      },
      upsert: async (args: { where: RecordRow; update: RecordRow; create: RecordRow; select?: RecordRow; include?: RecordRow }) => {
        const existing = this.findMatchingRows(model, { where: args.where, take: 1 })[0];
        if (existing) {
          this.applyUpdate(model, existing, args.update);
          return this.shapeRow(model, existing, args);
        }
        const created = this.insertRow(model, args.create);
        return this.shapeRow(model, created, args);
      },
      delete: async (args: { where: RecordRow; select?: RecordRow; include?: RecordRow }) => {
        const row = this.findMatchingRows(model, { where: args.where, take: 1 })[0];
        if (!row) throw new Error(`No ${model} found to delete`);
        const shaped = this.shapeRow(model, row, args);
        const tbl = this.table(model);
        const idx = tbl.indexOf(row);
        if (idx >= 0) tbl.splice(idx, 1);
        return shaped;
      },
      deleteMany: async (args: { where?: RecordRow } = {}) => {
        const count = this.deleteManyRows(model, args.where);
        return { count };
      },
    };
  }

  private seedDemoData() {
    const permissions: Array<[string, string]> = [
      ["dashboard:read", "View the Peace Forum dashboard."],
      ["student:read", "View student records in authorized campuses."],
      ["student:manage", "Create and update student records."],
      ["student:import", "Import student records and provision their accounts."],
      ["case:read", "View disciplinary case records in authorized campuses."],
      ["case:manage", "Create and manage disciplinary cases."],
      ["case:forwarded:read", "View disciplinary cases forwarded by the Peace Forum President."],
      ["information:read", "View information submissions."],
      ["information:submit", "Submit information for review."],
      ["information:manage", "Review and manage information submissions."],
      ["notifications:read", "View personal notifications."],
      ["information:review", "Approve, reject, or return information submissions."],
      ["messages:read", "View messages addressed to the user."],
      ["messages:send", "Start conversations and send messages."],
      ["messages:broadcast", "Message any active user across the university without approval."],
      ["messages:broadcast:approval", "Start university-wide group broadcasts that require Peace Forum President approval."],
      ["messages:approve", "Approve, reject, or return pending broadcast messages."],
      ["reports:read", "View reports for authorized campuses."],
      ["users:manage", "Manage user accounts and role assignments."],
      ["users:read", "View approved account information within authorized scope."],
      ["users:request", "Submit account requests for approval."],
      ["users:approve", "Approve, reject, or return account requests."],
      ["campuses:manage", "Manage campus records and assignments."],
      ["settings:manage", "Manage university-wide system settings."],
      ["delegations:manage", "Create and revoke time-limited campus delegations."],
      ["audit:read", "View audit records within authorized scope."],
      ["profile:contact:read", "View another account's authorized private contact details (email, phone)."],
      ["information:forward", "Forward information to university leadership."],
      ["information:forwarded:read", "View information formally forwarded to university leadership."],
      ["customfields:manage", "Create and archive custom student fields."],
      ["reports:manage", "Create and manage reports."],
    ];

    const permMap = new Map<string, string>();
    for (const [key, description] of permissions) {
      const row = this.insertRow("permission", { key, description });
      permMap.set(key, row.id as string);
    }

    const roles: Array<{ name: string; description: string; isGlobal?: boolean; perms: string[] }> = [
      {
        name: "Peace Forum President",
        description: "Oversees Peace Forum operations across all campuses.",
        isGlobal: true,
        perms: [
          "dashboard:read", "users:manage", "users:read", "users:request",
          "student:read", "student:manage", "student:import", "settings:manage",
          "customfields:manage", "case:read", "case:manage", "information:read",
          "information:submit", "information:manage", "information:review", "information:forward",
          "notifications:read", "messages:read", "messages:send", "messages:broadcast",
          "messages:approve", "reports:read", "reports:manage", "delegations:manage", "audit:read",
        ],
      },
      {
        name: "Peace Forum Vice President",
        description: "Supports Peace Forum leadership across all campuses.",
        isGlobal: true,
        perms: [
          "dashboard:read", "users:read", "student:read", "student:manage", "student:import",
          "case:read", "case:manage", "information:read", "notifications:read",
          "messages:read", "messages:send", "messages:broadcast:approval", "reports:manage",
        ],
      },
      {
        name: "Secretary",
        description: "Coordinates Peace Forum records and communications.",
        perms: [
          "dashboard:read", "users:read", "student:read", "student:manage",
          "case:read", "case:manage", "information:read", "information:submit",
          "notifications:read", "messages:read", "messages:send", "reports:read", "reports:manage",
        ],
      },
      {
        name: "President's Representative",
        description: "Acts on behalf of the President only under active delegation.",
        perms: ["dashboard:read", "student:read", "case:read", "case:manage", "information:read", "notifications:read", "messages:read", "messages:send"],
      },
      {
        name: "Peace Values Education",
        description: "Supports peace values education activities.",
        perms: ["case:read", "case:manage", "dashboard:read", "student:read", "information:read", "information:submit", "notifications:read", "messages:read", "messages:send"],
      },
      {
        name: "Women Affairs",
        description: "Supports women affairs activities.",
        perms: ["case:read", "case:manage", "dashboard:read", "student:read", "information:read", "information:submit", "notifications:read", "messages:read", "messages:send"],
      },
      {
        name: "Media and Communication",
        description: "Coordinates Peace Forum media and communications.",
        perms: ["case:read", "case:manage", "dashboard:read", "student:read", "information:read", "information:submit", "notifications:read", "messages:read", "messages:send"],
      },
      {
        name: "Rapid Response and Early Warning",
        description: "Coordinates early warning information and rapid response.",
        perms: ["case:read", "case:manage", "dashboard:read", "student:read", "information:read", "information:submit", "information:manage", "notifications:read", "messages:read", "messages:send"],
      },
      {
        name: "Command Post",
        description: "Coordinates command post information flow.",
        perms: ["case:read", "case:manage", "dashboard:read", "student:read", "information:read", "information:submit", "notifications:read", "messages:read", "messages:send"],
      },
      {
        name: "Campus Police",
        description: "Supports campus safety operations.",
        perms: ["case:read", "case:manage", "dashboard:read", "student:read", "information:read", "information:submit", "notifications:read", "messages:read", "messages:send"],
      },
      {
        name: "University President",
        description: "University leadership account.",
        isGlobal: true,
        perms: ["dashboard:read", "users:read", "users:manage", "users:approve", "campuses:manage", "student:read", "student:import", "case:forwarded:read", "information:forwarded:read", "notifications:read", "messages:read", "messages:send", "messages:broadcast", "reports:read", "audit:read", "profile:contact:read"],
      },
      {
        name: "University Vice President",
        description: "University Vice President account.",
        isGlobal: true,
        perms: ["dashboard:read", "case:forwarded:read", "information:forwarded:read", "notifications:read", "messages:read", "messages:send", "messages:broadcast", "reports:read", "reports:manage", "audit:read", "users:read"],
      },
      {
        name: "President's Office Chairman",
        description: "Chairs the University President's office.",
        isGlobal: true,
        perms: ["dashboard:read", "information:forwarded:read", "notifications:read", "messages:read", "messages:send", "messages:broadcast", "reports:read", "reports:manage", "users:read", "users:approve", "audit:read", "profile:contact:read"],
      },
      {
        name: "President's Office Staff",
        description: "Supports the University President's office.",
        perms: ["dashboard:read", "notifications:read", "messages:read"],
      },
      {
        name: "System Administrator",
        description: "Manages technical configuration and user accounts.",
        perms: ["dashboard:read", "users:manage", "users:read", "users:request", "notifications:read"],
      },
    ];

    const roleMap = new Map<string, string>();
    for (const r of roles) {
      const roleRow = this.insertRow("role", {
        name: r.name,
        description: r.description,
        isGlobal: Boolean(r.isGlobal),
      });
      roleMap.set(r.name, roleRow.id as string);
      for (const permKey of r.perms) {
        const permissionId = permMap.get(permKey);
        if (permissionId) {
          this.insertRow("rolePermission", { roleId: roleRow.id, permissionId });
        }
      }
    }

    const orgUnits = [
      "Peace Values Education",
      "Women Affairs",
      "Media and Communication",
      "Rapid Response and Early Warning",
      "Command Post",
      "Campus Police",
    ];
    const orgUnitMap = new Map<string, string>();
    for (const name of orgUnits) {
      const unit = this.insertRow("organizationalUnit", { name });
      orgUnitMap.set(name, unit.id as string);
    }

    const campuses = [
      { code: "MAIN", name: "Main Campus (Odaya'a)" },
      { code: "CHU", name: "Chichu Campus" },
      { code: "REF", name: "Referral Hospital Campus" },
    ];
    const campusRows = campuses.map((c) => this.insertRow("campus", { ...c, isActive: true }));

    const vpTitles: Array<[number, string]> = [
      [1, "Vice President for Academic Affairs"],
      [2, "Vice President for Research and Community Service"],
      [3, "Vice President for Administration and Development"],
      [4, "Vice President for Student Affairs"],
      [5, "Vice President for Finance and Business Development"],
    ];
    const vpPositions = vpTitles.map(([positionNumber, title]) =>
      this.insertRow("universityVicePresidentPosition", {
        positionNumber,
        title,
        description: "University Vice President position.",
        isActive: true,
      }),
    );

    // Seed demo accounts for all 15 DUPFIMS actor roles without hardcoded credentials.
    // Passwords may be provided via DEMO_*_PASSWORD environment variables or claimed
    // once through the first-run setup flow on the sign-in screen.
    const resolveOptionalHash = (envKey: string, fallbackEnvKey?: string) => {
      const value =
        process.env[envKey]?.trim() ||
        (fallbackEnvKey ? process.env[fallbackEnvKey]?.trim() : undefined);
      return value ? bcrypt.hashSync(value, 10) : "";
    };
    const presidentHash = resolveOptionalHash("DEMO_PRESIDENT_PASSWORD", "DEMO_ACTOR_PASSWORD");
    const adminHash = resolveOptionalHash("DEMO_ADMIN_PASSWORD", "DEMO_ACTOR_PASSWORD");
    const secretaryHash = resolveOptionalHash("DEMO_SECRETARY_PASSWORD", "DEMO_ACTOR_PASSWORD");
    const demoHash = resolveOptionalHash("DEMO_ACTOR_PASSWORD");

    const presidentUser = this.insertRow("user", {
      username: "president",
      email: "president@du.edu.et",
      fullName: "Peace Forum President",
      passwordHash: presidentHash,
      status: "ACTIVE",
      mustChangePassword: false,
      isProtectedAccount: true,
    });
    this.insertRow("userRole", {
      userId: presidentUser.id,
      roleId: roleMap.get("Peace Forum President"),
    });
    this.insertRow("userCampus", {
      userId: presidentUser.id,
      campusId: campusRows[0].id,
      isPrimary: true,
    });

    const secretaryUser = this.insertRow("user", {
      username: "secretary",
      email: "secretary@du.edu.et",
      fullName: "Peace Forum Secretary",
      passwordHash: secretaryHash,
      status: "ACTIVE",
      mustChangePassword: false,
      isProtectedAccount: false,
    });
    this.insertRow("userRole", {
      userId: secretaryUser.id,
      roleId: roleMap.get("Secretary"),
    });
    this.insertRow("userCampus", {
      userId: secretaryUser.id,
      campusId: campusRows[0].id,
      isPrimary: true,
    });

    const adminUser = this.insertRow("user", {
      username: "admin",
      email: "admin@du.edu.et",
      fullName: "System Administrator",
      passwordHash: adminHash,
      status: "ACTIVE",
      mustChangePassword: false,
      isProtectedAccount: true,
    });
    this.insertRow("userRole", {
      userId: adminUser.id,
      roleId: roleMap.get("System Administrator"),
    });

    const additionalActors: Array<{
      username: string;
      fullName: string;
      roleName: string;
      campus?: boolean;
      orgUnit?: string;
      vpPositionIndex?: number;
      delegateFromPresident?: boolean;
    }> = [
      {
        username: "vp",
        fullName: "Peace Forum Vice President",
        roleName: "Peace Forum Vice President",
      },
      {
        username: "representative",
        fullName: "President's Representative",
        roleName: "President's Representative",
        campus: true,
        delegateFromPresident: true,
      },
      {
        username: "peacevalues",
        fullName: "Peace Values Education Coordinator",
        roleName: "Peace Values Education",
        campus: true,
        orgUnit: "Peace Values Education",
      },
      {
        username: "womenaffairs",
        fullName: "Women Affairs Coordinator",
        roleName: "Women Affairs",
        campus: true,
        orgUnit: "Women Affairs",
      },
      {
        username: "media",
        fullName: "Media and Communication Coordinator",
        roleName: "Media and Communication",
        campus: true,
        orgUnit: "Media and Communication",
      },
      {
        username: "earlywarning",
        fullName: "Rapid Response & Early Warning Lead",
        roleName: "Rapid Response and Early Warning",
        campus: true,
        orgUnit: "Rapid Response and Early Warning",
      },
      {
        username: "commandpost",
        fullName: "Command Post Officer",
        roleName: "Command Post",
        campus: true,
        orgUnit: "Command Post",
      },
      {
        username: "campuspolice",
        fullName: "Campus Police Officer",
        roleName: "Campus Police",
        campus: true,
        orgUnit: "Campus Police",
      },
      {
        username: "universitypresident",
        fullName: "Dilla University President",
        roleName: "University President",
      },
      {
        username: "universityvp",
        fullName: "University Vice President",
        roleName: "University Vice President",
        vpPositionIndex: 0,
      },
      {
        username: "chairman",
        fullName: "President's Office Chairman",
        roleName: "President's Office Chairman",
      },
      {
        username: "officestaff",
        fullName: "President's Office Staff",
        roleName: "President's Office Staff",
        campus: true,
      },
    ];

    const createdActors = new Map<string, RecordRow>();
    for (const actor of additionalActors) {
      const user = this.insertRow("user", {
        username: actor.username,
        email: `${actor.username}@du.edu.et`,
        phoneNumber: `+2519110${String(createdActors.size + 10).padStart(4, "0")}`,
        fullName: actor.fullName,
        passwordHash: demoHash,
        status: "ACTIVE",
        mustChangePassword: false,
        isProtectedAccount: false,
      });
      createdActors.set(actor.username, user);
      const roleId = roleMap.get(actor.roleName);
      if (roleId) {
        this.insertRow("userRole", { userId: user.id, roleId });
      }
      if (actor.campus) {
        this.insertRow("userCampus", {
          userId: user.id,
          campusId: campusRows[0].id,
          isPrimary: true,
        });
      }
      if (actor.orgUnit) {
        const orgId = orgUnitMap.get(actor.orgUnit);
        if (orgId) {
          this.insertRow("userOrganizationalUnit", {
            userId: user.id,
            organizationalUnitId: orgId,
          });
        }
      }
      if (actor.vpPositionIndex !== undefined && vpPositions[actor.vpPositionIndex]) {
        vpPositions[actor.vpPositionIndex].assignedUserId = user.id;
      }
      if (actor.delegateFromPresident) {
        const now = Date.now();
        this.insertRow("delegation", {
          grantorId: presidentUser.id,
          delegateId: user.id,
          campusId: campusRows[0].id,
          startsAt: new Date(now - 24 * 60 * 60 * 1000),
          endsAt: new Date(now + 30 * 24 * 60 * 60 * 1000),
        });
      }
    }

    // Link Peace Forum member accounts to student housing/academic details (Block & Dorm)
    const pfMemberProfiles: Array<{
      user: RecordRow | undefined;
      studentId: string;
      sex: "MALE" | "FEMALE";
      campusIndex: number;
      department: string;
      block: string;
      dormitory: string;
      room: string;
      yearOfStudy: number;
    }> = [
      {
        user: presidentUser,
        studentId: "DU/1400/14",
        sex: "MALE",
        campusIndex: 0,
        department: "Peace and Development Studies",
        block: "Block A",
        dormitory: "Dorm 101",
        room: "R-01",
        yearOfStudy: 4,
      },
      {
        user: createdActors.get("vp"),
        studentId: "DU/1403/14",
        sex: "FEMALE",
        campusIndex: 0,
        department: "Law",
        block: "Block B",
        dormitory: "Dorm 204",
        room: "R-02",
        yearOfStudy: 4,
      },
      {
        user: secretaryUser,
        studentId: "DU/1404/15",
        sex: "FEMALE",
        campusIndex: 0,
        department: "Public Administration",
        block: "Block B",
        dormitory: "Dorm 208",
        room: "R-04",
        yearOfStudy: 3,
      },
      {
        user: createdActors.get("representative"),
        studentId: "DU/1405/15",
        sex: "MALE",
        campusIndex: 0,
        department: "Political Science",
        block: "Block C",
        dormitory: "Dorm 302",
        room: "R-03",
        yearOfStudy: 3,
      },
      {
        user: createdActors.get("peacevalues"),
        studentId: "DU/1406/15",
        sex: "MALE",
        campusIndex: 0,
        department: "Civics and Ethical Studies",
        block: "Block C",
        dormitory: "Dorm 305",
        room: "R-01",
        yearOfStudy: 3,
      },
      {
        user: createdActors.get("womenaffairs"),
        studentId: "DU/1407/15",
        sex: "FEMALE",
        campusIndex: 0,
        department: "Sociology",
        block: "Block D",
        dormitory: "Dorm 112",
        room: "R-02",
        yearOfStudy: 3,
      },
      {
        user: createdActors.get("media"),
        studentId: "DU/1408/15",
        sex: "MALE",
        campusIndex: 0,
        department: "Journalism and Communication",
        block: "Block A",
        dormitory: "Dorm 118",
        room: "R-05",
        yearOfStudy: 2,
      },
      {
        user: createdActors.get("earlywarning"),
        studentId: "DU/1409/15",
        sex: "MALE",
        campusIndex: 0,
        department: "Computer Science",
        block: "Block E",
        dormitory: "Dorm 401",
        room: "R-02",
        yearOfStudy: 3,
      },
      {
        user: createdActors.get("commandpost"),
        studentId: "DU/1410/15",
        sex: "MALE",
        campusIndex: 0,
        department: "Management",
        block: "Block E",
        dormitory: "Dorm 406",
        room: "R-03",
        yearOfStudy: 3,
      },
      {
        user: createdActors.get("campuspolice"),
        studentId: "DU/1411/15",
        sex: "MALE",
        campusIndex: 0,
        department: "Criminology & Security",
        block: "Block F",
        dormitory: "Dorm 105",
        room: "R-01",
        yearOfStudy: 4,
      },
    ];

    for (const member of pfMemberProfiles) {
      if (!member.user) continue;
      this.insertRow("student", {
        studentId: member.studentId,
        fullName: member.user.fullName,
        sex: member.sex,
        phoneNumber: member.user.phoneNumber ?? null,
        campusId: campusRows[member.campusIndex]?.id ?? campusRows[0].id,
        department: member.department,
        program: "Regular",
        batch: "2023",
        academicYear: "2026",
        yearOfStudy: member.yearOfStudy,
        block: member.block,
        dormitory: member.dormitory,
        room: member.room,
        userId: member.user.id,
        createdById: presidentUser.id,
      });
    }

    // Sample students & cases for realistic dashboard metrics
    const s1 = this.insertRow("student", {
      studentId: "DU/1401/15",
      fullName: "Abebe Bikila",
      sex: "MALE",
      phoneNumber: "+251911000111",
      campusId: campusRows[0].id,
      department: "Computer Science",
      program: "Regular",
      batch: "2023",
      academicYear: "2026",
      yearOfStudy: 3,
      block: "Block 4",
      dormitory: "Dorm 210",
      createdById: presidentUser.id,
    });
    const s2 = this.insertRow("student", {
      studentId: "DU/1402/15",
      fullName: "Tigist Alemu",
      sex: "FEMALE",
      phoneNumber: "+251911000222",
      campusId: campusRows[1].id,
      department: "Peace and Development Studies",
      program: "Regular",
      batch: "2024",
      academicYear: "2026",
      yearOfStudy: 2,
      block: "Chichu Block 2",
      dormitory: "Dorm 104",
      createdById: presidentUser.id,
    });

    this.insertRow("disciplinaryCase", {
      caseNumber: "PF-2026-0001",
      studentId: s1.id,
      campusId: campusRows[0].id,
      status: "OPEN",
      caseType: "Campus Dialogue Mediation",
      summary: "Dormitory noise dispute referred for peer mediation.",
      location: "Main Campus Block 4",
      reportedBy: "Dormitory Proctor",
      createdById: presidentUser.id,
    });
    this.insertRow("disciplinaryCase", {
      caseNumber: "PF-2026-0002",
      studentId: s2.id,
      campusId: campusRows[1].id,
      status: "RESOLVED",
      caseType: "Community Conduct",
      summary: "Resolved campus library scheduling conflict.",
      location: "Chichu Library",
      reportedBy: "Library Coordinator",
      decision: "Resolved amicably with mutual agreement.",
      resolvedAt: new Date(),
      createdById: presidentUser.id,
    });

    this.insertRow("informationSubmission", {
      title: "Upcoming Peace Forum Orientation Week",
      content: "Preparation schedule for incoming freshman peace awareness orientation.",
      category: "Event",
      priority: "NORMAL",
      status: "PENDING",
      campusId: campusRows[0].id,
      createdById: presidentUser.id,
    });

    this.insertRow("notification", {
      recipientId: presidentUser.id,
      title: "Welcome to DUPFIMS (Local Demo Mode)",
      message: "Signed in with seeded in-memory data. Connect Cloud SQL for persistent storage.",
    });
    this.insertRow("notification", {
      recipientId: secretaryUser.id,
      title: "Welcome to DUPFIMS (Local Demo Mode)",
      message: "Signed in as Secretary for Main Campus (Odaya'a).",
    });

    this.insertRow("auditLog", {
      actorId: adminUser.id,
      campusId: campusRows[0].id,
      action: "SYSTEM_INITIALIZED",
      entityType: "Campus",
      entityId: campusRows[0].id as string,
      detail: { mode: "in-memory-mock" },
    });
  }
}

const globalForMockPrisma = globalThis as unknown as {
  dupfimsMockStore?: InMemoryPrismaStore;
};

export function createMockPrismaClient(): PrismaClient {
  if (!globalForMockPrisma.dupfimsMockStore) {
    globalForMockPrisma.dupfimsMockStore = new InMemoryPrismaStore();
  }
  const store = globalForMockPrisma.dupfimsMockStore;

  const clientObj: Record<string, unknown> = {
    $transaction: async (fnOrArray: unknown) => {
      if (typeof fnOrArray === "function") {
        return (fnOrArray as (tx: PrismaClient) => Promise<unknown>)(
          proxyClient,
        );
      }
      if (Array.isArray(fnOrArray)) {
        return Promise.all(fnOrArray);
      }
      return [];
    },
    $queryRaw: async (strings: TemplateStringsArray) => {
      const sql = strings.join(" ").toLowerCase();
      if (sql.includes("select 1")) {
        return [{ ok: 1 }];
      }
      return [];
    },
    $executeRaw: async () => 0,
    $connect: async () => {},
    $disconnect: async () => {},
  };

  for (const model of Object.keys(MODEL_DEFAULTS)) {
    clientObj[model] = store.createModelDelegate(model);
  }

  const proxyClient = clientObj as unknown as PrismaClient;
  return proxyClient;
}
