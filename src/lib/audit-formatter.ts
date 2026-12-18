export type FormattedAuditDetail = {
  category: string;
  actionLabel: string;
  summary: string;
  changes: Array<{ label: string; value: string }>;
};

const HIDDEN_TECHNICAL_KEYS = new Set([
  "id",
  "actorId",
  "userId",
  "approvedUserId",
  "assignedUserId",
  "requestId",
  "positionId",
  "fromPositionId",
  "toPositionId",
  "campusId",
  "organizationalUnitId",
  "conversationId",
  "predecessorUserId",
  "successorUserId",
  "addedUserIds",
  "creator",
  "requester",
  "approver",
  "timestamp",
  "previousRoles",
  "filters",
]);

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Active",
  INACTIVE: "Inactive",
  SUSPENDED: "Suspended",
  LOCKED: "Locked",
  ARCHIVED: "Archived",
  PENDING: "Pending",
  PENDING_APPROVAL: "Pending approval",
  PENDING_AUTHORIZATION: "Pending authorization",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  RETURNED: "Returned",
  RETURNED_FOR_CORRECTION: "Returned for correction",
  DETAILS_REQUESTED: "More details requested",
  REVIEWED: "Reviewed",
  ACTIONED: "Actioned",
  OPEN: "Open",
  UNDER_INVESTIGATION: "Under investigation",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
};

const ACTION_CATEGORIES: Record<string, string> = {
  LOGIN: "Authentication",
  LOGOUT: "Authentication",
  LOGIN_FAILED: "Authentication",
  ACCOUNT_LOCKED: "Authentication",
  ACCOUNT_UNLOCKED: "Authentication",
  PASSWORD_CHANGED: "Authentication",
  USER_PASSWORD_RESET: "Account Security",
  PASSWORD_RESET_TOKEN_ISSUED: "Account Security",
  USER_ROLE_CHANGED: "Role & Governance",
  PEACE_FORUM_PRESIDENT_SUCCESSION: "Role & Governance",
  USER_ACTIVATED: "Account Lifecycle",
  USER_AUTHORIZED_ACTIVATED: "Account Lifecycle",
  USER_DEACTIVATED: "Account Lifecycle",
  USER_SUSPENDED: "Account Lifecycle",
  USER_ARCHIVED: "Account Lifecycle",
  USER_REJECTED: "Account Lifecycle",
  USER_UPDATED: "Account Lifecycle",
  USER_RENAMED: "Account Lifecycle",
  USERS_EXPORTED: "Directory & Exports",
  EXECUTIVE_DIRECTORY_ACCESSED: "Directory & Exports",
  PROFILE_VIEWED: "Profiles",
  PROFILE_UPDATED: "Profiles",
  PROFILE_PHOTO_VIEWED: "Profiles",
  PROFILE_PHOTO_UPDATED: "Profiles",
  PROFILE_PHOTO_REMOVED: "Profiles",
  ACCOUNT_REQUEST_SUBMITTED: "Account Approvals",
  ACCOUNT_REQUEST_RESUBMITTED: "Account Approvals",
  ACCOUNT_REQUEST_APPROVED: "Account Approvals",
  ACCOUNT_REQUEST_REJECTED: "Account Approvals",
  ACCOUNT_REQUEST_RETURNED_FOR_CORRECTION: "Account Approvals",
  CAMPUS_CREATED: "Campus Management",
  CAMPUS_UPDATED: "Campus Management",
  CAMPUS_ACTIVATED: "Campus Management",
  CAMPUS_DEACTIVATED: "Campus Management",
  POSITION_UPDATED: "Leadership Positions",
  POSITION_TITLE_CHANGED: "Leadership Positions",
  POSITION_DESCRIPTION_CHANGED: "Leadership Positions",
  POSITION_ASSIGNED: "Leadership Positions",
  POSITION_REASSIGNED: "Leadership Positions",
  POSITION_ACTIVATED: "Leadership Positions",
  POSITION_DEACTIVATED: "Leadership Positions",
  INFORMATION_SUBMITTED: "Information Flow",
  INFORMATION_RESUBMITTED: "Information Flow",
  INFORMATION_APPROVED: "Information Flow",
  INFORMATION_REJECTED: "Information Flow",
  INFORMATION_RETURNED: "Information Flow",
  INFORMATION_DETAILS_REQUESTED: "Information Flow",
  INFORMATION_FORWARDED: "Information Flow",
  INFORMATION_UNIVERSITY_APPROVED: "Information Flow",
  MESSAGE_SENT: "Messaging",
  CHAT_MESSAGE_SENT: "Messaging",
  CHAT_MESSAGE_SUBMITTED_FOR_APPROVAL: "Messaging",
  CHAT_MESSAGE_APPROVED: "Messaging",
  CHAT_MESSAGE_REJECTED: "Messaging",
  CONVERSATION_CREATED: "Messaging",
  DIRECT_CONVERSATION_CREATED: "Messaging",
  CONVERSATION_PARTICIPANTS_ADDED: "Messaging",
  CONVERSATION_PERMISSIONS_UPDATED: "Messaging",
  CALL_STARTED: "Messaging",
  CALL_ENDED: "Messaging",
  DISCIPLINARY_CASE_EXPORTED: "Disciplinary Cases",
  DISCIPLINARY_CASES_EXPORTED: "Disciplinary Cases",
};

const ACTION_TITLES: Record<string, string> = {
  LOGIN: "Signed in",
  LOGOUT: "Signed out",
  LOGIN_FAILED: "Failed sign-in attempt",
  ACCOUNT_LOCKED: "Account locked after failed sign-ins",
  ACCOUNT_UNLOCKED: "Account unlocked",
  PASSWORD_CHANGED: "Password changed",
  USER_PASSWORD_RESET: "Temporary password reset",
  USER_ROLE_CHANGED: "Account role changed",
  USER_ACTIVATED: "Account activated",
  USER_AUTHORIZED_ACTIVATED: "Account authorized and activated",
  USER_DEACTIVATED: "Account deactivated",
  USER_SUSPENDED: "Account suspended",
  USER_ARCHIVED: "Account archived",
  USER_REJECTED: "Account request rejected",
  USER_UPDATED: "Account details updated",
  USER_RENAMED: "Account username changed",
  USERS_EXPORTED: "User accounts exported",
  EXECUTIVE_DIRECTORY_ACCESSED: "Peace Forum members directory viewed",
  PROFILE_VIEWED: "Profile viewed",
  PROFILE_UPDATED: "Profile updated",
  PROFILE_PHOTO_VIEWED: "Profile photo viewed",
  PROFILE_PHOTO_UPDATED: "Profile photo updated",
  PROFILE_PHOTO_REMOVED: "Profile photo removed",
  ACCOUNT_REQUEST_SUBMITTED: "Account request submitted",
  ACCOUNT_REQUEST_RESUBMITTED: "Account request resubmitted",
  ACCOUNT_REQUEST_APPROVED: "Account request approved",
  ACCOUNT_REQUEST_REJECTED: "Account request rejected",
  ACCOUNT_REQUEST_RETURNED_FOR_CORRECTION: "Account request returned for correction",
  CAMPUS_CREATED: "Campus created",
  CAMPUS_UPDATED: "Campus updated",
  CAMPUS_ACTIVATED: "Campus activated",
  CAMPUS_DEACTIVATED: "Campus deactivated",
  POSITION_UPDATED: "Vice President position updated",
  POSITION_TITLE_CHANGED: "Vice President position title changed",
  POSITION_DESCRIPTION_CHANGED: "Vice President position description changed",
  POSITION_ASSIGNED: "Vice President position assigned",
  POSITION_REASSIGNED: "Vice President position reassigned",
  POSITION_ACTIVATED: "Vice President position activated",
  POSITION_DEACTIVATED: "Vice President position deactivated",
  PEACE_FORUM_PRESIDENT_SUCCESSION: "Peace Forum Presidency transferred",
  INFORMATION_SUBMITTED: "Information submitted",
  INFORMATION_RESUBMITTED: "Information resubmitted",
  INFORMATION_APPROVED: "Information approved by Peace Forum",
  INFORMATION_REJECTED: "Information rejected",
  INFORMATION_RETURNED: "Information returned for correction",
  INFORMATION_DETAILS_REQUESTED: "Additional information details requested",
  INFORMATION_FORWARDED: "Information forwarded to university leadership",
  INFORMATION_UNIVERSITY_APPROVED: "Forwarded information approved and distributed",
  MESSAGE_SENT: "Direct message sent",
  CHAT_MESSAGE_SENT: "Conversation message sent",
  CHAT_MESSAGE_SUBMITTED_FOR_APPROVAL: "Broadcast submitted for approval",
  CONVERSATION_CREATED: "Group conversation created",
  DIRECT_CONVERSATION_CREATED: "Direct conversation started",
  CONVERSATION_PARTICIPANTS_ADDED: "Participants added to group conversation",
  CONVERSATION_PERMISSIONS_UPDATED: "Group member visibility permission updated",
  CALL_STARTED: "Voice or video call started",
  CALL_ENDED: "Voice or video call ended",
  DISCIPLINARY_CASE_EXPORTED: "Disciplinary case exported",
  DISCIPLINARY_CASES_EXPORTED: "Disciplinary cases exported",
};

const FIELD_LABELS: Record<string, string> = {
  username: "Username",
  fullName: "Full name",
  email: "Email",
  phoneNumber: "Phone number",
  role: "Role",
  newRole: "New role",
  previousRole: "Previous role",
  campus: "Campus",
  code: "Campus code",
  name: "Name",
  title: "Title",
  category: "Category",
  priority: "Priority",
  decision: "Decision",
  reason: "Reason",
  note: "Note",
  format: "Format",
  rowCount: "Records exported",
  returned: "Members viewed",
  attempts: "Attempts",
  fields: "Updated fields",
  previousTitle: "Previous title",
  newTitle: "New title",
  previousStatus: "Previous status",
  newStatus: "New status",
  status: "Status",
  assignedUsername: "Assigned account",
  predecessorUsername: "Previous president",
  successorUsername: "New president",
  participantCount: "Participants",
  addedCount: "Added participants",
  membersVisibleToMembers: "Members visible to group",
  callMode: "Call type",
  conversationType: "Conversation type",
  durationSeconds: "Duration (seconds)",
  studentId: "Student ID",
  caseNumber: "Case number",
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function readString(detail: Record<string, unknown> | null, key: string): string | null {
  if (!detail) return null;
  const val = detail[key];
  if (typeof val === "string" && val.trim()) return val.trim();
  if (typeof val === "number") return String(val);
  return null;
}

function humanizeStatus(value: string): string {
  return STATUS_LABELS[value] ?? value.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

function humanizeCode(code: string): string {
  return code
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function humanizeFieldKey(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/^./, (c) => c.toUpperCase());
}

function formatReadableValue(key: string, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (key.toLowerCase().includes("status") || key === "decision") {
      return humanizeStatus(value);
    }
    if (key.toLowerCase().includes("until") || key.toLowerCase().includes("at")) {
      const parsed = new Date(value);
      if (!Number.isNaN(parsed.getTime()) && value.includes("T")) {
        return parsed.toLocaleString();
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    const items = value
      .map((item) => (typeof item === "string" || typeof item === "number" ? String(item) : null))
      .filter((item): item is string => Boolean(item));
    return items.length > 0 ? items.map((item) => humanizeFieldKey(item)).join(", ") : null;
  }
  return null;
}

export function auditCategoryFor(action: string, entityType?: string): string {
  if (ACTION_CATEGORIES[action]) return ACTION_CATEGORIES[action];
  if (action.startsWith("CASE_") || entityType === "DisciplinaryCase") return "Disciplinary Cases";
  if (action.startsWith("STUDENT_") || entityType === "Student") return "Peace Forum Members";
  if (action.startsWith("INFORMATION_") || entityType === "InformationSubmission") return "Information Flow";
  if (action.startsWith("REPORT_") || entityType === "Report") return "Reports";
  if (action.startsWith("CAMPUS_") || entityType === "Campus") return "Campus Management";
  if (action.startsWith("DELEGATION_") || entityType === "Delegation") return "Delegations";
  if (action.startsWith("ACCOUNT_REQUEST_") || entityType === "UserAccountRequest") return "Account Approvals";
  if (action.startsWith("USER_") || entityType === "User") return "Account Lifecycle";
  return "System Activity";
}

export function auditActionTitle(action: string): string {
  return ACTION_TITLES[action] ?? humanizeCode(action);
}

export function formatAuditEntry(
  action: string,
  detailValue: unknown,
  entityType?: string,
): FormattedAuditDetail {
  const detail = asRecord(detailValue);
  const category = auditCategoryFor(action, entityType);
  const actionLabel = auditActionTitle(action);
  const changes: Array<{ label: string; value: string }> = [];

  const prevRole = readString(detail, "previousRole");
  const nextRole = readString(detail, "newRole") ?? readString(detail, "role");
  const prevStatus = readString(detail, "previousStatus");
  const nextStatus = readString(detail, "newStatus") ?? readString(detail, "status");
  const username = readString(detail, "username");
  const reason = readString(detail, "reason") ?? readString(detail, "note");
  const title = readString(detail, "title");
  const prevTitle = readString(detail, "previousTitle");
  const newTitle = readString(detail, "newTitle");
  const campus = readString(detail, "campus");

  let summary = "";

  switch (action) {
    case "USER_ROLE_CHANGED": {
      if (prevRole && nextRole) {
        summary = `Account role changed from ${prevRole} to ${nextRole}.`;
      } else if (nextRole) {
        summary = `Account role assigned as ${nextRole}.`;
      } else {
        summary = "Account role updated.";
      }
      if (prevRole) changes.push({ label: "Previous role", value: prevRole });
      if (nextRole) changes.push({ label: "New role", value: nextRole });
      if (reason) changes.push({ label: "Reason", value: reason });
      break;
    }
    case "USER_SUSPENDED":
    case "USER_ACTIVATED":
    case "USER_DEACTIVATED":
    case "USER_ARCHIVED":
    case "USER_AUTHORIZED_ACTIVATED":
    case "USER_REJECTED": {
      const target = username ? `@${username}` : "Account";
      if (prevStatus && nextStatus) {
        summary = `${target} status changed from ${humanizeStatus(prevStatus)} to ${humanizeStatus(nextStatus)}.`;
      } else if (nextStatus) {
        summary = `${target} status updated to ${humanizeStatus(nextStatus)}.`;
      } else {
        summary = `${actionLabel}.`;
      }
      if (nextRole) changes.push({ label: "Role", value: nextRole });
      if (reason) changes.push({ label: "Reason", value: reason });
      break;
    }
    case "ACCOUNT_REQUEST_SUBMITTED":
    case "ACCOUNT_REQUEST_RESUBMITTED":
    case "ACCOUNT_REQUEST_APPROVED":
    case "ACCOUNT_REQUEST_REJECTED":
    case "ACCOUNT_REQUEST_RETURNED_FOR_CORRECTION": {
      const verb =
        action === "ACCOUNT_REQUEST_SUBMITTED"
          ? "submitted"
          : action === "ACCOUNT_REQUEST_RESUBMITTED"
            ? "resubmitted"
            : action === "ACCOUNT_REQUEST_APPROVED"
              ? "approved"
              : action === "ACCOUNT_REQUEST_REJECTED"
                ? "rejected"
                : "returned for correction";
      const subject = username ? `@${username}` : "applicant";
      const rolePart = nextRole ? ` for ${nextRole}` : "";
      summary = `Account request for ${subject}${rolePart} was ${verb}.`;
      if (campus) changes.push({ label: "Campus", value: campus });
      if (prevStatus && nextStatus) {
        changes.push({
          label: "Request status",
          value: `${humanizeStatus(prevStatus)} → ${humanizeStatus(nextStatus)}`,
        });
      }
      if (reason) changes.push({ label: "Reason", value: reason });
      break;
    }
    case "CAMPUS_CREATED":
    case "CAMPUS_UPDATED":
    case "CAMPUS_ACTIVATED":
    case "CAMPUS_DEACTIVATED": {
      const code = readString(detail, "code");
      const name = readString(detail, "name");
      const label = name ? (code ? `${name} (${code})` : name) : code ?? "Campus";
      const verb =
        action === "CAMPUS_CREATED"
          ? "created"
          : action === "CAMPUS_ACTIVATED"
            ? "activated"
            : action === "CAMPUS_DEACTIVATED"
              ? "deactivated"
              : "updated";
      summary = `Campus ${label} was ${verb}.`;
      break;
    }
    case "POSITION_TITLE_CHANGED":
    case "POSITION_UPDATED":
    case "POSITION_DESCRIPTION_CHANGED": {
      if (prevTitle && newTitle && prevTitle !== newTitle) {
        summary = `Position title changed from "${prevTitle}" to "${newTitle}".`;
      } else {
        summary = "Vice President position details were updated.";
      }
      break;
    }
    case "POSITION_ASSIGNED":
    case "POSITION_REASSIGNED": {
      const assignedUsername = readString(detail, "assignedUsername");
      summary = assignedUsername
        ? `Vice President position assigned to @${assignedUsername}.`
        : "Vice President position assignment updated.";
      if (reason) changes.push({ label: "Reason", value: reason });
      break;
    }
    case "PEACE_FORUM_PRESIDENT_SUCCESSION": {
      const pred = readString(detail, "predecessorUsername");
      const succ = readString(detail, "successorUsername");
      summary =
        pred && succ
          ? `Peace Forum Presidency transferred from @${pred} to @${succ}.`
          : "Peace Forum Presidency transferred.";
      if (reason) changes.push({ label: "Reason", value: reason });
      break;
    }
    case "INFORMATION_SUBMITTED":
    case "INFORMATION_RESUBMITTED":
    case "INFORMATION_APPROVED":
    case "INFORMATION_REJECTED":
    case "INFORMATION_RETURNED":
    case "INFORMATION_DETAILS_REQUESTED":
    case "INFORMATION_FORWARDED":
    case "INFORMATION_UNIVERSITY_APPROVED": {
      const itemLabel = title ? `"${title}"` : "Information submission";
      const verb =
        action === "INFORMATION_SUBMITTED"
          ? "was submitted"
          : action === "INFORMATION_RESUBMITTED"
            ? "was resubmitted"
            : action === "INFORMATION_APPROVED"
              ? "was approved by Peace Forum leadership"
              : action === "INFORMATION_REJECTED"
                ? "was rejected"
                : action === "INFORMATION_RETURNED"
                  ? "was returned for correction"
                  : action === "INFORMATION_DETAILS_REQUESTED"
                    ? "had additional details requested"
                    : action === "INFORMATION_FORWARDED"
                      ? "was formally forwarded to university leadership"
                      : "was approved by the University President and distributed";
      summary = `${itemLabel} ${verb}.`;
      const categoryVal = readString(detail, "category");
      const priorityVal = readString(detail, "priority");
      if (categoryVal) changes.push({ label: "Category", value: categoryVal });
      if (priorityVal) changes.push({ label: "Priority", value: humanizeStatus(priorityVal) });
      if (reason) changes.push({ label: "Note", value: reason });
      break;
    }
    case "EXECUTIVE_DIRECTORY_ACCESSED": {
      const returned = readString(detail, "returned");
      summary = returned
        ? `Viewed Peace Forum members directory (${returned} member${returned === "1" ? "" : "s"}).`
        : "Viewed Peace Forum members directory.";
      break;
    }
    case "USERS_EXPORTED": {
      const format = readString(detail, "format");
      const rowCount = readString(detail, "rowCount");
      summary = `Exported ${rowCount ?? "authorized"} user account record${rowCount === "1" ? "" : "s"}${format ? ` as ${format.toUpperCase()}` : ""}.`;
      break;
    }
    case "DISCIPLINARY_CASE_EXPORTED":
    case "DISCIPLINARY_CASES_EXPORTED": {
      const format = readString(detail, "format");
      const caseNumber = readString(detail, "caseNumber");
      const count = readString(detail, "count");
      if (caseNumber) {
        summary = `Exported disciplinary case ${caseNumber}${format ? ` as ${format.toUpperCase()}` : ""}.`;
      } else {
        summary = `Exported ${count ?? "matching"} disciplinary case${count === "1" ? "" : "s"}${format ? ` as ${format.toUpperCase()}` : ""}.`;
      }
      break;
    }
    case "PROFILE_UPDATED": {
      const fieldsVal = detail?.fields;
      const readableFields = formatReadableValue("fields", fieldsVal);
      summary = readableFields
        ? `Updated profile details (${readableFields}).`
        : "Updated profile details.";
      break;
    }
    case "LOGIN": {
      summary =
        prevStatus === "LOCKED"
          ? "Signed in and automatically unlocked account."
          : "Signed in to account.";
      break;
    }
    case "LOGIN_FAILED": {
      const attempts = readString(detail, "attempts");
      summary = attempts
        ? `Failed sign-in attempt (attempt ${attempts}).`
        : "Failed sign-in attempt.";
      break;
    }
    case "ACCOUNT_LOCKED": {
      const until = formatReadableValue("lockedUntil", detail?.lockedUntil);
      summary = until
        ? `Account temporarily locked until ${until} after repeated failed sign-in attempts.`
        : "Account temporarily locked after repeated failed sign-in attempts.";
      break;
    }
    default: {
      if (prevStatus && nextStatus && prevStatus !== nextStatus) {
        summary = `${actionLabel}: status changed from ${humanizeStatus(prevStatus)} to ${humanizeStatus(nextStatus)}.`;
      } else if (title) {
        summary = `${actionLabel}: "${title}".`;
      } else {
        summary = `${actionLabel}.`;
      }
      if (detail) {
        for (const [key, value] of Object.entries(detail)) {
          if (HIDDEN_TECHNICAL_KEYS.has(key) || key.endsWith("Id")) continue;
          const formatted = formatReadableValue(key, value);
          if (!formatted) continue;
          changes.push({ label: humanizeFieldKey(key), value: formatted });
        }
      }
      break;
    }
  }

  return {
    category,
    actionLabel,
    summary,
    changes: changes.slice(0, 5),
  };
}
