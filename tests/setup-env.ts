// This module must be the first import in every test file. It points the
// backend modules at an isolated test database before any of them load their
// environment, so the real dilla_peace_forum database is never touched.
// @types/node types NODE_ENV as read-only; the test runner legitimately
// overrides it before any backend module loads.
(process.env as { NODE_ENV: string }).NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:5432/dilla_peace_forum_test?schema=public";
