# Backend Documentation

## Current Status

**Live in production** on Azure App Service. Open findings are tracked in the [implementation checklist](../tracking/implementation-checklist.md).

| Layer | Status |
|-------|--------|
| Clean Architecture structure | ✅ Complete |
| Domain entities (6 entities) | ✅ Complete |
| Infrastructure services (9) | ✅ Complete |
| API controllers (8) | ✅ Complete |
| JWT authentication + refresh tokens | ✅ Complete |
| Azure Blob Storage integration | ✅ Complete |
| Multi-tenant row-level security | ✅ Complete |
| Audit logging | ✅ Complete |
| Document versioning | Data model only; no endpoints yet (Issue #12) |
| Background services | ✅ Complete |
| Database migrations (2, flattened) | ✅ Complete |
| Development seed data | ✅ Complete |
| Unit tests (105 passing) | ✅ Complete |
| Integration tests (88 passing) | ✅ Complete |
| Email verification / password reset | ✅ Complete |
| Rate limiting | ✅ Complete |

---

## Project Structure

```
backend/
├── LegalDocSystem.Domain/         # Pure business entities and enums
│   ├── Entities/                  # Company, User, Project, Document, ProjectPermission, AuditLog
│   ├── Enums/                     # UserRole, ProjectStatus, DocumentType, SubscriptionTier, PermissionLevel
│   └── Common/                    # BaseEntity (Id, CreatedAt, UpdatedAt, IsDeleted)
├── LegalDocSystem.Application/    # Business logic interfaces and DTOs
│   ├── Interfaces/                # IAuthService, IProjectService, IDocumentService, etc.
│   └── DTOs/                      # All request/response DTOs
├── LegalDocSystem.Infrastructure/ # Data access and external service implementations
│   ├── Data/                      # ApplicationDbContext, EntityConfigurations, DbSeeder
│   ├── Services/                  # All 9 service implementations
│   ├── BackgroundServices/        # DocumentCleanupService
│   └── Migrations/                # EF Core migration history
├── LegalDocSystem.API/            # Web API entry point
│   ├── Controllers/               # 8 controllers
│   ├── Middleware/                 # GlobalExceptionMiddleware, SecurityHeadersMiddleware
│   ├── Program.cs                 # DI registration, middleware pipeline
│   └── appsettings.json           # Configuration template
├── LegalDocSystem.UnitTests/
└── LegalDocSystem.IntegrationTests/
```

---

## Getting Started

### Prerequisites
- .NET 10 SDK
- Docker Desktop (PostgreSQL runs in Docker)
- Entity Framework Core CLI tools

### First Time Setup
```powershell
# Start database
docker-compose up -d postgres

# Navigate to backend
cd backend

# Restore packages
dotnet restore

# Apply migrations + seed dev data (auto-runs on startup in Development)
dotnet run --project LegalDocSystem.API

# Or apply migrations manually
dotnet ef database update --project LegalDocSystem.Infrastructure --startup-project LegalDocSystem.API
```

### Development
```powershell
# Hot reload
dotnet watch run --project LegalDocSystem.API

# Build entire solution
dotnet build

# Run all tests
dotnet test
```

### Access Points (Development)

| Endpoint | Local (dotnet run) | Docker |
|----------|--------------------|--------|
| API Base | http://localhost:5059/api | http://localhost:5059/api |
| Swagger UI | http://localhost:5059/swagger | http://localhost:5059/swagger |
| Health Check | http://localhost:5059/health | http://localhost:5059/health |

---

## API Endpoints

### Authentication — `POST /api/auth`
| Method | Path | Description | Auth Required |
|--------|------|-------------|---------------|
| POST | `/api/auth/register` | Register new company + owner | No |
| POST | `/api/auth/login` | Login; returns the access token and sets the refresh token cookie | No |
| POST | `/api/auth/refresh` | New access token and refresh cookie, from the refresh cookie | Cookie |
| POST | `/api/auth/logout` | End this browser's session and clear the cookie | Cookie |
| POST | `/api/auth/validate` | Validate token | No |
| GET | `/api/auth/me` | Get current authenticated user | Yes |
| POST | `/api/auth/forgot-password` | Request password reset email | No |
| POST | `/api/auth/reset-password` | Reset password with token | No |
| POST | `/api/auth/verify-email` | Verify email address with token; returns the verified `userId`. 400 means the link is bad; any other failure is temporary | No |
| POST | `/api/auth/resend-verification` | Resend email verification link | No |

### Projects — `CompanyOwner`, `Admin`, `User`
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/projects` | List all company projects |
| GET | `/api/projects/{id}` | Get project details |
| POST | `/api/projects` | Create project |
| PUT | `/api/projects/{id}` | Update project |
| DELETE | `/api/projects/{id}` | Delete project (Owner/Admin only) |

### Documents
| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/documents/upload-url` | Generate Azure SAS upload URL |
| POST | `/api/documents/{id}/confirm` | Confirm upload, create document record |
| GET | `/api/documents/{id}` | Get document details |
| GET | `/api/documents/{id}/download-url` | Generate SAS download URL (`?download=true` makes the browser save the file) |
| GET | `/api/documents/project/{projectId}` | List all project documents |
| DELETE | `/api/documents/{id}` | Delete document |

### Users — Admin/Owner only
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/users` | List company users |
| GET | `/api/users/{id}` | Get user details |
| POST | `/api/users` | Create user |
| POST | `/api/users/{id}/toggle-status` | Activate / deactivate user |

### Company
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/companies/me` | Get current user's company |
| PUT | `/api/companies/me` | Update company (Owner only) |

### Audit — Owner/Admin only
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/audit` | Get audit logs (filter by entityType, entityId, page, pageSize) |

### Platform Admin — PlatformAdmin role only
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/admin/companies` | List all companies with stats |

---

## Domain Entities

| Entity | Key Relationships |
|--------|------------------|
| **Company** | Root tenant; has many Users, Projects |
| **User** | Belongs to Company; has Role enum; has many ProjectPermissions |
| **Project** | Belongs to Company; has Status enum; has many Documents, ProjectPermissions |
| **Document** | Belongs to Project; uploaded by User; supports versioning (ParentDocumentId, IsLatestVersion) |
| **ProjectPermission** | Many-to-many bridge between User and Project with PermissionLevel |
| **AuditLog** | Logs every user action with OldValues/NewValues (JSON), IpAddress, UserAgent |

### Enums
- `UserRole`: CompanyOwner, Admin, User, Viewer, PlatformAdmin, PlatformSuperAdmin
- `ProjectStatus`: Intake, Active, Discovery, Negotiation, Hearing, OnHold, Settled, Closed, Archived
- `DocumentType`: Contract, Brief, Motion, Pleading, Agreement, Evidence, Correspondence, Research, Other
- `DocumentStatus`: Pending, Active, Scanning, Failed
- `SubscriptionTier`: Trial (14 days / 10 GB), Basic, Professional, Enterprise
- `PermissionLevel`: None, Viewer, Commenter, Editor, Admin

---

## Infrastructure Services

All registered as **scoped** services in DI:

| Service | Responsibility |
|---------|---------------|
| `JwtTokenService` | Create/validate JWT tokens, extract claims |
| `AuthService` | Register, login, logout, refresh token, email verify, password reset |
| `AcsEmailService` | Send transactional email via Azure Communication Services (Production) |
| `ConsoleEmailService` | Log emails to console + `logs/emails/` files (Development) |
| `AzureBlobStorageService` | Generate SAS upload/download URLs, delete blobs |
| `DocumentService` | Document CRUD, confirm upload, versioning |
| `CompanyService` | Company CRUD with 5-min IMemoryCache (cache-busting on update) |
| `UserService` | User CRUD, activate/deactivate |
| `ProjectService` | Project CRUD with multi-tenant CompanyId filter |
| `AuditService` | Log actions with full context (IP, user agent, old/new values) |
| `PlatformAdminService` | Cross-company admin operations |

### Background Services
- `DocumentCleanupService` — Hosted service; every 6 hours removes unfinished uploads and deleted documents, with their files

---

## Database Migrations

```powershell
# Create new migration
dotnet ef migrations add <MigrationName> \
  --project LegalDocSystem.Infrastructure \
  --startup-project LegalDocSystem.API

# Apply migrations
dotnet ef database update \
  --project LegalDocSystem.Infrastructure \
  --startup-project LegalDocSystem.API

# Remove last migration (if not applied)
dotnet ef migrations remove \
  --project LegalDocSystem.Infrastructure \
  --startup-project LegalDocSystem.API

# Generate SQL script
dotnet ef migrations script \
  --project LegalDocSystem.Infrastructure \
  --startup-project LegalDocSystem.API \
  --output migration.sql
```

### Applied Migrations

| # | Migration | Date |
|---|-----------|------|
| 1 | `20260426191834_InitialCreate` — Full schema; replaces the 7 earlier migrations | 2026-04-26 |
| 2 | `20260430123342_AddPerformanceIndexes` — Documents, AuditLogs and Users refresh token indexes | 2026-04-30 |
| 3 | `20261226173040_AddUserSessions` — `UserSessions` (one per device) and their `RefreshTokens`; drops `Users.RefreshToken*` | 2026-12-26 |

What each earlier migration did is in [schema-changelog.md](schema-changelog.md).

---

## Configuration

### Connection String (Development)
```
Host=localhost;Port=5432;Database=lawgate_db;Username=lawgate_user;Password=lawgate_dev_password_change_in_production
```

### JWT Settings (`appsettings.json`)
```json
{
  "Jwt": {
    "SecretKey": "",
    "Issuer": "LegalDocSystem",
    "Audience": "LegalDocSystemUsers",
    "ExpiryMinutes": 15
  }
}
```

`SecretKey` is intentionally empty in `appsettings.json`. Set it via user-secrets (dev) or Key Vault (prod). The API throws `InvalidOperationException` on startup if the key is missing.

JWT access tokens expire after **15 minutes**. The `Jwt__ExpiryMinutes` App Service setting overrides this file in production.

Refresh tokens last 7 days and are stored hashed (SHA-256) in `RefreshTokens`, grouped by `UserSessions`, one per signed-in device. Signing out deletes the session and with it every token it has. Each use issues a new one; the used one keeps working for 30 seconds, so two tabs refreshing together or an aborted reload don't sign the user out.

The refresh token travels only in the `refresh_token` cookie: `HttpOnly; Secure; SameSite=None; Partitioned; Path=/api/auth`. `SameSite=None` is needed because the frontend (`azurestaticapps.net`) and API (`azurewebsites.net`) are different sites; switch to `Strict` once both are on one custom domain. The two endpoints that read the cookie, `/auth/refresh` and `/auth/logout`, return 400 without an `X-Requested-With` header, which other sites can't add.

### Azure Storage (Local Dev — Azurite)
```json
{
  "AzureStorage": {
    "ConnectionString": "UseDevelopmentStorage=true",
    "ContainerName": "legal-documents"
  }
}
```

⚠️ **Never commit secrets.** Use [.NET User Secrets](https://docs.microsoft.com/en-us/aspnet/core/security/app-secrets) for local development and Azure Key Vault in production.

---

## Security Features

- **Passwords**: BCrypt with cost factor 11
- **Tokens**: JWT (HS256), 15-minute access token + refresh token in an `HttpOnly` cookie (SHA-256 hashed, rotated on use)
- **Multi-tenancy**: Every EF Core query filtered by `CompanyId` — users can only see their company's data
- **RBAC**: Role checked at controller level (`[Authorize(Roles = "...")]`). Viewers can only read. Only owners can add owners, nobody can assign platform roles, and owners can't be deactivated
- **Emails**: `ApplicationDbContext` trims and lowercases user and company emails, both when saving and in queries
- **Email verification**: Login is blocked until email address is verified
- **Rate limiting**: fixed window — auth endpoints: 10 req/min per client IP; all other endpoints, `/auth/refresh` and `/auth/logout`: 100 req/min per signed-in user, or per IP when signed out. On App Service the IP comes from `X-Forwarded-For`; elsewhere that header is ignored, because callers could fake it
- **Invitations**: the invite email links to `/verify-email`; the token lasts 7 days (24 hours for sign-up and resend) and only its hash is stored
- **Security headers**: `X-Content-Type-Options`, `X-Frame-Options`, `Content-Security-Policy`, `Referrer-Policy`, `Cross-Origin-Resource-Policy`, `Permissions-Policy`
- **HTML in user text**: saved as typed and escaped where it is shown (React, email templates)
- **Project-level permissions**: `ProjectPermission` entity for fine-grained access
- **Audit trail**: All mutating actions logged with before/after values, IP, user agent
- **Global exception handling**: Consistent error response format, no stack traces in production
- **CORS**: Explicit `AllowedOrigins` list in `appsettings.json`; no wildcard

---

## Default Dev Users (Seed Data)

All seeded users have `IsEmailVerified = true`.

| Email | Password | Role | Company |
|-------|----------|------|---------|
| `admin@demolawfirm.com` | `Admin@123` | CompanyOwner | Demo Law Firm |
| `jane.doe@demolawfirm.com` | `User@123` | User | Demo Law Firm |
| `admin@lawgate.io` | `LawgatePlatform@1` | PlatformAdmin | Lawgate Platform |
| `superadmin@lawgate.io` | `LawgateSuperAdmin@1` | PlatformSuperAdmin | Lawgate Platform |

⚠️ **Never use these in production.** Seed data runs only when the database is empty (`if (await context.Companies.AnyAsync()) return;`).

---

## Build Commands

```powershell
# Full solution build
cd backend
dotnet build

# Run API (applies migrations on startup in Development)
cd LegalDocSystem.API
dotnet run

# Run with hot reload
dotnet watch run

# Run via Docker
docker-compose up backend
```

---

## NuGet Packages

| Package | Version | Purpose |
|---------|---------|---------|
| `Npgsql.EntityFrameworkCore.PostgreSQL` | 10.0.0 | PostgreSQL driver |
| `Microsoft.EntityFrameworkCore.Design` | 10.0.1 | EF Core migrations |
| `BCrypt.Net-Next` | 4.0.3 | Password hashing |
| `Microsoft.AspNetCore.Authentication.JwtBearer` | 10.0.1 | JWT middleware |
| `Serilog.AspNetCore` | 10.0.0 | Structured logging |
| `Swashbuckle.AspNetCore` | 10.1.0 | Swagger/OpenAPI |

---

*Last updated: 2026-12-26*
