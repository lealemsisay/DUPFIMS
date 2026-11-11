<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Commands

- `npm run dev` — frontend (Next.js) + backend (Express) together
- `npm run lint` — ESLint for the whole repo
- `npx tsc --noEmit` — typecheck (tests included)
- `npm run build` — Next.js production build
- `npm test` — integration tests via node:test + tsx. Each test file recreates an isolated `dilla_peace_forum_test` PostgreSQL database (migrations + seed), so the real `dilla_peace_forum` database is never touched. Requires the local PostgreSQL instance from the project `.env`. `tests/setup-env.ts` must stay the first import of every test file.
- `npm run db:deploy` / `db:seed` — apply Prisma migrations / re-seed roles and positions on the configured `DATABASE_URL`
