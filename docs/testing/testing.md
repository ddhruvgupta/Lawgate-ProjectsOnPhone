# Testing

## Overview

| Suite | Framework | Location | Tests |
|-------|-----------|----------|-------|
| Backend unit tests | xUnit + EF Core InMemory | `backend/LegalDocSystem.UnitTests/` | 106 |
| Backend integration tests | xUnit + Testcontainers | `backend/LegalDocSystem.IntegrationTests/` | 117 |
| Frontend tests | Vitest + React Testing Library | `frontend/src/` | 160 |

---

## Backend Unit Tests

**Project:** `LegalDocSystem.UnitTests`

Unit tests use EF Core's `UseInMemoryDatabase` — no Docker or running PostgreSQL needed.

### Run

```bash
cd backend
dotnet test LegalDocSystem.UnitTests
```

### What is covered

| Test class | Tests |
|------------|-------|
| `AuthServiceTests` | Register (company created, user created, role, email unverified, hashed password, token returned, email sent, null phone, duplicate company email, duplicate user email); login (valid, wrong password, unknown, unverified, inactive); refresh token (invalid, expired, reuse grace); logout; forgot/reset password; email verification; resend verification (38 tests) |
| `ProjectServiceTests` | GetProjects (empty, company isolation, descending order, document count); GetProject (valid, 404, wrong company 404); CreateProject (all fields, DateOnly dates, null dates, status); UpdateProject (all fields + audit, 404, wrong company 404); DeleteProject (removes from DB, 404, wrong company 404) (17 tests) |
| `UserServiceTests` | List scoped to company; duplicate email; hashed password; toggle active; invite email link and 7-day token (6 tests) |
| `DocumentServiceTests` | Document upload, confirm, download and delete (22 tests) |
| `CompanyServiceTests` | Storage DTO mapping, caching, update (12 tests) |
| `TierStorageLimitsTests` | Storage quota per subscription tier (9 tests) |

---

## Backend Integration Tests

**Project:** `LegalDocSystem.IntegrationTests`

Integration tests boot the full ASP.NET Core app using `WebApplicationFactory` against a real PostgreSQL container spun up by Testcontainers. **Docker must be running.**

### `TestWebAppFactory` setup

The factory handles all wiring automatically:
- Starts `postgres:16-alpine` via Testcontainers
- Replaces production `DbContext` with the test container connection
- Injects JWT config (`Jwt:SecretKey`, `Jwt:Issuer`, `Jwt:Audience`) so the app boots in testing mode
- Removes `DocumentCleanupService` (background job that queries DB before migrations run)
- Configures rate limiter with effectively unlimited permits in `Testing` environment
- Runs all EF Core migrations and seeds minimal test data

### Run

```bash
cd backend
dotnet test LegalDocSystem.IntegrationTests
```

### What is covered

| Test class | Tests |
|------------|-------|
| `AuthControllerTests` | Register (200+token, persists user, email unverified, trial company, with/without phone, missing fields 400, invalid email 400, short password 400, duplicate emails 400); login; refresh cookie; logout (whole session, not other devices); CSRF header; forgot/reset password; verify email; resend verification (35 tests) |
| `ProjectControllerTests` | Auth (401 without token on all mutations); get list; get by id; get 404; get correct fields; create minimal/full/with-dates; create missing name 400; create writes audit log; update 200; update 404; update missing name 400; update clears dates; delete 204; delete then 404; delete 404; delete as User 403 (20 tests) |
| `UserControllerTests` | List; get; create; toggle active (4 tests) |
| `PlatformAdminControllerTests` | SuperAdmin can list/get companies; CompanyOwner gets 403 (4 tests) |
| `DocumentControllerTests` | Document endpoints (18 tests) |
| `ForwardedHeadersTests` | Callers can't fake the client IP the rate limiter uses (3 tests) |
| `RateLimitPolicyTests` | Which rate limit applies to login, refresh and other endpoints (4 tests) |

### Test credentials

| Email | Password | Role |
|-------|----------|------|
| `owner@test.com` | `Test@1234` | CompanyOwner |
| `member@test.com` | `Test@1234` | User |
| `superadmin@lawgate.com` | `Admin@1234` | PlatformSuperAdmin |

---

## Frontend Tests

**Framework:** Vitest + React Testing Library
**Setup file:** `frontend/src/test/setup.ts`

### Run

```bash
cd frontend
npm test              # single pass (exits with code)
npm run test:watch    # watch mode
npm run test:coverage # with V8 coverage report
```

### What is covered

| File | Covers |
|------|--------|
| `src/utils/cn.test.ts` | `cn` merges and de-duplicates class names; handles falsy values |
| `src/utils/formatters.test.ts` | Date and file size formatting; edge cases |
| `src/hooks/usePermissions.test.ts` | Permission booleans for every `UserRole`; unauthenticated returns false |
| `src/components/RoleGuard.test.tsx` | Role matching (case-insensitive) and the access denied fallback |
| `src/components/GuestRoute.test.tsx` | Signed-in users are redirected; guests see the page |
| `src/components/StorageBar.test.tsx` | Tier badge, progress bar, upgrade warning, trial countdown |
| `src/contexts/AuthContext.test.tsx` | Session restore; logout; cross-tab sync; only the verified account is marked verified |
| `src/services/api.test.ts` | Tokens stay out of `localStorage`; one refresh for parallel 401s; stale refreshes are ignored; logout, an ended session and a user switch reload the page; one auth request at a time across tabs |
| `src/pages/LoginPage.test.tsx` | Failed login errors; password show/hide |
| `src/pages/ProjectDetailPage.test.tsx` | Project detail page |
| `src/pages/VerifyEmailPage.test.tsx` | Success, unusable link, temporary failure with retry |
| `src/pages/ResendVerificationPage.test.tsx` | Signed-in and signed-out modes, failure and retry |

---

## CI

Both backend suites and the frontend suite run in GitHub Actions. Integration tests need Docker — `ubuntu-latest` has it pre-installed.

```yaml
- name: Run backend tests
  run: dotnet test backend/ --no-restore

- name: Run frontend tests
  run: npm test
  working-directory: frontend
```
