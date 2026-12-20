# Database Recreation Script
# Drops and recreates the local development database (SQL Server in Docker) from EF Core migrations.
# Development seed data is applied automatically the next time the API starts in Development.

param(
    [switch]$SkipConfirmation
)

$repoRoot = Split-Path -Parent $PSScriptRoot
$backend  = Join-Path $repoRoot 'backend'
$efArgs   = @(
    '--project',         (Join-Path $backend 'LegalDocSystem.Infrastructure'),
    '--startup-project', (Join-Path $backend 'LegalDocSystem.API')
)

Write-Host "================================================" -ForegroundColor Cyan
Write-Host "   Lawgate Database Recreation Script" -ForegroundColor Cyan
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""

# Ensure the SQL Server container is up and healthy
Write-Host "Checking SQL Server container..." -ForegroundColor Yellow
$health = docker inspect --format='{{.State.Health.Status}}' lawgate-sqlserver 2>$null
if ($health -ne 'healthy') {
    Write-Host "   Starting SQL Server container..." -ForegroundColor Yellow
    docker-compose -f (Join-Path $repoRoot 'docker-compose.yml') up -d sqlserver

    $attempt = 0
    while ($attempt -lt 45 -and $health -ne 'healthy') {
        $attempt++
        Start-Sleep -Seconds 2
        $health = docker inspect --format='{{.State.Health.Status}}' lawgate-sqlserver 2>$null
    }
    if ($health -ne 'healthy') {
        Write-Host "❌ SQL Server did not become healthy. Check: docker logs lawgate-sqlserver" -ForegroundColor Red
        exit 1
    }
}
Write-Host "✅ SQL Server is running" -ForegroundColor Green
Write-Host ""

if (-not $SkipConfirmation) {
    Write-Host "⚠️  WARNING: This will DELETE all data in the local development database!" -ForegroundColor Red
    $confirmation = Read-Host "Are you sure you want to continue? (yes/no)"
    if ($confirmation -ne "yes") {
        Write-Host "Operation cancelled." -ForegroundColor Yellow
        exit 0
    }
}

Write-Host ""
Write-Host "Step 1: Dropping existing database..." -ForegroundColor Yellow
& dotnet ef database drop --force @efArgs
if ($LASTEXITCODE -ne 0) { Write-Host "❌ Drop failed" -ForegroundColor Red; exit 1 }
Write-Host "✅ Database dropped" -ForegroundColor Green

Write-Host ""
Write-Host "Step 2: Creating database and applying migrations..." -ForegroundColor Yellow
& dotnet ef database update @efArgs
if ($LASTEXITCODE -ne 0) { Write-Host "❌ Migration failed" -ForegroundColor Red; exit 1 }
Write-Host "✅ Migrations applied" -ForegroundColor Green

Write-Host ""
Write-Host "================================================" -ForegroundColor Cyan
Write-Host "   ✅ Database Recreation Complete!" -ForegroundColor Green
Write-Host "================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Connection: Server=localhost,1433;Database=lawgate_db;User Id=sa;Password=Lawgate_Dev_Passw0rd!;TrustServerCertificate=True" -ForegroundColor Gray
Write-Host ""
Write-Host "Next Steps (seed data is applied when the API starts in Development):" -ForegroundColor Cyan
Write-Host "  1. cd backend/LegalDocSystem.API && dotnet run" -ForegroundColor White
Write-Host "  2. cd frontend && npm run dev" -ForegroundColor White
Write-Host ""
