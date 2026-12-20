// ---------------------------------------------------------------------------
// Azure SQL Database — free offer (serverless General Purpose, $0/month)
//
// Monthly allowance per database: 100,000 vCore-seconds, 32 GB data, 32 GB backup.
// With freeLimitExhaustionBehavior = 'AutoPause' the bill can never exceed $0:
// if the allowance runs out, the database pauses until the 1st of next month.
// The free offer's auto-pause delay is fixed at 15 minutes and can't be set.
// A free database can't be created from, restored into, or converted from an
// existing database — it must be new.
//
// Auth is Microsoft Entra-only: no SQL logins and no password exist. The App
// Service's system-assigned managed identity is added as a contained database
// user by infra/scripts/deploy.ps1 (Bicep can't run T-SQL).
//
// The Entra admin below is applied only when the server is CREATED; redeploying
// with a different admin doesn't change it. Change it with:
//   az sql server ad-admin update -g <rg> -s <server> --display-name <name> --object-id <oid>
//
// Can be deployed on its own (migration plan Phase 3A). Use the same location as
// main.bicepparam:
//   az deployment group create -g <rg> -f infra/modules/sql-database.bicep \
//     -p location=centralindia serverName=<name> entraAdminLogin=<upn> entraAdminObjectId=<oid>
// ---------------------------------------------------------------------------

@description('Azure region for the SQL logical server and database. Required (no default) so a standalone deploy can\'t land in a different region from main.bicep.')
param location string

@description('SQL logical server name — globally unique, lowercase letters, digits and hyphens, 1-63 chars')
@minLength(1)
@maxLength(63)
param serverName string

@description('Name of the application database')
param databaseName string = 'lawgate_db'

@description('Display name of the Microsoft Entra admin (user UPN or group name)')
@minLength(1)
param entraAdminLogin string

@description('Object ID of the Microsoft Entra admin (user or group)')
@minLength(36)
@maxLength(36)
param entraAdminObjectId string

@description('Whether the Entra admin is a single user or a group')
@allowed(['User', 'Group'])
param entraAdminPrincipalType string = 'User'

@description('Max vCores for the serverless database (free offer examples use 2)')
param maxVCores int = 2

// ---------------------------------------------------------------------------
// Logical server — Entra-only auth, public endpoint
// ---------------------------------------------------------------------------

resource sqlServer 'Microsoft.Sql/servers@2023-08-01' = {
  name: serverName
  location: location
  properties: {
    minimalTlsVersion: '1.2'
    // App Service F1 has no VNet integration, so the server needs a public
    // endpoint. Entra-only auth means there's no password to leak or brute-force.
    publicNetworkAccess: 'Enabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true
      login: entraAdminLogin
      sid: entraAdminObjectId
      tenantId: subscription().tenantId
      principalType: entraAdminPrincipalType
    }
  }
}

// "Allow Azure services and resources to access this server" (0.0.0.0–0.0.0.0).
// F1 outbound IPs are shared with other tenants, so allow-listing them adds
// little; Entra-only auth is the real protection.
resource allowAzureServices 'Microsoft.Sql/servers/firewallRules@2023-08-01' = {
  parent: sqlServer
  name: 'AllowAllWindowsAzureIps'
  properties: {
    startIpAddress: '0.0.0.0'
    endIpAddress: '0.0.0.0'
  }
}

// ---------------------------------------------------------------------------
// Database — serverless GP, free offer
// ---------------------------------------------------------------------------

resource database 'Microsoft.Sql/servers/databases@2023-08-01' = {
  parent: sqlServer
  name: databaseName
  location: location
  sku: {
    name: 'GP_S_Gen5'
    tier: 'GeneralPurpose'
    family: 'Gen5'
    capacity: maxVCores
  }
  properties: {
    createMode: 'Default'
    maxSizeBytes: 34359738368 // 32 GB — the free offer's data allowance
    minCapacity: json('0.5')
    requestedBackupStorageRedundancy: 'Local'
    useFreeLimit: true
    // Pause (don't bill) when the monthly allowance runs out.
    // Switching to 'BillOverUsage' is one-way: it can't be switched back.
    freeLimitExhaustionBehavior: 'AutoPause'
  }
}

// ---------------------------------------------------------------------------
// Outputs
// ---------------------------------------------------------------------------

output serverName string = sqlServer.name
output serverFqdn string = sqlServer.properties.fullyQualifiedDomainName
output databaseName string = database.name
