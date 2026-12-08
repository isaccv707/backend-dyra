---
name: security-guardian
description: Security checklist for backend-dyra (NestJS + Prisma). Load it BEFORE writing or reviewing any change that touches auth/JWT/passwords, permissions or guards, @Public() routes, a controller or DTO, branch scoping (branchId), file uploads or Cloudinary public_ids, raw SQL or dynamic sort/filter, email templates, throttling, env vars/secrets, CORS/helmet/Swagger, the /tickets WebSocket, or dependencies. Also use it to audit existing code ("is this secure?", "security review").
---

# security-guardian — backend-dyra

Rules that keep the API safe. They come from the December 2026 audit (`../SECURITY.md`
at the workspace root has the findings and the open backlog). Apply every rule that
touches your change; when reviewing, report each violation with `file:line`.

After the change, also run the built-in `/security-review` on the branch.

## 1. Authentication and sessions

- `JwtAuthGuard` + `PermissionsGuard` are global. A route is open only with `@Public()`.
  On a public route the guard still identifies a caller that sends a Bearer token
  (optional auth) → `@CurrentUser() user?: RequestUser` may be `undefined`; use it
  to show staff more, never to *require* it.
- Every JWT carries `tv` (= `User.tokenVersion`). Anything that must kill sessions
  (password change/reset, admin sets a password, deactivation) does
  `tokenVersion: { increment: 1 }`. `JwtStrategy` and the `/tickets` gateway reject a
  mismatch with `tokenVersionMatches()`.
- Reset tokens (`type: 'password_reset'`) never work as access tokens (HTTP or socket).
  They are single-use because the reset bumps `tokenVersion`.
- New passwords: `@StrongPassword()` (`src/auth/dto/password-policy.ts`, 8–72 chars,
  letter + number). bcrypt cost `12`. Never log or return `password`.
- Login: per-IP throttle (`ThrottlerGuard`) + per-account lockout
  (`failedLoginAttempts` / `lockedUntil`). Same message for unknown email and wrong
  password; compare against `DUMMY_HASH` when the user doesn't exist.

## 2. Authorization

- Every non-public route has `@Permissions('<module>:<action>')`. A route without it is
  open to **any** logged-in user: only acceptable when the service checks ownership
  (tickets, notifications, `/auth/me`).
- **Branch scoping is mandatory** for every write and every admin read of a
  branch-owned entity: `assertBranchAccess(user, entity.branchId)` /
  `userBranchFilter(user, dto.branchId)` (`src/common/utils/branch-access.util.ts`).
  On update check the *current* branch **and** the new one if `branchId` changes.
  A user with zero branches is global — never let a branch-scoped user create one.
- Users/roles: nobody grants permissions they don't hold, edits users outside their
  branches, or changes their own role/branches/status/password through
  `PATCH /users/:id`. Only the root user (`ADMIN_EMAIL`) manages the root user.
- Never trust ids that link to private resources. Cloudinary `public_id`s must match
  the prefix the backend issued for that record (see `ownsDocument()` in the
  safeguard signature services).
- `:id` params: `ParseUUIDPipe`. Return 404 (not 403) for records outside the user's
  scope when existence itself is sensitive.

## 3. Public routes (`@Public()`)

- Keep the list in `CLAUDE.md` ("The public site only uses…") in sync. Don't make a
  route public "because it's convenient": admin-only reads (catalogs, authors,
  `/banners` list) require a session.
- Anonymous responses expose only what the site renders: active/visible/published
  records, public price sheets. Strip internal fields.
- Every public **write** (`POST`): `@UseGuards(ThrottlerGuard)` + `@Throttle(...)` with a
  `ThrottlerModule.forRoot` in its module, honeypot field `website` (filled → reject or
  silently drop), strict DTO limits, and server-side pricing (never the client's price).

## 4. Input validation (DTOs)

- Global `ValidationPipe({ whitelist, forbidNonWhitelisted })` — every body field needs a
  decorator. Avoid `@Body() Record<string, unknown>`; if unavoidable, validate by hand.
- Every string: `@MaxLength`. Every array: `@ArrayMaxSize` (+ `@ArrayMinSize` if
  needed). Every number: `@Min`/`@Max`, `@IsInt` for counts. Emails `@IsEmail`, URLs
  `@IsUrl({ protocols: ['https'], require_protocol: true })` when rendered publicly.
- Pagination: `PaginatedQueryDto.limit` is capped (`PAGINATION_MAX_LIMIT`). Don't add
  list endpoints that bypass it.
- Sort/filter fields only through `buildPaginatedQuery` with an explicit
  `allowedFields`.

## 5. Injection

- Prisma query API or `Prisma.sql` tagged templates only. **Never**
  `$queryRawUnsafe` / `$executeRawUnsafe` or string-built SQL.
- No `new RegExp(userInput)`. No `eval`/`Function`. No shelling out with user input.
- Email HTML: every interpolated value goes through `escapeHtml` (`src/mail/`).
  Subjects never contain raw CR/LF.
- PDFs (pdfkit): text only; never fetch remote URLs taken from user input (SSRF).

## 6. Files and uploads

- `FileInterceptor('file', EXCEL_UPLOAD_OPTIONS)` (5 MB, 1 file) and
  `assertExcelFile()` (mimetype **and** magic bytes). New upload types follow the same
  pattern: size limit + signature check.
- Cloudinary: signed uploads only, `public_id` chosen by the backend
  (`generateSignedUploadParams`), private assets (`authenticated`) for documents,
  `allowed_formats` for images.
- `xlsx` comes from the SheetJS CDN tarball (the npm package is abandoned and
  vulnerable). Don't downgrade it to the npm registry version.

## 7. Errors, logs and data exposure

- Throw Nest exceptions with Spanish user-safe messages. No stack traces, SQL, or
  internal ids in messages.
- Response mappers (`toXResponse`, `select`) never include `password`,
  `tokenVersion`, `failedLoginAttempts`, `lockedUntil`, `encryptedSecret`, OTP hashes.
- Don't log tokens, passwords, OTPs, ticket secrets or full request bodies with PII.

## 8. Platform configuration

- `helmet` + `x-powered-by` disabled (`src/app.setup.ts`). Swagger UI only when
  `NODE_ENV !== 'production'` or `SWAGGER_ENABLED=true`.
- `CORS_ORIGINS` is an explicit list — never `*` (credentials are enabled).
- Production behind a proxy **must** set `TRUST_PROXY` (exact hop count) or rate limits
  become global.
- Secrets only in `.env` (names in `.env.example`). Never in code, seeds, tests, docs
  or `.claude/settings*.json`.

## 9. Dependencies

- CI fails on High/Critical advisories in production deps (`yarn audit` step).
  Fix transitive ones via `package.json` `"resolutions"`; remove the pin when the parent
  ships the fix. Dependabot opens weekly PRs to `dev`.

## 10. Tests that must accompany security changes

- A spec proving the **negative** case: the forbidden actor gets 403/404, the forged id
  is rejected, the oversized payload fails validation (see
  `users.service.spec.ts` "authorization (actor)", `safeguard-signature.service.spec.ts`,
  `quotation-create.service.spec.ts`).

## Review output format

```
[SEVERITY] file:line — what is wrong → concrete fix
```
Severities: CRITICAL (remote takeover / data of all branches), HIGH (privilege
escalation, cross-branch data, unauthenticated abuse), MEDIUM (hardening gap with a
plausible exploit), LOW (defense in depth).
