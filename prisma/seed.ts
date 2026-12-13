import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { resolve } from "node:path";
import { z } from "zod";
import { hashPassword } from "../src/lib/password";

// In test mode the test runner sets DATABASE_URL before this module loads,
// so existing environment values are respected instead of being overridden.
config({ path: resolve(process.cwd(), ".env"), override: process.env.NODE_ENV !== "test" });
config({ path: resolve(process.cwd(), "backend", ".env"), override: process.env.NODE_ENV !== "test" });

const prisma = new PrismaClient();

const initialAdminSchema = z.object({
  name: z.string().trim().min(1).max(160),
  username: z.string().trim().min(3).max(64),
  email: z.union([z.literal(""), z.string().trim().email().max(254)]),
  password: z
    .string()
    .min(6)
    .max(12)
    .refine((value) => Buffer.byteLength(value, "utf8") <= 72),
});

const permissionDefinitions = [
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
  [
    "messages:broadcast",
    "Message any active user across the university without approval.",
  ],
  [
    "messages:broadcast:approval",
    "Start university-wide group broadcasts that require Peace Forum President approval.",
  ],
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
  [
    "profile:contact:read",
    "View another account's authorized private contact details (email, phone).",
  ],
  ["information:forward", "Forward information to university leadership."],
  [
    "information:forwarded:read",
    "View information formally forwarded to university leadership.",
  ],
  ["customfields:manage", "Create and archive custom student fields."],
  ["reports:manage", "Create and manage reports."],
] as const;

const roleDefinitions = [
  {
    name: "Peace Forum President",
    description: "Oversees Peace Forum operations across all campuses.",
    isGlobal: true,
    permissions: [
      "dashboard:read",
      "users:manage",
      "users:read",
      // Peace Forum President initiates Peace Forum executive & member account requests;
      // approval authority belongs exclusively to President's Office Chairman.
      "users:request",
      "student:read",
      "student:manage",
      "student:import",
      "settings:manage",
      "customfields:manage",
      "case:read",
      "case:manage",
      "information:read",
      "information:submit",
      "information:manage",
      "information:review",
      "information:forward",
      "notifications:read",
      "messages:read",
      "messages:send",
      "messages:broadcast",
      "messages:approve",
      "reports:read",
      "reports:manage",
      "delegations:manage",
      "audit:read",
    ],
  },
  {
    name: "Peace Forum Vice President",
    description: "Supports Peace Forum leadership across all campuses.",
    isGlobal: true,
    permissions: [
      "dashboard:read",
      "users:read",
      "student:read",
      "student:manage",
      "student:import",
      "case:read",
      "case:manage",
      "information:read",
      "notifications:read",
      "messages:read",
      "messages:send",
      "messages:broadcast:approval",
      "reports:manage",
    ],
  },
  {
    name: "Secretary",
    description: "Coordinates Peace Forum records and communications.",
    permissions: [
      "dashboard:read",
      "users:read",
      "student:read",
      "student:manage",
      "case:read",
      "case:manage",
      "information:read",
      "information:submit",
      "notifications:read",
      "messages:read",
      "messages:send",
      "reports:read",
      "reports:manage",
    ],
  },
  {
    name: "President's Representative",
    description: "Acts on behalf of the President only under active delegation.",
    permissions: [
      "dashboard:read",
      "student:read",
      "case:read",
      "case:manage",
      "information:read",
      "notifications:read",
      "messages:read",
      "messages:send",
    ],
  },
  {
    name: "Peace Values Education",
    description: "Supports peace values education activities.",
    permissions: [
      "case:read",
      "case:manage",
      "dashboard:read",
      "student:read",
      "information:read",
      "information:submit",
      "notifications:read",
      "messages:read",
      "messages:send",
    ],
  },
  {
    name: "Women Affairs",
    description: "Supports women affairs activities.",
    permissions: [
      "case:read",
      "case:manage",
      "dashboard:read",
      "student:read",
      "information:read",
      "information:submit",
      "notifications:read",
      "messages:read",
      "messages:send",
    ],
  },
  {
    name: "Media and Communication",
    description: "Coordinates Peace Forum media and communications.",
    permissions: [
      "case:read",
      "case:manage",
      "dashboard:read",
      "student:read",
      "information:read",
      "information:submit",
      "notifications:read",
      "messages:read",
      "messages:send",
    ],
  },
  {
    name: "Rapid Response and Early Warning",
    description: "Coordinates early warning information and rapid response.",
    permissions: [
      "case:read",
      "case:manage",
      "dashboard:read",
      "student:read",
      "information:read",
      "information:submit",
      "information:manage",
      "notifications:read",
      "messages:read",
      "messages:send",
    ],
  },
  {
    name: "Command Post",
    description: "Coordinates command post information flow.",
    permissions: [
      "case:read",
      "case:manage",
      "dashboard:read",
      "student:read",
      "information:read",
      "information:submit",
      "notifications:read",
      "messages:read",
      "messages:send",
    ],
  },
  {
    name: "Campus Police",
    description: "Supports campus safety operations.",
    permissions: [
      "case:read",
      "case:manage",
      "dashboard:read",
      "student:read",
      "information:read",
      "information:submit",
      "notifications:read",
      "messages:read",
      "messages:send",
    ],
  },
  {
    name: "University President",
    description: "University leadership account.",
    isGlobal: true,
    permissions: [
      "dashboard:read",
      "users:read",
      "users:manage",
      "users:approve",
      "campuses:manage",
      "student:read",
      "student:import",
      "information:forwarded:read",
      "notifications:read",
      "messages:read",
      "messages:send",
      "messages:broadcast",
      "reports:read",
      "audit:read",
      "profile:contact:read",
      "case:forwarded:read",
    ],
  },
  {
    name: "University Vice President",
    description:
      "University Vice President account; the official position title is configured per position.",
    isGlobal: true,
    permissions: [
      "dashboard:read",
      "information:forwarded:read",
      "notifications:read",
      "messages:read",
      "messages:send",
      "messages:broadcast",
      "reports:read",
      "reports:manage",
      "audit:read",
      "users:read",
      "case:forwarded:read",
    ],
  },
  {
    name: "President's Office Chairman",
    description: "Chairs the University President's office.",
    isGlobal: true,
    permissions: [
      "dashboard:read",
      "information:forwarded:read",
      "notifications:read",
      "messages:read",
      "messages:send",
      "messages:broadcast",
      "reports:read",
      "reports:manage",
      "users:read",
      "users:approve",
      "audit:read",
      "profile:contact:read",
    ],
  },
  {
    name: "President's Office Staff",
    description: "Supports the University President's office.",
    permissions: [
      "dashboard:read",
      "notifications:read",
      "messages:read",
    ],
  },
  {
    name: "System Administrator",
    description:
      "Manages technical configuration and user accounts, without case access by default.",
    permissions: [
      "dashboard:read",
      "users:manage",
      "users:read",
      "users:request",
      "notifications:read",
    ],
  },
];

const organizationalUnitNames = [
  "Peace Values Education",
  "Women Affairs",
  "Media and Communication",
  "Rapid Response and Early Warning",
  "Command Post",
  "Campus Police",
];

export async function seedDatabase() {
  try {
    await seed();
  } finally {
    await prisma.$disconnect();
  }
}

async function seed() {
  const initialAdmin = initialAdminSchema.safeParse({
    name: process.env.INITIAL_ADMIN_NAME,
    username: process.env.INITIAL_ADMIN_USERNAME,
    email: process.env.INITIAL_ADMIN_EMAIL?.trim().toLocaleLowerCase("en-US") ?? "",
    password: process.env.INITIAL_ADMIN_PASSWORD,
  });

  if (!initialAdmin.success) {
    throw new Error(
      "Set INITIAL_ADMIN_NAME, INITIAL_ADMIN_USERNAME, an optional INITIAL_ADMIN_EMAIL, and a 6-12-character INITIAL_ADMIN_PASSWORD in backend/.env.",
    );
  }

  const permissions = await Promise.all(
    permissionDefinitions.map(([key, description]) =>
      prisma.permission.upsert({
        where: { key },
        update: { description },
        create: { key, description },
      }),
    ),
  );
  const permissionIds = new Map(permissions.map(({ key, id }) => [key, id]));

  for (const definition of roleDefinitions) {
    const role = await prisma.role.upsert({
      where: { name: definition.name },
      update: {
        description: definition.description,
        isGlobal: definition.isGlobal ?? false,
      },
      create: {
        name: definition.name,
        description: definition.description,
        isGlobal: definition.isGlobal ?? false,
      },
    });

    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    const rolePermissions = definition.permissions.map((key) => {
      const permissionId = permissionIds.get(key);
      if (!permissionId) {
        throw new Error(`Unknown permission "${key}" in role "${role.name}".`);
      }
      return { roleId: role.id, permissionId };
    });
    await prisma.rolePermission.createMany({
      data: rolePermissions,
    });
  }

  for (const name of organizationalUnitNames) {
    await prisma.organizationalUnit.upsert({
      where: { name },
      update: {},
      create: { name },
    });
  }

  const defaultPositionTitles: Array<[number, string]> = [
    [1, "Vice President for Academic Affairs"],
    [2, "Vice President for Research and Community Service"],
    [3, "Vice President for Administration and Development"],
    [4, "Vice President for Student Affairs"],
    [5, "Vice President for Finance and Business Development"],
  ];
  for (const [positionNumber, title] of defaultPositionTitles) {
    await prisma.universityVicePresidentPosition.upsert({
      where: { positionNumber },
      update: {},
      create: {
        positionNumber,
        title,
        description:
          "University Vice President position; the System Administrator configures the official title, description, and assigned account.",
        isActive: true,
      },
    });
  }

  const systemAdministrator = await prisma.role.findUniqueOrThrow({
    where: { name: "System Administrator" },
  });
  const { name, username, email, password } = initialAdmin.data;
  const matchingUsers = await prisma.user.findMany({
    where: {
      OR: [{ username }, ...(email ? [{ email }] : [])],
    },
    select: { id: true, username: true, email: true },
  });

  let adminUserId: string;
  if (matchingUsers.length > 0) {
    const existing = matchingUsers[0];
    if (
      matchingUsers.length !== 1 ||
      existing.username !== username ||
      (email !== "" && existing.email !== email)
    ) {
      throw new Error(
        "The initial administrator username or email is already assigned to a different account.",
      );
    }
    adminUserId = existing.id;
    await prisma.user.update({
      where: { id: adminUserId },
      data: { isProtectedAccount: true },
    });
  } else {
    const adminUser = await prisma.user.create({
      data: {
        username,
        email: email || null,
        fullName: name,
        passwordHash: await hashPassword(password),
        status: "ACTIVE",
        mustChangePassword: true,
        isProtectedAccount: true,
      },
      select: { id: true },
    });
    adminUserId = adminUser.id;
  }

  await prisma.userRole.upsert({
    where: {
      userId_roleId: { userId: adminUserId, roleId: systemAdministrator.id },
    },
    update: {},
    create: { userId: adminUserId, roleId: systemAdministrator.id },
  });
}

const invokedDirectly =
  process.argv[1]?.replace(/\\/g, "/").endsWith("/prisma/seed.ts") ?? false;

if (invokedDirectly) {
  seedDatabase().catch((error: unknown) => {
    console.error("Database role seeding failed.", error);
    process.exitCode = 1;
  });
}


