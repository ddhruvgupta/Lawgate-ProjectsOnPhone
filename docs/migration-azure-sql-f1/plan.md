# Migration plan: PostgreSQL → Azure SQL (free offer) + App Service B1 → F1

**Goal:** cut the monthly bill by moving the database to the Azure SQL Database free offer
(100k vCore-seconds, 32 GB data, 32 GB backup per month, serverless, auto-pause) and the API
to the App Service Free tier (F1).

**Branch:** `feat/azure-sql-f1` off `main`.

**Status (2026-12-19):** Phase 1 done (commit `9715485`). Phase 2 done in code (commit `4d81060`, plus
the review fixes after it); `az bicep build` and `build-params` pass, but nothing has been deployed and
`what-if` hasn't been run yet (needs `az login`). Phase 0, 3 and 4 not started.

**Expected saving:** PostgreSQL Flexible B1ms + 32 GB storage (about $15–25/mo) and App Service B1
(about $13/mo) both go to $0. The VNet, delegated subnets and private DNS zone are no longer needed.

---

## Decisions already made

| Topic | Decision | Why |
|---|---|---|
| Database | Azure SQL Database, General Purpose serverless, `useFreeLimit: true`, `freeLimitExhaustionBehavior: AutoPause` | The bill can never go above $0; if the allowance runs out, the database pauses until the 1st of next month. |
| DB auth | **Microsoft Entra-only** authentication. The App Service managed identity is a contained DB user. | F1 has no VNet integration, so the server must have a public endpoint. With no SQL password, there's no credential to leak or brute-force. |
| DB network | Public endpoint, firewall rule `AllowAllWindowsAzureIps` | F1 outbound IPs are shared with other customers, so allow-listing them adds little. Entra-only auth is the real protection. |
| App hosting | App Service plan `F1`, `alwaysOn: false`, no VNet integration | $0. Acceptable for current usage. Revisit (Container Apps) before the AI document-analysis feature ships. |
| Migrations | Keep applying them at startup (`Program.cs`). Drop the CI migration path. | Avoids giving the GitHub service principal DB access and managing runner firewall rules. EF Core 9+ `Migrate()` takes its own database lock, so the Postgres advisory lock isn't needed. |

| Production data | **Start fresh.** No data copy. | Current production data is test data. Existing test users and projects will be gone after cutover. Blobs already in the storage account become orphaned; delete the pre-cutover ones in Phase 4, not at cutover, so a rollback still finds them. |

---

## Phase 0 — Pre-flight checks (≈1 hr, no code changes)

1. **Cost baseline:** Cost Management → Cost analysis → group by resource, last 30 days. Record
   the numbers so you can confirm the saving afterwards.
2. **Free offer availability:** Portal → Create SQL Database → check the "Apply offer" banner
   appears for **Central India** and that the subscription hasn't used all 10 free databases.
3. **F1 scale-down feasibility:** Azure won't scale a plan down to Free while it uses Free-incompatible
   features (VNet integration, Always On, slots). If the in-place scale fails even after those are
   removed, create a new F1 plan and move the web app to it.

---

## Phase 1 — Application code

### 1.1 Provider swap
- [backend/LegalDocSystem.Infrastructure/LegalDocSystem.Infrastructure.csproj](../../backend/LegalDocSystem.Infrastructure/LegalDocSystem.Infrastructure.csproj):
  remove `Npgsql.EntityFrameworkCore.PostgreSQL`, add `Microsoft.EntityFrameworkCore.SqlServer` 10.0.x.
- [Program.cs:47](../../backend/LegalDocSystem.API/Program.cs#L47): `UseNpgsql` → `UseSqlServer`, and
  **widen the retry budget to cover a serverless resume (up to ~60 s)**:
  ```csharp
  options.UseSqlServer(connectionString, sql => sql.EnableRetryOnFailure(
      maxRetryCount: 6, maxRetryDelay: TimeSpan.FromSeconds(30), errorNumbersToAdd: null));
  ```
  Also put `Connect Timeout=60` in the connection string.
- [Program.cs:153-180](../../backend/LegalDocSystem.API/Program.cs#L153-L180): delete the
  `pg_advisory_lock` block and keep only `db.Database.Migrate()` (EF Core 9+ locks during migration).
  Update the comment that says the DB is reached through the VNet.

### 1.2 Model fixes required for SQL Server
These are in [ApplicationDbContext.cs](../../backend/LegalDocSystem.Infrastructure/Data/ApplicationDbContext.cs).

| Issue | Fix |
|---|---|
| **Blocker:** `Users.RefreshToken` has no max length → `nvarchar(max)`, and SQL Server **cannot index `nvarchar(max)`**, so `ix_users_refreshtoken` would fail to create. | `.HasMaxLength(64)` (it's a Base64 SHA-256, 44 chars). |
| Filter `"\"RefreshToken\" IS NOT NULL"` is Postgres quoting | `.HasFilter("[RefreshToken] IS NOT NULL")` |
| Token/hash columns compared case-insensitively under the default collation (Base64 is case-sensitive) | `.UseCollation("Latin1_General_BIN2")` on `RefreshToken` and every other token/hash column the DB is queried by (email-verification, password-reset, invitation tokens). |
| `ix_auditlogs_company_entity` used `CreatedAt DESC` via raw SQL | `.IsDescending(false, false, true)` on the index. |
| **UTC drift:** `timestamptz` read back as `DateTimeKind.Utc`; `datetime2` reads back as `Unspecified`, so JSON loses the `Z` and the browser shifts times by +5:30 | In `ConfigureConventions`, register a value converter for `DateTime` and `DateTime?` that applies `DateTime.SpecifyKind(v, DateTimeKind.Utc)` on read. Add an integration test asserting `CreatedAt` serialises with `Z`. |

### 1.3 Raw SQL
- [AuthService.cs:284](../../backend/LegalDocSystem.Infrastructure/Services/AuthService.cs#L284): replace
  `ExecuteSqlInterpolatedAsync` with the provider-neutral equivalent, which stays atomic:
  ```csharp
  var rowsAffected = await _context.Users
      .Where(u => u.Id == user.Id && u.RefreshToken == tokenHash)
      .ExecuteUpdateAsync(s => s
          .SetProperty(u => u.RefreshToken, newRefreshTokenHash)
          .SetProperty(u => u.RefreshTokenExpiry, newRefreshTokenExpiry));
  ```

### 1.4 Migrations
- Delete `backend/LegalDocSystem.Infrastructure/Migrations/` (both migrations are Postgres-specific;
  `AddPerformanceIndexes` is raw `CREATE INDEX CONCURRENTLY` SQL).
- `dotnet ef migrations add InitialCreate` → review the generated SQL with
  `dotnet ef migrations script` (check index names, the filtered index and the descending column).
- Record the reset in [docs/architecture/schema-changelog.md](../architecture/schema-changelog.md).

### 1.5 Free-allowance hygiene
- [DocumentCleanupService.cs:14](../../backend/LegalDocSystem.Infrastructure/BackgroundServices/DocumentCleanupService.cs#L14):
  change the interval from 6 h to 24 h. Each run wakes the DB for its whole auto-pause delay;
  at 6 h this alone could use ~50–75% of the monthly allowance.
- On F1 this service only runs while the app is loaded. That's acceptable for expiring
  stale uploads; note it in the class comment.

### 1.6 Local dev and tests
- [docker-compose.yml](../../docker-compose.yml): replace `postgres:16-alpine` with
  `mcr.microsoft.com/mssql/server:2022-latest` (`ACCEPT_EULA=Y`, `MSSQL_SA_PASSWORD`, port 1433,
  healthcheck using `/opt/mssql-tools18/bin/sqlcmd -C -Q "SELECT 1"`). Note: needs about 2 GB RAM.
  Rename the service and container (`postgres` / `lawgate-postgres` → `sqlserver` / `lawgate-sqlserver`)
  and update the backend service's `depends_on` and `ConnectionStrings__DefaultConnection`.
- Delete [database/init/01-init.sql](../../database/init/01-init.sql) (Postgres extensions; nothing uses them)
  and the compose volume mount of `./database/init`. SQL Server doesn't run init scripts, and EF migrations
  create the database.
- Rewrite or delete [database/recreate-database.ps1](../../database/recreate-database.ps1).
- [docker-setup.ps1](../../docker-setup.ps1) and [test-docker-setup.ps1](../../test-docker-setup.ps1):
  `docker-compose up -d postgres` → `sqlserver`; the health wait on `lawgate-postgres` → `lawgate-sqlserver`;
  the `psql ... SELECT version();` connectivity check →
  `docker exec lawgate-sqlserver /opt/mssql-tools18/bin/sqlcmd -C -S localhost -U sa -P $pwd -Q "SELECT @@VERSION"`;
  port 5432 → 1433 in the printed help text. SQL Server takes about 20–30 s to become healthy,
  so lengthen the wait loop.
- [appsettings.json](../../backend/LegalDocSystem.API/appsettings.json) and
  [appsettings.Development.json](../../backend/LegalDocSystem.API/appsettings.Development.json):
  SQL Server connection strings (`Server=localhost,1433;Database=lawgate_db;User Id=sa;Password=...;TrustServerCertificate=True`).
- Integration tests: `Testcontainers.PostgreSql` → `Testcontainers.MsSql`; update
  [TestWebAppFactory.cs](../../backend/LegalDocSystem.IntegrationTests/Infrastructure/TestWebAppFactory.cs)
  (`MsSqlBuilder` with `mcr.microsoft.com/mssql/server:2022-latest`, `UseSqlServer`; drop the
  Postgres-specific `UntilPortIsAvailable(5432)` wait strategy, since `MsSqlBuilder` has its own).
- [ci.yml](../../.github/workflows/ci.yml): no service changes needed, because Testcontainers pulls the image itself.
  Update the comment at line 55. Expect the integration job to take about 30–60 s longer because the image
  is bigger and starts more slowly.
- Unit tests use the in-memory provider and won't catch any of the 1.2 issues. Rely on the
  integration tests for those.

**Exit criteria for Phase 1:** `docker compose up` works, all unit and integration tests pass, a manual
login → upload → download flow works locally, and timestamps in API responses end in `Z`.

---

## Phase 2 — Infrastructure (Bicep)

### 2.1 New `infra/modules/sql-database.bicep`
- `Microsoft.Sql/servers`: `minimalTlsVersion: '1.2'`, `publicNetworkAccess: 'Enabled'`,
  `administrators` = Entra admin (your user or an admin group) with `azureADOnlyAuthentication: true`.
- Firewall rule `AllowAllWindowsAzureIps` (`0.0.0.0`–`0.0.0.0`).
- `Microsoft.Sql/servers/databases` `lawgate_db`: sku `GP_S_Gen5` (serverless), `minCapacity: 0.5`,
  `autoPauseDelay` at the minimum allowed, `useFreeLimit: true`,
  `freeLimitExhaustionBehavior: 'AutoPause'`, `requestedBackupStorageRedundancy: 'Local'`.
  Check the current max vCores and allowed auto-pause delay for the free offer at implementation time.
- Outputs: server FQDN and database name.

### 2.2 [main.bicep](../../infra/main.bicep)
- Remove: `postgresAdminPassword`, `existingDbServerName`, `dbAdminLogin`, `existingVnetName`,
  the `existingDbServer`/`existingAppDb` resources, the `database` and `vnet` modules, and `dbServerFqdn`.
- Add: `sqlEntraAdminLogin` / `sqlEntraAdminObjectId` params and the `sqlDatabase` module.
- `appService`: drop `subnetId`. Pass a **plain, non-secret** connection string:
  `Server=tcp:<fqdn>,1433;Database=lawgate_db;Authentication=Active Directory Managed Identity;Encrypt=True;Connect Timeout=60`.
- `keyvault`: remove `databaseConnectionString` and the `DatabaseConnectionString` secret.
- Output `databaseServerFqdn` from the new module.
- Update [main.bicepparam](../../infra/main.bicepparam) and recompile `main.json` (it's committed).

### 2.3 [app-service.bicep](../../infra/modules/app-service.bicep)
- Add param `skuName` (default `'F1'`, tier `'Free'`) so going back to B1 is a one-line change.
- `alwaysOn: false`; remove `virtualNetworkSubnetId`, `vnetRouteAllEnabled` and the `subnetId` param.
- `ConnectionStrings__DefaultConnection` becomes a plain value (from 2.2), not a Key Vault reference.

### 2.4 [deploy.ps1](../../infra/scripts/deploy.ps1) (about 39 Postgres references)
- Remove the Postgres password lookup, server discovery and firewall/migration steps.
- Add a one-time, idempotent step that creates the managed-identity DB user, run as the Entra admin
  using `sqlcmd` (go-sqlcmd) with `--authentication-method ActiveDirectoryDefault`:
  ```sql
  IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = '<webAppName>')
  BEGIN
    CREATE USER [<webAppName>] FROM EXTERNAL PROVIDER;
    ALTER ROLE db_owner ADD MEMBER [<webAppName>];  -- needed for startup migrations (DDL)
  END
  ```
  To tighten later: run migrations as a separate identity and give the app only
  `db_datareader`/`db_datawriter`.

### 2.5 [deploy-backend.yml](../../.github/workflows/deploy-backend.yml)
- Remove the `skip_migrations` input and every Postgres firewall/migration step (lines ~72–140).
  Migrations happen at app startup.
- Delete the GitHub secret `AZURE_POSTGRES_SERVER_NAME` after cutover.

### 2.6 What was built, and where it differs from the above
- **Auto-pause delay:** the free offer fixes it at 15 minutes and it can't be set, so the module
  doesn't set `autoPauseDelay`. `maxVCores` defaults to 2 (as in Microsoft's free-offer examples), `minCapacity` 0.5.
- **SQL server name:** `main.bicep` names it `${appName}-${environment}-sql-<6-char suffix>`, the same
  suffix as the web app (`lawgate-prod-api-<suffix>`), so it's `lawgate-prod-sql-<suffix>`.
- **Entra admin:** the server's `administrators` block is applied only when the server is **created**;
  later deployments don't change it. `main.bicepparam` leaves `sqlEntraAdminLogin`/`sqlEntraAdminObjectId`
  empty and `deploy.ps1` always supplies them: `-SqlEntraAdminLogin`/`-SqlEntraAdminObjectId` if given, else
  the existing SQL server's current admin, else the signed-in az CLI user. So the first deploy decides the
  admin; prefer an Entra group (`-SqlEntraAdminPrincipalType Group`). To change it afterwards:
  `az sql server ad-admin update -g project-management -s <server> --display-name <name> --object-id <oid>`.
  Whoever runs step 5 must be that admin or a member of the admin group.
- **F1 pre-flight in `deploy.ps1`:** Bicep updates the plan before the site, and Azure refuses to scale a
  plan to Free while a site on it still has Always On, regional VNet integration or slots. Dropping
  `virtualNetworkSubnetId` from the template also doesn't remove the live integration. So when
  `appServiceSkuName` is `F1`, step 4 checks the web app first and stops, printing the exact `az` commands to
  run, before anything is changed. The runbook (3B) does these by hand first.
- **App Service SKU:** `appServiceSkuName` param (`F1` default; `B1`–`B3` allowed). `alwaysOn` follows it
  (off on F1, on otherwise). The `/health` check stays: it doesn't query the DB, so it doesn't block auto-pause.
- **DB user step (deploy.ps1 step 5) doesn't use sqlcmd.** It runs the T-SQL through the SqlClient built into
  PowerShell with a token from `az account get-access-token --resource https://database.windows.net/`, so no
  go-sqlcmd install is needed (Windows ships the legacy ODBC `sqlcmd`, which lacks `--authentication-method`).
  It adds and removes a temporary firewall rule for the caller's IP (and first deletes any `DeployScript-*`
  rule an interrupted earlier run left behind), and retries for up to ~6 min, because a new firewall rule can
  take up to 5 min to apply and the DB may be resuming. If the rule can't be removed it prints a warning with
  the delete command. It's idempotent and also re-adds `db_owner` if missing.
  `-SkipMigrations` is replaced by `-SkipDbUser`; the old local-migration steps are gone.
- **Workflow health check:** the build stamps the commit sha into the assembly
  (`-p:SourceRevisionId=${{ github.sha }}`), `/health` returns it as `version`, and the workflow polls for up
  to 4 min until `/health` answers **with this commit's sha** (the old process can keep answering for a while
  after a zip deploy). Startup migrations run before `app.Run()` and rethrow on failure, so the new build
  answering means migrations succeeded.
- **`deploy.ps1` what-if** now prints the full, readable what-if (it used to show only the last 30 lines of
  JSON).
- **Frontend request timeout** raised from 15 s to 90 s (`frontend/src/services/api.ts`), so a cold start plus
  a DB resume is slow rather than an error.
- **Key Vault:** the `DatabaseConnectionString` secret is no longer in the template, but an incremental
  deployment won't delete it. It still holds the Postgres password; delete it in Phase 4.

**Exit criteria for Phase 2:** a full `what-if` (command in 3B.4) shows the SQL server and database
added, the plan changed to F1, and **nothing deleted**: the Postgres server, VNet and Key Vault secret are
outside the template, so an incremental deploy leaves them alone. Don't expect what-if to show the VNet
integration being removed: removing a property from the template doesn't remove it from the live site,
which is why 3B.2 removes it by hand.

---

## Phase 3 — Cutover

Do this in a quiet window. Expect about 30–60 min of downtime.

### 3A. Create the target (optional early check)
1. Deploy **only** `modules/sql-database.bicep` on its own, to confirm the free offer is accepted
   before touching the app. The SQL server and DB come up alongside Postgres, and the running app is
   untouched. **Use exactly the server name `main.bicep` will compute** (`lawgate-prod-sql-<suffix>`,
   where `<suffix>` is the 6 characters after `lawgate-prod-api-` in the web app's name); any other name
   leaves an orphan server when the full template later creates its own.

   ```bash
   az deployment group create -g project-management -f infra/modules/sql-database.bicep \
     -p location=centralindia serverName=lawgate-prod-sql-<suffix> \
        entraAdminLogin=<admin UPN or group name> entraAdminObjectId=<object id> \
        entraAdminPrincipalType=<User|Group>
   ```
   `location` is required and must match `location` in `main.bicepparam`. The admin set here is
   permanent until changed with `az sql server ad-admin update`; later `deploy.ps1` runs keep it.
   Don't deploy the full `main.bicep` yet: it switches the app's connection string and removes its VNet
   integration.
2. The managed-identity user and the schema don't need separate steps: `deploy.ps1` creates the user
   right after its Bicep step (3B.5), and the app applies migrations when it starts (3B.6-3B.7).

### 3B. Switch over (fresh start, no data copy)

Run these from a checkout of `feat/azure-sql-f1`. Note the UTC time you start (for Phase 4.2).

1. Stop the web app: `az webapp stop -g project-management -n <webapp>`.
2. Remove what the Free tier doesn't support. Azure won't scale the plan to F1 while the site still has
   them, and the Bicep deploy can't remove them itself:
   ```bash
   az webapp config set -g project-management -n <webapp> --always-on false
   az webapp vnet-integration remove -g project-management -n <webapp>
   az webapp show -g project-management -n <webapp> --query virtualNetworkSubnetId   # must be null/empty
   az webapp deployment slot list -g project-management -n <webapp> -o table           # must be empty
   ```
   (`deploy.ps1` checks the same things and stops before changing anything if any are left.)
3. Optional but recommended: scale the plan on its own first, so a refusal shows up here rather than
   mid-deploy: `az appservice plan update -g project-management -n <plan> --sku F1`.
4. Run a full what-if and read it: one SQL server and one database created, the plan on F1, the web app's
   connection string and Always On changed, **nothing deleted**.
   ```bash
   az deployment group what-if -g project-management -f infra/main.bicep -p infra/main.bicepparam \
     -p jwtSecretKey=<from Key Vault> sqlEntraAdminLogin=<admin> sqlEntraAdminObjectId=<oid> \
        sqlEntraAdminPrincipalType=<User|Group>
   ```
5. Deploy the infrastructure and create the app's database user, without deploying code:
   `deploy.ps1 -ResourceGroup project-management -SkipBackend -SkipFrontend` (add the
   `-SqlEntraAdmin*` parameters if you want a group as admin). It shows the same what-if and asks before
   deploying.
6. Start the web app: `az webapp start -g project-management -n <webapp>`. It's still running the old
   Postgres build, which can't use the new connection string, so it fails to start. That's expected for the
   few minutes until step 7 finishes.
7. Merge `feat/azure-sql-f1` → `main`. The deploy workflow (approve the `production` environment if asked)
   deploys the new code, and its health check passes only when `/health` reports the merge commit's sha.
8. In Log Stream / App Insights, look for "Applying pending database migrations" then "Database migrations
   applied successfully" (the first start applies `InitialCreate` to the empty DB). "Failed to apply
   database migrations on startup" means the app stopped; see Rollback.
9. Register a new company and admin (the DB is empty), then smoke test: log in, create a project, upload,
   download, invite a user (email link), password reset, and check audit-log timestamps display in local
   time correctly.

### Rollback (until Phase 4)
Postgres, its VNet and the Key Vault secret `DatabaseConnectionString` are untouched until Phase 4, so
rolling back is redeploying the old template and code.

1. If Postgres has been stopped (by hand or by the stop automation), start it:
   `az postgres flexible-server start -g project-management -n <postgres server>`.
2. Check out the last pre-merge commit of `main` (e.g. in a separate worktree) and run **its**
   `infra/scripts/deploy.ps1 -ResourceGroup project-management -SkipFrontend`. The old template puts the plan
   back on B1 and restores Always On, VNet integration and the Key Vault reference for the Postgres
   connection string; the old script deploys the Postgres build of the API.
3. Revert the merge on `main` (`git revert -m 1 <merge commit>`) and push, so the deploy workflow and every
   later push deploy Postgres code again. Without this, the next backend push redeploys SQL Server code.
4. The new SQL server can stay (it's free) or be deleted. Nothing needs copying back: the data is test data,
   and the old blobs are still there because they're only removed in Phase 4.

**If the 3B.5 deploy fails partway:** the deployment is incremental, so whatever was applied stays and the
rest is unchanged. Read the error (`az deployment group show -g project-management -n main`), fix the cause,
and re-run the same command; it's safe to repeat. If you'd rather abort, use the rollback steps above; the
old template re-enables Always On and VNet integration that 3B.2 removed.

---

## Phase 4 — Decommission and guard rails (1–2 weeks after cutover)

1. **Delete every** Postgres Flexible Server in the resource group (no dump needed for test data) rather
   than stopping them: a stopped server restarts automatically after 7 days and bills again. There may be
   more than one (repo history names `lawgate-prod-webapp-server` and `lawgate-prod-db-dztku2`), so list them:
   `az postgres flexible-server list -g project-management -o table`, then
   `az postgres flexible-server delete -g project-management -n <name> --yes` for each. Also remove the
   automation that stops Postgres, and anything else the portal created with the server that is now unused.
2. Delete the pre-cutover blobs in `legal-documents` (they belong to rows that no longer exist). Use the
   cutover start time so new uploads are kept:
   `az storage blob delete-batch --account-name <storage> -s legal-documents --if-unmodified-since <cutover UTC time> --auth-mode login`.
3. Delete the VNet `lawgate-prod-webappVnet`, its subnets and the `privatelink.postgres.database.azure.com`
   private DNS zone, once nothing references them.
4. Remove the obsolete Postgres modules (`database.bicep`, `vnet.bicep`) from the repo (no longer
   referenced by `main.bicep`). Delete the Key Vault secret `DatabaseConnectionString` (it holds the
   Postgres password) and the GitHub secrets `AZURE_POSTGRES_SERVER_NAME` and `AZURE_DATABASE_CONNECTION_STRING`.
5. Cost Management → **Budget** of e.g. $5/month with an email alert at 50%/100%.
6. Check the free-allowance usage on the database's Overview blade weekly for the first month.
   The free offer's auto-pause delay is fixed at 15 min, so if usage trends toward running out, find what
   wakes the DB (the `DocumentCleanupService` interval, external uptime probes or anything else calling
   DB-backed endpoints) and, if needed, lower the database's max vCores (`maxVCores` in
   `sql-database.bicep`).
7. Update the remaining docs (the README quick start and dev setup docs were updated in Phase 2): [README.md](../../README.md),
   [docs/architecture/database.md](../architecture/database.md),
   [docs/architecture/architecture.md](../architecture/architecture.md),
   [docs/ai-context/database.md](../ai-context/database.md),
   [infra/README.md](../../infra/README.md).

---

## Known trade-offs after migration

- **Cold starts:** after about 20 min idle, the first request waits for .NET to start (about 5–15 s).
  If the DB has also paused, add up to about 60 s. The widened retry policy keeps the API from failing,
  and the frontend's 90 s request timeout keeps the browser waiting rather than showing an error, so it's
  just slow. With PR #52, the email-verification page also offers "Try again" instead of calling the link invalid
  when the server doesn't answer in time.
- **If the free allowance runs out:** the DB pauses until the 1st of the month, so startup migration
  fails and the API is down until then. The budget alert and weekly check (Phase 4) are the early warning.
- **F1 quotas:** 60 CPU-min/day, 1 GB RAM and limited outbound bandwidth. Serve document downloads as
  SAS links (already supported in `AzureBlobStorageService`) rather than streaming them through the API.
- **AI document analysis ([design.md](../feature-ai-document-analysis/design.md)):** it can't run on F1,
  and Hangfire's constant polling would stop the database from ever pausing. Before building it, plan the
  move to Azure Container Apps (consumption, scale to zero) with Container Apps Jobs or Storage Queues
  instead of Hangfire. Update `design.md` §Background jobs (line 462 and the table at line 634),
  which currently assume Hangfire on PostgreSQL.

## Effort estimate

| Phase | Estimate |
|---|---|
| 0 Pre-flight | 1 hr |
| 1 Code + tests | 1–1.5 days |
| 2 Infra + scripts + workflow | 1 day |
| 3 Cutover | 1–2 hrs |
| 4 Decommission | 1 hr |
