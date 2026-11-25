import { prisma } from "../prisma";
import { StudentModuleError } from "../students/student-errors";
import {
  customFieldAnswersSchema,
  customFieldSchema,
  customFieldUpdateSchema,
} from "../students/student-validation";

export async function listCustomFields() {
  return prisma.registrationCustomField.findMany({
    include: { _count: { select: { answers: true } } },
    orderBy: [{ isActive: "desc" }, { createdAt: "asc" }],
  });
}

export async function createCustomField(
  actorId: string,
  input: unknown,
) {
  const parsed = customFieldSchema.parse(input);
  const existing = await prisma.registrationCustomField.findUnique({
    where: { name: parsed.name },
    select: { id: true },
  });
  if (existing) {
    throw new StudentModuleError("A custom field with this name already exists.", 409, "FIELD_EXISTS");
  }
  const field = await prisma.$transaction(async (transaction) => {
    const record = await transaction.registrationCustomField.create({
      data: {
        name: parsed.name,
        label: parsed.label,
        type: parsed.type,
        options: parsed.options,
        required: parsed.required,
        isActive: parsed.isActive,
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
  const updated = await prisma.$transaction(async (transaction) => {
    const record = await transaction.registrationCustomField.update({
      where: { id: fieldId },
      data: {
        ...(parsed.name !== undefined ? { name: parsed.name } : {}),
        ...(parsed.label !== undefined ? { label: parsed.label } : {}),
        ...(parsed.type !== undefined ? { type: parsed.type } : {}),
        ...(parsed.options !== undefined ? { options: parsed.options } : {}),
        ...(parsed.required !== undefined ? { required: parsed.required } : {}),
        ...(parsed.isActive !== undefined ? { isActive: parsed.isActive } : {}),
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

export async function getMyCustomFields(userId: string) {
  const fields = await prisma.registrationCustomField.findMany({
    where: { isActive: true },
    orderBy: { createdAt: "asc" },
  });
  const answers = await prisma.customFieldAnswer.findMany({
    where: { userId, fieldId: { in: fields.map((field) => field.id) } },
    select: { fieldId: true, value: true },
  });
  const answerMap = new Map(answers.map((answer) => [answer.fieldId, answer.value]));
  return fields.map((field) => ({
    id: field.id,
    name: field.name,
    label: field.label,
    type: field.type,
    options: field.options,
    required: field.required,
    value: answerMap.get(field.id) ?? "",
  }));
}

export async function hasPendingRequiredFields(userId: string) {
  const fields = await prisma.registrationCustomField.findMany({
    where: { isActive: true, required: true },
    select: { id: true },
  });
  if (fields.length === 0) return false;
  const answered = await prisma.customFieldAnswer.count({
    where: {
      userId,
      fieldId: { in: fields.map((field) => field.id) },
      value: { not: "" },
    },
  });
  return answered < fields.length;
}

export async function saveCustomFieldAnswers(userId: string, input: unknown) {
  const parsed = customFieldAnswersSchema.parse(input);
  const fields = await prisma.registrationCustomField.findMany({
    where: { isActive: true },
  });
  const values = new Map<string, string>();

  for (const field of fields) {
    const raw = parsed.answers[field.id] ?? "";
    const value = raw.trim();
    if (field.required && !value) {
      throw new StudentModuleError(`Complete the required field "${field.label}".`, 400, "ANSWER_REQUIRED");
    }
    if (!value) continue;
    if (field.type === "SELECT" && !field.options.includes(value)) {
      throw new StudentModuleError(`Select a valid option for "${field.label}".`, 400, "INVALID_ANSWER");
    }
    if (field.type === "NUMBER" && Number.isNaN(Number(value))) {
      throw new StudentModuleError(`Enter a number for "${field.label}".`, 400, "INVALID_ANSWER");
    }
    if (field.type === "DATE" && Number.isNaN(new Date(value).getTime())) {
      throw new StudentModuleError(`Enter a valid date for "${field.label}".`, 400, "INVALID_ANSWER");
    }
    values.set(field.id, value);
  }

  const result = await prisma.$transaction(async (transaction) => {
    for (const [fieldId, value] of values) {
      const existing = await transaction.customFieldAnswer.findUnique({
        where: { fieldId_userId: { fieldId, userId } },
        select: { id: true },
      });
      if (existing) {
        await transaction.customFieldAnswer.update({
          where: { id: existing.id },
          data: { value },
        });
      } else {
        await transaction.customFieldAnswer.create({
          data: { fieldId, userId, value },
        });
      }
    }
    await transaction.auditLog.create({
      data: {
        actorId: userId,
        action: "CUSTOM_FIELDS_COMPLETED",
        entityType: "User",
        entityId: userId,
        detail: { fieldCount: values.size },
      },
    });
    return { saved: values.size };
  });
  return { saved: result.saved, pending: await hasPendingRequiredFields(userId) };
}
