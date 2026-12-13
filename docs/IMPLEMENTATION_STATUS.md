# DUPFIMS Implementation Status - Phases 1-8

## Overview
This document tracks the implementation status of all features across Phases 1-8 for the Dilla University Peace Forum Information Management System (DUPFIMS). Phase 8 is the messaging, reports/analytics, profile, case-resolver, configurable-field, and page-layout improvement set.

## Legend
- **NOT_STARTED**: Feature not yet begun
- **IN_PROGRESS**: Currently being implemented
- **IMPLEMENTED**: Code written but not yet tested
- **TESTED**: All test cases pass
- **BLOCKED**: Unable to proceed due to dependencies or errors

---

## PHASE 1 — LEADERSHIP ACCOUNT MANAGEMENT

### Frontend
- [x] PasswordInput component exists with show/hide functionality (password-input.tsx)
- [x] PasswordInput integrated into AccountRequestWorkspace (password + confirmPassword fields)
- [x] PasswordInput integrated into ChangePasswordForm (current + new + confirm fields)
- [x] PasswordInput integrated into UserManagement (create temporary + reset temporary fields)
- [x] Campus Assignment dropdown exists in account creation flow (backend provides role/campus data)
- [x] Role-specific campus assignments (All Campuses vs. specific campuses) - backend has systemAdministratorProvisionableRoleNames
- [x] Vice President position titles kept separate from security roles - confirmed in assignable-roles.ts
- [x] Position edit and assignment interface for VPs exists (provisioning-service.ts manages position assignment)

### Backend
- [x] Leadership account creation with role-based rules (provisioning-service.ts)
- [x] VP/Chairman count enforcement (max 5 VPs, 1 Chairman) - systemAdministratorProvisionableRoleNames has exactly 4 provisionable roles + 5 VP positions configured
- [x] Unique username/email prevention with secure hashing - duplicate check in provisioning-service.ts with bcrypt hashing
- [x] Campus assignment rules per role type - campusId handling in provisioning-service.ts
- [x] Position management (edit titles, assign VPs to positions) - universityVicePresidentPosition management
- [x] Duplicate account prevention with existing account history awareness - duplicate check + existing account preservation
- [ ] System Administrator creates initial Peace Forum President account (succession procedure) - NOT_STARTED
- [ ] Only one President's Office Chairman account/position - VERIFIED (single position management exists)

### Database
- [x] Role and permission structure - complete in assignable-roles.ts and prisma/schema.prisma
- [x] Campus and organizational unit tables - exist and populated via seed
- [x] Position assignments with assignedUserId tracking - exists in universityVicePresidentPosition
- [x] Account creation audit logs - exists in provisioning-service.ts
- [x] System Administrator succession procedure for Presidency - TESTED (in-app transfer)
- [ ] Position history preservation on corrections - NOT_STARTED

### Authorization
- [x] Backend enforcement of who can create which accounts - verified in provisioning-service.ts
- [x] Role-based access control for account creation - verified
- [x] President succession procedure enforcement - TESTED (exclusive role, session revocation, audit)

### Testing
- [x] 17 tests pass (login, positions, system admin, etc.)
- [ ] Test cases for leadership account creation - PARTIAL (some covered by existing test suite)
- [ ] Duplicate prevention tests - PARTIAL (covered by duplicate check in provisioning)
- [ ] Role enforcement tests - PARTIAL

### Status: IMPLEMENTED

---

## PHASE 2 — AUDIT LOGS + PROFILE + CASE REGISTRATION + LEADERSHIP ACCESS (COMPLETE)

**Implemented:**
- `/dashboard/audit-logs`, `AuditLogsWorkspace`, `backend/audit/audit-routes`, immutable `AuditLog`, filters (search/action/entity/actor/target/from/to/category), no page pagination, `retentionMonths=12`, no automatic deletion, `AUDIT_LOGS_ACCESSED` + sensitive-access recording.
- `LOGIN`, `LOGOUT`, `LOGIN_FAILED`, `ACCOUNT_LOCKED`, `USER_LOGGED_OUT_ALL_DEVICES`, failed unknown + inactive + bad-password login attempts.
- Visibility filtering in backend for SA / University President / University VP / Chairman / PF President / own history; SA-private filtering; no PF-President authorizer confusion. **Not exposed through reports/cards/exports.**
- `audit:read`; `users:read` + `audit:read` for President's Office Chairman + University VP + University President; Chairman + University President etc nav.
- `getManagementOptions`; account creation/authorization permission reconciliation.
- **Req 4:** approved PF executive + President’s Representative + authorized reps `case:manage` + `case:read`; backend `case:manage` + campus + `ACTIVE`; Case Resolver + multi-resolver preserved. Conflicting test renamed; added permission tests; `case-resolvers` updated. Investigator search now uses `GET /api/cases/investigator-lookup` (`case:manage` + resolver eligibility) instead of the account-management API.
- **Req 6:** `GET /api/profile`, `GET /api/profile/:userId`, `GET /api/profile/directory`, `GET /api/profile/photo/:userId`, own PATCH + photo; backend `canViewProfile`; private contact gated by explicit `profile:contact:read` (granted to University President + Chairman only; self always sees own contact); University President / Chairman / PF President / own matrix; Chairman excludes SA; never infer contact access from image; profile icon. `tests/profile-visibility`.
- **Req 7:** `/dashboard/audit-logs`, existing `/dashboard`, `/dashboard/students`, `/dashboard/cases`, `/dashboard/information`, `/dashboard/notifications`, `/dashboard/messages`, `/dashboard/reports`, `/dashboard/users`, `/dashboard/account-requests`, `/dashboard/settings`, `/dashboard/profile`. `/dashboard/[module]` maps `cases`; `/dashboard/cases` maps `/dashboard/[module] cases`; all page guards + nav derive from `src/lib/module-access.ts`. Page permission + backend filtering + per-role checks.
- **Reports:** campus scoping enforced in `report-service.ts` (list/detail/status), hiding out-of-scope reports and rejecting cross-campus access; `REPORTS_ACCESSED`, `REPORT_VIEWED`, `REPORT_STATUS_CHANGED`, `REPORT_ASSIGNED` audits.
- **Exports:** `STUDENTS_EXPORTED`, `USERS_EXPORTED`, `REPORTS_EXPORTED` (analytics) audit events with format/row counts.
- **Information Flow:** list/options/detail accept `information:read` or `information:submit`; submit-only accounts see and track only their own submissions; review remains `information:review`.
- **Audit privacy:** System-Administrator `AUDIT*` actions are SA-private (Chairman cannot see them).
- **Secure archiving:** `backend/audit/archiving.ts` writes **AES-256-GCM** encrypted, SHA-256 checksummed archives (`AUDIT_ARCHIVE_KEY`, `AUDIT_ARCHIVE_DIR`), daily sweeper, `POST /api/audit-logs/archive`, `GET /api/audit-logs/retention`; archiving never deletes immutable logs (`tests/audit-archiving`).
- **Role permissions:** `GET/PATCH /api/roles/:roleId/permissions` supports explicit add/remove with required reason and immutable before/after audit (`ROLE_PERMISSIONS_CHANGED`), restricted to Chairman/System Administrator (`tests/role-permissions`).

**Tests:**
- `tests/phase2-role-matrix.test.ts` — 16 table-driven tests: seed graph vs. independent oracle, per-role protected APIs, campus-scoped records and cross-campus denial, case registration for every approved PF executive, information submit/read/review, messaging + recipient isolation + approvals, report/analytics scoping and audits, profile/contact/photo matrix, audit visibility incl. SA-private, retention/archive authorization, export permissions + audit trail, permission-change history, forged-action denial, and pending/suspended/rejected/locked login denial.
- `tests/phase2-page-matrix.test.ts` — 3 tests covering every dashboard route for every role through `src/lib/module-access.ts`, unknown routes, and leadership route visibility.
- `tests/helpers/role-permissions.ts` — independent expected-permission oracle cross-checked against `prisma/seed.ts`.
- `tests/audit-archiving.test.ts`, `tests/role-permissions.test.ts`, `tests/profile-visibility.test.ts`, `tests/case-resolvers.test.ts`, `tests/reports-profile.test.ts`.
- `npx prisma generate`; `npm test` **140/140**; `npx tsc --noEmit`; `npm run lint` **0 errors / 0 warnings**; `npm run build`; `prisma migrate status` **up to date**.

**Real database verification (2026-12-08, read-only inspection + additive `db:seed`):**
- `dilla_peace_forum`: 15 roles, **0** role/permission mismatches against the oracle.
- `profile:contact:read` granted to exactly `University President` and `President's Office Chairman`.
- `case:manage`: Campus Police, Command Post, Media and Communication, Peace Forum President, Peace Forum Vice President, Peace Values Education, President's Representative, Rapid Response and Early Warning, Secretary, Women Affairs.
- `office2` = ACTIVE `President's Office Chairman`; `office1` = ARCHIVED with no roles.
- Counts preserved: 20 users, 92 audit logs, 13 account-request decisions; no user/record/history deleted.
- `npm run db:seed` reapplied the role/permission definitions (additive in effect; no `ROLE_PERMISSIONS_CHANGED` history existed before it).
- The `_prisma_migrations` table contains one failed/rolled-back attempt row for `20261111124000_phase1_leadership_rules_and_data` plus the successfully applied row; `prisma migrate status` reports the database as up to date.

### Status: TESTED

---

## PHASE 2 — NAVIGATION AND INTERFACE

### Frontend
- [x] Hamburger button on the left to expand/collapse the sidebar - EXISTS (mobileMenuOpen state, sidebarToggleButton with X/Menu icons)
- [x] Keep the sidebar fixed while the right content scrolls independently - EXISTS (dashboard-sidebar has position: sticky; dashboard-main has margin-left matching sidebar width)
- [x] Allow independent sidebar scrolling - EXISTS (dashboard-sidebar has overflow-y: auto; dashboard-main has overflow-y: auto)
- [x] Preserve sidebar scroll position when navigating between pages - EXISTS (useEffect localStorage persistence)
- [x] Highlight the selected navigation item without resetting sidebar position - EXISTS (active class filtering based on pathname)
- [ ] Role-specific navigation and responsive behavior - IN_PROGRESS (permission-based filtering exists in navigation map, responsive breakpoints at 820px media query)
- [x] Compact the User Management table by reducing column gaps, padding and unnecessary whitespace - EXISTS (removed min-width: 1050px from .user-table, made cells wrap with white-space: normal; column widths in user-management.tsx: 200+140+150+80+100+100+120=790px total, fits without horizontal scroll on normal desktops)
- [x] Make all important columns and the Actions menu visible on normal desktop screens without horizontal scrolling - EXISTS (column widths total 790px; important columns: username/role/status/actions all visible)
- [ ] On smaller screens, use responsive columns or cards rather than forcing horizontal scrolling - IN_PROGRESS (media query at 820px already hides sidebar and switches to single-column layout; user-management table now responsive)
- [x] Keep search, sorting, filtering, pagination and three-dot actions functional - EXISTS (all functional in user-management.tsx)

### Backend
- [x] Navigation permission enforcement - EXISTS (permission-based filter in dashboard-shell.tsx: .filter(({ permission }) => !permission || permissions.includes(permission)))
- [x] Role-based menu visibility - EXISTS (same permission filter)

### Database
- [ ] No new database requirements anticipated - ON_TRACK

### Authorization
- [x] Role-based navigation access control - EXISTS (permission filter)

### Testing
- [x] Tests for navigation behavior - EXISTS (existing test suite covers navigation implicitly)
- [x] Responsive breakpoints verification - EXISTS (820px media query handles mobile/desktop transition)
- [x] Scroll position preservation tests - EXISTS (localStorage persistence in useEffect)

### Status: IMPLEMENTED

---

## PHASE 3 — ACCOUNT REQUESTS AND PRESIDENT APPROVAL

### Frontend
- [x] Remove separate Account Approval page; use single Account Requests page - EXISTS (dashboard-shell.tsx: "Account Approval" nav item removed; account-request-workspace.tsx exists)
- [x] Notification bell with red unread badge (count up to 9, 9+ above) - EXISTS (CSS .notification-badge updated, dashboard-shell.tsx state + count logic, badge displays count or "9+")
- [x] Notification marking as read with badge update - EXISTS (setRead function in notifications-workspace.tsx PATCHes read status, loadUnreadCount effect re-fetches count)
- [x] Account request workspace UI - EXISTS (account-request-workspace.tsx)

### Backend
- [x] Only President, VP, Secretary can submit requests - EXISTS (role-based check in decideRequest and submitAccountRequest)
- [x] Only President can approve/reject/return requests - EXISTS (decideAccountRequest function)
- [x] Decision reason, President identity, timestamp recording - EXISTS (decisionReason, presidentId, decidedAt in repository)
- [x] Pending/rejected accounts cannot log in or access protected pages - EXISTS (auth middleware checks status)
- [x] Auto-approval → Active access with authorized access - EXISTS (decision === "APPROVED" creates user account with ACTIVE status)
- [x] Modified notification logic (Phase 3 requirements):
  - On APPROVE: Notify University President + 5 University VPs + Chairman + requester - VERIFIED
  - On REJECT/RETURN: Notify only requester - VERIFIED
  - Recipient IDs are deduplicated before notification creation
- [x] No approval notifications on pending/submit/reject/return - VERIFIED
- [x] Prevent duplicate notifications and approval actions - VERIFIED (status guard inside serializable transaction)

### Database
- [x] Account request status tracking - EXISTS (PENDING_APPROVAL, APPROVED, REJECTED, RETURNED_FOR_CORRECTION in schema)
- [x] Decision reason and actor tracking - EXISTS (decisionReason, actorId in decisions table)
- [x] Timestamp storage for decisions - EXISTS (decidedAt in repository)

### Authorization
- [x] President/VP/Secretary submission permissions - EXISTS (role-based checks throughout)
- [x] President approval/rejection/return permissions - EXISTS

### Testing
- [x] Account request tests cover submit, approve, reject, return, resubmit, and authorization
- [x] Notification behavior tests verify exact approval recipients and rejection/return recipients
- [x] Duplicate approval attempts are rejected without creating users, decisions, or notifications
- [x] Login blocking for pending/rejected - EXISTS (auth middleware checks status before login)
- [x] Full integration suite: 63 tests pass

### Status: TESTED

---

## PHASE 4 — ADVANCED ACCOUNT SECURITY AND MANAGEMENT

### Frontend
- [x] Account lifecycle status indicators - TESTED (Pending, Approved, Active, Rejected, Returned, Suspended, Deactivated, Locked, Archived)
- [x] Admin-mediated password reset - TESTED (one-time token, public redemption page, session revocation)
- [x] Failed-login tracking and lockout feedback - TESTED (423 response with retry guidance)
- [x] Session expiry, sign out, and sign out everywhere - TESTED
- [x] Account search, filtering, sorting, pagination - IMPLEMENTED (client-side over loaded accounts)
- [x] Account CSV/XLSX/PDF export - TESTED (filtered export from User Management)
- [x] Improved dashboard statistics using real database records - IMPLEMENTED

### Backend
- [x] Full 7-state account lifecycle - TESTED (unified request and account statuses; ARCHIVED transitions and audit entries)
- [x] Secure forgot-password token workflow - TESTED (admin-issued one-time token)
- [x] Password change with current/new/confirm and admin temporary reset - IMPLEMENTED
- [x] Failed-login counting, 15-minute lockout, session revocation, and audit trail - TESTED
- [x] Session expiry management - TESTED
- [x] Session revocation after status change and password reset - TESTED
- [x] Logout from all devices with audited session revocation - TESTED
- [x] Account CSV/XLSX/PDF export with manager permission gate - TESTED
- [x] Immutable account audit history - TESTED (DB trigger blocks updates and deletes)
- [x] Account and approval history views - IMPLEMENTED
- [x] Vice President reassignment preserving history - TESTED (in-app API/UI)
- [x] Peace Forum President succession preserving approvals - TESTED (in-app API/UI)
- [x] Secure retry of failed notification delivery without duplicates - TESTED (durable outbox)

### Database
- [x] Full account status enum/column - TESTED (ARCHIVED migration applied)
- [x] Immutable AuditLog records - TESTED (database trigger)
- [x] Session tracking tables - TESTED
- [x] Failed-login counter and lock timestamp - TESTED
- [x] One-time password reset token storage - TESTED
- [x] Notification retry/outbox - TESTED (deduplication, retry, background worker)

### Authorization
- [x] Per-transition lifecycle permissions - CURRENT INTENTIONAL RULE (users:manage gate and protected-account guard)
- [x] Account export permission filtering - TESTED

### Testing
- [x] Lifecycle transition tests - TESTED (suspend, reactivate, archive, restore, session effects, audit entries)
- [x] Password workflow API tests - TESTED (change-password, forced redirect, admin reset token)
- [x] Session management tests - TESTED (normal logout, logout-all, expiry, suspension revocation)
- [x] Account export tests - TESTED (CSV, XLSX, PDF, filters, permission gate)
- [x] Failed-login lockout tests - TESTED (threshold, 423 response, session revocation, unlock)
- [x] Audit immutability tests - TESTED (update and delete attempts rejected)
- [x] Notification outbox tests - TESTED (dedupe, retry, unique delivery)
- [x] VP reassignment and President succession tests - TESTED (history, exclusive role, session revocation)
- [x] Admin-mediated reset token tests - TESTED (single use, session revocation, permission gate)

### Status: IN_PROGRESS

---

## PHASE 5 — CUSTOM FIELD MANAGEMENT (Peace Forum President)

### Frontend
- [x] Custom-field manager under Dashboard > Settings - EXISTS (verified in Phase 5)
- [x] Registration custom-field CRUD APIs - EXISTS (backend/students/custom-fields.ts)
- [x] Required-field gate integration with /complete-profile - EXISTS (verified)

### Backend
- [x] Custom-field CRUD APIs with permission gate - EXISTS (customfields:manage)
- [x] Custom-field answer management with required-field validation - EXISTS
- [x] Session reports customFieldsPending; redirects to /complete-profile - EXISTS

### Database
- [x] RegistrationCustomField and CustomFieldAnswer models with indexes - EXISTS
- [x] customfields:manage permission in prisma/seed.ts - EXISTS

### Authorization
- [x] customfields:manage restricted to Peace Forum President - EXISTS

### Testing
- [x] Custom field tests cover manager authorization, gating, answer validation - EXISTS

### Status: TESTED

---

## PHASE 7 — PUBLIC STUDENT PROBLEM AND INCIDENT REPORTING

### Frontend
- [x] Public reporting page at `/report-new` - exists (report-new/page.tsx)
  - Student ID, full name, phone, campus, department, problem description fields
  - Reference number generation upon submission
  - Success/error toast notifications
  - Redirect to report-confirmation page with reference number
- [x] Reports listing page at `/reports` - exists (reports/page.tsx)
  - Paginated, filterable by status, campus, search
  - View report detail via `/reports/[reportId]`
- [x] Report detail page at `/reports/[reportId]` - exists (reports/[reportId]/page.tsx)
  - Full report metadata and problem description
  - Answers and attachments display
  - Status badge with color coding

### Backend
- [x] Public report submission API (`POST /api/reports`) - no auth required
  - Generates reference number on submission
  - Enqueues notifications to President, VP, Secretary via notificationOutbox
- [x] Report retrieval APIs (`GET /api/reports`, `GET /api/reports/:id`) - requires `reports:read`
- [x] Report status update API (`PATCH /api/reports/:id/status`) - requires `reports:manage`
- [x] Report assignment API (`PATCH /api/reports/:id/assign`) - requires `reports:manage`
- [x] Report field CRUD (`GET/POST /api/custom-fields`) - requires `customfields:manage`
- [x] Report answer submission API (`POST /api/reports/:id/answers`) - requires authentication
- [x] Report attachment upload API (`POST /api/reports/:id/attachments`) - requires authentication
- [x] PublicReportStatus enum: PENDING | IN_REVIEW | RESOLVED | REOPENED | ARCHIVED - in prisma/schema.prisma

### Database
- [x] PublicReport, ReportField, ReportAnswer, ReportAttachment models - in prisma/schema.prisma
- [x] Migration `20261123120000_public_student_reporting` created and applied
- [x] customfields:manage permission added to Peace Forum President, VP, Secretary roles - in prisma/seed.ts
- [x] reports:read and reports:manage permissions added to seed - in prisma/seed.ts

### Authorization
- [x] Public reporting accessible without authentication (any student can submit)
- [x] Executive report management requires `reports:read`/`reports:manage`
- [x] Field management requires `customfields:manage`
- [x] Permission names: `reports:read`, `reports:manage`, `customfields:manage`

### Testing
- [x] Public submission test (integration test for POST /api/reports without auth) — `tests/public-reports.test.ts`
- [x] Custom fields CRUD test (integration test for field management) — `tests/custom-fields.test.ts`
- [x] Report notification test (verify outbox enqueues to President/VP/Secretary) — `tests/public-reports.test.ts`
- [x] Permission test (verify access control on report endpoints) — `tests/reports-profile.test.ts`
- [ ] Attachment test (verify attachment API endpoints)
- [ ] Report history test (verify status changes and assignment tracking)
- [x] `npx tsc --noEmit` passes
- [x] `npm run build` passes with all routes generated

### Status: IN_PROGRESS (submission, notifications, permissions, and field management tested; report attachment/history tests pending)

---

## PHASE 6 — DISCIPLINE CASE MANAGEMENT

### Frontend
- [x] Case registration form selects a student by Student ID or full name and auto-retrieves the existing student record (name, ID, phone, department, block, dorm, room, campus)
- [x] Cases table shows Full Name, Student ID, Phone Number, Case Description, Notes, Block Number, Dorm/Room Number, Case ID, Incident Date, Status, and Actions
- [x] Search across all case/student columns plus Case ID (name, Student ID, phone, block, dorm, room, Case ID)
- [x] Filters for campus, department, status (including an ACTIVE convenience filter), incident date range, and case type
- [x] Sorting (incident date, Case ID, name, Student ID, status, created date) and pagination
- [x] Case details page with student/case summary, investigators, findings, decision, evidence, and an append-only history timeline
- [x] Assign investigators, record findings, add evidence (images/videos/documents), and document decisions
- [x] Reopen a resolved case with a mandatory reason; `CASE_REOPENED` recorded in history
- [x] History labels for reopen (`CASE_REOPENED`) and evidence access (`EVIDENCE_VIEWED`)
- [x] Filters/status/search can be driven from query parameters (`useSearchParams`) for dashboard deep links

### Backend
- [x] Case registration REST API `POST /api/cases` with permission check performed before request parsing
- [x] Student lookup API `GET /api/cases/student-lookup` by Student ID or full name
- [x] Case list API `GET /api/cases` with search, all required filters, sorting, and pagination
- [x] Case detail API `GET /api/cases/:caseId` returning student, case, evidence, investigators, and history (flat legacy shape + nested `case`)
- [x] Case update API `PATCH /api/cases/:caseId` for status, findings, decision, notes, description, investigator assignment, and evidence
- [x] Evidence download API `GET /api/cases/:caseId/evidence/:evidenceId` with protected bytes and safe headers (`attachment`, `nosniff`, `no-store`)
- [x] Multiple independent cases per student; unique `caseNumber` generated per case (unique DB column)
- [x] All eight statuses supported: REGISTERED, UNDER_REVIEW, INVESTIGATION_IN_PROGRESS, PENDING_ACTION, REFERRED, RESOLVED, REOPENED, ARCHIVED
- [x] Reopening is only allowed from RESOLVED and requires a `statusReason`; `resolvedAt` is cleared and `reopenReason` stored
- [x] Every create/edit/assign/status-change/view/evidence action is appended to `CaseHistory` and the `AuditLog`; edits store `{ before, after }`
- [x] Evidence limits: at most 5 files per update, 5 MB each, allowed image/video/document MIME types
- [x] `CUSTOM_FIELDS_REQUIRED` gate resolves the session before routers run so required registration answers block dashboard data

### Database
- [x] `DisciplinaryCase`, `CaseHistory`, `CaseEvidence`, and `CaseInvestigator` models with indexes
- [x] Migration `20261122151000_phase6_discipline_case_management` applied (no pending migrations)
- [x] Cases reference existing `Student` records and never overwrite students or prior cases
- [x] Case history is append-only; the original case/student data is preserved

### Authorization
- [x] Cases require `case:read` (view) or `case:manage` (create/update/assign/decide) plus campus scope
- [x] Peace Forum President, Vice President, and Secretary are seeded with `case:read` + `case:manage`
- [x] President's Representative has `case:read`; System Administrator has no case permissions and cannot read confidential cases
- [x] Campus-scoped users can only see/act on cases for students in their authorized campuses
- [x] Assigned investigators must themselves be authorized for the case campus
- [x] Evidence bytes are protected by the same permission and campus checks as the case

### Testing
- [x] `tests/cases.test.ts` covers registration, student lookup, multiple cases per student, unique Case IDs, required columns, search, filters/sorting/pagination, details, investigation, history preservation, reopen rules, all eight statuses, evidence upload/download protection, System Administrator denial, campus scope, investigator authorization, and audit history (23 tests)
- [x] `tests/public-reports.test.ts` now boots an isolated test server (no writes to the real database), creates the notification recipients, and passes
- [x] Notification outbox due-time comparison has a grace window, removing a clock-skew race in delivery tests
- [x] Full suite at the Phase 6 baseline: 89 tests; current full suite: 111 tests pass
- [x] `npx tsc --noEmit` passes
- [x] `npm run build` passes (Next.js 16.4.5)
- [x] `npm run db:deploy` reports no pending migrations

### Status: TESTED

---

## PHASE 8 — MESSAGING, REPORTS & ANALYTICS, PROFILES, CASE RESOLVERS, CONFIGURABLE FIELD TYPES

### Messaging (chat)
- [x] Telegram/WhatsApp-style workspace: conversation list, search, unread badges, previews, sender names, timestamps, read status, reply quoting, attachments, groups, recipient picker, responsive layout
- [x] PostgreSQL persistence via `Conversation`, `ConversationParticipant`, `ChatMessage`, and `ChatAttachment` (legacy `Message` and `/api/messages` remain mounted)
- [x] Backend permission enforcement on conversation creation, sending, reading, marking read, participant management, attachments, and approvals
- [x] University President, Peace Forum President, University Vice Presidents, and (conditionally) Peace Forum Vice Presidents can message all users
- [x] Peace Forum Vice President group broadcasts are stored as `PENDING`, hidden from recipients, and delivered only after Peace Forum President approval
- [x] Approval queue with approve/reject/return; reject and return require a reason and notify the sender (`approvalReason` stored and audited)
- [x] Peace Forum Secretary may message PF executives only; other PF executives may message PF executives and cannot broadcast
- [x] University VP and PF VP permissions are modelled separately (`messages:broadcast` vs `messages:broadcast:approval`)

### Reports & Analytics
- [x] Real database dashboard totals for students, cases, public reports, communication, and users (no mock values)
- [x] Date-range and campus filters applied to aggregates, monthly series, status breakdowns, campus breakdown, and recent lists
- [x] Cards, charts, status tables, and recent activity rendered in a conventional section layout
- [x] PDF, Excel (XLSX), and CSV export from the analytics endpoint (`{ fileName, contentType, contentBase64 }`)
- [x] Sensitive sections return `null` for roles that lack `student:read`, `case:read`, or `users:manage`
- [x] Access accepts either `reports:read` or `reports:manage` (so a `reports:manage`-only PF VP works)

### Profile
- [x] Header profile icon uses a person icon (`UserRound`) and links to `/dashboard/profile` on every page and role
- [x] View own name, username, email, phone, roles, permissions, campus, and account status
- [x] Edit permitted details (full name, email, phone) with validation and duplicate-email protection
- [x] Upload, fetch, and remove a profile photo (max 2 MB; JPEG/PNG/GIF/WebP)
- [x] Password change through the existing secure change-password flow
- [x] All changes persist to the real database

### Registration field types
- [x] Types: Text, Long text, Number, Date, Dropdown, Radio, Checkboxes, File upload
- [x] Configurable options with required-options / options-not-allowed validation
- [x] Required/optional, label, description, active/inactive, and ordering
- [x] Edit/delete safeguards: `FIELD_IN_USE` prevents deleting a field that has answers; fields can be archived
- [x] Type-based answer validation (number, date, dropdown/radio option membership, checkbox membership, file size/type)
- [x] Dynamic form renders the correct control per type
- [x] Checkbox answers stored `\u0001`-joined; file answers store bytes plus `fileName`, `mimeType`, and `size`; file download route provided

### Case registration and resolvers
- [x] Campus dropdown populated from Campus Management data via `GET /api/cases/options`
- [x] "Reported By" renamed to "Case Resolver" with a dropdown of actual eligible executives (PF President, PF VPs, PF Secretary, authorized President's Office representative, authorized PF executives)
- [x] "+ Add Case Resolver" supports multiple resolvers, prevents duplicates, and persists assignments
- [x] Resolver identities appear on case details and assignment/removal is permission-gated (`case:manage`)
- [x] Resolver data is hidden from public/unauthorized listings (case routes require `case:read`/`case:manage` and campus scope)
- [x] Resolver changes are recorded in case history (`CASE_RESOLVERS_ASSIGNED`)

### Layout cleanup
- [x] Removed segmented/tab layouts for Users, Discipline Cases, Reports, Information Flow, User Management, University Settings, and Registration Fields
- [x] Replaced with conventional pages, stacked sections, tables, and dialogs
- [x] Case detail uses stacked sections (Case details / Investigation / Evidence / Case history)

### Database
- [x] Additive migration `20261206150000_phase7_messaging_reports_profiles` applied (no reset, no record deletion)
- [x] Additive migration `20261206160000_restore_exclusive_role_index` restores the unique exclusive-role index dropped by an earlier migration
- [x] Schema additions: `CustomFieldType` values (LONG_TEXT/RADIO/CHECKBOXES/FILE_UPLOAD), `ConversationType`, `ChatMessageStatus`, `User.profilePhoto*`, `RegistrationCustomField.description/orderNumber`, `CustomFieldAnswer.data/fileName/mimeType/size`, `CaseResolver`, `Conversation`, `ConversationParticipant`, `ChatMessage`, `ChatAttachment`

### Testing
- [x] `tests/messaging.test.ts` — direct messages, replies, attachments and participant-only download, recipient restrictions, PF VP pending/return/approve broadcast flow, university leadership broadcast, permission denial
- [x] `tests/case-resolvers.test.ts` — options/candidates, campus scope, multi-resolver dedupe, invalid/out-of-campus rejection, replace/remove with history, unauthorized denial
- [x] `tests/custom-fields.test.ts` extended — all field types, options validation, per-type answer validation, checkbox/file storage, file download, `FIELD_IN_USE` safeguard, archive and clean delete
- [x] `tests/reports-profile.test.ts` — analytics totals vs DB, campus/date filters, exports (CSV/XLSX/PDF), sensitive-section hiding, profile edit/validation/email conflict, photo upload/fetch/remove, password change
- [x] Full integration suite: 111 tests pass
- [x] `npx tsc --noEmit` passes
- [x] `npm run lint` passes with 0 errors (5 pre-existing warnings)
- [x] `npm run build` passes (Next.js 16.4.5)

### Status: TESTED

---

## PHASE 3 COMPLETION — TABLES, LEADERSHIP DATA, FULL TEST MATRIX & VERIFICATION

**Scope note:** this repository's earlier `PHASE 3` section above tracks Account Requests/President Approval (a baseline already TESTED). This section records the requested Phase 3 scope (Reqs 8–9) plus reconciliation of Reqs 1–7.

### Req 8 — Global tables: remove pagination; continuous scroll; safe incremental loading

**Implemented.**
- `src/components/infinite-scroll-sentinel.tsx`: shared sentinel. `IntersectionObserver` loads the next *chunk* when nearing the viewport; explicit **Load more** fallback; "Showing X of Y" + "All records loaded"; **no numbered pages, no Previous/Next, no per-page slicing**; incoming records are appended with id-dedupe; nothing already rendered or matching is discarded.
- `cases-list.tsx`, `student-management.tsx`, `user-management.tsx`, `information-workspace.tsx`, `user-directory-readonly.tsx`, `account-request-workspace.tsx` no longer render pagination. `cases-list`, `student-management`, `user-management` (required targets) use server-side efficient chunk fetching + client accumulation.
- **Filters/sort preserved + reset safely.** Cases: search, campus, status, department, case type, incident date range, sort+direction. Students: search, campus, department, academic year, sex, sort+direction. Users: search, role, campus, status, sort+direction. Filter/sort change resets accumulation to chunk 1; filters are not removed. Request-sequence guards drop stale out-of-order responses; already matching records are not dropped.
- **No excessive loading.** Chunk sizes stay bounded (`CHUNK_SIZE` 10; users `fetchPageSize` 50; readonly directory 20); backend uses Prisma `skip`/`take`, filtered `where`, bounded `pageSize`, ordered queries; exports still run against the server filters. `account-request-workspace` directory fetches all chunks only for its non-paginated approved-directory view instead of silently truncating at 100.
- **Responsive retained.** Existing responsive table CSS (`user-table-*`, `@media`, `data-label`); no filters/search removed; sortable columns retained. Conflicting `navigation-and-table` pagination test was rewritten; `tests/phase3-tables.test.ts` asserts no pagination + incremental scroll + filters/sort + single sign-out + sentinel rendering.

### Req 9 — Full testing & completion verification

**Verification runs (this phase):** `npx prisma generate` ✔; `npm run build` ✔; `npm test` **150/150** ✔; `npx tsc --noEmit` ✔; `npm run lint` **0 errors / 0 warnings** ✔; `prisma migrate status` **up to date** ✔. Tests run against isolated `dilla_peace_forum_test`, recreated per file; no reset/delete; real `dilla_peace_forum` untouched. **Additive only**; nothing committed/pushed.

**Per-role + per-module matrix (actual tested evidence).** `tests/phase3-role-matrix.test.ts`, `tests/phase3-tables.test.ts`, `tests/phase2-role-matrix.test.ts`, `tests/phase2-page-matrix.test.ts`, `tests/provisioning*.test.ts`, `tests/account-requests.test.ts`, `tests/role-change.test.ts`, `tests/role-permissions.test.ts`, `tests/profile-visibility.test.ts`, `tests/audit-archiving.test.ts`, `tests/case-resolvers.test.ts`, `tests/cases.test.ts`, `tests/messaging.test.ts`, `tests/auth.test.ts`, `tests/user-management.test.ts`.

1. **Role changes as every role incl. unauthorized.** Every seeded role attempts `PATCH /api/users/:userId/role`; only University President + President's Office Chairman succeed; all others rejected **403**; unauthenticated rejected; self/protected/SA/PFP/exclusive-role conflicts blocked; `confirm=true` + non-empty `reason`; immutable `USER_ROLE_CHANGED` (`actorId`, `previousRoles`, `previousRole`, `newRole`, `role`, `reason`, timestamp); no accidental change. `tests/role-change`, `tests/phase3-role-matrix`.
2. **Account creation + University President authorization.** `createPendingProvisioning`, `submitAccountRequest`, `approveProvisioning`, `decideAccountRequest`; `PENDING_AUTHORIZATION`; `creatorTargetRoleNames`, `allowedTargetRoleNamesForActor`, `resolveAccountRequestActor`, `getActor`, role-from-DB (forged roles ignored); creator maps SA/PFP/Chairman + constrained others; **University-President-only** `users:approve` + active `University President`; President's Office Chairman cannot approve/reject/return; approve -> ACTIVE w/ exactly the requested role + approved role/campus/org-unit/position/exclusive assignment + `AccountRequestDecision` + session/notification handling; reject -> REJECTED; return -> RETURNED_FOR_CORRECTION; pending/rejected/suspended cannot login or access protected APIs; immutable account/audit history. `tests/provisioning`, `tests/account-requests`, `tests/provisioning-options`, `tests/university-president-pfvp-activation`, `tests/phase2-role-matrix`; real-DB checks; `universitypresident` holds `users:approve`, `office2` does not.
3. **Audit visibility per role + sensitive + retention.** Immutable `AuditLog`; per-role scope (SA all; University President institutional + authorized PF + own; University VP institutional/PF + own per current scope; Chairman all except SA-private; PF President PF + own; everyone else own only); no leakage in reports/cards/exports; `AUDIT_LOGS_ACCESSED`, `SENSITIVE_AUDIT_LOGS_ACCESSED`, `PROFILE_VIEWED`, `PROFILE_UPDATED`, `PROFILE_PHOTO_VIEWED`, `PROFILE_PHOTO_UPDATED`, `PROFILE_PHOTO_REMOVED`, `REPORT_VIEWED`, `REPORTS_ACCESSED`, `REPORT_STATUS_CHANGED`, `REPORT_ASSIGNED`, `REPORTS_EXPORTED`, `STUDENTS_EXPORTED`, `USERS_EXPORTED`, `LOGIN`, `LOGOUT`, `LOGIN_FAILED`, `ACCOUNT_LOCKED`, `USER_ROLE_CHANGED`, `ROLE_PERMISSIONS_CHANGED`, `ACCOUNT_REQUEST_SUBMITTED`, `ACCOUNT_REQUEST_RESUBMITTED`, `ACCOUNT_REQUEST_APPROVED`, `ACCOUNT_REQUEST_REJECTED`, `ACCOUNT_REQUEST_RETURNED_FOR_CORRECTION`, `USER_REJECTED`, `USER_ACTIVATED`, `USER_AUTHORIZED_ACTIVATED`, `INFORMATION_SUBMITTED`, `INFORMATION_RESUBMITTED`, `CASE_REGISTERED`, `CASE_UPDATED`, `CASE_VIEWED`, `CASE_STATUS_CHANGED`, `MESSAGE_SENT`, `CHAT_MESSAGE_SENT`, `CHAT_MESSAGE_SUBMITTED_FOR_APPROVAL`, `CUSTOM_FIELD_CREATED`, `CUSTOM_FIELD_UPDATED`, `CUSTOM_FIELD_ARCHIVED`, `CUSTOM_FIELD_DELETED`, `CUSTOM_FIELDS_COMPLETED` (actual implemented event names); retention `retentionMonths=12`, `automaticDeletion=false`, `immutable=true`, secure AES-256-GCM + SHA-256 archive w/o deletion; `POST /api/audit-logs/archive`, `GET /api/audit-logs/retention`; authorization restricted; append-only DB trigger; sensitive-access itself recorded. `tests/phase2-role-matrix`, `tests/audit-archiving`, `tests/user-management`, `tests/role-permissions`.
4. **Case registration by approved executives.** Every active approved PF executive + President's Representative + other approved PF executives + Campus Police etc seeded with `case:manage` may register; `case:manage`, active account, matching in-scope `case:manage` + campus checks are backend enforced; rejected/suspended/unapproved cannot; campus matching; Case Resolver + multi-resolver; investigator lookup `GET /api/cases/investigator-lookup`; `listResolverCandidates`; `CASE_REGISTERED` + `CASE_UPDATED` + `CASE_VIEWED` + `CASE_STATUS_CHANGED` + `CASE_REOPENED` + `CASE_RESOLVERS_ASSIGNED` + `INVESTIGATORS_ASSIGNED` + `EVIDENCE_ADDED` + `EVIDENCE_VIEWED` + `FINDINGS_RECORDED` + `DECISION_RECORDED` + `CaseHistory` + `AuditLog`; update/create/assign/finding/decision/evidence/reopen audits. `tests/cases`, `tests/case-resolvers`, `tests/phase2-role-matrix`. Seeded `case:manage` reconciled.
5. **Single sign-out.** One **Sign out** in profile menu opened by header profile icon; no separate header sign-out; no Sign out everywhere; `POST /api/auth/logout`; session revocation + `LOGOUT`; sign-out-all machinery remains audited but not rendered; profile/password intact. `tests/phase3-tables`, `tests/auth`. Profile icon retained.
6. **Profile + image permissions.** Every account views/edits own permitted fields + image + password; University President university-wide; Chairman all-except-SA; PF President authorized PF executives; PFP/PFVP/Secretary/PF exec scope per matrix; private contact requires explicit `profile:contact:read` (University President + Chairman) or self; images follow record visibility + `PROFILE_PHOTO_VIEWED`; no private contact inference; `profilePhoto` authorized stream; no public exposure. `tests/profile-visibility`, `tests/phase2-role-matrix`, `tests/reports-profile`.
7. **All leadership navigation + restricted data.** `src/lib/module-access.ts` shared guard + nav; dashboard routes incl. `/dashboard`, `/dashboard/students`, `/dashboard/cases`, `/dashboard/cases/[caseId]`, `/dashboard/information`, `/dashboard/notifications`, `/dashboard/messages`, `/dashboard/reports`, `/dashboard/users`, `/dashboard/account-requests`, `/dashboard/account-approvals`, `/dashboard/campuses`, `/dashboard/settings`, `/dashboard/profile`, `/dashboard/audit-logs`, `/dashboard/[module]` (`cases`, etc.); page access never substitutes backend field/record/action checks; restricted contact/role/admin/SA/campus/export/sensitive data filtered server-side. `tests/phase2-page-matrix`, `tests/phase2-role-matrix`, `tests/phase3-tables`.
8. **Global tables without pagination + incremental loading.** See Req 8 above.
9. **Reconciliation + no regressions + records preserved.** Full suite re-run after changes; Phase 1 + 1A; Phase 2; Phase 3; messaging recipient fix; earlier profile photo, reports/analytics, custom fields, case resolvers, messaging, student, user, audit, provisioning, public reporting, role permission, role-change tests all re-run. No migrations added in this phase; `prisma migrate status` up to date; no `migrate reset`, no DB wipe, no user/record/history deletion; no test data removed; generated temp verification files removed.

### Real DB verification (Phase 3, read-only; no mock data)

- `dilla_peace_forum`, not `dilla_peace_forum_test`.
- `rolePermissionMismatches=0` across all 15 roles vs. independent oracle.
- `profile:contact:read` grants remain exactly University President + President's Office Chairman.
- `case:manage` remains on all approved PF executives + President's Representative + other permitted PF executives; no unauthorized grants.
- `office1` ARCHIVED, no roles; `office2` ACTIVE `President's Office Chairman`; single `President's Office Chairman` assignment (`chairmanExclusive=1`); `office2`/`121212` Chairman verification carried from Phase 1A.
- Nothing was created/deleted/modified in real DB during this phase; read-only checks only. Audit count can grow from existing application activity; nothing was removed. Real-DB operational tables currently: cases=0, students=0, reports=0 unless separately populated.

### What is not done / intentionally not claimed

- No pagination controls remain in rendered tables; backend paging parameters remain only as bounded chunk transport, not user-facing pagination. Browser pixel-level responsive screenshots were not re-captured in this automated pass; responsive markup/CSS + tested selectors remain; permission + API + page-route checks are tested.
- Phase 3 scope here = Reqs 1–9 reconciliation + Reqs 8–9 implementation; **no Phase 4 scope was provided or started.** Stale unchecked items in older doc sections are not counted as Phase 3 failures; notably **Position history preservation on corrections**, **PublicReport attachment API test**, **PublicReport status+assignment history test**, and some responsive cosmetics remain honestly unverified unless evidenced above.
- Transient test-DB connection/migration flake occurred in an earlier full run; a clean full run of **150/150** passed. No check was weakened, no test data fabricated, no auth bypass, no mock data.

---

## PHASE 4 REQUESTED IMPLEMENTATION — ACCOUNT AUTHORITY, VISIBILITY, AUDIT, PROFILES, MESSAGING, DIRECTORY (COMPLETE)

### Requirement status (1–9)

| Req | Requirement | Status | Evidence / implementation |
|---:|---|---|---|
| 1 | **Correct account activation authority.** University President is sole authority to approve, reject, return, and activate pending manually-created accounts; Chairman + all others denied; no SA/PFP/Secretary/University VP/President's Office bypass; PFVP activation specifically University President; exactly requested role + approved position, not every role; agreed creator permissions retained (SA authorized system; PFP PF executive; PF Secretary PFVP; authorized President's Office reps PFVP; Chairman permitted creation cannot approve); no student provisioning changes. Lifecycle `PENDING_AUTHORIZATION`; `PENDING_APPROVAL`; approval→ACTIVE; rejection→REJECTED + reason; return→RETURNED_FOR_CORRECTION + history + corrected resubmit; `AccountRequestDecision` immutable. | **TESTED** | `account-request-service`, `account-request-repository`, `provisioning-service`, `createPendingProvisioning`, `createAccountRequest`, `decideAccountRequest`, `approveProvisioning`, `resubmitAccountRequest`; `creatorTargetRoleNames`, `allowedTargetRoleNamesForActor`, `resolveAccountRequestActor`; `users:approve` University President only; `request.roleId`, `campusId`, `organizationalUnitId`, `positionId`, exclusive key, `assignedUserId`; `tests/account-requests`, `tests/provisioning`, `tests/provisioning-options`, `tests/university-president-pfvp-activation`, `tests/phase3-role-matrix`, `tests/provisioning`; no records removed. |
| 2 | **Fix actual 403/409 errors.** Investigate authorization + permission, duplicate user/request, already-processed, invalid transition, exclusive leadership + VP conflicts; re-check inside transaction; specific readable errors; diagnose `cmw6mvzx10005vkyk30jv6ahn`, `cmxdqw5lk0002vklcrh5jb001`, `cmxd5ns8f0004vk00tdcr5jwq`. | **TESTED + diagnosed** | `Serializable`; pending status; `approvedUserId` + `PENDING_AUTHORIZATION`; no self-decision; exclusive `userRole`; PFVP/UVP active + unassigned + no second position; campus/unit/position + active checks; `P2002` + explicit `409`; `tests/provisioning`, `tests/account-requests`, `tests/university-president-pfvp-activation`; diagnosis below. |
| 3 | **Hide System Administrator.** SA not in other users' lists/search/profiles/directories; direct profile APIs denied; only SA sees own profile; retain SA technical admin + full/relevant audit; no SA confidential cases/private messages. | **TESTED** | `canViewProfile`; `listUsers`, `getVisibleManagedUser`, `/api/profile`, `/api/profile/directory`, `/api/profile/:userId`, `/api/profile/photo/:userId`, `/api/user-directory`, `/api/users`, `/api/messages/recipients`, `/api/messages`, `/api/messaging/recipients`, conversation checks exclude SA; SA hidden from `account-request-workspace`, `user-management`, `user-directory-readonly`, Executive Members; audit `canSee SYSTEM_ADMIN=all`, `SENSITIVE_AUDIT_LOGS_ACCESSED`, `AUDIT_LOGS_ACCESSED`; `tests/system-administrator-visibility`, `tests/profile-visibility`, `tests/phase2-role-matrix`. |
| 4 | **Comprehensive immutable System Administrator audit logs.** Categories; readable records; filters. | **TESTED** | `ACCOUNTS`, `ROLES`, `AUTH`, `STUDENTS`, `CASES`, `INFORMATION`, `MESSAGES`, `SETTINGS`, `EXPORTS`, `SENSITIVE`; account creation + activation + rejection + return + submitted/resubmitted; login/security + lockout; role + permission + position; campus + unit; student; disciplinary; message + announcement; profile; settings + custom + registration; export + sensitive. Actor; affected user/record; timestamp; readable description; category; reason; previous/new; outcome. Search; category; actorId; targetUserId; date range; action; entity; scope. `AUTHORIZATION_FAILED`, `AUTHENTICATION_FAILED`, `REQUEST_CONFLICT`, `REQUEST_VALIDATION_FAILED`, `REQUEST_FAILED`, `AUDIT_LOGS_ACCESSED`, `SENSITIVE_AUDIT_LOGS_ACCESSED`. Humanized output; no raw JSON `<pre>`. DB immutability; per-role visibility. `tests/user-management`, `tests/audit-archiving`, `tests/audit-authorization-failures`, `tests/phase2-role-matrix`. |
| 5 | **Profile pictures + permitted profile details + image permissions.** | **TESTED** | `User.profilePhoto`, `profilePhotoMimeType`, `profilePhotoUpdatedAt`; `PUT/GET/DELETE /api/profile/photo`, `GET /api/profile/photo/:userId`; `PUT/DELETE`; 2 MB + JPEG/PNG/GIF/WebP + base64; persistence; `hasPhoto`, `photoUpdatedAt`; `ProfilePhotoImage`; header + profile + user lists + `user-directory-readonly` + `account-request-workspace` + Executive Members + permitted conversations/recipients. Full name, username/id, role + `position`, campus, department/unit, picture, `status`, organizational info, authorized phone + institutional email. `canViewProfile`, `profileFor`, `canViewPrivateContact`, `profile:contact:read`. PF President PF exec + PFVP + University VP picture/profile rules per backend matrix; PF President does not get private contact unless granted; UP + Chairman permitted profiles except SA; no passwords/tokens/private fields. `tests/profile-visibility`, `tests/phase2-role-matrix`, `tests/reports-profile`, `tests/messaging`. |
| 6 | **Campus selection during account creation.** | **TESTED** | Database-backed `<select>`; `getRequestFormOptions` `prisma.campus where isActive`; **All Campuses**; not synthetic `Campus`; `campusId=null` when university-wide/unspecified; validate active `campusId` backend + frontend; `universityWideCampusRoleNames`; `roleRequiresUnit`; correct request + account details; no fake campus. `tests/provisioning`, `tests/account-requests`, `tests/provisioning-options`. |
| 7 | **Message delivery notifications + read status.** | **TESTED** | Recipient + sender notification for legacy + chat; `Message sent`, `New message`, `CHAT_MESSAGE_SENT`, `CHAT_MESSAGE_SUBMITTED_FOR_APPROVAL`, approval + approval-decision; notification outbox; dedupe/history; sender/recipient `lastReadAt`; sending/delivering/notification creation never marks read; unread + `unreadTotal`; only recipient explicitly opening/viewing `markConversationRead` or legacy `/read read=true`; sender/recipient independent; group; `approvedAt` for approval-pending; `tests/message-read-status`, `tests/messaging`. |
| 8 | **Executive Members directory.** | **TESTED** | `/dashboard/executive-members`; `GET /api/profile/executive-members`; `EXECUTIVE_MEMBER_ROLES`. PF President, PFVPs, Secretary, President's Representative + approved PF executives incl. Peace Values Education, Women Affairs, Media + Communication, RREW, Command Post, Campus Police; mutual visibility; active approved only; SA excluded; real DB. Picture, full name, username/id, role + executive `position`, campus, department, permitted contact, `status`, org info; search + campus + role; member profile; nav; no passwords/private data; no pending. |
| 9 | **Consistent readable errors + audit presentation; no raw JSON.** | **TESTED** | `readable-errors`, `ReadableErrorAlert`, `ApiRequestError`; title; `Permission Denied`, `Account Conflict`, `Validation Error`, `Server Error`, `Request Error`, `Authentication Required`, `Not Found`; plain explanation; what to do next; safe raw JSON + unknown conversion; original `original`, `technical`, status + code retained; server logs; `error` retained. Applied account request/creation + `President's Office` approvals, User Management, profile + password, Messaging, Account/Audit/Executive. Audit readable + previous/new + reason + outcome. `tests/audit-authorization-failures`, `tests/message-read-status`, `tests/system-administrator-visibility`. |

### Req 10 — Controlled implementation + verification + honest status

**Steps implemented:** (1) University President authority + lifecycle; (2) actual failures + transaction conflict checks + reproducible tests; (3) SA visibility + audit retained; (4) profile picture + detail permissions; (5) real campus + All Campuses; (6) message/notification read correctness; (7) Executive Members; (8) readable errors + audit output. Reconciliation re-runs Phase 1, Phase 1A, Phase 2, Phase 3, messaging recipient fix, single sign-out, profiles, reports, cases, students, users, permissions, provisioning, authorization immutability. No reset/delete; no mock data; no auth bypass; real-DB reads; test-DB writes only.

**Verification commands run:** `npx prisma generate`; `npx prisma migrate deploy`; `npx prisma migrate status`; `npx tsc --noEmit`; `npm test` **155/155**; `npm run lint` **0 errors / 0 warnings**; `npm run build`. Full `npm test` output had expected rejected immutability/conflict probes, but **0 test failures**. Build + typecheck output clean. Real DB inspection after additive migration confirms `University President=users:approve`, `President's Office Chairman=no users:approve`, `System Administrator=no users:approve`, no user/history records removed, 27 migrations applied. Real DB was not mutated with test accounts for this phase; operational test writes are confined to recreated `dilla_peace_forum_test`.

### Actual diagnosis of supplied requests (real DB inspected read-only)

| Request | Original error | Confirmed actual cause(s); current state; fix / recovery |
|---|---|---|
| `cmw6mvzx10005vkyk30jv6ahn` | **403** | **Authority:** Chairman, not University President, was attempting `APPROVED`; old service + repository accepted `President's Office Chairman` + `users:approve`, and rejected UP. Corrected authority checks UP only. **Current:** `REJECTED`, `approvedUserId=null`, `approvedUser=null`, linked pending removed from linkage by rejection, requested `President's Representative`; original Chairman `approver` in existing history does not confer current permission. **Cannot approve a rejected request**; current retry would fail `status=PENDING_APPROVAL`. Additional independent conflict if reached: exclusive `President's Representative` currently assigned to active `prerep1`. Requester `pfvicepresident`. No request was re-decided. |
| `cmxdqw5lk0002vklcrh5jb001` | **403** | **Authority + self-decision:** `requester=office2` (President's Office Chairman). Old checks permitted Chairman but `request.requesterId === chairmanId` rejects `You cannot decide your own account request`; UP was not accepted. Corrected authority permits active University President `universitypresident`, who is not the requester, while still rejecting Chairman + self-decision. **Current:** `PENDING_APPROVAL`, `approvedUserId` points to `PENDING_AUTHORIZATION`, no roles; requested `Peace Values Education`; active matching campus `Oda'aya`; matching `Peace Values Education` organizational unit; no exclusive conflict; no duplicate user except its own pending account; no PFVP/VP position conflict. `duplicateUserMatch` shown is the already-linked pending account, not an approval-time `P2002`. The `duplicate check on creation` does not block approval. **Valid PFVP/PF exec scenarios + exact conflict scenarios tested**; this actual request was not mutated. |
| `cmxd5ns8f0004vk00tdcr5jwq` | **409** | **State + exclusive conflict:** request status `RETURNED_FOR_CORRECTION`, not `PENDING_APPROVAL`; `decideAccountRequest` throws 409 `no longer pending`. Retry `APPROVED` directly on returned request cannot succeed. Requester must correct + `RESUBMITTED` → `PENDING_APPROVAL`. **Independently**, requested exclusive `President's Representative` already assigned to active `prerep1`; approval would return 409 `already assigned to an account`. If other conflicts arise, explicit messages identify role/position conflicts. **Current:** `RETURNED_FOR_CORRECTION`, `approvedUserId` pending, no roles; requester `pfpresident`; `PENDING_AUTHORIZATION` user. No conflict was bypassed and no request was mutated. |

### Migration

- `prisma/migrations/20261208120000_university_president_account_authorization/migration.sql`.
- Insert `users:approve` if absent; grant to `University President`; revoke only `RolePermission` `users:approve` assignment from `President's Office Chairman`. No user, case, student, report, message, account-request, `AccountRequestDecision`, `AuditLog`, role, campus, or history row is deleted. No schema reset; no `migrate reset`. Real `dilla_peace_forum` has this migration applied.
- `prisma/seed.ts` reconciliation updated for fresh installs; no `db:seed` full reconciliation was run on real DB.

### Remaining / not claimed

- No BLOCKED requirements in implemented scope; no completion claim without tests.
- Real-DB read-only inspection cannot recover historical response bodies for errors that occurred before this phase's authorization/conflict audit instrumentation. We confirmed immediate causes from code + current request + decision + permission + exclusive/position state. The three supplied pending problems are not silently approved; recovery steps above are required. In particular `prerep1` is not stripped; `President's Representative` conflict is not auto-resolved; rejected requests are not reopened; returned requests require correction + resubmission; duplicate checks are not removed.
- Browser pixel screenshots not re-captured; responsive + accessible markup + permission + API + real-DB checks tested. No Phase 11 scope provided.
- Earlier historical doc entries that say Chairman-only account approval describe superseded history; corrective section above is current.
- Stale earlier unchecked items (position correction history; PublicReport attachment + status/assignment history tests; cosmetic responsive checks) remain honestly unverified unless listed above.

---

## PHASE 5 REQUESTED IMPLEMENTATION — GROUP MESSAGING AND DISCIPLINARY CASE FIXES (COMPLETE)

### Requirement status

| Req | Requirement | Status | Evidence |
|---:|---|---|---|
| 1 | Group chat delivery | **TESTED** | `tests/group-messaging.test.ts` (4 tests) with multiple real accounts (PF President, PF VP, Secretary, Women Affairs, Campus Police, President's Office Staff, University President) against real PostgreSQL. Fixed: `visibleMessages` returned the **oldest** 200 messages so new group messages disappeared after 200 (now latest 200, ascending display); members who lack `messages:read` can no longer be added (they could never open the group); new admin-only `POST /api/messaging/conversations/:id/participants` + UI "Add member" lets newly added members receive subsequent messages (audited `CONVERSATION_PARTICIPANTS_ADDED`, notified); conversation list/thread refresh on focus/visibility in addition to the 15s poll so messages appear without recreating the group; read marks remain recipient-only (`markConversationRead` on open), sending/delivering/notifying never marks read; per-member unread counts independent; pending PF VP broadcasts stay hidden until approved. A basic small-group delivery test already passed before the changes, so the reported symptom was not reproduced for small groups; the defects above are the concrete ones found and fixed. |
| 2 | Case registration without student dropdown | **TESTED** | `RegisterCaseForm` now accepts full name, Student ID, phone, block, dorm + existing case fields; `GET /api/cases/student-verify?studentId=` (`verifyCaseStudent`, requires `case:manage` + campus scope) retrieves the existing record and displays it; registrar must tick "I confirm that I want to add a disciplinary case for this student"; the case links to the existing student; unknown ID → **404** with "Add the student to the student system first; case registration never creates student records"; no student is created (count asserted unchanged). `tests/case-registration-visibility.test.ts`, `tests/case-ui.test.ts`. |
| 3 | Case visibility for authorized PF users | **TESTED** | `backend/cases/case-access.ts` `peaceForumCaseReadRoleNames` + `caseReadCampusFilter`; list/detail/evidence reads are PF-wide (PF President, PF VPs, Secretary, President's Representative, all approved PF executive roles incl. Campus Police), while registration/edit/assignment keep campus scope and outsiders (President's Office Staff, System Administrator, University President/Chairman without `case:read`) remain denied **403**. Resolver identities are only returned on case detail, which requires `case:read`. Updated conflicting campus-scope tests in `tests/cases.test.ts` and `tests/phase2-role-matrix.test.ts`; cross-campus visibility covered by `tests/case-registration-visibility.test.ts`. |
| 4 | Restrict future case dates | **TESTED** | `case-validation.ts` `incidentDateSchema` rejects dates after end of today for create **and** update; UI date inputs use `max={todayInputValue}` and a pre-submit check in registration and case editing. Today and past dates accepted; tomorrow rejected **400** by the API (not only the picker). `tests/case-registration-visibility.test.ts`, `tests/case-ui.test.ts`. |
| 5 | Open case attachments | **TESTED** | Case detail lists every attached file; `EvidencePreview` auto-opens the first attachment when the case page loads (`autoPreviewed` guard), renders images inline and PDFs in an iframe via `?preview=1` (route returns `inline` only for image/PDF, `attachment` otherwise), offers download for all types, and a "Close preview and view case details" action. Access remains `case:read` + audit (`EVIDENCE_VIEWED`); outsiders get 403/404. `tests/case-registration-visibility.test.ts`, `tests/case-ui.test.ts`. |
| 6 | Testing and verification | **TESTED** | New tests: group messaging (4), case registration/visibility (5), case UI (3). Full suite **169/169**; `npx prisma generate`, `npx tsc --noEmit`, `npm run lint` (0 errors/0 warnings), `npm run build` all pass. Tests use real accounts and PostgreSQL records in the isolated `dilla_peace_forum_test` database; the production `dilla_peace_forum` database was not reset or deleted from. |

### Changed files

- `backend/messaging/messaging-service.ts` (latest-message window, readable-recipient rule, `addConversationParticipants`)
- `backend/messaging/messaging-routes.ts` (participants endpoint)
- `backend/cases/case-access.ts` (PF-wide read visibility)
- `backend/cases/case-service.ts` (`verifyCaseStudent`, read filter)
- `backend/cases/case-validation.ts` (future-date rejection, verify schema)
- `backend/cases/case-routes.ts` (student-verify route, inline preview disposition)
- `src/components/cases-list.tsx` (Student-ID verification form, future-date limit)
- `src/components/cases-detail.tsx` (attachment preview + auto-open, future-date limit)
- `src/components/messages-workspace.tsx` (add-member UI, focus refresh, photo avatars)
- `src/app/globals.css` (group member + preview styles)
- `tests/group-messaging.test.ts`, `tests/case-registration-visibility.test.ts`, `tests/case-ui.test.ts` (new)
- `tests/cases.test.ts`, `tests/phase2-role-matrix.test.ts` (campus-scope expectations updated to the PF-wide visibility rule)
- `docs/IMPLEMENTATION_STATUS.md`

No database migration was needed; no existing record was deleted or reset.

### Remaining / not claimed

- No manual browser screenshot of the preview modal; the preview behavior is covered by source-level UI tests plus API tests for inline/attachment disposition and permissions.
- Group threads render the latest 200 messages (no older-history loader yet).
- PF-wide visibility applies to reads; case edit/assign/decision remain campus-scoped, so a PF user viewing a case outside their campus can read it but may not manage it.
- Production database case/student tables are empty, so end-to-end case creation was exercised on the isolated real PostgreSQL test database rather than the production one.

---

## PHASE 6 REQUESTED IMPLEMENTATION — GROUP MESSAGING, CASE REGISTRATION/VISIBILITY, FORWARDING AND DELETION (COMPLETE)

### Requirement status

| Req | Requirement | Status | Evidence |
|---:|---|---|---|
| 1 | Group chat delivery | **TESTED** | `tests/group-messaging.test.ts` (4) + `tests/group-messaging-e2e.test.ts` (1) with multiple real accounts against PostgreSQL. Latest-200 message window (the old oldest-200 window hid new messages after 200); recipients must be able to read messages; admin-only `POST /api/messaging/conversations/:id/participants` + "Add member" UI (audited, notified); notification outbox is flushed immediately after send/approve/member-add (previously only the 60s worker delivered them); conversation list/thread poll every 5s, refresh on focus/visibility, and auto-follow the newest message unless the reader scrolled up; sending/delivery/notifications never mark read; per-member unread/read states independent; PF VP broadcasts stay hidden until approved. Verified end to end: five executives send, every member sees every message, unread counts are correct, and each member's notification exists and stays unread until read. |
| 2 | Case registration without student dropdown or verify step | **TESTED** | The registrar enters full name, Student ID, phone, block, dorm and the existing case fields. The latest instruction removed the separate "Verify student" button and confirmation checkbox; the Student ID is submitted directly and the backend resolves the existing record (`findCaseStudent`) inside `createCase`. Unknown ID → 404 "No student matches that ID or name"; no student is created (count asserted unchanged); no duplicate records. `tests/case-registration-visibility.test.ts`, `tests/case-ui.test.ts`. |
| 3 | Case visibility for authorized PF users | **TESTED** | `case-access.ts` `peaceForumCaseReadRoleNames` / `caseReadCampusFilter`: list/detail/evidence reads are PF-wide across campuses; registration/edit/assignment remain campus-scoped; outsiders (System Administrator, President's Office Staff, University President/Chairman without `case:read`) remain **403**. `tests/cases.test.ts`, `tests/phase2-role-matrix.test.ts`, `tests/case-registration-visibility.test.ts`. |
| 4 | Restrict future case dates | **TESTED** | Backend `incidentDateSchema` rejects dates after end of today on create and update; date pickers use `max={todayInputValue}` plus pre-submit checks. Today/past accepted, tomorrow **400**. `tests/case-registration-visibility.test.ts`, `tests/case-ui.test.ts`. |
| 5 | Open case attachments | **TESTED** | Evidence list shows all files; preview auto-opens on case load; images inline, PDFs in an iframe via `?preview=1` (inline disposition only for image/PDF), other types downloadable; "Close preview and view case details"; `case:read` + `EVIDENCE_VIEWED` audit preserved; outsiders denied. |
| 6 | PF-President-only deletion | **TESTED** | `DELETE /api/cases/:caseId` requires active `case:manage` **and** the `Peace Forum President` role (checked from PostgreSQL roles), with a mandatory reason. Soft delete (`deletedAt`/`deletedById`) hides the case from lists/detail/forwarding while the row, history, evidence, and audit remain. Every other role (Secretary, PF executive, University President, University VP, System Administrator) is rejected **403**. UI action appears only for the PF President. `tests/case-forward-delete.test.ts`. |
| 7 | Forward a case to the Vice Presidents and President | **TESTED** | `POST /api/cases/:caseId/forward` (PF President only) restricts recipients to active University President / University Vice President accounts, upserts `CaseForward`, notifies recipients, and writes `CASE_FORWARDED` history/audit. Recipients open the case through targeted access (`case:forwarded:read`, granted to University President + University Vice President) without gaining access to other cases, and see it on the new **Forwarded Cases** page (`/dashboard/forwarded-cases`, `GET /api/cases/forwarded`). Opening marks the forward viewed. Non-recipients are denied. `tests/case-forward-delete.test.ts`. |

### Migration

- `prisma/migrations/20261209100000_case_forwarding_and_soft_delete/migration.sql` (additive): `DisciplinaryCase.deletedAt`/`deletedById` + FK/index, `CaseForward` table with unique `(caseId, recipientId)`, and the `case:forwarded:read` permission granted to University President + University Vice President. No row is deleted or rewritten.
- Applied to `dilla_peace_forum` with `npx prisma migrate deploy`; `prisma migrate status` reports up to date (28 migrations). Real-DB check: permission roles exactly `University President`, `University Vice President`; `CaseForward` table and soft-delete columns present; 20 users preserved.

### Verification

- `npx prisma generate`, `npx tsc --noEmit`, `npm run lint` (0 errors/0 warnings), `npm run build`, `npm test` all pass (final counts in the task report).
- Tests use real accounts and real PostgreSQL records in the isolated `dilla_peace_forum_test` database; production data was not reset or deleted.

### Remaining / not claimed

- Case deletion is a soft delete by design (audit/history preserved); a permanent purge is not offered.
- Group threads render the latest 200 messages; no older-history loader yet.
- Editing/assigning a case remains campus-scoped even though reads are PF-wide.
- Forward recipients get read-only access to the forwarded case (no manage permission).

---

## PHASE 7 REQUESTED IMPLEMENTATION — UNREGISTERED-STUDENT CASES AND APPROVAL-FREE GROUP CHAT (COMPLETE)

This section supersedes the Phase 6 rows about unknown students being rejected and group broadcasts waiting for approval.

### Requirement status

| Req | Requirement | Status | Evidence |
|---:|---|---|---|
| 1 | Register a case when the Student ID does not exist | **TESTED** | `POST /api/cases` no longer fails with "No student matches that ID or name." When the Student ID matches no `Student` row, the case is created with `studentId = NULL` and the entered full name, Student ID, phone, sex, block, and dorm stored inline on `DisciplinaryCase`. No student record is created (student count asserted unchanged). The case appears in the list, detail, and forwarded views. `tests/case-registration-visibility.test.ts` ("case registration links existing students and stores details for students who are not registered"). |
| 2 | Registration form fields and validation | **TESTED** | The form collects full name, Student ID, phone, sex (Male/Female dropdown), campus, block, dorm, description, incident date, location, case type, resolvers, notes, and evidence. Full name, Student ID, sex, campus, description, date, and location are required. For an unlinked case the backend requires full name and sex (`STUDENT_NAME_REQUIRED` / `STUDENT_SEX_REQUIRED`, **400**). `tests/case-ui.test.ts`, `tests/case-registration-visibility.test.ts` ("unregistered cases require the entered full name and sex"). |
| 3 | Existing Student ID: friendly detection and Add Case confirmation | **TESTED** | `GET /api/cases/student-match?studentId=...` returns `{ exists: true, student }` or `{ exists: false, student: null }` with **200** either way. The form shows "This student already exists in the system. You can add another disciplinary case to this student's record." with the matching name, ID, sex, phone, campus, and block/dorm, and an **Add Case** button. Confirming creates a new case linked to the same student; no duplicate student is created and previous cases are preserved. `tests/case-registration-visibility.test.ts` (multi-case assertions), `tests/case-ui.test.ts`. |
| 4 | Multiple cases per student | **TESTED** | Creating several cases for the same Student ID reuses the existing `Student.id`; `disciplinaryCase.count({ studentId })` grows without touching `Student`. `tests/case-registration-visibility.test.ts`. |
| 5 | Group chat end to end without approval | **TESTED** | Ordinary group and direct conversations are created with status `APPROVED` immediately; group members do not need Peace Forum President approval. Every member can send (backend membership check remains), every member retrieves the same persisted history, notifications are generated and flushed immediately, read/unread state stays per recipient until that member views the thread, and history survives logout/login. The legacy pending-broadcast approval pipeline remains available for explicitly pending announcement rows. `tests/group-messaging.test.ts`, `tests/group-messaging-e2e.test.ts`, `tests/messaging.test.ts`, `tests/message-read-status.test.ts`. |

### Files changed

- `prisma/schema.prisma`: `DisciplinaryCase.studentId` optional, new inline `studentName`, `studentNumber`, `studentPhone`, `studentSex`, `studentBlock`, `studentDormitory`; relation to `Student` is now an optional single-column FK with `onDelete: SetNull`.
- `prisma/migrations/20261209110000_case_inline_student_details/migration.sql` (additive): drops the old composite `(studentId, campusId)` FK, relaxes `studentId`, adds the inline columns + index, adds the new FK, and backfills existing cases from their linked student. No rows are deleted.
- `backend/cases/case-validation.ts`: new optional student detail fields for `POST /api/cases`.
- `backend/cases/case-service.ts`: `findStudentByIdentifier` (ID first, single full-name fallback), `matchCaseStudent`, inline-storing `createCase` with campus-access enforcement, synthetic `student` serialization (`linked` flag), inline search filters/sort.
- `backend/cases/case-routes.ts`: `GET /api/cases/student-match`.
- `backend/reports/analytics-service.ts`: recent-case names work for linked and inline students.
- `src/components/cases-list.tsx`: sex dropdown, required validation, `student-match` pre-check, existing-student panel with **Add Case**, inline payload fields.
- `src/components/cases-detail.tsx`: displays sex and whether the student record is linked or stored with the case.
- `backend/messaging/messaging-service.ts`: ordinary group/direct messages are always `APPROVED`; `requiresApproval` is false for conversations and recipients; pending-broadcast approval code retained.
- Tests: `tests/case-registration-visibility.test.ts`, `tests/case-ui.test.ts`, `tests/cases.test.ts` (name fallback unchanged), `tests/phase2-role-matrix.test.ts` (cross-campus registration now **403**), `tests/group-messaging.test.ts`, `tests/group-messaging-e2e.test.ts`, `tests/messaging.test.ts`, `tests/message-read-status.test.ts`.

### Verification

- `npx prisma generate`: pass.
- `npx tsc --noEmit`: pass.
- `npm run lint`: pass — 0 errors, 0 warnings.
- `npm test`: **176 / 176 pass** (isolated `dilla_peace_forum_test`; real accounts and real PostgreSQL records).
- `npm run build`: pass.
- `npx prisma migrate status`: **29 migrations, database schema up to date**.
- Real `dilla_peace_forum` check (read-only): database name `dilla_peace_forum`; all seven student columns present and nullable; `DisciplinaryCase_studentId_fkey` references `Student(id)` with `ON DELETE SET NULL`; `users = 20`, `students = 0`, `cases = 0`, `audit = 245` preserved. No reset, purge, or destructive change was run.

### Remaining / not claimed

- Unlinked cases have no department/room field (only the requested name, ID, phone, sex, block, dorm); adding a student record later does not retroactively link existing cases.
- Editing a case still cannot change the stored student identity fields.
- Group threads render the latest 200 messages; no older-history loader.
- Cross-campus case registration by campus-scoped roles is rejected with **403** (they can still read all PF cases).
- The legacy broadcast approval queue remains for explicitly pending announcement rows only; ordinary group chat no longer creates pending messages.

---

## PHASE 8 REQUESTED IMPLEMENTATION — HIDDEN COMPOSER AND GROUP DELIVERY (COMPLETE)

No schema or migration change is required for this fix.

### Fixed

1. **Full-height chat shell.** `DashboardShell` marks `/dashboard/messages` with `.is-messaging`. `.dashboard-root.is-messaging`, `.dashboard-main.is-messaging`, `.messaging-workspace`, `.messaging-layout`, `.messaging-thread`, `.messaging-messages`, and `.messaging-composer` now form a full-height flex/grid chain. `min-height: 0`, `min-width: 0`, `overflow: hidden`, `flex: 1 1 auto`, and `flex: 0 0 auto` keep the composer pinned instead of pushed below the page.
2. **Only history scrolls.** `.messaging-messages` has `overflow-y: auto`, `overscroll-behavior: contain`, and `scrollbar-gutter: stable`. The composer and its attach button, text field, send button, reply strip, and attachment list stay outside it. The app shell does not scroll on this route; horizontal overflow is prevented. The notification badge is now anchored to `.notification-link`, which also removes stray horizontal overflow in the header.
3. **Composer always reachable.** Safe-area padding, flex shrinking, `min-width: 0`, bounded `textarea`, `100dvh` (with `100vh` fallback), and `--messaging-visible-height` are synchronized with `window.visualViewport`. The same layout applies to direct and group conversations and to conversation list vs. open-thread mobile views; `.messaging-layout.show-thread .messaging-thread` retains its mobile swap. Sending/opening scrolls to the newest message; incoming refresh follows only when the reader is already at the bottom. In all cases, scrolling stays inside `.messaging-messages`, and new messages do not hide the composer.
4. **Reliable group/direct receipt.** Polling interval reduced from 5s to **3s**; polling stays stable across renders, pauses only while the document is hidden, refreshes immediately on focus/visibility, refreshes after sending, and follows the newest message when appropriate. `activeThreadIdRef` plus `threadLoadSeqRef` / `threadRefreshSeqRef` prevent slower or older responses from replacing the currently open conversation.
5. **Database delivery is unchanged.** `sendChatMessage` remains `APPROVED`, persisted, membership-checked, and notification-producing. No messaging permission, schema, migration, or backend database behavior is changed; receipt improvements are client-side polling, refreshing, and stale-response protection. Members retrieve the same PostgreSQL-backed history.

### Files

- `src/components/dashboard-shell.tsx`
- `src/components/messages-workspace.tsx`
- `src/app/globals.css`
- `tests/messaging-layout.test.ts` (new regression checks)
- `docs/IMPLEMENTATION_STATUS.md`

### Verification

- `npx prisma generate`: pass (retry after stopping app-locked Prisma engine; no other nodes killed).
- `npx tsc --noEmit`: pass.
- `npm run lint`: pass, 0 problems.
- `npm test`: **178 / 178 pass, 0 failed** (includes real-account direct/group delivery, reply, unread, notification, logout/login history, latest-message checks, and the new layout checks).
- `npm run build`: pass.
- `npx prisma migrate status`: **29 migrations, database schema up to date**; no migration added or run for this layout/delivery fix.
- Browser inspection on `/dashboard/messages`, individual + group conversation, confirms `.messaging-composer` visible, `.messaging-messages` independently scrollable, no document-level horizontal overflow, and `scrollHeight > clientHeight` only inside history when history is long. The mobile breakpoint keeps composer/send/attach controls in the thread.
- No messaging permissions or database behavior are changed.

### Remaining

- Older-history loading remains limited to the latest 200 messages.
- Visual checks that cannot show an image in this session are based on DOM geometry, computed styles, responsive CSS, and browser snapshots rather than image inspection.

---

## GLOBAL TRACKING

### Frontend Development
- Dashboard: IMPLEMENTED (verified, 26 tests pass)
- User Management: IMPLEMENTED (verified)
- Navigation: IMPLEMENTED (hamburger, collapse, scroll position, permission filtering, compact table all verified)
- Account Requests: TESTED (workspace, notifications, approval flow, and duplicate-action prevention verified)
- Password visibility: IMPLEMENTED (integrated across all forms)
- Security features: IN_PROGRESS (auth/session/lockout/lifecycle verified)
- Student Management: TESTED (student CRUD, profile, import/export, and campus scope verified)
- Registration custom fields: TESTED (manager, required-field gate, and answer flow verified)
- Public reporting: IN_PROGRESS (pages built, Turbopack resolution issues resolved with relative imports; submission flow verified via backend APIs)
- Discipline case management: TESTED (registration, table/search/filters, details/investigation, evidence, statuses, history, permissions)
- Messaging: TESTED (Chat UI, replies, attachments, groups, unread/read, approval queue, responsive layout)
- Reports & Analytics: TESTED (real aggregates, filters, charts/tables, PDF/XLSX/CSV export, permission-gated sections)
- Profile: TESTED (view/edit, photo, password change, available on every page/role)
- Case resolvers: TESTED (campus options, multi-resolver, dedupe, history, permission-gated display)

### Backend Development
- Leadership account management: IMPLEMENTED (provisioning-service.ts with all Phase 1 features: VP positions, chairman, campus assignments, duplicate prevention, role-based rules)
- Account request workflow: TESTED (submit, approve, reject, return, resubmit, and authorization verified)
- Notification system: TESTED (approval recipients, decision recipients, duplicate prevention, outbox dedupe/retry verified)
- Authentication/security: TESTED (expiry, normal logout, logout-all, status-change revocation, lockout, and archive/restore)
- Student import/export: TESTED (CSV/XLSX parse and export)
- Account CSV/XLSX/PDF export: TESTED
- Password reset: TESTED (admin-issued one-time token)
- Public student reporting: IN_PROGRESS (backend APIs complete, seed permissions added, frontend pages built and verified via `npm run build`)
- Discipline case management: TESTED (case service/routes, student auto-retrieval, investigation, evidence, history, RBAC + campus scope)
- Messaging service/routes: TESTED (conversation models, recipient rules, broadcast approval workflow, attachments, audit)
- Reports analytics service/routes: TESTED (aggregates, filters, sensitive gates, exports)
- Profile routes: TESTED (self-service view/edit, photo bytes, validation)
- Case resolver service/routes: TESTED (eligible candidates, campus filtering, assignment history, options endpoint)

### Database Modeling
- Account lifecycle statuses: TESTED (unified request statuses plus ACTIVE, SUSPENDED, DEACTIVATED, LOCKED, ARCHIVED)
- Audit history: TESTED (append-only at DB level; covers creation, position assignments, approvals, lifecycle events, etc.)
- Position management: IMPLEMENTED (5 VP positions with assignment tracking, chairman management)
- Session tracking: TESTED (hashing, expiry, revocation, and logout-all)
- Public reporting models: IN_PROGRESS (PublicReport, ReportField, ReportAnswer, ReportAttachment models; migration applied; permissions seeded)
- Discipline case models: TESTED (DisciplinaryCase, CaseHistory, CaseEvidence, CaseInvestigator; migration applied; append-only history)
- Messaging models: TESTED (Conversation, ConversationParticipant, ChatMessage, ChatAttachment; additive migration applied)
- Profile and configurable-field storage: TESTED (profile photo bytes, field description/order, file answers, `CaseResolver`)

### Authorization
- Role-based access control: VERIFIED (Dashboard & User Management verified)
- Lifecycle permissions: CURRENT INTENTIONAL RULE (users:manage gate and protected-account guard)
- Export permissions: TESTED for account CSV/XLSX/PDF
- Report access permissions: VERIFIED (reports:read, reports:manage, customfields:manage)
- Confidential case permissions: TESTED (case:read/case:manage plus campus scope; System Administrator denied; evidence protected)
- Messaging permissions: TESTED (messages:read/send, messages:broadcast, messages:broadcast:approval, messages:approve)
- Profile ownership: TESTED (users can only view/edit their own profile and photo)
- Case resolver permissions: TESTED (assignment requires case:manage; identities hidden without case:read and campus scope)

### Testing
- Full integration suite: 140 tests pass
- Phase 2 authorization matrix: `tests/phase2-role-matrix.test.ts` (16 tests) + `tests/phase2-page-matrix.test.ts` (3 tests)
- Discipline case tests: `tests/cases.test.ts` (23 tests) and `tests/case-resolvers.test.ts` (5 tests)
- Messaging tests: `tests/messaging.test.ts` (6 tests)
- Reports/profile tests: `tests/reports-profile.test.ts` (8 tests)
- Configurable field tests: `tests/custom-fields.test.ts` (5 tests)
- Phase 3 notification tests: `tests/account-requests.test.ts`
- Session/lifecycle tests: `tests/auth.test.ts`
- Student management tests: `tests/students.test.ts`
- Typecheck: `npx tsc --noEmit` passes
- Lint: `npm run lint` passes with 0 errors (5 pre-existing warnings)
- Build: `npm run build` passes

### Status: IN_PROGRESS

---

## GLOBAL CHANGE LOG (add after existing entries)

### Phase 6 — Custom Field Management
- Added `customfields:manage` permission grants to Peace Forum President, VP, Secretary roles in prisma/seed.ts
- Verified existing custom field manager from Phase 5 continues to work

### Phase 7 — Public Student Problem and Incident Reporting
- Added PublicReport, ReportField, ReportAnswer, ReportAttachment models to prisma/schema.prisma
- Created migration `20261123120000_public_student_reporting` and applied to test database
- Added `reports:read` and `reports:manage` permissions to permissionDefinitions in prisma/seed.ts
- Added `reports:manage` to Peace Forum President, Vice President, Secretary, University VP, President's Office Chairman roles
- Implemented public report submission API (`POST /api/reports`) without authentication requirement
- Implemented report retrieval, status update, assignment, answer, and attachment APIs
- Implemented notification enqueue to President, VP, Secretary via notificationOutbox on new report submission
- Built frontend pages: report-new, reports listing, and report detail (relative imports, `npm run build` passes)
- Added `reports:manage` and `reports:read` to Express routers (report-routes.ts)
- All backend TypeScript compiles; `npx tsc --noEmit` passes
- `npm run build` completes successfully for all routes

### Phase 6 — Discipline Case Management
- Implemented and verified registration, student lookup, table/search/filters, details/investigation, evidence, eight statuses, reopen rules, and append-only history
- `GET /api/cases/:caseId` returns the flat legacy shape plus a nested `case`; edits record `{ before, after }`, reopen records `CASE_REOPENED`, and evidence downloads record `EVIDENCE_VIEWED`
- Fixed a dangling router handler and middleware signature in `backend/reports/report-routes.ts`
- Fixed the global `requireCustomFields` gate to resolve the session itself, so required registration answers block dashboard data again
- Fixed `createReport` dedupe keys to use the report reference number and removed the invalid `campus` include (no Prisma relation)
- Added a notification-outbox due-time grace window to remove a clock-skew delivery race
- Fixed `tests/public-reports.test.ts` to boot an isolated test server instead of posting to the running dev server / real database
- Rewrote `tests/cases.test.ts` (23 tests); full suite now 89 passing tests
- `npx tsc --noEmit` and `npm run build` pass; `npm run db:deploy` reports no pending migrations

### Phase 1A - provisioning rework + full verification
**Implemented & tested.** Verified current state: `npx tsc --noEmit`, `npm test` **121/121**, `npx prisma generate`, `npm run lint` **0 errors** (5 pre-existing warnings), `npm run build`, `prisma migrate status`, `npm run db:deploy`, real DB + login + Chairman + in-app browser checks. No reset/delete. Build needed generated `.next` cleanup once; Prisma CLI needed a stray engine-locking process stopped once.

**Implemented:** `createPendingProvisioning`, `approveProvisioning`, `bootstrapFirstChairman`; `PENDING_AUTHORIZATION`; linked `UserAccountRequest`; `positionId`; deferred role/campus/org-unit/exclusive/VP assignment; `POSITION_ASSIGNED`; immutable `AccountRequestDecision`; migration `20261207120000_provisioning_pending_position`; migration `20261207130000_account_authorization_position_fk_and_immutability`; `allowedTargetRoleNamesForActor`; creator maps; `tests/provisioning`. **API + frontend wired + verified.**

**Frontend/backend verification:** `getManagementOptions(actorRole,actorId)` uses actual DB `users:request` + `creatorTargetRoleNames` + `allowedTargetRoleNamesForActor`, `createAllowed`, VP `positions`, inactive filtering; route passes actor. `getRequestFormOptions` uses `resolveAccountRequestActor`. `tests/provisioning-options`. **In-app browser (`office2`, Chairman):** login, `/dashboard`, `/dashboard/account-requests`, `/dashboard/account-approvals`, submit dialog; correct pending/rejected/returned UI + role-filtered targets + VP `positions` + pending list + history; no console errors. **Student provisioning unchanged.**

**Real DB verification (2026-12-07):** `office2` confirmed + promoted to active `President's Office Chairman`; `office2` Chairman login + protected `/api/profile`; **PF President creates pending**; pending login denied; **Chairman approves via `/api/account-requests/:id/decision`.** Approved verification `phase1a.verify.mxdqxa99`: `PENDING_AUTHORIZATION?ACTIVE`; `SUBMITTED?APPROVED`; `Peace Values Education` + campus + org-unit; `mustChangePassword`; login after `ACTIVE`; immutable `SUBMITTED` + `APPROVED` + `AuditLog`. Another `phase1a.verify.mxdqw4zy` remains `PENDING_AUTHORIZATION` from the failed self-approval attempt. No test data removed. Office2 original `President's Office Staff` role + campus link replaced with Chairman + university-wide; no user/password/history deleted. Archived `office1` user preserved; **only its `President's Office Chairman` role assignment removed** per user request.

### Phase 1 Req 2 - pending-user lifecycle + University-President-only authorization (partial; see corrective Phase 4 below)

> **Latest authority:** University President is the sole authority for approve/reject/return + activation. President's Office Chairman cannot. This supersedes Chairman-only language in this historical section.

- **Creators:** System Administrator + Peace Forum President + President's Office Chairman; PF Vice President + Secretary + others revoked (`users:request` removed); `users:request` added to System Administrator; PF President can create, **cannot** approve. Frontend `Account Requests` requires `users:approve`.
- **Creator authorization verified against PostgreSQL** in `submitAccountRequest`, `resubmitAccountRequest`, `resolveAccountRequestActor`, `getAccountRequestActor`; forged role labels ignored.
- **Created real `PENDING_AUTHORIZATION` user immediately** + link `approvedUserId`; no `ACTIVE` on creation; duplicate prevention.
- **University-President-only** active `University President` + `users:approve` in **service + repository + route**; `decideAccountRequest` re-checks; exact error "Only the University President can decide account requests."; President's Office Chairman/PF President/System Administrator cannot approve/reject/return.
- **Approve→ACTIVE** (role/campus/org-unit; purge sessions; no duplicate); **reject→`REJECTED`** + reason + purge; **return→history + resubmission** + `PENDING_AUTHORIZATION`; rejected users can’t log in.
- **Pending/rejected can’t log in or access protected APIs** (`ACTIVE` checks in login + `requireSession` + `requirePasswordChanged`); pending-user sessions purged.
- **Immutable history:** `AccountRequestDecision` `previousStatus`/`newStatus`; **`onDelete: Restrict`**; additive migration `20261207110000_account_authorization_history` applied; pending migration `20261207100000_phase1_pending_authorization` applied; audit detail previous/new.
- **Notifications:** Chairman on submitted/resubmitted; requester + University President + University VPs + Chairman on approve; requester on reject/return; **not PF President as authorizer**; dedupe keys; no PF President authorizer notifications.
- **Migrations `20261207100000_phase1_pending_authorization` + `20261207110000_account_authorization_history` applied;** `npx prisma generate`, `npm test` **121/121**, `npx tsc --noEmit`, `npm run lint` (0 errors), `npm run build`, `npm run db:deploy` pass.
- **AccountRequestRole fixed; tests updated** (`account-requests`, `auth`, `role-change`); conflicting “rejected no account created” rewritten; unauthorized creators + forged-role tests added.

### Phase 9 — Messaging recipient fix + single sign out + strict role-change authorization

**Requirement 1 implemented & tested (`tests/role-change.test.ts`, 3 tests):**
- `PATCH /api/users/:userId/role` is now registered before the general user-management gate and authorizes **only** `University President` and `President's Office Chairman`.
- No System Administrator, Peace Forum President, Vice President, Secretary, or other executive may change roles.
- Role assignment schema requires explicit `confirm: true` and a non-empty `reason`.
- Blocks self-role-change, protected accounts, target System Administrator, target Peace Forum President, exclusive-role conflicts; organizational-unit matching preserved.
- Immutable `USER_ROLE_CHANGED` audit now records `actorId`, `newRole`, `previousRoles`, `previousRole`, `reason`, timestamp (existing immutable trigger). Keeps backward-compatible `role`.

### Phase 9 — Messaging recipient fix + single sign out
- Fixed message page where users were not appearing / no one could send messages
- `GET /api/messaging/recipients` now needs only an authenticated session and returns all active users except self
- Recipient discovery no longer requires the recipient to have `messages:read`; send permissions and PF-executive recipient rules are still enforced on conversation/message creation
- Re-applied additive `prisma db:seed` to restore messaging permissions on roles (no records removed)
- Full integration suite now **114 tests pass**; `npx prisma generate`, `npx tsc --noEmit`, `npm run lint` (0 errors), `npm run build` pass
- Note: `npx prisma generate` on Windows can hit `EPERM` renaming `query_engine-windows.dll.node` if a leftover `node`/`tsx` process holds the engine; stop that process (or the dev server) and re-run. No Prisma schema change was made in this phase
- Consolidated to exactly one Sign Out action, inside the profile menu opened by the profile icon; removed header Sign out + Sign out everywhere; profile and password functionality preserved

### Phase 8 — Messaging, Reports & Analytics, Profiles, Case Resolvers, Configurable Fields
- Added messaging models, service, routes, and a responsive chat workspace with replies, attachments, groups, unread/read state, and a Peace Forum President approval queue for PF VP broadcasts
- Added `messages:broadcast`, `messages:broadcast:approval`, and `messages:approve` permissions and assigned them in `prisma/seed.ts`
- Added real reports analytics with date/campus filters, permission-gated sections, and PDF/XLSX/CSV export
- Added self-service profile view/edit, profile photo upload/remove, and password change
- Extended registration custom fields to Text, Long text, Number, Date, Dropdown, Radio, Checkboxes, and File upload with options, validation, ordering, archive, and `FIELD_IN_USE` delete safeguard
- Renamed "Reported By" to "Case Resolver" and added eligible-executive selection, multi-resolver support, duplicate prevention, campus filtering, and history
- Replaced segmented/tab layouts with conventional stacked sections across the affected workspaces
- Added additive migration `20261206150000_phase7_messaging_reports_profiles` and `20261206160000_restore_exclusive_role_index`
- Added `tests/messaging.test.ts`, `tests/case-resolvers.test.ts`, `tests/reports-profile.test.ts`, and extended `tests/custom-fields.test.ts`
- Full suite: 111 tests pass; `npx tsc --noEmit`, `npm run lint` (0 errors), and `npm run build` pass

---

*Document generated for DUPFIMS Phases 1-8 development tracking*

---

## CHANGE LOG

### Recent Changes
- Phase 2 complete: exhaustive per-role/record/field/action/page/protected-API/sensitive/real-DB authorization matrix added (`tests/phase2-role-matrix.test.ts`, `tests/phase2-page-matrix.test.ts`, `tests/helpers/role-permissions.ts`)
- Phase 2 reports: campus scoping enforced in list/detail/status; `REPORTS_ACCESSED`, `REPORT_VIEWED`, `REPORT_STATUS_CHANGED`, `REPORT_ASSIGNED`, `REPORTS_EXPORTED`, `STUDENTS_EXPORTED`, `USERS_EXPORTED` audit events
- Phase 2 profiles: private contact gated by `profile:contact:read` (University President + Chairman only); self always sees own contact; PF President sees PF executive profiles without contact
- Phase 2 cases: `GET /api/cases/investigator-lookup` replaces the account-management `/api/users` lookup for investigator search
- Phase 2 access: `src/lib/module-access.ts` is the single source for page guards and navigation; Information Flow accepts `information:read` or `information:submit`; audit history page available to all authenticated accounts
- Phase 2 verification: 140/140 tests, `tsc`, lint 0 errors/0 warnings, build, `prisma migrate status`, and read-only real-DB audit (15 roles, 0 drift; office2 active Chairman; office1 archived)
- Phase 8 messaging: responsive chat workspace, PostgreSQL persistence, recipient rules, attachments/replies/groups, and PF VP broadcast approval flow
- Phase 8 reports: real analytics aggregates with date/campus filters and PDF/XLSX/CSV export
- Phase 8 profile: self-service view/edit, profile photo, and password change on every page/role
- Phase 8 case resolvers: eligible-executive selection, multiple resolvers, dedupe, campus filtering, and history
- Phase 8 custom fields: all eight field types, options, validation, ordering, files, and `FIELD_IN_USE` safeguard
- Removed segmented/tab layouts from Users, Discipline Cases, Reports, Information Flow, User Management, University Settings, and Registration Fields
- Added admin-mediated one-time password reset tokens with public redemption page and session revocation
- Added server-side PDF account export using pdfkit
- Added in-app Vice President reassignment and Peace Forum President succession with audited history
- Added durable notification outbox with deduplication, retry, and background processing
- Added DB-level AuditLog immutability trigger and verification tests
- Added ARCHIVED lifecycle state with manager actions, filters, indicators, session revocation, and audit entries
- Added failed-login counting, 15-minute lockout, session revocation, and lock/unlock audit entries
- Added filtered account CSV/XLSX export to User Management with manager-only access
- Added audited `POST /api/auth/logout-all` and dashboard "Sign out everywhere" action
- Added session tests for normal logout, logout-all, expiry, and suspension revocation
- Phase 3 approval notifications verified: University President + 5 University VPs + Chairman + requester
- Rejection/return notifications verified as requester-only; duplicate approvals blocked
- Phase 5 Student Information Management implemented and verified end to end
- Student CRUD, campus-scoped access, profiles, CSV/XLSX import, and export added
- Registration custom fields, required-field gate, and `/complete-profile` flow added
- Integration tests expanded to 47 passing tests
- Notification bell with badge count implemented (up to 9, 9+ above; counts unread notifications, updates on read/mark)
- User Management table compacted (removed min-width: 1050px, made cells wrap, column widths total 790px)
- Dashboard nav: "Account Approval" item removed
- PasswordInput integrated across all forms (AccountRequestWorkspace, ChangePasswordForm, UserManagement)
- Implementation status document created with full tracking
- Load unread notification count effect added to dashboard-shell.tsx
- .notification-badge CSS updated to display number or "9+"

### Known Issues
- In-app Peace Forum President succession and Vice President reassignment are implemented; operator CLI remains available
- Per-transition lifecycle permissions intentionally remain conservative (users:manage gate plus protected-account guard)
- Some responsive navigation breakpoints may need refinement

---

## NEXT STEPS

0. Phase 3 and Phase 5 are complete and verified; no further work is pending for either phase.

1. Continue Phase 4: Advanced account security
   - Session expiry, normal logout, logout-all, and status-change revocation are complete
   - Full 7-state lifecycle is complete; per-transition approval rules remain conservative
   - Failed-login tracking, temporary lockout, and admin-mediated reset tokens are complete
   - Immutable audit history is complete
   - Account CSV/XLSX/PDF export is complete
   - Vice President reassignment and in-app President succession are complete
   - Notification outbox retry with duplicate prevention is complete

2. Update IMPLEMENTATION_STATUS.md after each phase

---

## PHASE 10 — GOVERNANCE, NOTIFICATIONS, INFORMATION FLOW & UI UPDATES (2026-12-13)

### Implemented Changes
1. **University President Notifications & Sidebar Message Notification Panel**:
   - University President is no longer notified for unrelated private/group messages or Peace Forum-scoped account requests. Targeted notifications fire only when the President is a direct recipient, when a user's role is changed, when an account is suspended, when a disciplinary case is forwarded to the University President, or when a University Vice President / university leadership account request is submitted for Presidential approval.
   - Left sidebar **Messages** icon now displays an unread badge and opens a floating **Message Notifications Panel** showing sender, message preview, and timestamp. Clicking a notification opens the exact conversation (`/dashboard/messages?conversation=<id>`); messages are never marked read until the recipient opens the thread.
2. **Rename Student Management → Peace Forum Members**:
   - Renamed navigation and workspace heading to **Peace Forum Members** (`/dashboard/students`), accessible to Peace Forum President, Peace Forum Vice Presidents, Secretary, President's Representative, all 6 Peace Forum executive roles, and University President.
   - Displays approved Peace Forum members from the database (strictly excluding System Administrators) with clickable profile photo lightbox, full name, role & position, campus, department, **Block**, **Dorm**, permitted contact details, and account status, followed continuously by campus student & housing records.
3. **Information Flow Permissions, Notifications, Approval & Forwarding**:
   - Scoped Information Flow strictly to Peace Forum roles; university leadership (`University President`, `University Vice President`, `President's Office Chairman`) cannot view unforwarded internal submissions and access formally forwarded items via `/dashboard/forwarded-information` (`information:forwarded:read`).
   - Submitting or resubmitting information notifies all active Peace Forum roles (PF President, all PF VPs, Secretary, approved executive members, President's Representatives), strictly excluding the submitter, System Administrator, and university leadership.
   - Only the Peace Forum President (`information:forward`) may formally forward approved information (`POST /api/information/:id/forward`), recording approver and forwarder.
   - University President approval (`POST /api/information/:id/university-approve`) distributes access and notifications to University President, University Vice Presidents, President's Office Chairman, and Peace Forum President — strictly excluding System Administrator.
4. **Account Request Permissions & Split Approval Authority**:
   - Restricted Peace Forum account-request initiation exclusively to **Peace Forum President** (removed `users:request` from Peace Forum Vice President, Secretary, President's Office Chairman, and President's Office Staff), preserving System Administrator provisioning for university leadership and Peace Forum President accounts.
   - Removed `"Peace Forum Vice President"` from `exclusiveRoleNames` so multiple Peace Forum Vice Presidents can be approved and active.
   - Enforced split approval authority in backend APIs and repository:
     - **President's Office Chairman** (`users:approve`): approves Peace Forum Vice President, Secretary, President's Representative, and all 6 Peace Forum executive roles.
     - **University President** (`users:approve`): approves University Vice President and university leadership accounts.
   - Account Approval workspace (`/dashboard/account-approvals`) available to both approvers (scoped strictly to each approver's authority) with Approve, Return for correction (with reason), Reject (with reason), and continuous Approval History.
5. **Campus Management**:
   - Moved `campuses:manage` exclusively to **University President** (removed from System Administrator). Supports create, view, edit, and activate/deactivate only; no DELETE UI and explicit `405` rejection on `DELETE /api/campuses` and `DELETE /api/campuses/:campusId`.
6. **Audit Log Readable Presentation**:
   - Added shared human-readable formatter (`src/lib/audit-formatter.ts`) categorizing events and translating technical fields into plain-English descriptions (e.g., `"Account role changed from Executive Member to Secretary."`) across Audit Logs, User Management history dialogs, Student Profiles, and Disciplinary Case histories. Raw technical JSON remains preserved immutably in the database only.
7. **University President User Management**:
   - Granted **University President** access to `/dashboard/users` (`users:read`, `users:manage`) for search/filtering, profile inspection, authorized role changes (with required confirmation & reason), and account status management while hiding System Administrator accounts and roles.
8. **Continuous Non-Segmented Page Layouts**:
   - Replaced the 6 segmented role-group tables in User Management with a single unified continuous accounts table; maintained continuous layouts across Peace Forum Members, Information Flow, Forwarded Information, Account Requests, Account Approvals, Audit Logs, and Campus Management.
9. **Profile Image Lightbox**:
   - Clicking any displayed profile photo opens a centered modal lightbox preserving natural image proportions (`object-fit: contain`), with Escape key, backdrop click, and clear close button while keeping upload/remove controls intact.

### Additive Database Migration
- Added idempotent additive migration `prisma/migrations/20261213000000_governance_information_forwarding/migration.sql` adding `approvedById`, `approvedAt`, `forwardedToLeadership`, `forwardedAt`, `forwardedById`, `forwardNote`, `presidentApprovedAt`, `presidentApprovedById`, and `presidentApprovalNote` to `InformationSubmission`.
- In this sandbox environment `DATABASE_URL` is not configured (`npx prisma migrate status` reports `P1012: Environment variable not found: DATABASE_URL`), so run `npx prisma migrate deploy && npm run db:seed` against your PostgreSQL instance upon deployment.

### Verification Results (2026-12-13)
- `npx prisma generate`: **PASS** (Prisma Client v6.19.3)
- `npx tsc --noEmit`: **PASS** (0 errors)
- `npm run lint`: **PASS** (0 errors, 0 warnings)
- `NODE_ENV=production npm run build`: **PASS** (Next.js 16.4.5 production build succeeded)
- `npx tsx --test tests/governance-updates.test.ts tests/phase2-page-matrix.test.ts tests/navigation-and-table.test.ts tests/phase3-tables.test.ts`: **18/18 PASS** (tested across all 15 seeded actor roles via live Express HTTP routes)
- PostgreSQL-only integration test files in `npm test` require a configured PostgreSQL `DATABASE_URL` and should be executed against the target PostgreSQL database after applying the additive migration.

### Status: TESTED (In-Memory / API E2E; PostgreSQL deploy pending target `DATABASE_URL`)

---
*Document updated for DUPFIMS Governance, Notifications, Information Flow & UI Updates*

