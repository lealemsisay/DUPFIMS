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

  type PendingPrismaCall = {
    prop: string | symbol;
    subProp?: string | symbol;
    args: unknown[];
    rawPromise: PromiseLike<unknown>;
  };

  const pendingPrismaCalls = new WeakMap<object, PendingPrismaCall>();

  const invokeClientMethod = (
    client: PrismaClient,
    prop: string | symbol,
    subProp: string | symbol | undefined,
    args: unknown[],
  ): unknown => {
    const target = client as unknown as Record<string | symbol, unknown>;
    const owner = subProp
      ? (target[prop] as Record<string | symbol, (...a: unknown[]) => unknown>)
      : (target as unknown as Record<string | symbol, (...a: unknown[]) => unknown>);
    const fnName = subProp ?? prop;
    return owner[fnName](...args);
  };

  const switchToMockDatabase = () => {
    if (!globalForPrisma.backendPrismaFallbackActive) {
      console.warn(
        "[AI Studio] PostgreSQL unreachable — switching to seeded in-memory mock database.",
      );
      globalForPrisma.backendPrismaFallbackActive = true;
    }
  };

  const wrapMethod = (prop: string | symbol, subProp?: string | symbol) => {
    return (...args: unknown[]) => {
      if (globalForPrisma.backendPrismaFallbackActive) {
        return invokeClientMethod(mockClient, prop, subProp, args);
      }

      let rawResult: unknown;
      try {
        rawResult = invokeClientMethod(realClient, prop, subProp, args);
      } catch (error) {
        if (!globalForPrisma.backendPrismaFallbackActive && isDatabaseUnreachableError(error)) {
          switchToMockDatabase();
          return invokeClientMethod(mockClient, prop, subProp, args);
        }
        throw error;
      }

      if (
        !rawResult ||
        (typeof rawResult !== "object" && typeof rawResult !== "function") ||
        typeof (rawResult as PromiseLike<unknown>).then !== "function"
      ) {
        return rawResult;
      }

      const rawPromise = rawResult as PromiseLike<unknown>;
      let protectedPromise: Promise<unknown> | undefined;

      const getProtectedPromise = (): Promise<unknown> => {
        if (!protectedPromise) {
          protectedPromise = Promise.resolve(rawPromise).catch((error: unknown) => {
            if (!globalForPrisma.backendPrismaFallbackActive && isDatabaseUnreachableError(error)) {
              switchToMockDatabase();
              return invokeClientMethod(mockClient, prop, subProp, args);
            }
            throw error;
          });
        }
        return protectedPromise;
      };

      const wrappedPromise = new Proxy(rawResult as object, {
        get(target, trapProp) {
          if (trapProp === "then") {
            return (
              onFulfilled?: ((value: unknown) => unknown) | null,
              onRejected?: ((reason: unknown) => unknown) | null,
            ) => getProtectedPromise().then(onFulfilled, onRejected);
          }
          if (trapProp === "catch") {
            return (onRejected?: ((reason: unknown) => unknown) | null) =>
              getProtectedPromise().catch(onRejected);
          }
          if (trapProp === "finally") {
            return (onFinally?: (() => void) | null) =>
              getProtectedPromise().finally(onFinally);
          }
          const value = Reflect.get(target, trapProp, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      pendingPrismaCalls.set(wrappedPromise, {
        prop,
        subProp,
        args,
        rawPromise,
      });

      return wrappedPromise;
    };
  };

  const toMockTransactionArg = (fnOrArray: unknown): unknown => {
    if (!Array.isArray(fnOrArray)) return fnOrArray;
    return fnOrArray.map((item) => {
      if (item && typeof item === "object") {
        const pending = pendingPrismaCalls.get(item);
        if (pending) {
          return invokeClientMethod(mockClient, pending.prop, pending.subProp, pending.args);
        }
      }
      return item;
    });
  };

  const toRealTransactionArg = (fnOrArray: unknown): unknown => {
    if (!Array.isArray(fnOrArray)) return fnOrArray;
    return fnOrArray.map((item) => {
      if (item && typeof item === "object") {
        return pendingPrismaCalls.get(item)?.rawPromise ?? item;
      }
      return item;
    });
  };

  return new Proxy({} as PrismaClient, {
    get(_target, prop) {
      if (prop === "then" || prop === Symbol.toStringTag) return undefined;
      const active = getActive() as unknown as Record<string | symbol, unknown>;
      const value = active[prop];
      if (typeof value === "function") {
        if (prop === "$transaction") {
          return async (fnOrArray: unknown, options?: unknown) => {
            if (globalForPrisma.backendPrismaFallbackActive) {
              return (
                mockClient.$transaction as (arg: unknown, opts?: unknown) => Promise<unknown>
              )(toMockTransactionArg(fnOrArray), options);
            }
            try {
              return await (
                realClient.$transaction as (arg: unknown, opts?: unknown) => Promise<unknown>
              )(toRealTransactionArg(fnOrArray), options);
            } catch (error) {
              if (isDatabaseUnreachableError(error)) {
                switchToMockDatabase();
                return (
                  mockClient.$transaction as (arg: unknown, opts?: unknown) => Promise<unknown>
                )(toMockTransactionArg(fnOrArray), options);
              }
              throw error;
            }
          };
        }
        return wrapMethod(prop);
      }
      if (value && typeof value === "object") {
        return new Proxy(value, {
          get(subTarget, subProp) {
            const currentOwner = (getActive() as unknown as Record<string | symbol, unknown>)[prop];
            const currentVal =
              currentOwner && typeof currentOwner === "object"
                ? Reflect.get(currentOwner, subProp, currentOwner)
                : Reflect.get(subTarget, subProp, subTarget);
            if (typeof currentVal === "function") {
              return wrapMethod(prop, subProp);
            }
            return currentVal;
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
