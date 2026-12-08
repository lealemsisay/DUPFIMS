import { prisma } from "../prisma";
import { StudentModuleError } from "../students/student-errors";
import {
  customFieldAnswersSchema,
  customFieldSchema,
  customFieldUpdateSchema,
} from "../students/student-validation";

const choiceTypes = new Set(["SELECT", "RADIO", "CHECKBOXES"]);
const MAX_FILE_BYTES = 5 * 1024 * 1024;

function normalizeOptions(type: string, options: string[]) {
  const cleaned = [...new Set(options.map((option) => option.trim()).filter(Boolean))];
  if (choiceTypes.has(type) && cleaned.length === 0) {
    throw new StudentModuleError(
      "Add at least one option for a dropdown, radio, or checkbox field.",
      400,
      "OPTIONS_REQUIRED",
    );
  }
  if (!choiceTypes.has(type) && cleaned.length > 0) {
    throw new StudentModuleError(
      "Only dropdown, radio, and checkbox fields can have options.",
      400,
      "OPTIONS_NOT_ALLOWED",
    );
  }
  return cleaned;
}

export async function listCustomFields() {
  return prisma.registrationCustomField.findMany({
    include: { _count: { select: { answers: true } } },
    orderBy: [{ orderNumber: "asc" }, { createdAt: "asc" }],
  });
}

export async function createCustomField(actorId: string, input: unknown) {
  const parsed = customFieldSchema.parse(input);
  const existing = await prisma.registrationCustomField.findUnique({
    where: { name: parsed.name },
    select: { id: true },
  });
  if (existing) {
    throw new StudentModuleError("A custom field with this name already exists.", 409, "FIELD_EXISTS");
  }
  const options = normalizeOptions(parsed.type, parsed.options);
  const field = await prisma.$transaction(async (transaction) => {
    const record = await transaction.registrationCustomField.create({
      data: {
        name: parsed.name,
        label: parsed.label,
        description: parsed.description ?? null,
        type: parsed.type,
        options,
        required: parsed.required,
        isActive: parsed.isActive,
        orderNumber: parsed.orderNumber,
        createdById: actorId,
      },
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: "CUSTOM_FIELD_CREATED",
        entityType: "RegistrationCustomField",
        entityId: record.id,
        detail: { name: record.name, label: record.label, required: record.required },
      },
    });
    return record;
  });
  return field;
}

export async function updateCustomField(actorId: string, fieldId: string, input: unknown) {
  const parsed = customFieldUpdateSchema.parse(input);
  const existing = await prisma.registrationCustomField.findUnique({
    where: { id: fieldId },
  });
  if (!existing) {
    throw new StudentModuleError("Custom field not found.", 404, "FIELD_NOT_FOUND");
  }
  if (parsed.name && parsed.name !== existing.name) {
    const conflict = await prisma.registrationCustomField.findUnique({
      where: { name: parsed.name },
      select: { id: true },
    });
    if (conflict) {
      throw new StudentModuleError("A custom field with this name already exists.", 409, "FIELD_EXISTS");
    }
  }
  const nextType = parsed.type ?? existing.type;
  const nextOptions =
    parsed.options !== undefined || parsed.type !== undefined
      ? normalizeOptions(nextType, parsed.options ?? existing.options)
      : existing.options;
  const updated = await prisma.$transaction(async (transaction) => {
    const record = await transaction.registrationCustomField.update({
      where: { id: fieldId },
      data: {
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.label !== undefined ? { label: parsed.label } : {}),
        ...(parsed.description !== undefined
          ? { description: parsed.description ?? null }
          : {}),
        ...(parsed.type !== undefined ? { type: parsed.type } : {}),
        ...(parsed.options !== undefined || parsed.type !== undefined
          ? { options: nextOptions }
          : {}),
        ...(parsed.required !== undefined ? { required: parsed.required } : {}),
        ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
        ...(parsed.orderNumber !== undefined ? { orderNumber: parsed.orderNumber } : {}),
      },
    });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: parsed.isActive === false ? "CUSTOM_FIELD_ARCHIVED" : "CUSTOM_FIELD_UPDATED",
        entityType: "RegistrationCustomField",
        entityId: record.id,
        detail: { name: record.name, label: record.label, isActive: record.isActive },
      },
    });
    return record;
  });
  return updated;
}

export async function deleteCustomField(actorId: string, fieldId: string) {
  const existing = await prisma.registrationCustomField.findUnique({
    where: { id: fieldId },
    include: { _count: { select: { answers: true } } },
  });
  if (!existing) {
    throw new StudentModuleError("Custom field not found.", 404, "FIELD_NOT_FOUND");
  }
  if (existing._count.answers > 0) {
    throw new StudentModuleError(
      "This field already has member answers. Archive it instead so existing data is preserved.",
      409,
      "FIELD_IN_USE",
    );
  }
  await prisma.$transaction(async (transaction) => {
    await transaction.registrationCustomField.delete({ where: { id: fieldId } });
    await transaction.auditLog.create({
      data: {
        actorId,
        action: "CUSTOM_FIELD_DELETED",
        entityType: "RegistrationCustomField",
        entityId: fieldId,
        detail: { name: existing.name, label: existing.label },
      },
    });
  });
  return { ok: true };
}

function answerSelect() {
  return {
    fieldId: true,
    value: true,
    fileName: true,
    mimeType: true,
    size: true,
  } as const;
}

export async function getMyCustomFields(userId: string) {
  const fields = await prisma.registrationCustomField.findMany({
    where: { isActive: true },
    orderBy: [{ orderNumber: "asc" }, { createdAt: "asc" }],
  });
  const answers = await prisma.customFieldAnswer.findMany({
    where: { userId, fieldId: { in: fields.map((field) => field.id) } },
    select: answerSelect(),
  });
  const answerMap = new Map(answers.map((answer) => [answer.fieldId, answer]));
  return fields.map((field) => {
    const answer = answerMap.get(field.id);
    const value =
      field.type === "CHECKBOXES" && answer?.value
        ? answer.value.split("\u0001").filter(Boolean)
        : field.type === "CHECKBOXES"
          ? []
          : answer?.value ?? "";
    return {
      id: field.id,
      name: field.name,
      label: field.label,
      description: field.description,
      type: field.type,
      options: field.options,
      required: field.required,
      orderNumber: field.orderNumber,
      value,
      file: answer?.fileName
        ? { fileName: answer.fileName, mimeType: answer.mimeType, size: answer.size }
        : null,
    };
  });
}

export async function hasPendingRequiredFields(userId: string) {
  const fields = await prisma.registrationCustomField.findMany({
    where: { isActive: true, required: true },
    select: { id: true, type: true },
  });
  if (fields.length === 0) return false;
  const answers = await prisma.customFieldAnswer.findMany({
    where: {
      userId,
      fieldId: { in: fields.map((field) => field.id) },
    },
    select: { fieldId: true, value: true, data: true },
  });
  const answerMap = new Map(answers.map((answer) => [answer.fieldId, answer]));
  return fields.some((field) => {
    const answer = answerMap.get(field.id);
    if (!answer) return true;
    if (field.type === "FILE_UPLOAD") return !answer.data;
    return !answer.value.trim();
  });
}

function decodeFile(file: {
  fileName: string;
  mimeType: string;
  contentBase64: string;
}) {
  const content = file.contentBase64.replace(/\s/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) {
    throw new StudentModuleError(
      `The file "${file.fileName}" is not valid.`,
      400,
      "INVALID_ANSWER",
    );
  }
  const data = Buffer.from(content, "base64");
  if (data.length === 0 || data.length > MAX_FILE_BYTES) {
    throw new StudentModuleError(
      `Files must be between 1 byte and 5 MB.`,
      400,
      "INVALID_ANSWER",
    );
  }
  return {
    fileName: file.fileName.trim().slice(0, 255),
    mimeType: file.mimeType,
    size: data.length,
    data: new Uint8Array(data) as Uint8Array<ArrayBuffer>,
  };
}

export async function saveCustomFieldAnswers(userId: string, input: unknown) {
  const parsed = customFieldAnswersSchema.parse(input);
  const fields = await prisma.registrationCustomField.findMany({
    where: { isActive: true },
  });
  type PendingAnswer = {
    fieldId: string;
    value: string;
    file?: { fileName: string; mimeType: string; size: number; data: Uint8Array<ArrayBuffer> };
  };
  const pending: PendingAnswer[] = [];

  for (const field of fields) {
    if (field.type === "FILE_UPLOAD") {
      const file = parsed.files?.[field.id];
      const hasExisting = await prisma.customFieldAnswer.count({
        where: { fieldId: field.id, userId, data: { not: null } },
      });
      if (!file) {
        if (field.required && hasExisting === 0) {
          throw new StudentModuleError(
            `Upload a document for "${field.label}".`,
            400,
            "ANSWER_REQUIRED",
          );
        }
        continue;
      }
      pending.push({ fieldId: field.id, value: file.fileName, file: decodeFile(file) });
      continue;
    }

    const raw = parsed.answers[field.id] ?? "";
    let value = raw.trim();
    if (field.type === "CHECKBOXES") {
      const selected = raw
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      const invalid = selected.find((item) => !field.options.includes(item));
      if (invalid) {
        throw new StudentModuleError(
          `Select valid options for "${field.label}".`,
          400,
          "INVALID_ANSWER",
        );
      }
      value = selected.join("\u0001");
    }
    if (field.required && !value) {
      throw new StudentModuleError(
        `Complete the required field "${field.label}".`,
        400,
        "ANSWER_REQUIRED",
      );
    }
    if (!value) continue;
    if (choiceTypes.has(field.type) && field.type !== "CHECKBOXES" && !field.options.includes(value)) {
      throw new StudentModuleError(
        `Select a valid option for "${field.label}".`,
        400,
        "INVALID_ANSWER",
      );
    }
    if (field.type === "NUMBER" && Number.isNaN(Number(value))) {
      throw new StudentModuleError(
        `Enter a number for "${field.label}".`,
        400,
        "INVALID_ANSWER",
      );
    }
    if (field.type === "DATE" && Number.isNaN(new Date(value).getTime())) {
      throw new StudentModuleError(
        `Enter a valid date for "${field.label}".`,
        400,
        "INVALID_ANSWER",
      );
    }
    if (field.type === "LONG_TEXT" && value.length > 5000) {
      throw new StudentModuleError(
        `"${field.label}" must be 5,000 characters or fewer.`,
        400,
        "INVALID_ANSWER",
      );
    }
    pending.push({ fieldId: field.id, value });
  }

  const result = await prisma.$transaction(async (transaction) => {
    for (const answer of pending) {
      const existing = await transaction.customFieldAnswer.findUnique({
        where: { fieldId_userId: { fieldId: answer.fieldId, userId } },
        select: { id: true },
      });
      const data = (answer.file
        ? {
            value: answer.value,
            fileName: answer.file.fileName,
            mimeType: answer.file.mimeType,
            size: answer.file.size,
            data: answer.file.data,
          }
        : { value: answer.value }) as { value: string; fileName?: string; mimeType?: string; size?: number; data?: Uint8Array<ArrayBuffer> };
      if (existing) {
        await transaction.customFieldAnswer.update({
          where: { id: existing.id },
          data,
        });
      } else {
        await transaction.customFieldAnswer.create({
          data: { fieldId: answer.fieldId, userId, ...data },
        });
      }
    }
    await transaction.auditLog.create({
      data: {
        actorId: userId,
        action: "CUSTOM_FIELDS_COMPLETED",
        entityType: "User",
        entityId: userId,
        detail: { fieldCount: pending.length },
      },
    });
    return { saved: pending.length };
  });
  return { saved: result.saved, pending: await hasPendingRequiredFields(userId) };
}

export async function getMyCustomFieldFile(userId: string, fieldId: string) {
  const answer = await prisma.customFieldAnswer.findUnique({
    where: { fieldId_userId: { fieldId, userId } },
    select: { data: true, fileName: true, mimeType: true },
  });
  if (!answer?.data || !answer.fileName) {
    throw new StudentModuleError("No file has been uploaded for this field.", 404, "FILE_NOT_FOUND");
  }
  return {
    data: answer.data,
    fileName: answer.fileName,
    mimeType: answer.mimeType ?? "application/octet-stream",
  };
}
