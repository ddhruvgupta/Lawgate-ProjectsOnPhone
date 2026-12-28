# Implementation Checklist

Use this checklist to track your progress in implementing the full application.

## Phase 1: Initial Setup (Start Here!)

### Prerequisites Installation
- [x] Install .NET 10 SDK
- [x] Install Node.js 24+
- [x] Install Docker Desktop
- [x] Install PostgreSQL tools (optional)
- [x] Install Entity Framework Core tools globally
- [x] Install Azure CLI (for deployment later)

### Project Initialization
- [x] Review `SETUP-COMPLETE.md`
- [x] Read `docs/claude-main-context.md`
- [x] Initialize Git repository
- [x] Create GitHub repository (optional)
- [x] Review all documentation structure

## Phase 2: Frontend Setup

### Create React Project
- [x] Run `npm create vite@latest` in frontend folder
- [x] Choose React + TypeScript template
- [x] Install base dependencies (`npm install`)

### Install Frontend Packages
- [x] Install Tailwind CSS and configure
- [x] Install React Router (`react-router-dom`)
- [x] Install Axios (`axios`)
- [x] Install React Hook Form + Zod
- [x] Install Headless UI components
- [x] Install Heroicons
- [x] Install React Query
- [x] Install clsx utility

### Configure Frontend
- [x] Setup Tailwind CSS (tailwind.config.js)
- [x] Create `.env.local` from `.env.example`
- [x] Configure Vite (vite.config.ts)
- [x] Setup TypeScript (tsconfig.json)
- [x] Configure ESLint and Prettier

### Create Frontend Structure
- [x] Create `src/components/` directory
- [x] Create `src/pages/` directory
- [x] Create `src/services/` directory
- [x] Create `src/hooks/` directory
- [x] Create `src/contexts/` directory
- [x] Create `src/utils/` directory
- [x] Create `src/types/` directory

### Build Core Frontend Components
- [x] Create API service layer (`services/api.ts`)
- [x] Create Auth context (`contexts/AuthContext.tsx`)
- [x] Create Protected Route component
- [x] Setup React Router in `App.tsx`
- [x] Create basic layout components
- [x] Create login page
- [x] Create registration page
- [x] Create dashboard page
- [x] Create projects page
- [x] Create project detail page
- [x] Create team management page
- [x] Create activity log page
- [x] Create platform admin page

## Phase 3: Backend Setup

### Create .NET Project
- [x] Run `dotnet new webapi` in backend folder
- [x] Install required NuGet packages
- [x] Setup project structure (Controllers, Models, Data, Services)

### Database Configuration
- [x] Create `ApplicationDbContext.cs`
- [x] Configure connection strings
- [x] Setup User Secrets for development
- [x] Create entity models (User, Role, AuditLog)
- [x] Create entity configurations

### Create Initial Migration
- [x] Run `dotnet ef migrations add InitialCreate`
- [x] Review generated migration
- [x] Create `DbSeeder.cs` for initial data
- [x] Test database creation

### Implement Authentication
- [x] Setup JWT configuration
- [x] Create authentication service
- [x] Implement password hashing (BCrypt)
- [x] Create auth controllers (login, register)
- [x] Add JWT middleware

### Build API Endpoints
- [x] Create User controller
- [x] Create Company controller
- [x] Create Project controller
- [x] Create Document controller
- [x] Create Audit controller
- [x] Create Platform Admin controller
- [x] Create Role controller
- [x] Add health check endpoint
- [x] Implement authorization policies
- [x] Add input validation (DTO validation attributes: `[Required]`, `[EmailAddress]`, `[MinLength]`, `[Phone]` on all auth DTOs)

### Configure API
- [x] Setup Swagger/OpenAPI
- [x] Configure CORS
- [x] Add error handling middleware
- [x] Setup logging (Serilog)
- [ ] Add API versioning (optional)

## Phase 4: Database Setup

### Local Development
- [x] Start PostgreSQL via Docker (`docker-compose up -d postgres`)
- [x] Test connection to database
- [x] Run `database/recreate-database.ps1`
- [x] Verify migrations applied
- [x] Verify seed data created
- [x] Test with default users

### Documentation
- [x] Document current schema in `database/docs/schema-changelog.md`
- [x] Update connection strings in docs
- [x] Add backup/restore procedures
- [x] Document all seed data

## Phase 5: Integration & Testing

### Local Development Environment
- [x] Test frontend connects to backend
- [x] Test user registration flow
- [x] Test user login flow
- [x] Test protected routes
- [x] Test API calls with authentication
- [x] Test error handling

### Docker Integration
- [x] Build backend Docker image
- [x] Build frontend Docker image
- [x] Test complete Docker Compose setup
- [x] Verify hot reload works
- [x] Test container networking

### Testing Setup
- [x] Setup backend unit tests (xUnit) — 106 tests, all passing
- [x] Setup frontend unit tests (Vitest) — 161 tests, all passing
- [x] Create sample tests
- [x] Setup integration tests — 118 tests, all passing (xUnit + Testcontainers)
- [ ] Setup E2E tests with Playwright (optional)

## Phase 6: Advanced Features ✅ COMPLETE

### Backend Enhancements
- [x] Implement refresh tokens
- [x] Implement audit logging
- [x] Add email verification (backend service + frontend pages + routes)
- [x] Add password reset functionality (forgot-password + reset-password endpoints)
- [x] Implement rate limiting (auth: 10/min per client IP; global: 100/min per signed-in user, else per IP) — was one shared counter until PR #52, and the auth limit was overridden by the global one until PR #55
- [x] Add request/response compression
- [x] Add caching layer (IMemoryCache on CompanyService — 5-min TTL with cache invalidation on update)
- [x] Add API documentation (XML doc comments on all controllers; wired into Swagger)

### Frontend Enhancements
- [x] Implement toast notifications
- [x] Add form validation feedback
- [x] Add loading states (LoadingSkeleton, CardSkeleton components)
- [x] Add error boundaries (ErrorBoundary component wrapping all protected routes)
- [x] Create reusable UI components library (ErrorBoundary, LoadingSkeleton, RoleGuard, ProjectStatusBadge, ToastContainer)
- [x] Add dark mode toggle (class-based via Tailwind `darkMode: 'class'`; persists to localStorage; respects OS preference)
- [x] Implement responsive design (Tailwind responsive utilities across all pages)
- [x] Add accessibility features (role=alert on errors, aria-live on toasts, aria-label on icon buttons, semantic HTML5, lang attribute)

### Security Hardening
- [x] Review and fix security vulnerabilities (OWASP Top 10 review completed)
- [x] Implement CSRF protection (API calls use JWT Bearer; the refresh cookie is Partitioned and read only by `/auth/refresh` and `/auth/logout`, which require an `X-Requested-With` header; CSRF posture documented in SecurityHeadersMiddleware)
- [x] Add rate limiting on API (fixed window per client IP on auth + global endpoints; `X-Forwarded-For` trusted only on App Service)
- [x] Setup security headers (X-Content-Type-Options, X-Frame-Options, CSP, Referrer-Policy, CORP, Permissions-Policy)
- [x] Prevent stored HTML/script from running (React and the email templates escape text when showing it; the middleware that stripped it on input was removed because it deleted real text, AUD-02)
- [x] Add SQL injection protection (EF Core parameterized queries throughout)
- [x] Review and restrict CORS origins (explicit AllowedOrigins list in appsettings.json; no wildcard)

### Email Infrastructure
- [x] Azure Communication Services resource deployed (data residency: India — lawgate-prod-acs)
- [x] Email Communication Service + Azure Managed Domain provisioned
- [x] AcsEmailService implemented using Azure.Communication.Email SDK
- [x] ACS connection string + sender domain stored in dotnet user-secrets (dev) and Key Vault (prod)
- [x] Production: AcsEmailService registered; Development: ConsoleEmailService registered (logs to file)

### ✅ All Production-Blocking Gaps Resolved (March 2026)

- [x] **Email verification enforced at login** — `LoginAsync` blocks login and throws `UnauthorizedAccessException` for unverified users; frontend shows resend-verification link on login error.
- [x] **DTO validation attributes added** — `LoginDto` and `RegisterDto` have `[Required]`, `[EmailAddress]`, `[MinLength]`, `[Phone]` annotations; `ModelState.IsValid` now catches bad input.
- [x] **TestController removed** — Unauthenticated seed endpoint `api/test/seed-company` deleted.
- [x] **`UserDto` includes `IsEmailVerified`** — Returned in every token response; frontend shows a warning banner on dashboard and a resend link on login when unverified.
- [x] **JWT secret removed from appsettings.json** — `SecretKey` is now empty in `appsettings.json`; populated via user-secrets/Key Vault; startup throws `InvalidOperationException` if missing.
- [x] **SmtpEmailService dead code removed** — File deleted; `AcsEmailService` (prod) and `ConsoleEmailService` (dev) are the sole implementations.

## Phase 7: Azure Deployment Preparation

### Infrastructure as Code (Bicep) ✅ COMPLETE
- [x] Create Azure Bicep templates — all modules exist in `infra/`
- [x] App Service Plan + Web App (`infra/modules/app-service.bicep`) — Linux B1, .NET 10, system-assigned managed identity, health check at `/health`, HTTPS-only
- [x] Azure Database for PostgreSQL Flexible Server (`infra/modules/database.bicep`)
- [x] Azure Blob Storage account (`infra/modules/storage.bicep`) — `legal-documents` container
- [x] Azure Key Vault (`infra/modules/keyvault.bicep`) — stores DB connection string, JWT secret, ACS connection string, SAS key via RBAC
- [x] Application Insights + Log Analytics Workspace (`infra/modules/monitoring.bicep`)
- [x] Azure Static Web App (`infra/modules/static-web-app.bicep`) — Free tier, GitHub Actions deployment
- [x] Azure Communication Services (`infra/modules/communication.bicep`) — existing resource referenced in `main.bicep` via `existing` keyword
- [x] Parameter file (`infra/main.bicepparam`) — non-sensitive params committed; secrets passed at deploy time
- [x] Full deployment script (`infra/scripts/deploy.ps1`) — runs what-if, Bicep deploy, firewall rule, EF migrations, backend zip-deploy, frontend SWA deploy in one command

### CI/CD Pipelines ✅ COMPLETE
- [x] GitHub Actions CI workflow (`.github/workflows/ci.yml`) — runs on every PR/push to main: backend unit tests (106), integration tests (118), frontend type-check + lint + unit tests (145) + production build
- [x] GitHub Actions backend deploy (`.github/workflows/deploy-backend.yml`) — triggered on push to `main` when `backend/` changes; builds, publishes linux-x64, zip-deploys to App Service, verifies `/health`. The app applies EF migrations itself at startup; the workflow only runs them on a manual dispatch
- [x] GitHub Actions frontend deploy (`.github/workflows/deploy-frontend.yml`) — triggered on push to `main` when `frontend/` changes; builds with production env vars, deploys to Static Web App

### Required GitHub Secrets ✅ In use (both deploy workflows run green)
To recreate them, add in **GitHub → Settings → Secrets and variables → Actions → New repository secret**:

| Secret | How to obtain |
|---|---|
| `AZURE_CREDENTIALS` | `az ad sp create-for-rbac --name lawgate-github --role contributor --scopes /subscriptions/<id>/resourceGroups/<rg> --sdk-auth` |
| `AZURE_WEBAPP_NAME` | Output of `az webapp list --rg <rg> --query '[0].name' -o tsv` after Bicep deploy |
| `AZURE_API_URL` | Bicep output `apiUrl` (e.g. `https://lawgate-prod-api-abc123.azurewebsites.net`) |
| `AZURE_RESOURCE_GROUP`, `AZURE_POSTGRES_SERVER_NAME` | Only used by the manual-dispatch migration steps |
| `AZURE_DATABASE_CONNECTION_STRING` | Only for manual-dispatch migrations: `Host=<fqdn>;Database=lawgate_db;Username=lawgate_admin;Password=<pw>;SslMode=Require` |
| `AZURE_STATIC_WEB_APPS_API_TOKEN` | `az staticwebapp secrets list --name <swa-name> --query 'properties.apiKey' -o tsv` |
| `VITE_API_URL` | Backend API URL + `/api` (e.g. `https://lawgate-prod-api-abc123.azurewebsites.net/api`) |

### Actual Azure Deployment ✅ LIVE
- [x] Azure resources provisioned in resource group `project-management` with `infra/scripts/deploy.ps1`
- [x] Backend health: `https://lawgate-prod-api-dztku2.azurewebsites.net/health` returns `healthy` (last checked 2026-12-26)
- [x] Frontend loads: `https://calm-field-02db0f300.7.azurestaticapps.net`
- [x] GitHub Actions secrets added
- [x] Push to `main` deploys both apps — first green backend deploy 2026-04-28, latest 2026-12-26 (PR #52)

### Post-Deployment Verification
- [x] Create a project and upload a document — SDET run on production, 2026-05-09 ([results](../testing/sdet-test-results-2026-05-09.md))
- [ ] Invite a test user, click "Accept Invitation" in the email, sign in (new flow, PR #52)
- [ ] Register a new user and complete email verification end-to-end
- [ ] Rate limiter: 11 quick failed logins from one machine → the 11th gets 429, while another network can still sign in (PR #52)
- [ ] Sign in, reload and sign out in Chrome, Safari and Firefox; the reload should keep you signed in (PR #55)
- [ ] Check Application Insights for any errors
- [ ] Confirm logs appear in Log Analytics Workspace

### Open Findings
From the [2026-05-09 SDET run](../testing/sdet-test-results-2026-05-09.md), re-checked against the code on 2026-12-26:

- [x] **SEC-001 (critical)** — refresh token is now in an `HttpOnly` cookie and the access token only in memory
- [x] **SEC-002 (critical)** — access tokens last 15 minutes; confirmed on a live token after setting `Jwt__ExpiryMinutes` to 15 on the App Service (2026-12-26)
- [x] **SEC-003 (high)** — user object is no longer stored in `localStorage`; it is fetched on page load
- [ ] Refresh cookie is `SameSite=None; Partitioned` because the frontend and API are on different sites. Move both to one custom domain and switch to `Strict`; until then, browsers that block third-party cookies and lack `Partitioned` support ask for a sign-in after every reload
- [ ] **UI-002 (medium)** — "Add Team Member" modal can overflow small screens (fixed for "New Project")
- [ ] **UI-003 (low)** — `AuthContext` logs login and registration errors to the console in production
- [ ] Confirm the temporary DB firewall rule `sdet-local-temp` on `lawgate-prod-db-dztku2` was removed (command is in the SDET results)
- [x] **UI-001** — `NotFoundPage` now renders for unknown routes, signed in or not (PR #50)
- [x] **PDF-001** — the viewer fetches a fresh link each time it opens

Found while updating this checklist:

- [x] **Upload links were written to the logs** — `DocumentService` now logs only the container, blob name and expiry (PR #54)

### Code Audit — 2026-12-26
Whole-repo audit of `39de595`. "Proven" means reproduced against a test database.

Must fix:

- [x] **AUD-01** — firm owners and admins can create `PlatformSuperAdmin` users, who can list every company (proven)
- [x] **AUD-02** — `InputSanitizationMiddleware` deletes text between `<` and `>`, so "is <$5000 if late by >30 days" is saved as "is 30 days" (proven)
- [x] **AUD-03** — project start and end dates show one day early in US time zones (`formatDate`)
- [x] **AUD-04** — a registration that fails after saving the company blocks that company email for good (proven)
- [x] **AUD-05** — emails are case-sensitive: `Owner@Test.com` can't sign in as `owner@test.com`, and both can exist (proven)
- [x] **AUD-06** — Viewers can create and edit projects and upload documents through the API (proven for creating projects)
- [x] **AUD-07** — an admin can deactivate the firm's owner through the API (proven)
- [x] **AUD-08** — uploads started together can exceed the storage quota (proven: 180%)

Should fix:

- [ ] **AUD-09** — packages with known vulnerabilities (npm and NuGet); remove the unused `MailKit`
- [ ] **AUD-10** — deploys don't wait for CI, and `main` has no branch protection
- [ ] **AUD-11** — the delete-project dialog says documents are deleted too, but the API refuses; unfinished uploads also block it and are counted (proven)
- [ ] **AUD-12** — file types are only checked in the browser; the API accepts `.html` (proven)
- [ ] **AUD-13** — the 14-day trial end date is shown but never enforced; decide what should happen
- [x] **AUD-14** — the Projects page shows Delete and New Project to people the API refuses
- [ ] **AUD-15** — unused code and scripts: `/auth/validate`, `useApi.ts`, `App.css`, welcome email, blob `UploadAsync`/`DownloadAsync`, `msw`, old PowerShell scripts

Nice to have:

- [ ] **AUD-16** — the admin company page loads every document row just to count them
- [ ] **AUD-17** — `GET /api/audit?page=0` returns 500 (proven)

Operations:

- [ ] Before deploying AUD-05, look for accounts whose emails differ only by case: `SELECT lower("Email"), count(*) FROM "Users" GROUP BY 1 HAVING count(*) > 1;`. Only one of each pair can sign in afterwards
- [ ] Check the live `Users` table for platform roles (5 or 6) that aren't Lawgate staff, because AUD-01 was live

## Phase 8: Production Launch

### Pre-Launch Checklist
- [x] No test/debug code in codebase — `TestController` removed in Phase 6
- [x] JWT secret not in source code — empty in `appsettings.json`, required at startup
- [x] Development seed data is dev-only — `DbSeeder` only runs in `Development` environment
- [x] OWASP Top 10 review completed — see Phase 6 Security Hardening
- [x] Rate limiting configured — auth: 10/min, global: 100/min
- [x] Security headers middleware active — CSP, X-Frame-Options, etc.
- [ ] Custom domain configured (optional — add `CNAME` to your DNS after deployment)
- [x] Review and optimize database indexes — `AddPerformanceIndexes` migration added (ix_documents_project_status, ix_auditlogs_company_entity, ix_users_refreshtoken; the last was replaced by the `RefreshTokens` indexes in PR #55)
- [ ] Load test the `/api/documents/upload-url` and `/api/auth/login` endpoints before launch

### Launch
- [x] Run full deployment (Phase 7 steps above)
- [ ] Smoke-test all critical user flows in production
- [ ] Create first production database backup
- [ ] Monitor Application Insights for 24 hours post-launch

## Phase 9: Maintenance & Improvement

### Regular Maintenance
- [x] Azure Database automated backups — 7-day retention, set in `infra/modules/database.bicep`
- [ ] Test restoring a backup
- [ ] Review and update NuGet/npm dependencies monthly (`dotnet outdated`, `npm outdated`)
- [ ] Monitor Azure costs monthly via Cost Management
- [ ] Review security advisories — flagged by NuGet as of 2026-12-26:
  - `Microsoft.OpenApi 2.3.0` — high ([GHSA-v5pm-xwqc-g5wc](https://github.com/advisories/GHSA-v5pm-xwqc-g5wc))
  - `System.Security.Cryptography.Pkcs 10.0.0` — high ([GHSA-846f-f764-76mx](https://github.com/advisories/GHSA-846f-f764-76mx))
  - `System.Security.Cryptography.Xml 9.0.0` — high, build-time only ([GHSA-37gx-xxp4-5rgx](https://github.com/advisories/GHSA-37gx-xxp4-5rgx), [GHSA-w3x6-4m5h-cxqf](https://github.com/advisories/GHSA-w3x6-4m5h-cxqf))
  - `MailKit 4.15.1` — moderate ([GHSA-9j88-vvj5-vhgr](https://github.com/advisories/GHSA-9j88-vvj5-vhgr)); no longer used since `SmtpEmailService` was deleted, so the package can probably just be removed
- [ ] Update documentation as architecture evolves

### Continuous Improvement
- [ ] Add missing features from open GitHub Issues (see issue list)
- [ ] Implement document versioning (`GET /api/documents/{id}/versions`) — Issue #12
- [ ] Implement project-level permission grant/revoke endpoints — Issue #8
- [x] Document upload, PDF viewer and download on `ProjectDetailPage` (PRs #44, #50)
- [ ] Firm-wide document library — `/documents` is still a "coming soon" page — Issue #20
- [ ] Implement document tagging endpoints — Issue #10

## Phase 10: Search (Future)

### Azure AI Search — full-text document search scoped by company (Issue #38)

#### Infrastructure
- [ ] Add `infra/modules/search.bicep` — Azure AI Search resource (Free tier for MVP, Basic for prod SLA)
- [ ] Wire into `infra/main.bicep`; store endpoint + admin key in Key Vault
- [ ] Configure indexer: storage account data source → index with field mappings (`companyId`, `projectId`, `fileName`, `documentType`, `tags`, `content`, `uploadedAt`, `status`)
- [ ] Grant indexer read access to blob storage via managed identity (preferred over key-based)

#### Backend
- [ ] Add `ISearchService` interface to `LegalDocSystem.Application/Interfaces/`
- [ ] Add `AzureSearchService` to `LegalDocSystem.Infrastructure/Services/` using `Azure.Search.Documents` NuGet (Infrastructure-only — Application layer stays SDK-free)
- [ ] Add `SearchDocumentsQuery` + MediatR handler in Application layer
- [ ] Add `GET /api/documents/search?q={query}&projectId={id}` to `DocumentsController`
- [ ] Mandatory server-side filter: `companyId eq {user.CompanyId}` — never trust client to scope their own tenant

#### Frontend
- [ ] Search bar on Projects page and Project Detail page
- [ ] `useDocumentSearch` debounced custom hook (React Query)
- [ ] Results list with document name, type, project, and content snippet highlighting

#### Design Notes
- Tenant isolation is enforced by `companyId` filter at the API layer — not by container-level access in Search
- Azure AI Search's enrichment pipeline handles content extraction from PDF/Word/etc blobs automatically
- One indexer for all containers; `companyId` stored as a filterable field on every indexed document


### Roles, Permissions and Groups (IAM) — proposed, not started
Extends project-level RBAC (Issue #8). Today each user has one fixed role.

- [ ] Decide whether access is firm-wide only or also per project
- [ ] Step 1: a fixed list of permissions in code (such as `projects.create`), checked by the API instead of role names
- [ ] Step 2: custom roles per firm, several roles per user, and an admin page to manage them
- [ ] Step 3: groups that hold users and roles
- [ ] Step 4: per-project access, using the existing but unused `ProjectPermissions` table

Rules: nobody can grant a permission they don't have; a firm always keeps one active owner; Lawgate platform roles stay outside the firm's page.

### Technical Debt
- [x] Fix `IBlobStorageService` interface — `GetSasUri` parameter now uses `StorageAccessPermissions` enum (defined in `LegalDocSystem.Domain.Enums`). Removed `Azure.Storage.Sas.BlobSasPermissions` from Application layer entirely. `AzureBlobStorageService` maps the enum to Azure's type internally. `Azure.Storage.Blobs` NuGet package removed from `LegalDocSystem.Application.csproj`. Config key renamed from `AzureStorage` → `BlobStorage` in both `appsettings.json` files. See `docs/architecture/storage-provider-decision.md` for context.

## Important Reminders

### Security
- ❌ Never commit secrets to Git
- ✅ Use Azure Key Vault for production
- ✅ Use User Secrets for development
- ✅ Rotate secrets regularly
- ✅ Keep dependencies updated

### Documentation
- ✅ Update `schema-changelog.md` with every migration
- ✅ Update component docs when adding features
- ✅ Keep `claude.md` files current for AI context
- ✅ Document all major decisions

### Database
- ✅ Always create migrations for schema changes
- ✅ Test migrations on copy of production first
- ✅ Backup before applying migrations in production
- ✅ Never manually modify production database
- ✅ Keep `DbSeeder.cs` updated

### Testing
- ✅ Write tests for critical functionality
- ✅ Run tests before deployment
- ✅ Test in staging environment
- ✅ Have rollback plan ready

## Progress Tracking

**Started**: 2025-01-20

**Current Phase**: Phase 8 — Production Launch. The app is live on Azure and deploys on every push to `main`; the open findings and post-deployment checks in Phase 7 come before launch.

**Last Updated**: 2026-12-26

**In Progress**:
- PR #51 (draft) — move the database to the Azure SQL free offer and the API to App Service F1. Code and infrastructure are done; the cutover has not started

**Recently Completed** (December 2026 — PRs #52–#55):
- Refresh token moved to an `HttpOnly` cookie, one session per device, server-side sign-out, 15-minute access tokens (PR #55)
- Cross-tab session fixes: no cached data left for the next user, one tab's failed refresh no longer signs out the others
- Upload links no longer written to the logs (PR #54)
- Invited users get one email; its "Accept Invitation" button verifies the address, and the link lasts 7 days
- `/resend-verification` works for signed-out users
- `/verify-email` marks only the account the link belongs to, and offers "Try again" on temporary failures
- Rate limits are counted per client IP; since PR #55 the general limit is per signed-in user, and the 10/min auth limit really applies
- Signing out reloads the page, so cached data doesn't reach the next user on that computer (PR #55)

**Recently Completed** (May 2026):
- Document upload pipeline fixed, storage quota bar, responsive sidebar (PR #44)
- Performance indexes migration (PR #43)
- Retry on transient database failures; emails no longer block registration (PR #46)
- PDF viewer; project card/list view, sorting and delete; 404 page for signed-in users (PR #50)
- Dashboard "not verified" banner clears after verification (PR #49)

**Recently Completed** (late April 2026):
- First production deployment; startup command, Key Vault URI and SPA routing fixed (PR #41)
- 19 frontend bugs from the first SDET report fixed (PR #42)
- EF Core migrations flattened to a single `InitialCreate`

**Recently Completed** (April 2026):
- Cloud-provider independence: `StorageAccessPermissions` enum replaces `BlobSasPermissions` in Application layer; `Azure.Storage.Blobs` removed from `Application.csproj`; config key `AzureStorage` → `BlobStorage`
- Fixed `app-service.bicep`: App Setting key renamed from `AzureStorage__ConnectionString` → `ConnectionStrings__BlobStorage`
- Fixed `deploy.ps1`: SWA deployment token retrieved via `az staticwebapp secrets list` (not Bicep outputs)
- GitHub Actions workflows created: `ci.yml`, `deploy-backend.yml`, `deploy-frontend.yml`
- GitHub Issues #9, #22, #23 closed (audit logging, unit tests, integration tests — all complete)

**Recently Completed** (April 2026 — earlier):
- Project `StartDate`/`EndDate` changed from `timestamp with time zone` → `date` (DateOnly); migration `20260403210848_ChangeProjectDatesToDateOnly`
- Unit tests expanded: 52 total — full coverage for RegisterAsync, ProjectService
- Integration tests expanded: 57 total — full coverage for register endpoint, ProjectController
- All 3 Copilot PR #33 feedback items resolved

**Recently Completed** (March 2026 — Phase 6):
- Email verification: `IsEmailVerified`, `EmailVerificationToken`, `EmailVerificationTokenExpiry` on User; migration `20260408000000_AddEmailVerification`
- Password reset: `ForgotPasswordAsync`, `ResetPasswordAsync` in AuthService + controller endpoints
- Refresh token: `RefreshTokenAsync` with atomic rotation (SHA-256 hashed, prevents replay attacks); reworked in PR #55
- `IEmailService` + `ConsoleEmailService` (logs to console + `logs/emails/` files); `AcsEmailService` for Production
- Rate limiting: `FixedWindowLimiter` on auth (10/min) and global (100/min)
- Security headers middleware: CSP, X-Frame-Options, Referrer-Policy, CORP, Permissions-Policy
- In-memory caching: `IMemoryCache` on `CompanyService` (5-min TTL, cache-busting on update)
- API XML documentation: `GenerateDocumentationFile=true` in .csproj; comments on all 7 controllers; wired into Swagger
- Dark mode: Tailwind `darkMode: 'class'`; `useDarkMode` hook (persists to localStorage, respects OS preference)
- Accessibility: `role="alert"` on error divs; `aria-live="polite"` on toast container; `aria-label` on icon-only buttons
- Frontend pages: `ForgotPasswordPage`, `ResetPasswordPage`, `VerifyEmailPage`
- Frontend routes: `/forgot-password`, `/reset-password`, `/verify-email`
- Azure IaC: full Bicep modules for App Service, PostgreSQL, Key Vault, Storage, ACS, Static Web App, Monitoring

**Blockers**:
- None currently.

**Next Steps**:
1. Run the unticked checks under "Post-Deployment Verification"
2. Decide on and schedule the PR #51 cutover

---

**Remember**: Take it one phase at a time. The scaffolding is ready, now build something amazing! 🚀
