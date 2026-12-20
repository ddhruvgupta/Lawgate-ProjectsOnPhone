using 'main.bicep'

// ===========================================================================
// Non-sensitive parameters — edit freely
// ===========================================================================

param appName = 'lawgate'
param environment = 'prod'

// Azure subscription: "Azure subscription 1"
// Resource group:    project-management  (created with External ID tenant)
// Deploy command:    .\scripts\deploy.ps1 -ResourceGroup project-management -Location centralindia

// Primary region — target audience is in India
param location = 'centralindia'

// Static Web App metadata location — centralindia is not supported; eastasia is the nearest allowed region
// Allowed: centralus | eastus2 | eastasia | westeurope | westus2
param staticWebAppLocation = 'eastasia'

// ===========================================================================
// Sensitive parameters — DO NOT commit real values to source control
//
// Pass these at deploy time via one of:
//   1. scripts/deploy.ps1 (reads the JWT secret from Key Vault, or prompts)
//   2. CLI override:  az deployment group create ... --parameters jwtSecretKey=<value>
//
// Generate a JWT secret: [Convert]::ToBase64String((New-Object byte[] 48 | %{[byte](Get-Random -Max 256)}))
// ===========================================================================

param jwtSecretKey = ''            // REQUIRED — set via CLI or deploy.ps1

// ===========================================================================
// Azure SQL — Microsoft Entra admin (Entra-only auth; there is no SQL password)
//
// Left empty here, and deploy.ps1 always overrides them, so values typed here are
// ignored when using the script. deploy.ps1 uses -SqlEntraAdminLogin /
// -SqlEntraAdminObjectId if given, else the existing SQL server's current admin,
// else the signed-in Azure CLI user. Recommended: an Entra group
// (-SqlEntraAdminPrincipalType Group).
//
// The admin is applied only when the server is CREATED. To change it later:
//   az sql server ad-admin update -g <rg> -s <server> --display-name <name> --object-id <oid>
// ===========================================================================

param sqlEntraAdminLogin = ''      // REQUIRED — set via CLI or deploy.ps1
param sqlEntraAdminObjectId = ''   // REQUIRED — set via CLI or deploy.ps1
param sqlEntraAdminPrincipalType = 'User'

// ===========================================================================
// App Service plan — F1 is free. Set to 'B1' to restore Always On (about $13/mo).
// ===========================================================================

param appServiceSkuName = 'F1'

// ===========================================================================
// External ID — populate AFTER running scripts/setup-external-id.ps1
// External ID Tenant: lawgateprojectmanagement.onmicrosoft.com
//   1. Open https://entra.microsoft.com → switch tenant → Lawgate-projectManagement
//   2. Copy the Tenant ID from Overview
//   3. Run: .\scripts\setup-external-id.ps1 -ExternalTenantId <id> -ApiBaseUrl <url> -FrontendUrl <url>
//   4. Paste the output values below
// ===========================================================================

param externalIdTenantId = 'bb793b27-afdc-48d2-9964-dc4a194d4c6e'     // lawgateprojectmanagement.onmicrosoft.com
param externalIdApiClientId = ''  // filled in after running setup-external-id.ps1
