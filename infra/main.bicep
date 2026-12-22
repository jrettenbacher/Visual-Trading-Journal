// Visual Trading Journal: gesamte Azure-Infrastruktur einer Umgebung (Variante B, verwaltete Dienste).
// Bereitstellung in eine bestehende Ressourcengruppe, z. B. vtj-prod in Germany West Central.
targetScope = 'resourceGroup'

@description('Azure-Region. Germany West Central = Frankfurt, Daten bleiben in Deutschland.')
param location string = 'germanywestcentral'

@description('Kurzname der Umgebung, Teil aller Ressourcennamen.')
@allowed(['prod', 'dev'])
param environmentName string = 'prod'

@description('false: nur Grundlage (Netz, Datenbank, Registry, Key Vault). true: zusätzlich Web-App und Jobs, braucht Images in der Registry.')
param deployApps bool = false

@description('Image-Tag für vtj-web und vtj-worker, in der Regel der Git-Commit.')
param imageTag string = 'latest'

@description('E-Mail-Adressen, die ein Konto anlegen dürfen (kommagetrennt).')
param allowedSignupEmails string

@description('Empfänger für Budget-Warnungen. Leer = kein Budget anlegen.')
param budgetContactEmail string = ''

@description('Monatsbudget in der Abrechnungswährung des Abonnements.')
param monthlyBudget int = 150

@description('Erster Tag des Monats, ab dem das Budget gilt (yyyy-MM-01). Fest, weil Azure das Startdatum eines bestehenden Budgets nicht verschieben lässt.')
param budgetStartDate string = '2026-12-01'

@description('Höhe der Partner-Gutschrift in der Abrechnungswährung. 0 = kein Gutschrift-Budget anlegen.')
param creditAmount int = 2400

@description('Zeitraum der Gutschrift (Beginn yyyy-MM-01, Ende).')
param creditStartDate string = '2026-12-01'
param creditEndDate string = '2027-11-30'

@description('Empfänger der Betriebsalarme. Leer = keine Alarme anlegen.')
param alertEmail string = ''

@description('Obergrenze für Log Analytics in GB pro Tag (Kostenbremse).')
param logDailyCapGb string = '0.5'

@description('Öffentliche IP-Adressen, die zusätzlich auf den Speicher der Sicherungen zugreifen dürfen (z. B. zum Herunterladen).')
param backupAllowedIps array = []

@description('Tage, die Datenbanksicherungen aufbewahrt werden.')
param backupRetentionDays int = 35

@secure()
@description('Passwort des Postgres-Administrators (nur Hex-Zeichen, damit es URL-sicher ist).')
param postgresAdminPassword string

@secure()
@description('Geheimnis für Sitzungen und 2FA (Better Auth), mindestens 32 Zeichen.')
param betterAuthSecret string

@secure()
@description('32-Byte-Schlüssel (Hex) für die Verschlüsselung der Flex-Tokens.')
param tokenEncryptionKey string

@secure()
@description('API-Schlüssel von Twelve Data für die Näherung der Indexstände. Leer = kein Abruf.')
param twelveDataApiKey string = ''

var prefix = 'vtj-${environmentName}'
var suffix = uniqueString(resourceGroup().id)
var postgresServerName = '${prefix}-pg-${suffix}'
var postgresAdmin = 'vtjadmin'
var databaseName = 'vtj'

// ---------- Logs ----------
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${prefix}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    // Kostenbremse: darüber nimmt der Workspace bis Mitternacht (UTC) nichts mehr an.
    workspaceCapping: { dailyQuotaGb: json(logDailyCapGb) }
  }
}

// ---------- Identität für alle Container ----------
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: '${prefix}-id'
  location: location
}

// ---------- Container Registry ----------
resource acr 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: replace('${prefix}acr${suffix}', '-', '')
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}

var acrPullRoleId = '7f951dda-4ed3-4680-a7ca-43fe172d538d'
resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acr
  name: guid(acr.id, identity.id, acrPullRoleId)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', acrPullRoleId)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------- Netz und Datenbank ----------
module network 'modules/network.bicep' = {
  name: 'network'
  params: {
    location: location
    prefix: prefix
    postgresServerName: postgresServerName
  }
}

module postgres 'modules/postgres.bicep' = {
  name: 'postgres'
  params: {
    location: location
    serverName: postgresServerName
    databaseName: databaseName
    adminLogin: postgresAdmin
    adminPassword: postgresAdminPassword
    subnetId: network.outputs.dbSubnetId
    privateDnsZoneId: network.outputs.postgresDnsZoneId
  }
}

// ---------- Sicherungen (pg_dump) ----------
module backupStorage 'modules/backup-storage.bicep' = {
  name: 'backup-storage'
  params: {
    location: location
    name: take(replace('${prefix}bak${suffix}', '-', ''), 24)
    identityPrincipalId: identity.properties.principalId
    appsSubnetId: network.outputs.appsSubnetId
    allowedIps: backupAllowedIps
    retentionDays: backupRetentionDays
  }
}

// ---------- Key Vault mit allen Geheimnissen ----------
resource vault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: take('${prefix}-kv-${suffix}', 24)
  location: location
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 30
    enablePurgeProtection: true
  }
}

resource secretDatabaseUrl 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'database-url'
  properties: {
    value: 'postgresql://${postgresAdmin}:${postgresAdminPassword}@${postgres.outputs.fqdn}:5432/${databaseName}?sslmode=verify-full'
  }
}

resource secretAuth 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'better-auth-secret'
  properties: { value: betterAuthSecret }
}

resource secretTokenKey 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = {
  parent: vault
  name: 'token-encryption-key'
  properties: { value: tokenEncryptionKey }
}

resource secretTwelveData 'Microsoft.KeyVault/vaults/secrets@2023-07-01' = if (!empty(twelveDataApiKey)) {
  parent: vault
  name: 'twelve-data-api-key'
  properties: { value: twelveDataApiKey }
}

var kvSecretsUserRoleId = '4633458b-17de-408a-b874-0445c86b69e6'
resource kvSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, identity.id, kvSecretsUserRoleId)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', kvSecretsUserRoleId)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------- Container Apps Umgebung im VNet ----------
resource appsEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${prefix}-env'
  location: location
  properties: {
    vnetConfiguration: {
      infrastructureSubnetId: network.outputs.appsSubnetId
      internal: false
    }
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

module apps 'modules/apps.bicep' = if (deployApps) {
  name: 'apps'
  dependsOn: [acrPull, kvSecretsUser, secretDatabaseUrl, secretAuth, secretTokenKey, secretTwelveData]
  params: {
    location: location
    prefix: prefix
    environmentId: appsEnv.id
    registryServer: acr.properties.loginServer
    identityId: identity.id
    keyVaultUri: vault.properties.vaultUri
    imageTag: imageTag
    allowedSignupEmails: allowedSignupEmails
    identityClientId: identity.properties.clientId
    backupStorageAccount: backupStorage.outputs.accountName
    backupContainer: backupStorage.outputs.containerName
    fundQuotesEnabled: !empty(twelveDataApiKey)
  }
}

// ---------- Alarme ----------
module monitoring 'modules/monitoring.bicep' = if (!empty(alertEmail)) {
  name: 'monitoring'
  params: {
    location: location
    prefix: prefix
    workspaceId: logs.id
    alertEmail: alertEmail
    webAppId: deployApps ? apps!.outputs.webId : ''
  }
}

// ---------- Kostenkontrolle ----------
resource budget 'Microsoft.Consumption/budgets@2023-11-01' = if (!empty(budgetContactEmail)) {
  name: '${prefix}-budget'
  properties: {
    category: 'Cost'
    amount: monthlyBudget
    timeGrain: 'Monthly'
    timePeriod: { startDate: budgetStartDate }
    notifications: {
      actual50: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 50
        contactEmails: [budgetContactEmail]
        thresholdType: 'Actual'
      }
      actual80: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 80
        contactEmails: [budgetContactEmail]
        thresholdType: 'Actual'
      }
      actual100: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        contactEmails: [budgetContactEmail]
        thresholdType: 'Actual'
      }
      forecast100: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        contactEmails: [budgetContactEmail]
        thresholdType: 'Forecasted'
      }
    }
  }
}

// Verbrauch der Partner-Gutschrift über ihre ganze Laufzeit. Die Prognose
// warnt, wenn die Gutschrift vor dem Ende aufgebraucht wäre; die Warnung bei
// 90 % ist zugleich die Erinnerung, über den Betrieb nach der Gutschrift zu
// entscheiden.
resource creditBudget 'Microsoft.Consumption/budgets@2023-11-01' = if (!empty(budgetContactEmail) && creditAmount > 0) {
  name: '${prefix}-gutschrift'
  properties: {
    category: 'Cost'
    amount: creditAmount
    timeGrain: 'Annually'
    timePeriod: { startDate: creditStartDate, endDate: creditEndDate }
    notifications: {
      actual50: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 50
        contactEmails: [budgetContactEmail]
        thresholdType: 'Actual'
      }
      actual75: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 75
        contactEmails: [budgetContactEmail]
        thresholdType: 'Actual'
      }
      actual90: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 90
        contactEmails: [budgetContactEmail]
        thresholdType: 'Actual'
      }
      forecast100: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        contactEmails: [budgetContactEmail]
        thresholdType: 'Forecasted'
      }
    }
  }
}

output acrName string = acr.name
output acrLoginServer string = acr.properties.loginServer
output natPublicIp string = network.outputs.natPublicIp
output webUrl string = deployApps ? apps!.outputs.webUrl : ''
output workerJobName string = deployApps ? apps!.outputs.workerJobName : ''
output migrateJobName string = deployApps ? apps!.outputs.migrateJobName : ''
output keyVaultName string = vault.name
output backupStorageAccount string = backupStorage.outputs.accountName
output backupJobName string = deployApps ? apps!.outputs.backupJobName : ''
output restoreTestJobName string = deployApps ? apps!.outputs.restoreTestJobName : ''
