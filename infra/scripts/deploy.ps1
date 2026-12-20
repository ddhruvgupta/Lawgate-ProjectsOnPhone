<#
.SYNOPSIS
    Full Lawgate deployment orchestrator - deploys all Azure infrastructure
    via Bicep and then deploys the backend API and frontend.

.DESCRIPTION
    Steps:
      1. Check prerequisites (az CLI, Bicep)
      2. Login and select subscription
      3. Create resource group
      4. Deploy Bicep (prompts for secure params if not supplied)
      5. Ensure the App Service managed identity is a user in the Azure SQL
         database (idempotent; opens a temporary firewall rule for this machine)
      6. Zip-deploy the .NET backend (EF Core migrations run at app startup)
      7. Build and upload the React frontend
      8. Print summary

    Run setup-external-id.ps1 SEPARATELY after step 8, then re-run this
    script (or just re-deploy Bicep) to update the ExternalId app settings.

.PARAMETER ResourceGroup
    Azure Resource Group name (created if it does not exist).

.PARAMETER Location
    Azure region (e.g. centralindia, eastus, westeurope).

.PARAMETER Subscription
    Azure Subscription ID or name. If omitted, the current default is used.

.PARAMETER JwtSecret
    JWT signing secret (min 32 chars). Prompted securely if not supplied.

.PARAMETER SqlEntraAdminLogin
    Display name (user UPN or group name) of the Azure SQL server's Microsoft
    Entra admin. If omitted: the existing server's current admin, or, when no
    SQL server exists yet, the signed-in Azure CLI user.
    The template sets the admin only when it CREATES the server; later deploys
    don't change it. To change it, use: az sql server ad-admin update.

.PARAMETER SqlEntraAdminObjectId
    Object ID of the Azure SQL Entra admin (same defaults as above).
    Give both admin parameters, or neither.

.PARAMETER SqlEntraAdminPrincipalType
    'User' (default) or 'Group'. Use 'Group' when the admin parameters name a group.

.PARAMETER SkipBicep
    Skip Bicep deployment (use when only redeploying the application code).

.PARAMETER SkipDbUser
    Skip creating the App Service identity's database user (use when it
    already exists, e.g. on every deploy after the first).

.PARAMETER SkipBackend
    Skip backend zip-deploy.

.PARAMETER SkipFrontend
    Skip frontend build and upload.

.EXAMPLE
    .\deploy.ps1 -ResourceGroup lawgate-rg -Location centralindia

.EXAMPLE
    .\deploy.ps1 -ResourceGroup lawgate-rg -Location centralindia -SkipBicep -SkipDbUser
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string] $ResourceGroup,

    # Only required when the resource group does not yet exist.
    # Resource locations (Central India, East Asia, etc.) come from main.bicepparam.
    [string] $Location = '',

    [string] $Subscription = '',

    [string] $JwtSecret = '',

    # Azure SQL Microsoft Entra admin. Defaults to the existing server's admin, or
    # the signed-in Azure CLI user when the server doesn't exist yet. Only used when
    # the server is created; see the help above.
    [string] $SqlEntraAdminLogin = '',
    [string] $SqlEntraAdminObjectId = '',
    [ValidateSet('User', 'Group')]
    [string] $SqlEntraAdminPrincipalType = 'User',

    # Explicit Static Web App name - avoids non-deterministic list queries when
    # multiple SWAs exist in the resource group. Defaults to the Bicep naming
    # convention: "${appName}-${environment}-frontend" (e.g. lawgate-prod-frontend).
    [string] $StaticWebAppName = '',

    # Explicit Key Vault name — avoids ambiguity when the resource group contains more
    # than one vault. If omitted, the script filters by the 'lg-kv-*' naming convention.
    [string] $KeyVaultName = '',

    [switch] $SkipBicep,
    [switch] $SkipDbUser,
    [switch] $SkipBackend,
    [switch] $SkipFrontend
)

# Resolve SWA name: explicit param wins; otherwise filter by the known naming
# convention suffix to avoid picking an arbitrary SWA from the resource group.
function Resolve-SwaName([string]$rg, [string]$hint) {
    if ($hint) { return $hint }
    $name = az staticwebapp list --resource-group $rg `
        --query "[?ends_with(name, '-frontend')].name | [0]" -o tsv 2>$null
    if (-not $name) { throw "Could not find a Static Web App ending in '-frontend' in resource group '$rg'. Use -StaticWebAppName to specify it explicitly." }
    return $name
}

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
# Suppress az CLI WARNING messages (e.g. Bicep upgrade notices) so PS 5.1 does
# not convert them into terminating NativeCommandError records.
$env:AZURE_CORE_ONLY_SHOW_ERRORS = 'true'

$InfraRoot  = $PSScriptRoot | Split-Path -Parent   # infra/
$RepoRoot   = $InfraRoot    | Split-Path -Parent    # project root
$BackendDir = Join-Path $RepoRoot 'backend'
$FrontendDir= Join-Path $RepoRoot 'frontend'

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

function Write-Step([string]$n, [string]$msg) {
    Write-Host ""
    Write-Host "[$n] $msg" -ForegroundColor Cyan
    Write-Host ("-" * 60) -ForegroundColor DarkGray
}

function Require-Command([string]$cmd) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        throw "Required tool not found: '$cmd'. Please install it and re-run."
    }
}

function Get-SecureStringPlainText([System.Security.SecureString]$ss) {
    $ptr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($ss)
    try { return [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($ptr) }
    finally { [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

# Try to read a secret from the Key Vault in the given resource group.
# Returns $null if the vault doesn't exist yet or the secret is not found.
function Read-SecretFromKeyVault([string]$rg, [string]$secretName, [string]$keyVaultName = $null) {
    $kvName = $keyVaultName

    if (-not $kvName) {
        $savedEAP = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        $kvListRaw = az keyvault list --resource-group $rg --query '[].name' -o tsv 2>$null
        $ErrorActionPreference = $savedEAP

        # Guard against $null, error objects, or non-string results (e.g. access-denied returns nothing)
        $keyVaultNames = @($kvListRaw | Where-Object { $_ -is [string] -and $_.Trim() -ne '' })

        if ($keyVaultNames.Count -eq 0) { return $null }

        # Prefer vaults matching the project naming convention (lg-kv-*)
        $matchingNames = @($keyVaultNames | Where-Object { $_ -like 'lg-kv-*' })
        $candidates = if ($matchingNames.Count -gt 0) { $matchingNames } else { $keyVaultNames }

        if ($candidates.Count -gt 1) {
            throw "Multiple Key Vaults found in resource group '$rg'. The deployment script cannot determine which vault to use automatically. Ensure the resource group contains only the intended Key Vault, or re-run with -KeyVaultName to specify the vault explicitly."
        }

        $kvName = $candidates[0]
    }

    if (-not $kvName) { return $null }
    $savedEAP2 = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $value = az keyvault secret show --vault-name $kvName --name $secretName --query 'value' -o tsv 2>$null
    $ErrorActionPreference = $savedEAP2
    if ($value) { return $value }
    return $null
}

# Run one T-SQL batch against Azure SQL as the signed-in Azure CLI user (Entra auth).
# Uses the SqlClient that ships with Windows PowerShell 5.1 and PowerShell 7, with an
# access token from az CLI, so no sqlcmd / go-sqlcmd install is needed.
# Retries cover firewall-rule propagation and a serverless resume from auto-pause.
function Invoke-SqlAsEntraUser([string]$serverFqdn, [string]$database, [string]$query, [hashtable]$parameters = @{}) {
    $token = az account get-access-token --resource 'https://database.windows.net/' --query accessToken -o tsv
    if (-not $token) { throw "Could not get an Azure SQL access token from az CLI. Run 'az login' and retry." }

    # A new firewall rule can take up to 5 minutes to take effect, so retry for ~6 min.
    $maxAttempts = 12
    for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
        $conn = New-Object System.Data.SqlClient.SqlConnection
        $conn.ConnectionString = "Server=tcp:$serverFqdn,1433;Database=$database;Encrypt=True;TrustServerCertificate=False;Connect Timeout=60"
        $conn.AccessToken = $token
        try {
            $conn.Open()
            $cmd = $conn.CreateCommand()
            $cmd.CommandText = $query
            $cmd.CommandTimeout = 120
            foreach ($key in $parameters.Keys) {
                [void]$cmd.Parameters.AddWithValue($key, $parameters[$key])
            }
            [void]$cmd.ExecuteNonQuery()
            return
        } catch {
            if ($attempt -eq $maxAttempts) { throw }
            Write-Host "  Attempt $attempt/$maxAttempts failed ($($_.Exception.Message.Split([Environment]::NewLine)[0])) - retrying in 30s..." -ForegroundColor DarkYellow
            Start-Sleep -Seconds 30
        } finally {
            $conn.Dispose()
        }
    }
}

# Outputs filled by step 4 (or read back from the last deployment with -SkipBicep).
# Initialised here because Set-StrictMode rejects reads of unset variables.
$script:ApiUrl             = $null
$script:FrontendUrl        = $null
$script:DbServerFqdn       = $null
$script:DbServerName       = $null
$script:DatabaseName       = $null
$script:WebAppName         = $null
$script:StorageAccountName = $null
$script:StaticWebAppToken  = $null

# ---------------------------------------------------------------------------
# Step 1 - Prerequisites
# ---------------------------------------------------------------------------

Write-Step 1 "Checking prerequisites"

Require-Command 'az'
Require-Command 'dotnet'
Require-Command 'node'
Require-Command 'npm'

# Ensure Bicep is installed and up-to-date (suppresses upgrade WARNING in later commands)
$savedEAP = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
az bicep install 2>&1 | Out-Null
az bicep upgrade 2>&1 | Out-Null
$ErrorActionPreference = $savedEAP
Write-Host "  az CLI   : $(az version --query '\"azure-cli\"' -o tsv)"
$savedEAP = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
$bicepVer = (az bicep version 2>$null) -join ' '
$ErrorActionPreference = $savedEAP
Write-Host "  Bicep    : $bicepVer"
Write-Host "  .NET     : $(dotnet --version)"
Write-Host "  Node     : $(node --version)"

# ---------------------------------------------------------------------------
# Step 2 - Login / subscription
# ---------------------------------------------------------------------------

Write-Step 2 "Azure authentication"

$account = az account show 2>$null | ConvertFrom-Json
if (-not $account) {
    Write-Host "  Not logged in - running az login..."
    az login | Out-Null
    $account = az account show | ConvertFrom-Json
}
Write-Host "  Logged in as: $($account.user.name)"
Write-Host "  Tenant:       $($account.tenantId)"

if ($Subscription) {
    az account set --subscription $Subscription
    $account = az account show | ConvertFrom-Json
}
Write-Host "  Subscription: $($account.name) ($($account.id))"

# ---------------------------------------------------------------------------
# Step 3 - Resource group
# ---------------------------------------------------------------------------

Write-Step 3 "Resource group: $ResourceGroup"

$rgExists = az group exists --name $ResourceGroup | ConvertFrom-Json
if (-not $rgExists) {
    if (-not $Location) { throw "-Location is required when the resource group does not yet exist." }
    Write-Host "  Creating resource group..."
    az group create --name $ResourceGroup --location $Location | Out-Null
    Write-Host "  Created: $ResourceGroup in $Location"
} else {
    Write-Host "  Already exists"
}

# ---------------------------------------------------------------------------
# Step 4 - Bicep deployment
# ---------------------------------------------------------------------------

if (-not $SkipBicep) {
    Write-Step 4 "Bicep infrastructure deployment"

    # Azure SQL Entra admin. The template only applies it when it creates the server,
    # so: explicit params > the existing server's admin > the signed-in az CLI user.
    if ([string]::IsNullOrEmpty($SqlEntraAdminLogin) -ne [string]::IsNullOrEmpty($SqlEntraAdminObjectId)) {
        throw "Pass both -SqlEntraAdminLogin and -SqlEntraAdminObjectId, or neither."
    }
    $adminSource = 'parameters'
    if (-not $SqlEntraAdminObjectId) {
        # 'Continue' so az stderr under 2>$null doesn't become a terminating error in PS 5.1.
        $savedEAP4 = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        $sqlServers = @(az sql server list --resource-group $ResourceGroup --query '[].name' -o tsv 2>$null |
            Where-Object { $_ -is [string] -and $_.Trim() -ne '' })
        $ErrorActionPreference = $savedEAP4
        if ($sqlServers.Count -gt 1) {
            throw "Found $($sqlServers.Count) SQL servers in '$ResourceGroup' ($($sqlServers -join ', ')). Pass -SqlEntraAdminLogin and -SqlEntraAdminObjectId explicitly."
        }
        if ($sqlServers.Count -eq 1) {
            $ErrorActionPreference = 'Continue'
            $existingAdminJson = az sql server ad-admin list --resource-group $ResourceGroup --server $sqlServers[0] `
                --query '[0].{login:login, sid:sid}' -o json 2>$null
            $ErrorActionPreference = $savedEAP4
            $existingAdmin = if ($existingAdminJson) { ($existingAdminJson -join "`n") | ConvertFrom-Json } else { $null }
            if ($existingAdmin -and $existingAdmin.sid) {
                $SqlEntraAdminLogin    = $existingAdmin.login
                $SqlEntraAdminObjectId = $existingAdmin.sid
                $adminSource = "existing admin of $($sqlServers[0])"
                # ad-admin list doesn't report user vs group; the template ignores it on an
                # existing server anyway, so the declared type only has to be valid.
            }
        }
    }
    if (-not $SqlEntraAdminObjectId) {
        if ($SqlEntraAdminPrincipalType -ne 'User') {
            throw "-SqlEntraAdminPrincipalType Group needs -SqlEntraAdminLogin and -SqlEntraAdminObjectId."
        }
        $me = az ad signed-in-user show --query '{id:id, upn:userPrincipalName}' -o json | ConvertFrom-Json
        if (-not $me) { throw "Could not read the signed-in user. Pass -SqlEntraAdminLogin and -SqlEntraAdminObjectId explicitly." }
        $SqlEntraAdminLogin    = $me.upn
        $SqlEntraAdminObjectId = $me.id
        $adminSource = 'signed-in user'
    }
    Write-Host "  Azure SQL Entra admin: $SqlEntraAdminLogin ($adminSource)" -ForegroundColor DarkGray

    # F1 pre-flight. Bicep updates the plan before the site, and Azure refuses to scale a
    # plan to Free while a site on it still has Always On, regional VNet integration or
    # deployment slots. Removing a property from the template doesn't clear it on the live
    # site either. Stop here, before anything changes, instead of failing mid-deploy.
    $paramsText = Get-Content (Join-Path $InfraRoot 'main.bicepparam') -Raw
    if ($paramsText -match "(?m)^\s*param\s+appServiceSkuName\s*=\s*'F1'") {
        Write-Host "  Checking the web app can move to the F1 plan..."
        $savedEAP4 = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        $sitesJson = az webapp list --resource-group $ResourceGroup `
            --query '[].{name:name, vnet:virtualNetworkSubnetId}' -o json 2>$null
        # Assign first, then @(): in PS 5.1 ConvertFrom-Json emits a JSON array as ONE object,
        # so @(... | ConvertFrom-Json) would nest it.
        $parsedSites = if ($sitesJson) { ($sitesJson -join "`n") | ConvertFrom-Json } else { $null }
        $sites = @($parsedSites)
        $blockers = @()
        foreach ($site in $sites) {
            if (-not $site) { continue }
            if ($site.vnet) {
                $blockers += "  az webapp vnet-integration remove -g $ResourceGroup -n $($site.name)"
            }
            $alwaysOn = az webapp config show -g $ResourceGroup -n $site.name --query alwaysOn -o tsv 2>$null
            if ($alwaysOn -eq 'true') {
                $blockers += "  az webapp config set -g $ResourceGroup -n $($site.name) --always-on false"
            }
            $slots = @(az webapp deployment slot list -g $ResourceGroup -n $site.name --query '[].name' -o tsv 2>$null |
                Where-Object { $_ -is [string] -and $_.Trim() -ne '' })
            foreach ($slot in $slots) {
                $blockers += "  az webapp deployment slot delete -g $ResourceGroup -n $($site.name) --slot $slot"
            }
        }
        $ErrorActionPreference = $savedEAP4
        if ($blockers.Count -gt 0) {
            Write-Host "  The plan can't be scaled to F1 until these are removed. Run:" -ForegroundColor Yellow
            $blockers | ForEach-Object { Write-Host $_ -ForegroundColor Yellow }
            Write-Host "  then confirm 'az webapp show -g $ResourceGroup -n <app> --query virtualNetworkSubnetId' is empty, and re-run." -ForegroundColor Yellow
            throw "F1 pre-flight failed: the web app still uses features the Free tier doesn't support."
        }
    }

    # Resolve secure params: CLI flag > Key Vault > interactive prompt.
    # On re-runs the value already exists in Key Vault so no prompt appears.
    if (-not $JwtSecret) {
        Write-Host "  Looking up JWT secret from Key Vault..."
        $JwtSecret = Read-SecretFromKeyVault $ResourceGroup 'JwtSecretKey' $KeyVaultName
        if (-not $JwtSecret) {
            $jwtSecure = Read-Host "  Enter JWT secret key (min 32 chars)" -AsSecureString
            $JwtSecret = Get-SecureStringPlainText $jwtSecure
        } else {
            Write-Host "  JWT secret read from Key Vault" -ForegroundColor DarkGray
        }
    }
    if ($JwtSecret.Length -lt 32) {
        throw "JWT secret must be at least 32 characters"
    }

    $bicepMain   = Join-Path $InfraRoot 'main.bicep'
    $bicepParams = Join-Path $InfraRoot 'main.bicepparam'

    Write-Host "  Running what-if first..."
    $savedEAP2 = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    az deployment group what-if `
        --resource-group $ResourceGroup `
        --template-file $bicepMain `
        --parameters $bicepParams `
        --parameters jwtSecretKey=$JwtSecret `
        --parameters sqlEntraAdminLogin=$SqlEntraAdminLogin `
        --parameters sqlEntraAdminObjectId=$SqlEntraAdminObjectId `
        --parameters sqlEntraAdminPrincipalType=$SqlEntraAdminPrincipalType `
        2>&1 | Where-Object { $_ -notmatch '^WARNING' } | Out-Host
    # Check before confirming: one SQL server and database created, the plan changed to F1,
    # and nothing deleted (the Postgres server isn't in the template, so it's left alone).
    $ErrorActionPreference = $savedEAP2

    $confirm = Read-Host "  Proceed with deployment? (y/N)"
    if ($confirm -ne 'y') { Write-Host "  Deployment cancelled."; return }

    Write-Host "  Deploying..."
    $deployOutput = az deployment group create `
        --resource-group $ResourceGroup `
        --template-file $bicepMain `
        --parameters $bicepParams `
        --parameters jwtSecretKey=$JwtSecret `
        --parameters sqlEntraAdminLogin=$SqlEntraAdminLogin `
        --parameters sqlEntraAdminObjectId=$SqlEntraAdminObjectId `
        --parameters sqlEntraAdminPrincipalType=$SqlEntraAdminPrincipalType `
        --query 'properties.outputs' `
        --output json | ConvertFrom-Json

    $script:ApiUrl               = $deployOutput.apiUrl.value
    $script:FrontendUrl          = $deployOutput.frontendUrl.value
    $script:DbServerFqdn         = $deployOutput.databaseServerFqdn.value
    $script:DbServerName         = $deployOutput.databaseServerName.value
    $script:DatabaseName         = $deployOutput.databaseName.value
    $script:WebAppName           = $deployOutput.webAppName.value
    $script:StorageAccountName   = $deployOutput.storageAccountName.value

    # Retrieve the SWA deployment token securely (intentionally not in Bicep outputs)
    $swaName = Resolve-SwaName $ResourceGroup $StaticWebAppName
    $script:StaticWebAppToken = az staticwebapp secrets list --name $swaName --query 'properties.apiKey' -o tsv

    Write-Host ""
    Write-Host "  Bicep deployment complete:" -ForegroundColor Green
    Write-Host "    API URL    : $($script:ApiUrl)"
    Write-Host "    Frontend   : $($script:FrontendUrl)"
    Write-Host "    DB Server  : $($script:DbServerFqdn)"
} else {
    Write-Step 4 "Skipping Bicep deployment (-SkipBicep)"
    # Attempt to read outputs from a prior deployment
    Write-Host "  Fetching outputs from last deployment..."
    $deployOutput = az deployment group show `
        --resource-group $ResourceGroup `
        --name 'main' `
        --query 'properties.outputs' `
        --output json 2>$null | ConvertFrom-Json

    if ($deployOutput) {
        $script:ApiUrl            = $deployOutput.apiUrl.value
        $script:FrontendUrl       = $deployOutput.frontendUrl.value
        $script:DbServerFqdn      = $deployOutput.databaseServerFqdn.value
        # Outputs added with the Azure SQL migration; absent from older deployments.
        $script:DbServerName      = if ($deployOutput.PSObject.Properties['databaseServerName']) { $deployOutput.databaseServerName.value } else { $null }
        $script:DatabaseName      = if ($deployOutput.PSObject.Properties['databaseName'])       { $deployOutput.databaseName.value }       else { $null }
        $script:WebAppName        = if ($deployOutput.PSObject.Properties['webAppName'])         { $deployOutput.webAppName.value }         else { $null }
        $script:StorageAccountName= $deployOutput.storageAccountName.value
        # Retrieve the SWA deployment token securely (intentionally not in Bicep outputs)
        $swaName = Resolve-SwaName $ResourceGroup $StaticWebAppName
        $script:StaticWebAppToken = az staticwebapp secrets list --name $swaName --query 'properties.apiKey' -o tsv
        Write-Host "    API URL   : $($script:ApiUrl)"
        Write-Host "    Frontend  : $($script:FrontendUrl)"
    } else {
        Write-Host "  No prior deployment found - some steps may fail without outputs"
    }
}

# ---------------------------------------------------------------------------
# Step 5 - Ensure the App Service managed identity is a database user
# ---------------------------------------------------------------------------
# Bicep can't run T-SQL, so the contained user for the web app's system-assigned
# identity is created here, as the signed-in Entra user (the server's Entra admin,
# or a member of the admin group). Idempotent: safe to re-run on every deploy.
# Schema migrations are NOT run here; the app applies them at startup.
#
# db_owner is needed because startup migrations run DDL. To tighten later, run
# migrations as a separate identity and give the app db_datareader/db_datawriter.
#
# If the web app is ever deleted and recreated, its identity gets a new object ID:
# DROP USER the old one first, then re-run this step.

if (-not $SkipDbUser) {
    Write-Step 5 "Ensuring the App Service identity is an Azure SQL database user"

    if (-not $script:DbServerName -or -not $script:DbServerFqdn -or -not $script:DatabaseName -or -not $script:WebAppName) {
        throw "Database server, database or web app name unknown (no Azure SQL outputs from the last Bicep deployment). Run without -SkipBicep first, or pass -SkipDbUser."
    }

    # Remove rules left behind by an earlier run that was interrupted before its cleanup.
    $savedEAP5a = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    $staleRules = @(az sql server firewall-rule list --resource-group $ResourceGroup --server $script:DbServerName `
        --query "[?starts_with(name, 'DeployScript-')].name" -o tsv 2>$null |
        Where-Object { $_ -is [string] -and $_.Trim() -ne '' })
    foreach ($rule in $staleRules) {
        Write-Host "  Removing leftover firewall rule $rule..."
        az sql server firewall-rule delete --resource-group $ResourceGroup --server $script:DbServerName --name $rule 2>$null | Out-Null
    }
    $ErrorActionPreference = $savedEAP5a

    $myIp = (Invoke-RestMethod 'https://api.ipify.org?format=json').ip
    $firewallRuleName = "DeployScript-$(Get-Date -Format 'yyyyMMddHHmmss')"

    try {
        # Created inside the try so the finally removes it even if creation half-succeeds.
        Write-Host "  Adding temporary firewall rule for $myIp..."
        az sql server firewall-rule create `
            --resource-group $ResourceGroup `
            --server $script:DbServerName `
            --name $firewallRuleName `
            --start-ip-address $myIp `
            --end-ip-address $myIp | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Could not create the temporary firewall rule (az exit $LASTEXITCODE)." }

        # @name is passed as a SqlParameter; QUOTENAME guards the dynamic DDL.
        $createUserSql = @'
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = @name)
BEGIN
    DECLARE @create nvarchar(max) = N'CREATE USER ' + QUOTENAME(@name) + N' FROM EXTERNAL PROVIDER;';
    EXEC (@create);
END;
IF IS_ROLEMEMBER('db_owner', @name) = 0
BEGIN
    DECLARE @grant nvarchar(max) = N'ALTER ROLE db_owner ADD MEMBER ' + QUOTENAME(@name) + N';';
    EXEC (@grant);
END;
'@
        Write-Host "  Connecting to $($script:DbServerFqdn) (may take up to a minute if the database is paused)..."
        Invoke-SqlAsEntraUser $script:DbServerFqdn $script:DatabaseName $createUserSql @{ '@name' = $script:WebAppName }
        Write-Host "  Database user [$($script:WebAppName)] exists and is in db_owner" -ForegroundColor Green
    } finally {
        $savedEAP5 = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        az sql server firewall-rule delete `
            --resource-group $ResourceGroup `
            --server $script:DbServerName `
            --name $firewallRuleName 2>$null | Out-Null
        $deleteExit = $LASTEXITCODE
        $ErrorActionPreference = $savedEAP5
        if ($deleteExit -eq 0) {
            Write-Host "  Temporary firewall rule removed"
        } else {
            Write-Warning ("Could not remove firewall rule '$firewallRuleName' (it lets $myIp reach the SQL server). " +
                "Remove it by hand: az sql server firewall-rule delete -g $ResourceGroup -s $($script:DbServerName) -n $firewallRuleName " +
                "(the next run of this script also removes it).")
        }
    }
} else {
    Write-Step 5 "Skipping database user setup (-SkipDbUser)"
}

# ---------------------------------------------------------------------------
# Step 6 - Deploy backend via zip-deploy
# (EF Core migrations are applied by the app at startup, Program.cs)
# ---------------------------------------------------------------------------

if (-not $SkipBackend) {
    Write-Step 6 "Building and deploying backend"

    $publishDir = Join-Path $BackendDir 'publish'
    $zipPath    = Join-Path $BackendDir 'deploy-backend.zip'

    Push-Location $BackendDir
    try {
        Write-Host "  Publishing .NET app..."
        dotnet publish LegalDocSystem.API/LegalDocSystem.API.csproj `
            --configuration Release `
            --output $publishDir `
            --runtime linux-x64 `
            --self-contained false 2>&1 | Where-Object { $_ -match 'error|warning|Published' }

        Write-Host "  Creating zip..."
        if (Test-Path $zipPath) { Remove-Item $zipPath }
        Compress-Archive -Path "$publishDir/*" -DestinationPath $zipPath

        Write-Host "  Deploying to App Service..."
        $webAppName = if ($script:WebAppName) { $script:WebAppName } else {
            az webapp list `
                --resource-group $ResourceGroup `
                --query '[0].name' -o tsv
        }
        az webapp deploy `
            --resource-group $ResourceGroup `
            --name $webAppName `
            --src-path $zipPath `
            --type zip | Out-Null

        Write-Host "  Backend deployed to $($script:ApiUrl)" -ForegroundColor Green
    } finally {
        Pop-Location
        if (Test-Path $publishDir) { Remove-Item $publishDir -Recurse -Force }
        if (Test-Path $zipPath)    { Remove-Item $zipPath }
    }
} else {
    Write-Step 6 "Skipping backend deployment (-SkipBackend)"
}

# ---------------------------------------------------------------------------
# Step 7 - Build and deploy frontend
# ---------------------------------------------------------------------------

if (-not $SkipFrontend) {
    Write-Step 7 "Building and uploading frontend"

    Push-Location $FrontendDir
    try {
        Write-Host "  Installing dependencies..."
        npm ci --silent

        # Inject the API URL so the Vite build knows where to reach the backend
        $env:VITE_API_URL = "$($script:ApiUrl)/api"

        Write-Host "  Building React app (production)..."
        $savedEAP8 = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
        npm run build 2>&1 | Where-Object { $_ -match 'error|warning|built in' }
        $buildExit = $LASTEXITCODE
        $ErrorActionPreference = $savedEAP8
        if ($buildExit -ne 0) { throw "Frontend build failed (exit $buildExit)" }

        # Static Web Apps are deployed via the deployment token from Bicep.
        # If the Static Web Apps CLI is present, use it; otherwise print instructions.
        if (Get-Command 'swa' -ErrorAction SilentlyContinue) {
            Write-Host "  Deploying via SWA CLI..."
            $env:SWA_CLI_DEPLOYMENT_TOKEN = $script:StaticWebAppToken
            swa deploy ./dist `
                --deployment-token $script:StaticWebAppToken `
                --env production 2>&1
        } else {
            Write-Host ""
            Write-Host "  Static Web Apps CLI (swa) not found. To deploy the frontend:" -ForegroundColor Yellow
            Write-Host "    npm install -g @azure/static-web-apps-cli" -ForegroundColor Yellow
            Write-Host "    swa deploy frontend/dist --deployment-token <token>" -ForegroundColor Yellow
            Write-Host ""
            Write-Host "  Or push to GitHub - the CI workflow uses:" -ForegroundColor Yellow
            Write-Host "    AZURE_STATIC_WEB_APPS_API_TOKEN = $($script:StaticWebAppToken.Substring(0,8))..." -ForegroundColor Yellow
            Write-Host "  Add this as a repository secret named AZURE_STATIC_WEB_APPS_API_TOKEN" -ForegroundColor Yellow
        }
    } finally {
        Pop-Location
        Remove-Item Env:VITE_API_URL -ErrorAction SilentlyContinue
        Remove-Item Env:SWA_CLI_DEPLOYMENT_TOKEN -ErrorAction SilentlyContinue
    }
} else {
    Write-Step 7 "Skipping frontend deployment (-SkipFrontend)"
}

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

Write-Host ""
Write-Host "=================================================================" -ForegroundColor Green
Write-Host "  Deployment complete!" -ForegroundColor Green
Write-Host "=================================================================" -ForegroundColor Green
Write-Host "  API       : $($script:ApiUrl)"           -ForegroundColor White
Write-Host "  Frontend  : $($script:FrontendUrl)"      -ForegroundColor White
Write-Host "  DB Server : $($script:DbServerFqdn)"     -ForegroundColor White
Write-Host ""
Write-Host "  Next steps:" -ForegroundColor Cyan
Write-Host "  1. Run scripts/setup-external-id.ps1 if External ID is not yet configured"
Write-Host "  2. Update main.bicepparam with externalIdTenantId + externalIdApiClientId"
Write-Host "  3. Re-run this script with -SkipDbUser -SkipBackend -SkipFrontend to push"
Write-Host "     the External ID app settings to the App Service"
Write-Host "  4. Add AZURE_STATIC_WEB_APPS_API_TOKEN to GitHub repository secrets"
Write-Host ""
