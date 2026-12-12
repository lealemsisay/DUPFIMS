export type AuditChangeItem = {
  field: string;
  from?: string;
  to?: string;
};

export type AuditDetailAttribute = {
  label: string;
  value: string;
};

export type FormattedAuditEvent = {
  category: string;
  title: string;
  summary: string;
  changes: AuditChangeItem[];
  attributes: AuditDetailAttribute[];
};

const FIELD_LABELS: Record<string, string> = {
  fullName: "Full name",
  username: "Username",
  email: "Email address",
  phoneNumber: "Phone number",
  role: "Account role",
  roleName: "Role",
  previousRole: "Previous role",
  newRole: "New role",
  status: "Account status",
  previousStatus: "Previous status",
  newStatus: "New status",
  campus: "Campus",
  campusId: "Campus",
  department: "Department",
  program: "Program",
  batch: "Batch",
  academicYear: "Academic year",
  yearOfStudy: "Year of study",
  block: "Block",
  dormitory: "Dormitory",
  room: "Room",
  reason: "Reason",
  note: "Note",
  forwardReason: "Forwarding reason",
  decision: "Decision",
  findings: "Findings",
  title: "Title",
  summary: "Summary",
  category: "Category",
  priority: "Priority",
  format: "Export format",
  rowCount: "Records exported",
  fileName: "File name",
  caseNumber: "Case number",
  studentId: "Student ID",
  isActive: "Active status",
  code: "Campus code",
  name: "Name",
  recipientCount: "Recipients notified",
  recipients: "Recipients",
  recipientNames: "Recipients",
  fields: "Updated fields",
  returned: "Records viewed",
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function humanizeKey(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/^./, (char) => char.toUpperCase());
}

function formatScalar(value: unknown): string {
  if (value === null || value === undefined || value === "") return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    const items = value
      .map((item) => formatScalar(item))
      .filter((item) => item && item !== "None");
    return items.length > 0 ? items.join(", ") : "None";
  }
  const obj = asRecord(value);
  if (obj) {
    if ("before" in obj || "after" in obj) {
      return `${formatScalar(obj.before)} to ${formatScalar(obj.after)}`;
    }
    const parts = Object.entries(obj)
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .slice(0, 4)
      .map(([k, v]) => `${humanizeKey(k)}: ${formatScalar(v)}`);
    return parts.length > 0 ? parts.join("; ") : "Updated";
  }
  return String(value);
}

function humanizeAction(action: string): string {
  return action
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function categoryForAction(action: string, entityType?: string): string {
  const token = `${action} ${entityType ?? ""}`.toUpperCase();
  if (/ROLE|PERMISSION/.test(token)) return "Roles & Permissions";
  if (/LOGIN|LOGOUT|SESSION|PASSWORD|UNLOCK/.test(token)) return "Authentication";
  if (/USER|ACCOUNT|PROVISION|DELEGATION|CHAIRMAN|SUCCESSION|POSITION/.test(token)) {
    return "Accounts & Governance";
  }
  if (/STUDENT/.test(token)) return "Peace Forum Members";
  if (/CASE|DISCIPLINARY|EVIDENCE|FINDINGS|DECISION|INVESTIGATOR|RESOLVER/.test(token)) {
    return "Disciplinary Cases";
  }
  if (/INFORMATION|FORWARDED_TO_LEADERSHIP|PRESIDENT_APPROVED/.test(token)) {
    return "Information Flow";
  }
  if (/CAMPUS/.test(token)) return "Campus Management";
  if (/REPORT/.test(token)) return "Reports";
  if (/MESSAGE|CHAT/.test(token)) return "Messaging";
  if (/PROFILE/.test(token)) return "Profile";
  if (/CUSTOM_FIELD|EXPORT|AUDIT/.test(token)) return "System & Audit";
  return "General Activity";
}

function str(detail: Record<string, unknown> | null, ...keys: string[]): string | undefined {
  if (!detail) return undefined;
  for (const key of keys) {
    const value = detail[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

export function formatAuditEvent(entry: {
  action: string;
  entityType?: string | null;
  detail?: unknown;
  actorName?: string | null;
}): FormattedAuditEvent {
  const action = entry.action.toUpperCase();
  const detail = asRecord(entry.detail);
  const category = categoryForAction(action, entry.entityType ?? undefined);
  const changes: AuditChangeItem[] = [];
  const attributes: AuditDetailAttribute[] = [];

  const changesObj = asRecord(detail?.changes);
  if (changesObj) {
    for (const [field, rawChange] of Object.entries(changesObj)) {
      const pair = asRecord(rawChange);
      if (pair && ("before" in pair || "after" in pair || "from" in pair || "to" in pair)) {
        changes.push({
          field: humanizeKey(field),
          from: formatScalar(pair.before ?? pair.from),
          to: formatScalar(pair.after ?? pair.to),
        });
      }
    }
  }

  let title = humanizeAction(action);
  let summary = "";

  switch (action) {
    case "USER_ROLE_CHANGED":
    case "USER_ROLE_ASSIGNED": {
      const prevRole = str(detail, "previousRole", "fromRole", "oldRole", "previousRoleName");
      const nextRole = str(detail, "newRole", "toRole", "roleName", "role");
      title = "Account role changed";
      if (prevRole && nextRole) {
        summary = `Account role changed from ${prevRole} to ${nextRole}.`;
        changes.push({ field: "Role", from: prevRole, to: nextRole });
      } else if (nextRole) {
        summary = `Account role assigned as ${nextRole}.`;
        changes.push({ field: "Role", to: nextRole });
      } else {
        summary = "Account role assignment updated.";
      }
      const reason = str(detail, "reason");
      if (reason) attributes.push({ label: "Reason", value: reason });
      break;
    }

    case "USERNAME_CHANGED": {
      const prev = str(detail, "previousUsername", "previous", "before");
      const next = str(detail, "newUsername", "username", "after");
      title = "Username changed";
      if (prev && next) {
        summary = `Account username changed from @${prev} to @${next}.`;
        changes.push({ field: "Username", from: `@${prev}`, to: `@${next}` });
      } else {
        summary = "Account username was updated.";
      }
      break;
    }

    case "USER_SUSPENDED": {
      title = "Account suspended";
      const prev = str(detail, "previousStatus") ?? "Active";
      summary = `Account status changed from ${prev} to Suspended.`;
      changes.push({ field: "Status", from: prev, to: "SUSPENDED" });
      const reason = str(detail, "reason");
      if (reason) attributes.push({ label: "Reason", value: reason });
      break;
    }

    case "USER_ACTIVATED":
    case "USER_AUTHORIZED_ACTIVATED": {
      title = "Account activated";
      const role = str(detail, "roleName", "role");
      summary = role
        ? `Account activated and provisioned with the ${role} role.`
        : "User account was activated.";
      changes.push({ field: "Status", to: "ACTIVE" });
      break;
    }

    case "USER_REJECTED": {
      title = "Account request rejected";
      const reason = str(detail, "reason");
      summary = reason
        ? `Account request was rejected: ${reason}.`
        : "Account request was rejected.";
      if (reason) attributes.push({ label: "Reason", value: reason });
      break;
    }

    case "USER_UPDATED": {
      title = "Account details updated";
      summary =
        changes.length > 0
          ? `Updated ${changes.map((item) => item.field.toLowerCase()).join(", ")}.`
          : "User account profile details were updated.";
      break;
    }

    case "ACCOUNT_REQUEST_SUBMITTED":
    case "SUBMITTED": {
      const targetRole = str(detail, "requestedRole", "roleName", "role");
      const cat = str(detail, "category");
      if (cat || entry.entityType === "InformationSubmission") {
        title = "Information submitted";
        summary = cat
          ? `Submitted ${cat.toLowerCase()} for review.`
          : "Submitted a new Peace Forum information item.";
      } else {
        title = "Account request submitted";
        summary = targetRole
          ? `Submitted account creation request for ${targetRole}.`
          : "Submitted a new account creation request for approval.";
      }
      break;
    }

    case "ACCOUNT_REQUEST_RESUBMITTED":
    case "RESUBMITTED": {
      title = entry.entityType === "InformationSubmission" ? "Information resubmitted" : "Account request resubmitted";
      summary =
        entry.entityType === "InformationSubmission"
          ? "Updated and resubmitted information after feedback."
          : "Updated and resubmitted account creation request after correction feedback.";
      break;
    }

    case "FORWARDED_TO_PRESIDENT": {
      title = "Disciplinary case forwarded";
      const caseNum = str(detail, "caseNumber");
      const reason = str(detail, "forwardReason", "reason");
      summary = caseNum
        ? `Disciplinary case ${caseNum} was forwarded to the University President.`
        : "Disciplinary case was forwarded to the University President.";
      if (reason) attributes.push({ label: "Reason", value: reason });
      break;
    }

    case "CASE_STATUS_CHANGED": {
      title = "Case status changed";
      const prev = str(detail, "previousStatus", "from");
      const next = str(detail, "newStatus", "to", "status");
      if (prev && next) {
        summary = `Case status changed from ${prev} to ${next}.`;
        changes.push({ field: "Status", from: prev, to: next });
      } else {
        summary = "Disciplinary case status updated.";
      }
      const reason = str(detail, "reason", "note");
      if (reason) attributes.push({ label: "Reason", value: reason });
      break;
    }

    case "CASE_REGISTERED": {
      title = "Disciplinary case registered";
      const caseNum = str(detail, "caseNumber");
      summary = caseNum
        ? `Registered disciplinary case ${caseNum}.`
        : "Registered a new disciplinary case.";
      break;
    }

    case "INFORMATION_SUBMITTED":
      title = "Information submitted";
      summary = "Submitted new Peace Forum information to the workspace.";
      break;

    case "INFORMATION_RESUBMITTED":
      title = "Information resubmitted";
      summary = "Resubmitted corrected information for Peace Forum review.";
      break;

    case "INFORMATION_APPROVED":
      title = "Information approved";
      summary = "Approved Peace Forum information submission.";
      break;

    case "INFORMATION_REJECTED":
    case "INFORMATION_RETURNED":
    case "INFORMATION_DETAILS_REQUESTED": {
      title = humanizeAction(action);
      const note = str(detail, "note");
      summary = note ? `${title}: ${note}` : `${title}.`;
      break;
    }

    case "INFORMATION_FORWARDED":
    case "FORWARDED_TO_LEADERSHIP": {
      title = "Information forwarded to leadership";
      const infoTitle = str(detail, "title");
      const note = str(detail, "note");
      summary = infoTitle
        ? `Peace Forum President formally forwarded "${infoTitle}" to University Leadership.`
        : "Information formally forwarded to University Leadership.";
      if (note) attributes.push({ label: "Note", value: note });
      break;
    }

    case "INFORMATION_PRESIDENT_APPROVED":
    case "PRESIDENT_APPROVED_DISTRIBUTED": {
      title = "Forwarded information distributed";
      const infoTitle = str(detail, "title");
      const count = typeof detail?.recipientCount === "number" ? detail.recipientCount : undefined;
      summary = infoTitle
        ? `University President approved and distributed "${infoTitle}"${count ? ` to ${count} recipient(s)` : ""}.`
        : "University President approved and distributed forwarded information.";
      break;
    }

    case "CAMPUS_CREATED": {
      title = "Campus created";
      const code = str(detail, "code");
      const name = str(detail, "name");
      summary = name ? `Created campus ${name}${code ? ` (${code})` : ""}.` : "Created a new campus.";
      break;
    }

    case "CAMPUS_UPDATED": {
      title = "Campus updated";
      const name = str(detail, "name");
      if (typeof detail?.isActive === "boolean" && detail.previousActive !== undefined) {
        const from = detail.previousActive ? "Active" : "Inactive";
        const to = detail.isActive ? "Active" : "Inactive";
        changes.push({ field: "Campus status", from, to });
        summary = `${name ?? "Campus"} status changed from ${from} to ${to}.`;
      } else {
        summary = name ? `Updated details for campus ${name}.` : "Updated campus settings.";
      }
      break;
    }

    case "STUDENT_REGISTERED": {
      title = "Member record registered";
      const studentId = str(detail, "studentId");
      const fullName = str(detail, "fullName");
      summary = fullName
        ? `Registered ${fullName}${studentId ? ` (${studentId})` : ""}.`
        : "Registered a new student member record.";
      break;
    }

    case "STUDENT_UPDATED": {
      title = "Member record updated";
      const fields = Array.isArray(detail?.fields) ? detail.fields.map(String) : [];
      summary =
        changes.length > 0
          ? `Updated ${changes.map((item) => item.field.toLowerCase()).join(", ")}.`
          : fields.length > 0
            ? `Updated fields: ${fields.map(humanizeKey).join(", ")}.`
            : "Updated student member record.";
      break;
    }

    case "REPORT_STATUS_CHANGED": {
      title = "Report status changed";
      const prev = str(detail, "previousStatus");
      const next = str(detail, "newStatus");
      if (prev && next) {
        summary = `Report status changed from ${prev} to ${next}.`;
        changes.push({ field: "Report status", from: prev, to: next });
      } else {
        summary = "Updated report status.";
      }
      break;
    }

    case "ROLE_PERMISSIONS_CHANGED": {
      title = "Role permissions updated";
      const roleName = str(detail, "roleName") ?? "role";
      const added = Array.isArray(detail?.addedPermissionIds) ? detail.addedPermissionIds.length : 0;
      const removed = Array.isArray(detail?.removedPermissionIds) ? detail.removedPermissionIds.length : 0;
      const reason = str(detail, "reason");
      summary = `Updated permissions for ${roleName} (+${added} added, -${removed} removed).`;
      if (reason) attributes.push({ label: "Reason", value: reason });
      break;
    }

    case "LOGIN":
      title = "Signed in";
      summary = "Signed into the DUPFIMS portal.";
      break;

    case "LOGIN_FAILED": {
      title = "Sign-in failed";
      const reason = str(detail, "reason");
      summary = reason ? `Failed sign-in attempt (${reason}).` : "Failed sign-in attempt recorded.";
      break;
    }

    case "LOGOUT":
      title = "Signed out";
      summary = "Signed out of the current session.";
      break;

    case "AUDIT_LOGS_ACCESSED": {
      title = "Audit log viewed";
      const returned = typeof detail?.returned === "number" ? detail.returned : undefined;
      summary =
        returned !== undefined
          ? `Reviewed audit log history (${returned} matching entries).`
          : "Reviewed audit log history.";
      break;
    }

    default: {
      summary = `${title} recorded.`;
      break;
    }
  }

  if (detail) {
    const skipKeys = new Set([
      "changes",
      "previousRole",
      "fromRole",
      "oldRole",
      "previousRoleName",
      "newRole",
      "toRole",
      "previousStatus",
      "newStatus",
      "previousPermissionIds",
      "newPermissionIds",
      "addedPermissionIds",
      "removedPermissionIds",
      "filters",
    ]);
    for (const [key, value] of Object.entries(detail)) {
      if (skipKeys.has(key) || value === undefined || value === null || value === "") continue;
      if (attributes.some((item) => item.label === humanizeKey(key))) continue;
      const formatted = formatScalar(value);
      if (formatted && formatted !== "None") {
        attributes.push({ label: humanizeKey(key), value: formatted });
      }
    }
  }

  return {
    category,
    title,
    summary,
    changes,
    attributes: attributes.slice(0, 6),
  };
}
