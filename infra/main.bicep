targetScope = 'resourceGroup'

// ===========================================================================
// Parameters
// ===========================================================================

@description('Azure region for most resources (not Static Web App — see staticWebAppLocation)')
param location string = resourceGroup().location

@description('Static Web App metadata location — must be one of the allowed regions')
@allowed(['centralus', 'eastus2', 'eastasia', 'westeurope', 'westus2'])
param staticWebAppLocation string = 'centralus'

@description('Application name prefix — lowercase alphanumeric, 3-10 chars (e.g. "lawgate")')
@minLength(3)
@maxLength(10)
param appName string = 'lawgate'

@description('Deployment environment tag')
@allowed(['dev', 'staging', 'prod'])
param environment string = 'prod'

@description('JWT signing secret key — minimum 32 characters, generated from a CSPRNG')
@secure()
param jwtSecretKey string

// No length decorators here: main.bicepparam assigns '' placeholders that
// deploy.ps1 overrides. modules/sql-database.bicep validates the real values.
@description('Microsoft Entra admin of the SQL server — user UPN or group display name. deploy.ps1 defaults it to the signed-in user.')
param sqlEntraAdminLogin string

@description('Object ID of the SQL server Microsoft Entra admin (user or group)')
param sqlEntraAdminObjectId string

@description('Whether the SQL Entra admin is a single user or a group')
@allowed(['User', 'Group'])
param sqlEntraAdminPrincipalType string = 'User'

@description('App Service plan SKU — F1 (free) or a Basic SKU. Going back to B1 is a one-line change.')
@allowed(['F1', 'B1', 'B2', 'B3'])
param appServiceSkuName string = 'F1'

@description('Azure External ID external tenant ID — populate after running scripts/setup-external-id.ps1')
param externalIdTenantId string = ''

@description('Azure External ID backend API app client ID — populate after running scripts/setup-external-id.ps1')
param externalIdApiClientId string = ''

// ===========================================================================
// Variables
// ===========================================================================

// uniqueString produces a deterministic 13-char lowercase alphanumeric hash
// scoped to this resource group — re-running always produces the same names
var suffix = uniqueString(resourceGroup().id)
var namePrefix = '${appName}-${environment}'

// Key Vault name pre-computed so app-service.bicep can reference it without
// waiting for the Key Vault module to deploy (avoids a circular dependency)
var keyVaultName = 'lg-kv-${take(suffix, 10)}'
// Use environment() to avoid hardcoded cloud URLs (supports sovereign clouds)
// Note: az.environment().suffixes.keyvaultDns already includes the leading dot
// (e.g. '.vault.azure.net'), so we must NOT add another dot before it.
var keyVaultUri = 'https://${keyVaultName}${az.environment().suffixes.keyvaultDns}/'

// ===========================================================================
// Modules
// ===========================================================================

// --- Monitoring (no dependencies) -------------------------------------------

module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring'
  params: {
    location: location
    workspaceName: '${namePrefix}-logs'
    appInsightsName: '${namePrefix}-appinsights'
  }
}

// --- Storage (no dependencies) -----------------------------------------------

module storage 'modules/storage.bicep' = {
  name: 'storage'
  params: {
    location: location
    // lg + env(4) + 8 hex chars = 14 chars — within 3-24 Storage naming rules
    storageAccountName: 'lg${environment}${take(suffix, 8)}'
    containerName: 'legal-documents'
  }
}

// --- SQL Database (no dependencies) ------------------------------------------
// Azure SQL free offer, Entra-only auth, public endpoint. The App Service
// identity's database user is created by scripts/deploy.ps1 after this runs.

var sqlDatabaseName = 'lawgate_db'

module sqlDatabase 'modules/sql-database.bicep' = {
  name: 'sqlDatabase'
  params: {
    location: location
    serverName: '${namePrefix}-sql-${take(suffix, 6)}'
    databaseName: sqlDatabaseName
    entraAdminLogin: sqlEntraAdminLogin
    entraAdminObjectId: sqlEntraAdminObjectId
    entraAdminPrincipalType: sqlEntraAdminPrincipalType
  }
}

// Not a secret: there's no password. The app authenticates with its
// system-assigned managed identity. Connect Timeout=60 covers a serverless
// resume from auto-pause.
var databaseConnectionString = 'Server=tcp:${sqlDatabase.outputs.serverFqdn},1433;Database=${sqlDatabaseName};Authentication=Active Directory Managed Identity;Encrypt=True;TrustServerCertificate=False;Connect Timeout=60'

// --- Static Web App (no dependencies) ----------------------------------------

module staticWebApp 'modules/static-web-app.bicep' = {
  name: 'staticWebApp'
  params: {
    staticWebAppName: '${namePrefix}-frontend'
    location: staticWebAppLocation
  }
}

// --- App Service (depends on: monitoring, staticWebApp, sqlDatabase) ---------
// Key Vault URI is pre-computed so it can be passed here without waiting for
// the Key Vault module. RBAC on the vault is set up in the keyvault module.

module appService 'modules/app-service.bicep' = {
  name: 'appService'
  params: {
    location: location
    appServicePlanName: '${namePrefix}-plan'
    skuName: appServiceSkuName
    webAppName: '${namePrefix}-api-${take(suffix, 6)}'
    appInsightsConnectionString: monitoring.outputs.appInsightsConnectionString
    keyVaultUri: keyVaultUri
    corsOrigin: 'https://${staticWebApp.outputs.defaultHostname}'
    frontendBaseUrl: 'https://${staticWebApp.outputs.defaultHostname}'
    externalIdTenantId: externalIdTenantId
    externalIdAudience: externalIdApiClientId
    databaseConnectionString: databaseConnectionString
  }
}

// --- Communication Services (existing — already provisioned in this resource group) -------
// lawgate-prod-acs and lawgate-prod-acs-email were created manually before the IaC was written.
// Referencing them here avoids creating duplicate resources. If you ever need to recreate
// them via IaC, delete these existing references and uncomment the module block below.

resource existingAcs 'Microsoft.Communication/communicationServices@2023-04-01' existing = {
  name: 'lawgate-prod-acs'
}

resource existingEmailService 'Microsoft.Communication/emailServices@2023-04-01' existing = {
  name: 'lawgate-prod-acs-email'
}

resource existingManagedDomain 'Microsoft.Communication/emailServices/domains@2023-04-01' existing = {
  parent: existingEmailService
  name: 'AzureManagedDomain'
}

// Uncomment to recreate ACS from scratch (only if existing resources above are deleted first):
// module communication 'modules/communication.bicep' = {
//   name: 'communication'
//   params: {
//     communicationServiceName: '${namePrefix}-acs-${take(suffix, 6)}'
//     dataLocation: 'India'
//   }
// }

// --- Key Vault (depends on: storage, appService, communication) --------------
// Deployed last so it has the App Service principal ID for RBAC assignment
// and can call listKeys() on the storage account

module keyvault 'modules/keyvault.bicep' = {
  name: 'keyvault'
  params: {
    location: location
    keyVaultName: keyVaultName
    jwtSecretKey: jwtSecretKey
    storageAccountName: storage.outputs.storageAccountName
    appServicePrincipalId: appService.outputs.principalId
    communicationServiceConnectionString: existingAcs.listKeys().primaryConnectionString
    acsSenderDomain: existingManagedDomain.properties.mailFromSenderDomain
  }
}

// ===========================================================================
// Outputs
// ===========================================================================

@description('Backend API URL')
output apiUrl string = appService.outputs.apiUrl

@description('Frontend Static Web App URL')
output frontendUrl string = 'https://${staticWebApp.outputs.defaultHostname}'

@description('Key Vault name (for referencing secrets post-deployment)')
output keyVaultName string = keyVaultName

@description('Azure SQL logical server fully qualified domain name')
output databaseServerFqdn string = sqlDatabase.outputs.serverFqdn

@description('Azure SQL logical server name')
output databaseServerName string = sqlDatabase.outputs.serverName

@description('Azure SQL database name')
output databaseName string = sqlDatabase.outputs.databaseName

@description('Web App name — its managed identity is the SQL database user')
output webAppName string = appService.outputs.webAppName

@description('Storage account name')
output storageAccountName string = storage.outputs.storageAccountName

@description('Azure Communication Services resource name')
output communicationServiceName string = existingAcs.name

@description('App Insights connection string (safe — not a secret)')
output appInsightsConnectionString string = monitoring.outputs.appInsightsConnectionString

// staticWebAppDeploymentToken is intentionally NOT output here — see infra/modules/static-web-app.bicep
// for the secure retrieval instructions (az staticwebapp secrets list).
