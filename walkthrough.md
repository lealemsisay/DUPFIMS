# Security Summary

A full security audit and hardening pass was performed across the DUPFIMS Express API, Next.js application configuration, authentication and session layer, file upload/archiving utilities, and environment configuration.

### Reviewed Files
- `/backend/server.ts`
- `/backend/prisma.ts`
- `/backend/mock-prisma.ts`
- `/backend/reports/report-routes.ts`
- `/backend/reports/report-service.ts`
- `/backend/profile/profile-routes.ts`
- `/backend/audit/archiving.ts`
- `/backend/audit/audit-routes.ts`
- `/backend/roles/role-permissions-routes.ts`
- `/backend/users/user-routes.ts`
- `/backend/users/account-request-routes.ts`
- `/backend/users/position-routes.ts`
- `/backend/reports/analytics-routes.ts`
- `/src/lib/password.ts`
- `/src/components/login-form.tsx`
- `/next.config.ts`
- `/.env.example`

### Issues Resolved

| Issue | Risk | Resolution |
| --- | --- | --- |
| Uninvoked permission middleware factory on `/api/reports/fields/*` routes | Bypassed role-permission check and hung/skipped middleware execution on report-field endpoints | Invoked `requireReportFieldsPermission()` on `GET /fields/all`, `PATCH /fields/:fieldId`, and `DELETE /fields/:fieldId`, and registered static field routes before parameterized `/:reportId` |
| Missing `requireSameOrigin` and campus-scope checks on report mutation & detail endpoints | Cross-origin state changes and cross-campus report data access | Added `requireSameOrigin`, Zod payload validation, pagination bounds clamping, and `assertReportCampusAccess` checks across report mutations, comments, assignments, answers, and attachments |
| Hardcoded demo passwords in source code and example environment file | Predictable credentials checked into source control | Removed all literal password strings from `/backend/mock-prisma.ts` and `/.env.example`; added optional `DEMO_*_PASSWORD` environment variables and a one-time first-run actor setup flow (`GET/POST /api/auth/demo-setup`) when running in local mock mode |
| Unverified MIME content and missing `nosniff` header on profile photos | Spoofed non-image uploads served inline without `X-Content-Type-Options: nosniff` | Added magic-byte inspection (`detectImageMimeType`) for JPEG, PNG, GIF, and WebP in `PUT /api/profile/photo` and added `X-Content-Type-Options: nosniff` to all `GET /api/profile/photo` handlers |
| Missing rate limiting and oversized global JSON parser | Brute-force login/reset flooding and large unauthenticated JSON payloads | Added per-IP sliding-window rate limiters on login, password reset, public report submission, and first-run setup; scoped the 40 MB JSON limit exclusively to file-upload routes with a 2 MB global cap |
| Unchecked path normalization in audit archiving | Potential writes outside the intended archive directory if configuration changes | Normalized `AUDIT_ARCHIVE_DIR` and output filenames with `path.resolve` and enforced strict base-directory prefix confinement plus bounded integer retention checks |
| HTTPS embedded session cookie compatibility and baseline CSP headers | Blocked third-party iframe session cookies or permissive browser resource policies | Added `Partitioned` flag to HTTPS `Set-Cookie` headers and added `X-Permitted-Cross-Domain-Policies: none` and `Content-Security-Policy` directives in `next.config.ts` |

### Safeguards Verified

| Area | Verification |
| --- | --- |
| SQL & Query Safety | Verified all Prisma queries use parameterized client APIs or tagged template literals (`$queryRaw`), with zero `$queryRawUnsafe` usage |
| Cross-Site Scripting (XSS) | Confirmed zero `dangerouslySetInnerHTML`, `innerHTML`, `eval`, or dynamic unsafe URL sinks across frontend components |
| Attachment Downloads | Verified chat, case evidence, and custom-field attachments enforce strict non-script MIME allowlists, `Content-Disposition: attachment`, and `X-Content-Type-Options: nosniff` |
| Dependency Audit | Audited production runtime dependencies (`npm audit --omit=dev --json`); zero runtime vulnerabilities affect production dependencies |

---

## PoC Verification

### 1. Report Field Authorization & Same-Origin Enforcement
- **Test Case**: Send an unauthenticated `GET /api/reports/fields/all` and an authenticated cross-origin `PATCH /api/reports/:id/status` without a valid `Origin` header.
- **Expected Result**: Unauthenticated access returns HTTP `401`; missing/mismatched `Origin` on report state mutations returns HTTP `403`; authenticated callers lacking `customfields:manage` receive HTTP `403` from `GET /api/reports/fields/all`.
- **Verification**: Executed live `curl` checks against the running server on `http://127.0.0.1:3000`.

### 2. One-Time First-Run Actor Claim & Login Flow
- **Test Case**: Inspect `GET /api/auth/demo-setup`, claim an unclaimed role (e.g., `president` or `secretary`) via `POST /api/auth/demo-setup` with a valid password, attempt to re-claim the same username, and sign in with the claimed credentials.
- **Expected Result**: Initial claim returns HTTP `200`, duplicate claim of an already-configured account returns HTTP `409`, signing in returns HTTP `200` with `HttpOnly` and `Partitioned` (on HTTPS) session cookies, and `/dashboard` returns HTTP `200`.
- **Verification**: Executed end-to-end `curl` checks verifying claim, duplicate-claim rejection, sign-in, and authenticated dashboard rendering.

### 3. Profile Photo Magic-Byte & Response Header Enforcement
- **Test Case**: Upload valid PNG bytes vs spoofed HTML/text bytes encoded as base64 with `mimeType: "image/png"` to `PUT /api/profile/photo`.
- **Expected Result**: Valid PNG bytes succeed (`200`) and are served with `X-Content-Type-Options: nosniff`; spoofed payloads fail magic-byte validation (`400`).

### 4. Audit Archive Directory Containment
- **Test Case**: Archive aged audit records via `archiveAuditLogsOlderThanMonths(12, actorId)` with a configured archive directory and invalid retention period.
- **Expected Result**: Output path is verified to resolve strictly inside `AUDIT_ARCHIVE_DIR`, non-integer or out-of-range retention periods throw validation errors, and encrypted output contains no plaintext log fields.

### 5. Automated Build, Lint, and Security Header Verification
- **Test Case**: Run production TypeScript/Next.js compilation, ESLint checks, and HTTP response header inspection on `/`.
- **Expected Result**: Build and lint exit cleanly; responses include `X-Content-Type-Options: nosniff`, `X-Permitted-Cross-Domain-Policies: none`, `Referrer-Policy`, `Permissions-Policy`, and `Content-Security-Policy`.
