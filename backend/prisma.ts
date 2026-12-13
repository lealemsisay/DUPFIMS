import { config } from "dotenv";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { createMockPrismaClient } from "./mock-prisma";

// In test mode the test runner sets DATABASE_URL before this module loads,
// so existing environment values are respected instead of being overridden.
config({ path: resolve(process.cwd(), ".env"), override: process.env.NODE_ENV !== "test" });
config({ path: resolve(process.cwd(), "backend", ".env") });

const globalForPrisma = globalThis as unknown as {
  backendPrisma: PrismaClient | undefined;
  backendPrismaFallbackActive?: boolean;
};

function shouldUseMockDatabase(): boolean {
  if (globalForPrisma.backendPrismaFallbackActive) return true;
  if (process.env.USE_MOCK_DB === "true") return true;
  const url = process.env.DATABASE_URL?.trim();
  if (!url) return true;
  if (url.includes("your-database-password")) return true;
  return false;
}

export function isMockDatabaseActive(): boolean {
  return Boolean(globalForPrisma.backendPrismaFallbackActive || shouldUseMockDatabase());
}

function isDatabaseUnreachableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message ?? "";
  return (
    error.name === "PrismaClientInitializationError" ||
    msg.includes("Can't reach database server") ||
    msg.includes("ECONNREFUSED") ||
    msg.includes("ENOTFOUND") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("P1001")
  );
}

function createPrismaInstance(): PrismaClient {
  const mockClient = createMockPrismaClient();
  if (shouldUseMockDatabase()) {
    console.warn(
      "[AI Studio] PostgreSQL DATABASE_URL not configured — using seeded in-memory mock database.",
    );
    globalForPrisma.backendPrismaFallbackActive = true;
    return mockClient;
  }

  let realClient: PrismaClient;
  try {
    realClient = new PrismaClient({
      log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
    });
  } catch (error) {
    console.warn(
      "[AI Studio] Database client initialization failed — falling back to mock database.",
      error instanceof Error ? error.message : error,
    );
    globalForPrisma.backendPrismaFallbackActive = true;
    return mockClient;
  }

  const getActive = (): PrismaClient =>
    globalForPrisma.backendPrismaFallbackActive ? mockClient : realClient;

  const wrapMethod = (prop: string | symbol, subProp?: string | symbol) => {
    return async (...args: unknown[]) => {
      const target = getActive() as unknown as Record<string | symbol, unknown>;
      const owner = subProp
        ? (target[prop] as Record<string | symbol, (...a: unknown[]) => unknown>)
        : (target as unknown as Record<string | symbol, (...a: unknown[]) => unknown>);
      const fnName = subProp ?? prop;
      try {
        return await owner[fnName](...args);
      } catch (error) {
        if (!globalForPrisma.backendPrismaFallbackActive && isDatabaseUnreachableError(error)) {
          console.warn(
            "[AI Studio] PostgreSQL unreachable — switching to seeded in-memory mock database.",
          );
          globalForPrisma.backendPrismaFallbackActive = true;
          const mockTarget = mockClient as unknown as Record<string | symbol, unknown>;
          const mockOwner = subProp
            ? (mockTarget[prop] as Record<string | symbol, (...a: unknown[]) => unknown>)
            : (mockTarget as unknown as Record<string | symbol, (...a: unknown[]) => unknown>);
          return await mockOwner[fnName](...args);
        }
        throw error;
      }
    };
  };

  return new Proxy({} as PrismaClient, {
    get(_target, prop) {
      if (prop === "then" || prop === Symbol.toStringTag) return undefined;
      const active = getActive() as unknown as Record<string | symbol, unknown>;
      const value = active[prop];
      if (typeof value === "function") {
        if (prop === "$transaction") {
          return async (fnOrArray: unknown) => {
            if (globalForPrisma.backendPrismaFallbackActive) {
              return (mockClient.$transaction as (arg: unknown) => Promise<unknown>)(fnOrArray);
            }
            try {
              return await (realClient.$transaction as (arg: unknown) => Promise<unknown>)(fnOrArray);
            } catch (error) {
              if (isDatabaseUnreachableError(error)) {
                console.warn(
                  "[AI Studio] PostgreSQL unreachable — switching to seeded in-memory mock database.",
                );
                globalForPrisma.backendPrismaFallbackActive = true;
                return (mockClient.$transaction as (arg: unknown) => Promise<unknown>)(fnOrArray);
              }
              throw error;
            }
          };
        }
        return wrapMethod(prop);
      }
      if (value && typeof value === "object") {
        return new Proxy(value, {
          get(_subTarget, subProp) {
            return wrapMethod(prop, subProp);
          },
        });
      }
      return value;
    },
  });
}

export const prisma: PrismaClient =
  globalForPrisma.backendPrisma ?? createPrismaInstance();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.backendPrisma = prisma;
}
