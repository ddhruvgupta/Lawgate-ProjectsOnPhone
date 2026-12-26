# Lawgate — Legal Document Management System

A multi-tenant SaaS application for Indian law firms to manage legal cases, contracts, and documents.  
Built with React, .NET Clean Architecture, PostgreSQL, and Azure.

---

## 🚦 Current Status — December 2026

**Live on Azure.** Every push to `main` runs CI and deploys the backend (App Service) and frontend (Static Web Apps).

- **Working**: sign-up, email verification, invites, password reset, projects, document upload/view/download, team management, activity log, platform admin
- **Before launch**: open security findings (tokens in `localStorage`, 24-hour access tokens) and post-deployment checks
- **In progress**: move to Azure SQL and App Service F1 (PR #51, draft)
- **Not built yet**: firm-wide document library, document versioning and tagging endpoints, billing, search

Details and next steps: [Implementation Checklist](./docs/tracking/implementation-checklist.md). Open issues: `gh issue list --state open`.

---

## Project Structure
```
.
├── frontend/          # React 19 + Vite + Tailwind CSS + TypeScript
├── backend/           # .NET 10 Clean Architecture Web API
│   ├── LegalDocSystem.API/          # Controllers, middleware
│   ├── LegalDocSystem.Application/  # Services, DTOs, interfaces
│   ├── LegalDocSystem.Domain/       # Entities, enums, value objects
│   └── LegalDocSystem.Infrastructure/ # EF Core, Azure, background jobs
├── database/          # PostgreSQL init scripts & recreate tooling
├── docker/            # Container configs
└── docs/              # Project-wide documentation
```

## Quick Start

### Prerequisites
- Node.js 20+ and npm
- .NET 10 SDK
- Docker Desktop

### Getting Up and Running
```powershell
# 1. Start PostgreSQL (via Docker)
docker-compose up -d postgres

# 2. Backend
cd backend
dotnet restore
dotnet ef database update --project LegalDocSystem.Infrastructure --startup-project LegalDocSystem.API
dotnet run --project LegalDocSystem.API

# 3. Frontend
cd ../frontend
npm install
npm run dev
```

### Database Recreation (After a Long Break)
```powershell
cd database
./recreate-database.ps1
```

### Default Dev Credentials
After running the recreate script:
- **Company owner**: `admin@demolawfirm.com` / `Admin@123`
- **User**: `jane.doe@demolawfirm.com` / `User@123`

---

## Technology Stack
| Layer | Tech |
|-------|------|
| Frontend | React 19, Vite, Tailwind CSS v4, TypeScript, React Router v7, Axios |
| Backend | .NET 10, Entity Framework Core, JWT Auth, Swagger, Serilog |
| Database | PostgreSQL 16 |
| Storage | Azure Blob Storage |
| Deployment | Azure App Service + Azure Database for PostgreSQL |
| DevOps | Docker Compose, GitHub Actions (CI + deploy) |

## Documentation

All documentation is consolidated in [`/docs/`](./docs/) — see the [Documentation Index](./docs/index.md) for a full list.

| Quick links | |
|-------------|---|
| [Quick Start](./docs/guides/quick-start.md) | Get running in minutes |
| [Quick Reference](./docs/guides/quick-reference.md) | Common commands cheat sheet |
| [Backend](./docs/architecture/backend.md) | API, controllers, services, migrations |
| [Frontend](./docs/architecture/frontend.md) | Pages, components, routing |
| [Database](./docs/architecture/database.md) | Schema, migrations, recreation |
| [Architecture](./docs/architecture/architecture.md) | System design and decisions |
| [Deployment](./docs/guides/deployment.md) | Azure deployment guide |
| [Implementation Checklist](./docs/tracking/implementation-checklist.md) | Progress tracker (Phase 8) |

## Environment Variables
- Copy `frontend/.env.local` from `.env.example` — set `VITE_API_URL`
- Configure `backend/appsettings.Development.json` — connection string + JWT key + Azure Blob

## License
Proprietary — All rights reserved
