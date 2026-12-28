# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Role

DYRA REST API + WebSocket (multi-branch clinical laboratory). Owner of the database. **Consumers:** `../admin-dyra-web` (almost every route, with JWT, and the `/tickets` socket) and `../dira-astro` (only `@Public()` routes). System context: `../CLAUDE.md`.

## Stack

NestJS 11 · Prisma 7 (`@prisma/adapter-pg`, multi-file schema) · PostgreSQL 14 (docker) · TypeScript 5.7 · Jest 30 · Socket.IO 4 · `@nestjs/swagger` (CLI plugin) · `@nestjs/schedule` · `@nestjs/throttler` · pdfkit · xlsx · nodemailer · BullMQ (`@nestjs/bullmq` 11; 12 is ESM-only) · cloudinary. Node 22. Package manager: **yarn 1** (single lockfile `yarn.lock`; don't use npm).

## Commands

```bash
yarn install
docker compose up -d            # Postgres :5432, data in ./postgres
yarn start:dev                  # http://localhost:3000/api (watch)
yarn build                      # prisma generate + nest build → dist/
yarn test                       # unit (Jest, *.spec.ts in src/)
npx jest src/studies/studies.service.spec.ts   # one file
npx jest -t "test name"                        # one test
yarn test:cov
yarn lint                       # ESLint with --fix (modifies files)
yarn lint:check                 # ESLint without --fix (what CI runs)
yarn format                     # Prettier src/ and test/
npx prisma generate             # after changing prisma/schema/*.prisma
yarn db:migrate --name <change> # prisma migrate dev: creates and applies a migration on the local DB
yarn db:deploy                  # prisma migrate deploy (what start:prod runs)
yarn db:status                  # prisma migrate status
npx prisma db seed              # ts-node prisma/seed.ts
npx prisma studio
yarn openapi:export             # nest build + writes openapi.json (contract for the frontends)
```

- `yarn test:e2e` (`test/jest-e2e.json`): ticket forms, devices and vehicles with their transfers (`DEVICES_E2E_TRACE=<path>` / `VEHICLES_E2E_TRACE=<path>` dump normalized responses to compare before/after a refactor) against a real DB, Redis and `TICKET_SECRET_KEY` (creates and deletes its own data; local or CI DB only).
- Seed: always roles/permissions, admin user (`ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` only on create; assigned to every existing branch) and ticket subcategories. Only if `SEED_DEV_BRANCH=true` and `NODE_ENV!=production`: states + default branch `a1b2c3d4-0001-4000-8000-000000000001` (must run before the admin). Production runs it on every deploy (Railway pre-deploy `yarn db:deploy && yarn db:seed:prod`). **Never** enable `SEED_DEV_BRANCH` against production: `seedBranches` updates the row if it exists.

## Structure

```
src/<module>/        controller, service, dto/, *.spec.ts  (one Nest module per feature)
src/auth/            login/OTP/reset, JwtStrategy, global guards, @Public/@Permissions/@CurrentUser
src/common/          Prisma filter, handle-db-errors, paginate.util, branch-access.util,
                     slugger.util, excel utils, cors.util, cloudinary/, pdf/
src/devices/         DevicesService (logic-free façade) + services/ device-write, device-query,
                     device-assignment, device-transfer, device-validation, device-safeguard
src/vehicles/        VehiclesService (logic-free façade) + services/ vehicle-write, vehicle-query,
                     vehicle-assignment, vehicle-transfer, vehicle-validation, vehicle-safeguard
src/safeguards/      SafeguardsService (logic-free façade) + services/ safeguard-generation (versions from
                     assigned devices), -records, -signature (Cloudinary), -pdf (ADM.F.18);
                     e2e in test/safeguards.e2e-spec.ts (SAFEGUARDS_E2E_TRACE=<path>, mocked Cloudinary)
src/vehicle-safeguards/  VehicleSafeguardsService: same pattern (generation with checklist, records, signature,
                     pdf ADM.F.01); e2e in test/vehicle-safeguards.e2e-spec.ts (VEHICLE_SAFEGUARDS_E2E_TRACE)
src/mail/            MailService (nodemailer) + MailQueueService/MailProcessor (BullMQ queue `mail`, 5 retries)
src/tickets/         REST + WS gateway /tickets + SLA cron (hourly); TicketsService (lifecycle, logic-free façade
                     over services/ ticket-create, ticket-query, ticket-update, ticket-classification;
                     e2e in test/tickets.e2e-spec.ts with TICKETS_E2E_TRACE=<path>)
                     + notifications/ (TicketNotificationsService: façade over services/ -dispatch, -inbox,
                     ticket-email-preferences; logs with context TicketNotificationsService; e2e in
                     test/ticket-notifications.e2e-spec.ts with TICKET_NOTIFICATIONS_E2E_TRACE=<path>),
                     comments/, assignees/, forms/ticket-form-workflow (façade over
                     forms/workflow/ ticket-form-edit, -decision, -access, -state; logs with context
                     TicketFormWorkflowService; e2e in test/ticket-form-workflow.e2e-spec.ts with
                     TICKET_FORM_WORKFLOW_E2E_TRACE=<path>);
                     shared types/labels in tickets.shared.ts; specs with testing/tickets-test-context
src/studies/         StudiesService (logic-free façade: controllers and other modules only use this one)
                     + services/ study-validation, study-write, study-query, study-panel, study-price, study-export;
                     includes in constants/study-includes.const, helpers in utils/study-mappers.util
src/services/        ServicesService (logic-free façade) + services/ service-write, service-public-query,
                     service-admin-query; e2e in test/services.e2e-spec.ts (SERVICES_E2E_TRACE=<path>)
src/quotations/      QuotationsService (logic-free façade) + services/ quotation-create (prices from the
                     price sheet, panel snapshot, totals with VAT included), -records, -pdf; e2e in
                     test/quotations.e2e-spec.ts (QUOTATIONS_E2E_TRACE=<path>, includes the site's POST /quotations/pdf)
src/swagger.ts       createOpenApiDocument(): used by main.ts and src/scripts/export-openapi.ts
openapi.json         generated contract (versioned; CI fails if it is out of date)
prisma/schema/       one .prisma per module; generator/datasource in schema.prisma
prisma/migrations/   0_init (baseline = main's schema as of 2026-10-20) + new migrations
prisma/migrations-legacy/  history prior to the baseline; reference only, Prisma doesn't read it
prisma/prisma/       PrismaModule (global) and PrismaService (doubly nested path)
prisma/seeds/, prisma/constants/   seeds and catalogs (roles-permissions.ts)
prisma/scripts/      one-off backfills for data migrations
src/assets/          logo for PDFs (copied to dist/assets)
```

Modules: auth, users, roles-permissions, branches, states, services, studies, study-catalogs, price-sheets, customers, quotations, posts, authors, banners, reviews, contact-messages, departments, org-chart, locations, devices, safeguards, vehicles, vehicle-safeguards, tickets, attendance.

## Patterns and conventions

- **Bootstrap (`src/main.ts`, `src/app.setup.ts`):** global prefix `/api`; `helmet` headers; Swagger at `/api` (`/api-json`) with `createOpenApiDocument()` from `src/swagger.ts` (always after `setGlobalPrefix`), **off when `NODE_ENV=production`** unless `SWAGGER_ENABLED=true`; `SpanishValidationPipe({ whitelist, forbidNonWhitelisted })` (`src/common/utils/spanish-validation.pipe.ts`: translates class-validator default messages to Spanish; custom `message`s pass through); `PrismaClientExceptionFilter` (P2002→409, P2025→404, P2003→400); CORS from `CORS_ORIGINS`; `extended` query parser.
- **New entity:** model in `prisma/schema/<module>.prisma` (models reference each other across files without imports) → `yarn db:migrate --name <change>` (generates the migration and the client) → `src/<entity>/` with controller/service/dto → import in `src/app.module.ts` → permissions in `prisma/constants/roles-permissions.ts`. Mimic `src/services/` or `src/studies/`.
- **Response DTOs:** tickets documents its responses with classes in `src/tickets/dto/ticket-response.dto.ts` (`@ApiResponse({ type })`); `ticket-response.dto.spec.ts` compares those classes (via `openapi.json`) with Prisma columns and includes: when adding a column or include, update the DTO and run `yarn openapi:export`.
- **DTOs:** `class-validator`; `@Type(() => …)` for nested objects and numbers (query params arrive as strings). Swagger is inferred from the DTO; document with `@ApiOperation`/`@ApiResponse` as in `services.controller.ts`.
- **Errors:** `handleDatabaseErrors()` (`src/common/handle-db-errors.ts`) in service catch blocks; messages in Spanish (studies: `handleStudyDbErrors()`).
- **Pagination:** `{ data, total, page, limit, totalPages }` via `src/common/utils/paginate.util.ts`.
- **Slugs:** `generateSlug()` from `src/common/utils/slugger.util.ts` (posts, services, studies).
- **Permissions:** `@Permissions('module:action')`, global guard in `auth.module.ts`. Open routes: `@Public()`. Seeded roles: `Administrador` (everything), `Usuario` (read-only except users/roles/permissions/contact-messages + `tickets:create`), `Soporte TI` (Usuario + `tickets:update`), `Colaborador` (only `attendance:check` + `tickets:create`). `tickets` only has `create` and `update`.
- **Prisma:** for case-insensitive searches over several names use `OR` of `equals` + `mode: 'insensitive'`; `in` + `insensitive` is broken with Prisma 7 + adapter-pg.

## Domain rules

**Branch (`branchId`):** there is no "global" content. `Service`, `Author`, `Post`, `Banner`, `PriceSheets`, `Study` have a single required `branchId` (never `Branch[]`); DTOs receive `branchId`, not `branchIds`; lists filter with an optional `where.branchId`. Uniqueness (`name`/`nameKey`, `slug`, `code`) is per branch (`@@unique([branchId, …])`).
- Exceptions: `Review.branchId` is nullable; `User` ↔ `Branch[]` is a real many-to-many — admin writes and reads are scoped with `assertBranchAccess`/`userBranchFilter` (`src/common/utils/branch-access.util.ts`).
- Validated in the service, not in the DB: `Post.authorId` same branch; `Study.branchId` = its `service`'s branch (`assertServiceBelongsToBranch`); `StudyOnPriceSheet` only with price sheets of the same branch; `Safeguard.branchId` is the holder's home branch (`User.primaryBranchId`).
- `Service` writes scoped with `assertBranchAccess`: create validates `dto.branchId`; edit/delete, the service's branch (404 before 403); moving (`branchId` in PATCH) also validates the destination.
- Signed responsibility forms: `User.hasSignedResponsibility` is only the device one (`Safeguard`, ADM.F.18) and `User.hasSignedVehicleResponsibility` the vehicle one (`VehicleSafeguard`, ADM.F.01); they are independent (some people have devices and no vehicle, and vice versa). Signing the current version sets its flag to `true`; generating a new version sets it back to `false`.
- `Banner.order` is a queue per `(branchId, placement)`.

**Studies:**
- `branchId` is set on create and never changes (no transfers). Every write and admin read validates the user's branches; public reads don't.
- `DELETE /studies/:id` only deactivates; reactivate with `PATCH isActive: true`. Public reads only return active ones; admin uses `/inactive`. Quotations reject inactive ones.
- `code` is trimmed and uppercased. `slug` comes from the DTO or from `name`; renaming doesn't change the slug. `title` optional (default `name`; responses use `studyTitle()`). Slugs unique per branch → `GET /studies/by-slug/:slug?branchId=` (required); `/:id` only accepts UUIDs. `deliveryTime` in days.
- **Orderable = has a price:** active and with `StudyOnPriceSheet` in an active price sheet. Public: `GET /studies/orderable` (public price sheets only); admin: `GET /studies/admin/orderable`.
- `eligiblePatients` (M/F/A, DIAS/AÑOS) is flattened into columns and `toStudyResponse()` regroups it. `referenceValues[]` are quantitative (`minValue`/`maxValue`, `gender` MASCULINO/FEMENINO/AMBOS, `unitAge`) or qualitative (`text`); rules in `assertValidReferenceValues()`; sending the list replaces it entirely.
- **Catalogs** (`StudySection`, `SampleType`, `StudyTechnique`, per branch): `sectionId` and `sampleTypeId` required on create and cannot be cleared; `techniqueId` optional (accepts `null`). A controller factory serves `/api/study-sections|sample-types|study-techniques`. Names unique case-insensitive (validated in the service). In use → not deleted (409), deactivated instead. Bulk import `POST /api/study-catalogs/import?branchId=` only creates (existing → `skipped`).
- Migration in progress (phase 1): columns `Study.legacySection/legacySampleType/legacyTechnique` globally omitted in `PrismaService`; only `prisma/scripts/backfill-study-catalogs.ts` reads them. Phase 2 drops them **in a deploy after** the backfill.
- **Panels (profiles):** `isPanel = true` with ordered children via `StudyPanelItem` (many-to-many, a child can be a panel). Rules in `src/studies/utils/panel-tree.util.ts`: only panels have children, same branch, no cycles/duplicates/self-reference, active children, a study inside a panel can't be deactivated, `isPanel` can't be turned off while it has children. Full replacement with `PUT /studies/:id/panel-items`; tree at `GET /studies/:id/panel-tree`. A panel has no `units`/`decimals`/`referenceValues`. Quotations store a snapshot in `QuotationItem.components`.
- **Study Excel import:** `StudyExcelImportService` (`src/studies/study-excel-import.service.ts`) serves `POST /studies/import?branchId=` (no prices; a row with `price` → error). It orchestrates, in this order, `services/study-import-*`: `parser` (file and single row) → `rules` (against existing studies) → `panels.rejectCyclicPanels` (`parametros` cycles with current or in-file panels: the row goes to `invalid` and isn't saved) → `writer` (upserts) → `panels`; `template` generates the template. The `parametros` column (child codes, panels only) is applied last. Resolves/auto-creates catalogs with `resolveStudyCatalogIds()`. Slug only on create (`assignNewStudySlugs()`). Response: `invalid`, `importErrors`, `panelErrors`, `created`/`updated`. E2E: `test/study-import.e2e-spec.ts` (`STUDY_IMPORT_E2E_TRACE=<path>` dumps responses and state to compare before/after a refactor).
- **Price import:** `POST /price-sheets/:id/import-excel` (`PriceSheetPriceImportService`, permission `price-sheets:update`) only upserts `StudyOnPriceSheet` by `code` + `price` (`name` is ignored; empty `price` → `skipped`; missing/inactive code → `invalid`). It never creates or edits studies nor touches `showPrice`. Response: `{ totalRows, created, updated, skipped, invalid }`.

**Tickets:**
- `branchId` required and validated against the creator's branches. Whoever lacks `tickets:update` can only create and see/comment/attach their own (`createdById`) or those they're assigned to — **regardless of branch** (`assertTicketAccess()` skips `assertBranchAccess` on purpose).
- `tickets:update` (Soporte TI) is scoped by branch: manages every ticket of their branches, sees internal notes (`TicketComment.isInternal`), changes status/priority/assignees and joins the socket room `ti_staff_room`.
- N assignees (`TicketAssignee`, no primary): `PUT /tickets/:id/assignees`; valid candidates in `GET /tickets/:id/assignable-users` (`assertAssigneesAreValid()`: active, with access to the branch, not the creator). **Notifications:** who receives what (in-app and email) is defined only in `TICKET_NOTIFICATION_RULES` (`src/tickets/notifications/ticket-notification-rules.ts`) and sent with `TicketNotificationsService.dispatch()`; the actor never receives their own notification. IT = active users with `tickets:update` for the branch or global. Emails always go through the queue (`MailQueueService.enqueue`, never `await` SMTP inside a request); exception: the form access email, which reports `emailSent`. A notification failure doesn't fail ticket creation.
- **Time-based lifecycle** (`TicketSlaService`, cron every 10 min in `tickets-sla.cron.ts`): warning at 75% of the SLA (assignees or IT), overdue notice (creator + assignees; email to assignees), escalation to the `Administrador` role if still overdue and unassigned after `TICKET_ESCALATION_HOURS` business hours, and auto-close of RESOLVED tickets after `TICKET_AUTO_CLOSE_DAYS` business days. Each step claims the ticket with a conditional `updateMany` (`slaWarnedAt`, `overdueNotifiedAt`, `escalatedAt`); changing priority/reopening clears them. If the creator comments on a RESOLVED ticket, it reopens to IN_PROGRESS. System actions: `TicketComment.authorId`/`TicketEvent.actorId` = null.
- **Form secrets** (TeamViewer password, the handler's `secretField`): stored encrypted (AES-256-GCM) in `TicketForm.encryptedSecret`, never in `data`; the column is globally omitted in `PrismaService` and only `GET /tickets/:id/form/secret` reads it (branch IT or assignees, not the creator; only with the ticket `IN_PROGRESS`). It is single-session: it only exists in `FORM_SECRET_STATUSES` (`OPEN`, `IN_PROGRESS`); every path that moves the ticket out of those must call `purgeFormSecret()` inside its transaction. To work on it again, it is re-entered by editing the form with the ticket in progress.
- **Analytics** (`/tickets/analytics/*`, permission `tickets:update`, scoped to the user's branches): `TicketsAnalyticsService` is a logic-free façade over `analytics/services/`: `filters` (from/to as local day in `BUSINESS_TIMEZONE`, Prisma `where` and SQL fragments), `summary` (summary and trend), `breakdown` (by user, assignee and category), `report` (xlsx/pdf). Breakdowns go from highest to lowest `total`/`count`; ties by name (user, assignee, subcategory) or by category label (`localeCompare` `es`). The summary's `byStatus`/`byPriority` follow `groupBy` order (not guaranteed). E2E: `test/tickets-analytics.e2e-spec.ts` (`TICKETS_ANALYTICS_E2E_TRACE=<path>` dumps normalized responses to compare before/after a refactor).

**Customers** (`src/customers/`): per-branch clients (`Customer`, name unique case-insensitive per branch) with an optional `priceSheetId` (active, same branch; `onDelete: SetNull`). Payment mode is exclusive: `accountsReceivable` (generates CxC) XOR `liquidate` (pays at once) — `resolvePaymentMode()` infers the missing one from the one sent (none → liquidate), both equal → 400, and a DB CHECK enforces it. `contractAmount`/`patientAmount` Decimal(12,2) ≥ 0, `startDate`/`endDate` date-only (`end ≥ start`); responses go through `toCustomerResponse()` (numbers + `YYYY-MM-DD`). `prepareCreate`/`prepareUpdate` validate without writing and every method accepts a `db` (transaction): the CogniTI ticket forms reuse them — `CLIENT_CREATE` (form v2; v1 `receivable`/`payInCash` upgraded in `TICKET_FORM_UPGRADES`) creates the customer on approval (`customers:create`), `CLIENT_UPDATE` (`customerId` + changed fields, same branch as the ticket) applies the changes and stores before/after in `form.result` (`customers:update`). Excel bulk (`services/customer-excel.service.ts`): `GET /customers/import-template?branchId=` (`customers:create`; sheet `Clientes` + sheet of the branch's price sheets), `GET /customers/export?branchId=` (`customers:read`, same columns as the template so it round-trips) and `POST /customers/import?branchId=` (`customers:create` + `customers:update`, max 2000 rows): upsert by name (case-insensitive) through `prepareCreate`/`prepareUpdate`; `priceSheet` = name or id; empty price sheet/amounts/dates clear them, empty `isActive`/payment mode keep the current value; every error of a row is reported in `invalid` and the valid rows are saved in one transaction.

**Contact messages** (`src/contact-messages/`): the site's `/contact` form → `POST /contact-messages` (`@Public`, throttled 5 per 10 min per IP, honeypot `website`: filled → 201 without storing, `privacyAccepted` must be `true` → `privacyAcceptedAt`). Required `branchId` (active branch). Status `NEW → IN_PROGRESS → RESOLVED | DISCARDED`; `PATCH /:id/status` changes status and/or adds a note, and every call (plus the creation) leaves a `ContactMessageStatusChange` (who/when). Email to active users with `contact-messages:update` for the branch or global, through the queue; a notification failure doesn't fail the submission. `GET /pending-count` (NEW, user's branches) feeds the admin badge. Patient personal data: `contact-messages:*` is excluded from the `Usuario` role.

**Org chart** (`src/departments/`, `src/org-chart/`): `Department` per branch (unique `nameKey`, never deleted: `isActive`, 409 while it has active people). `User.primaryBranchId` (home branch, one of `branches`), `departmentId` (always of the home branch), `position` and `managerId` (direct manager, any branch): the only source of the hierarchy. Every change goes through `OrgChartService.place()` (one or up to 100, all or nothing) under `lockOrgChart()`: active manager, no self, no cycles. Nobody places themselves except the root user (they would choose who reviews them), and only the root user or `attendance:approve` can name themselves somebody's manager. Deactivating or deleting a user moves their team up to their own manager (`reassignReports()`). `GET /org-chart` returns a flat list without email or role; managers outside the filter come with `external: true`. `org-chart:update` is separate from `users:update`. `GET /auth/me` adds `directReportsCount`.

**People = `User`** (there is no employees module): devices, vehicles and safeguards point to `userId`. Holding something requires an active user whose `primaryBranchId` is the item's branch and who has a department (`assertCanHoldEquipment`, `src/users/utils/equipment-holder.util.ts`); the safeguard copies name, position and department as a snapshot (`employeeName`, `position`, `area`). Include the holder only with `HOLDER_REF`, never `user: true` (it carries the password hash). While somebody holds equipment or has a current safeguard (`findEquipmentHolders`), changing their home branch, deactivating or deleting them is a 409. `POST /users/:id/offboard` (`users:update`, `UserOffboardService`) releases everything, closes safeguards, moves their team up, deactivates and revokes sessions. `POST /users` accepts `organization` (also needs `org-chart:update`); `PATCH /users/:id` does not. Legacy until production is validated: table `employees` and the columns `employee_id` (`legacyEmployeeId`, globally omitted in `PrismaService`). The migration `*_inventory_to_users` aborts if any employee has no `user_id`: check it **before** deploying (a failed migration has to be resolved by hand); the CSV tool that links them, `prisma/scripts/merge-employees.ts`, only exists in the previous deploy (commit `3a06a5d`).

**Attendance** (`src/attendance/`): staff (`User`) punch with browser geolocation. `AttendanceService` is a logic-free façade over `services/` attendance-punch (punch, status, manual, review), -query (lists, own history, summary), -export (xlsx), -evidence (selfies); `AttendanceConfigController` → `AttendanceConfigService` (zones, policies, work modes); `AttendanceContextService` reads the rules of a punch. One `AttendanceRecord` per punch: `CHECK_IN`, `BREAK_START`/`BREAK_END` (pauses inside an open session; `CHECK_OUT` closes an open pause), `CHECK_OUT`. Allowed transitions live in `utils/punch-sequence.util.ts` (`punchState`, `canFollow`; manual punches use `fitsBetween`, where a neighbour > 16 h away is a forgotten-session boundary). Work sessions pair CHECK_IN → next CHECK_OUT within 16 h with their pauses (`utils/work-sessions.util.ts`; `workedMinutes` = gross − pauses), dated by the check-in's local day (`BUSINESS_TIMEZONE`); reports and the own history move a session to the previous or next day when it belongs to that day's shift (`shiftDayOf`: up to 2 h early for a shift starting after midnight, or late for one that started before it). `recordedAt` is always server time.
- **Work modes:** `WorkAssignment` per user with validity (`effectiveFrom`/`effectiveTo` date-only, up to 31 days back (`MAX_ASSIGNMENT_PAST_DAYS`; past days are recalculated on read): a change closes the current one the day before and replaces later ones). `ONSITE` (default without assignment), `REMOTE`, `HYBRID` (remote on `remoteWeekdays`, 0 = Sunday). The day's mode is resolved with `resolveDayMode()` and stored on the record (`workMode`; null on older records = ONSITE). Nobody changes their own mode.
- **Zones:** branch center (`Branch.latitude/longitude/geofenceRadiusM`) + `AttendanceZone` `BRANCH_SITE` (extra points of a branch) and `REMOTE_BASE` (a user's home/base, owned by one of their branches). Zones are never deleted (`isActive`). ONSITE: inside any branch zone (tolerance = min(accuracy, 100 m)) or `OUTSIDE_GEOFENCE`; REMOTE: never flagged for location unless the branch policy `remoteRequiresBase` is on and the user has a base. The matched zone goes to `zoneId`.
- **Evidence:** `AttendancePolicy` per branch (no row = `ATTENDANCE_POLICY_DEFAULTS`): `photoMode`/`noteMode` `OFF | OPTIONAL | REQUIRED_WHEN_FLAGGED` (missing on a punch with alerts or remote → `MISSING_EVIDENCE` flag) `| ALWAYS` (missing → 400). Selfies: `POST /attendance/me/photo-signature` signs an `authenticated` image upload at `attendance/<userId>/<uuid>`; the punch only accepts that prefix for the caller (`ownsAttendancePhoto`), an image that was really uploaded (`CloudinaryService.privateImageExists`, 400; 503 if Cloudinary can't answer) and not used in another punch (409); request attachments follow the same rules; `GET /attendance/records/:id/photo` returns a 5-min private URL (`attendance:read`, branch-scoped).
- **Schedules and punctuality:** `WorkSchedule` (per branch, never deleted: `isActive`) with `WorkScheduleDay` per weekday (minutes from local midnight; `endMinute <= startMinute` crosses midnight; missing weekday = rest; `lateToleranceMin`, expected unpaid `breakMinutes`); assigned through `WorkAssignment.scheduleId` (active, of a branch of the actor and of the user); replacing an assignment whose shift belongs to a branch outside the actor's scope is a 403. `Holiday` per branch (date-only, unique per branch); it applies to the schedule's branch. `GET/POST /attendance/holidays/official` lists / copies the LFT art. 74 rest days of a year (`utils/official-holidays.util.ts`; no election days) into several branches, keeping dates a branch has. `GET /attendance/summary` (and the Excel) compute per user/day on read with `utils/day-metrics.util.ts` + `utils/daily-report.util.ts`: `ON_TIME | LATE` (first check-in > start + tolerance) `| MISSING_CHECK_IN | ABSENT` (scheduled day over with no punch) `| PENDING | REST | HOLIDAY | NO_SCHEDULE`, plus expected/worked/late/early-leave/overtime minutes. Worked = gross − max(punched pauses, the schedule's unpaid meal) once more than half of the expected time was worked (`mealDeductedMinutes`); overtime = worked − expected (all worked time on rest days and holidays), counted only from the schedule branch's `AttendancePolicy.overtimeThresholdMin` (default 15) up, and none while a session is open or incomplete. Users of the scope with a schedule and no punches appear with their absences. The branch filter picks the people, not the punches: staff of the branch are evaluated with their punches and holidays of any branch (the schedule's branch for holidays), and a visitor from another branch appears only on the days they punched there. Deactivating a user closes their assignment (`closeWorkAssignments`, from `UsersService.deactivate`): they stay in past reports without later absences, and need a new assignment if reactivated. Nothing is materialized: changing a schedule recomputes past days too.
- **Requests** (`AttendanceRequestsController` → `AttendanceRequestsService`): a user (`attendance:check`) files their own `AttendanceRequest` in one of their branches: `PUNCH_CORRECTION` (`punchType` + `requestedAt`, plus `targetRecordId` of an own punch of the same type and branch to move it, or `requestedEndAt` with `CHECK_IN` for a whole forgotten shift: two MANUAL punches, ≤ 16 h, empty window; checked with `assertCorrectionFits` on filing and on approval, 409 with the reason), `LATE_JUSTIFICATION` / `ABSENCE_JUSTIFICATION` (one past day that has, per `AttendanceQueryService.evaluateUserDay`, a `LATE` arrival or early leave / an `ABSENT` status; re-checked on approval, else 400), `PERMISSION` / `VACATION` / `SICK_LEAVE` (range ≤ 31 days, up to 365 ahead). Up to 31 days back, ≤ 20 pending per user, no overlapping leaves or duplicate justifications (409); create is throttled per user. Optional private image attachment (`POST /attendance/requests/attachment-signature`, prefix `attendance-requests/<userId>/`, `ownsRequestAttachment`); responses only carry `hasAttachment`, the URL comes from `GET /attendance/requests/:id/attachment` (owner or a reviewer, else 404). `PENDING → APPROVED | REJECTED` by the requester's **current direct manager** (`User.managerId`; no permission or branch needed) or by `attendance:approve` in the branch (HR), never one's own (`reviewerRole()`, stored in `reviewedAs`), or `CANCELLED` by the owner while pending; filing is refused (409) when nobody could review it (no active manager and no other active `attendance:approve` user in the branch or global), and `GET /attendance/requests/me` marks pending ones with `reviewerAvailable: false`; claimed with a conditional `updateMany` that re-checks the manager; reject needs a comment. The review routes accept `attendance:check` and the service decides; inbox `scope=TEAM | BRANCH` (BRANCH needs `attendance:approve`). Approving a correction runs `AttendancePunchService.applyCorrection` in the same transaction (MANUAL punch or ADJUSTED time, same sequence rules, `AttendanceRecord.requestId`); a sequence conflict rolls the approval back (409). Approved justifications/leaves feed the summary: `JUSTIFIED` (excused absence), `LEAVE` (no punches, expected 0, `leaveType`), `justified` (late/early leave excused, left out of the late/early totals).
- A punch is **never rejected for location**: alerts → `status FLAGGED` + `flags[]`; `SUSPICIOUS_LOCATION` = accuracy under 1 m or a jump > 2 km from the previous located punch faster than 70 m/s (`isSuspiciousReading`; a browser can't prove a location, this only catches the obvious). Sequence enforced per user under `pg_advisory_xact_lock` (409), plus a 60 s gap between punches (`MIN_PUNCH_GAP_MS`, 409; `GET /attendance/me/status` returns `nextPunchAt`). Supervisors (`attendance:update`) approve (VALID, reason optional), correct the time (ADJUSTED, keeps `originalRecordedAt`; must stay between the user's neighbouring punches; reason required) or reject (`REJECTED`, reason required: kept for the audit but left out of the sequence, sessions, summary and export via `COUNTED_RECORD`; restoring it must fit the sequence again, else 409), and register MANUAL punches (no location, with a reason; a same-type punch in that session → 409 with `conflictRecord` so the UI offers to move it), never for themselves. `GET /attendance/me/status` returns `primaryBranchId`: the check-in screen punches in the open session's branch, else the home branch, and switches to the branch whose zone contains the reading. `/attendance/punch` is throttled per user (`UserThrottlerGuard`), not per IP. Permissions: `attendance:check` (own; the `Usuario` role gets only this one), `:read`, `:update`, `:export`, `:configure` (zones, policies, work modes, schedules, holidays), `:approve` (review requests). Ranges are local days, max 93.

**PDF:** server-side pdfkit (quotations, device safeguards `ADM.F.18` with computer/mobile sections and vehicle safeguards `ADM.F.01`; checklist in `src/vehicle-safeguards/constants/vehicle-inspection-items.const.ts`). Logo from `dist/assets/`. Signed documents: direct upload to Cloudinary with a signature generated here (the secret never leaves the backend).

## Environment variables (see `.env.example`)

| Variable | Use |
|---|---|
| `DATABASE_URL` | Prisma connection |
| `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Postgres container in `docker-compose.yaml` |
| `PORT` | HTTP port (default 3000) |
| `CORS_ORIGINS` | Allowed origins for REST + WS, comma-separated |
| `JWT_SECRET`, `JWT_EXPIRES_IN` | JWT signing and lifetime (default 7d) |
| `ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Seed admin user |
| `SEED_DEV_BRANCH` | `true` = seed the development branch (local only) |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_USER`, `MAIL_PASS`, `MAIL_FROM` | SMTP (OTP, ticket assignment) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Signing uploads of signed documents |
| `ADMIN_APP_URL` | Base for links in emails (optional) |
| `TICKET_AUTO_CLOSE_DAYS`, `TICKET_ESCALATION_HOURS` | Auto-close (default 3 business days) and escalation (default 2 business hours) |
| `REDIS_URL` | **Required.** Mail queue (BullMQ) and Socket.IO across instances (`docker compose` starts redis) |
| `TRUST_PROXY` | Proxy hops to trust (e.g. `1` behind Railway) so `req.ip` is the client's: per-IP rate limits (login, contact form, quotations, reviews). **Required in production**; empty locally |
| `SWAGGER_ENABLED` | `true` = serve Swagger UI even with `NODE_ENV=production` (default off) |
| `TICKET_SECRET_KEY` | **Required.** 32 bytes in base64: encrypts ticket form secrets. The app doesn't start without it |

## Integration

- Changing a route, DTO, response shape or permission **requires checking both frontends**: `../admin-dyra-web/src/api/` + `src/interfaces/` and `../dira-astro/src/api/` + `src/interfaces/`. Warn about what breaks.
- The public site only uses: `GET /studies`, `/studies/by-slug/:slug`, `/studies/:id/panel-tree`, `/services`, `/services/:idOrSlug`, `/branches`, `/branches/:id`, `/posts`, `/banners/active/:placement`, `/reviews/approved`, `POST /quotations/pdf`, `POST /reviews`, `POST /contact-messages`. Removing `@Public()` from any of them breaks the site. Admin-only reads (`/device-catalog`, `/vehicle-catalog`, `/authors`, `/banners`, `/banners/:id`) are **not** public. Public routes use optional auth: with a Bearer token staff get the full view (drafts, every price sheet); anonymous callers only published posts, visible branches and public price sheets.
- The WS gateway (`/tickets`) lives outside `/api` and authenticates with `handshake.auth.token`.

## Security (mandatory)

Load the `security-guardian` skill (`.claude/skills/security-guardian/SKILL.md`) before touching auth, permissions, `@Public()` routes, DTOs, branch scoping, uploads, raw SQL, email templates, env vars or dependencies. Key rules (details in the skill, findings/backlog in `../SECURITY.md`):
- Sessions: JWTs carry `tv` = `User.tokenVersion`; bump it to revoke (password change/reset, deactivation). Login has per-IP throttle + per-account lockout. New passwords use `@StrongPassword()`.
- Every write/admin read of branch data: `assertBranchAccess`/`userBranchFilter`, on update both the current and the new branch. User management can't escalate (see `UsersService` authorization helpers).
- Public writes: throttle + honeypot `website` + bounded DTO + server-side prices.
- Uploads: `EXCEL_UPLOAD_OPTIONS` + `assertExcelFile` (magic bytes). Cloudinary public_ids must match the prefix the backend issued.
- CI fails on High/Critical prod dependency advisories; patch transitive ones with `"resolutions"`.

## Migrations

- Every schema change ships with its migration (`yarn db:migrate --name <change>`); CI applies the migrations to an empty DB and fails if they differ from the schema. Don't use `db push` except on a disposable local DB.
- `start:prod` runs `prisma migrate deploy`. Renaming a column: edit the generated SQL (`ALTER ... RENAME`) instead of the DROP + ADD Prisma proposes. Backfill and column removal in separate deploys.
- **Switching production to migrations (one time, before the first deploy with `migrate deploy`):**
  1. Back up the production DB.
  2. With the prod `DATABASE_URL`: `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema --script` must show **only** the SQL of `20261020000000_auth_hardening` (if it shows more, prod isn't on `main`'s schema: resolve that first).
  3. Check there are no duplicate roles (`SELECT name FROM "Role" GROUP BY name HAVING count(*) > 1`); if there are, the unique index fails.
  4. `npx prisma migrate resolve --applied 0_init`.
  5. Deploy: `start:prod` applies `auth_hardening`. If step 4 is skipped, `migrate deploy` fails and the app doesn't start (it doesn't touch data).
- Local DB that came from `db push`: `npx prisma db push` and then `npx prisma migrate resolve --applied <each migration>`; or recreate it with `yarn db:deploy` + seed.

## Common mistakes / avoid

- `yarn lint` applies `--fix`: review the diff afterwards.
- Don't use npm (it generates `package-lock.json`).
- Don't forget `npx prisma generate` after editing the schema (`@prisma/client` types go stale).

## Definition of done

1. `yarn test` green (add/adjust specs for the touched service).
2. `yarn lint:check` with no errors and `yarn build` successful.
3. If the schema changed: migration created with `yarn db:migrate` and applied locally.
4. If a route or DTO changed: `yarn openapi:export`, commit `openapi.json`, and in each affected frontend `pnpm api:types` + review its interfaces (see `../CLAUDE.md` §6).
5. Security-sensitive change: checked against the `security-guardian` skill, negative-case specs added, `/security-review` run.

CI (`.github/workflows/ci.yml`, PRs to `dev`/`main`): dependency audit, lint:check, test, build, migrations vs schema, `openapi.json` up to date.
