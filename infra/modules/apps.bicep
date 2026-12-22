// Web-App (dauerhaft, 1 Replik) und Worker als Container Apps Jobs.
param location string
param prefix string
param environmentId string
param registryServer string
param identityId string
param keyVaultUri string
param imageTag string
param allowedSignupEmails string
@description('Client-ID der Managed Identity; der Worker meldet sich damit am Storage Account an.')
param identityClientId string
param backupStorageAccount string
param backupContainer string
@description('Liegt der Schlüssel für die Fondskurse (Twelve Data) im Key Vault?')
param fundQuotesEnabled bool = false
@description('Cron in UTC. Alle 10 Minuten: arbeitet angeforderte Importe ab; der tägliche Import startet ab 07:30 Uhr deutscher Zeit einmal je Verbindung.')
param workerSchedule string = '*/10 * * * *'
@description('Cron in UTC für die tägliche Datenbanksicherung.')
param backupSchedule string = '30 2 * * *'
@description('Cron in UTC für den monatlichen Wiederherstellungstest (am 1. des Monats).')
param restoreTestSchedule string = '0 4 1 * *'

var webImage = '${registryServer}/vtj-web:${imageTag}'
var workerImage = '${registryServer}/vtj-worker:${imageTag}'
var webName = '${prefix}-web'

resource env 'Microsoft.App/managedEnvironments@2024-03-01' existing = {
  name: last(split(environmentId, '/'))
}

var kvSecrets = [
  {
    name: 'database-url'
    keyVaultUrl: '${keyVaultUri}secrets/database-url'
    identity: identityId
  }
  {
    name: 'better-auth-secret'
    keyVaultUrl: '${keyVaultUri}secrets/better-auth-secret'
    identity: identityId
  }
  {
    name: 'token-encryption-key'
    keyVaultUrl: '${keyVaultUri}secrets/token-encryption-key'
    identity: identityId
  }
]

var commonEnv = [
  { name: 'DATABASE_URL', secretRef: 'database-url' }
  { name: 'TOKEN_ENCRYPTION_KEY', secretRef: 'token-encryption-key' }
]

// Nur der Worker ruft Fondskurse ab; ohne Schlüssel entfällt der Abruf.
var workerSecrets = concat(kvSecrets, fundQuotesEnabled ? [
  {
    name: 'twelve-data-api-key'
    keyVaultUrl: '${keyVaultUri}secrets/twelve-data-api-key'
    identity: identityId
  }
] : [])
var workerEnv = concat(commonEnv, fundQuotesEnabled ? [
  { name: 'TWELVE_DATA_API_KEY', secretRef: 'twelve-data-api-key' }
] : [])

// Sicherung und Wiederherstellungstest brauchen nur die Datenbank und den Storage Account.
var backupSecrets = [kvSecrets[0]]
var backupEnv = [
  { name: 'DATABASE_URL', secretRef: 'database-url' }
  { name: 'AZURE_CLIENT_ID', value: identityClientId }
  { name: 'BACKUP_STORAGE_ACCOUNT', value: backupStorageAccount }
  { name: 'BACKUP_CONTAINER', value: backupContainer }
]

var identity = {
  type: 'UserAssigned'
  userAssignedIdentities: { '${identityId}': {} }
}

var registries = [{ server: registryServer, identity: identityId }]

resource web 'Microsoft.App/containerApps@2024-03-01' = {
  name: webName
  location: location
  identity: identity
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 3000
        transport: 'auto'
        allowInsecure: false
      }
      registries: registries
      secrets: kvSecrets
    }
    template: {
      containers: [
        {
          name: 'web'
          image: webImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: concat(commonEnv, [
            { name: 'BETTER_AUTH_SECRET', secretRef: 'better-auth-secret' }
            { name: 'BETTER_AUTH_URL', value: 'https://${webName}.${env.properties.defaultDomain}' }
            { name: 'ALLOWED_SIGNUP_EMAILS', value: allowedSignupEmails }
          ])
          probes: [
            {
              type: 'Liveness'
              httpGet: { path: '/api/health', port: 3000 }
              initialDelaySeconds: 10
              periodSeconds: 30
            }
            {
              type: 'Readiness'
              httpGet: { path: '/api/health', port: 3000 }
              periodSeconds: 10
            }
          ]
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 1 }
    }
  }
}

resource workerJob 'Microsoft.App/jobs@2024-03-01' = {
  name: '${prefix}-worker'
  location: location
  identity: identity
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Schedule'
      scheduleTriggerConfig: { cronExpression: workerSchedule, parallelism: 1, replicaCompletionCount: 1 }
      replicaTimeout: 3600
      replicaRetryLimit: 1
      registries: registries
      secrets: workerSecrets
    }
    template: {
      containers: [
        {
          name: 'worker'
          image: workerImage
          args: ['run-once']
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: workerEnv
        }
      ]
    }
  }
}

resource migrateJob 'Microsoft.App/jobs@2024-03-01' = {
  name: '${prefix}-migrate'
  location: location
  identity: identity
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      replicaTimeout: 600
      replicaRetryLimit: 0
      registries: registries
      secrets: kvSecrets
    }
    template: {
      containers: [
        {
          name: 'migrate'
          image: workerImage
          args: ['migrate']
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: commonEnv
        }
      ]
    }
  }
}

resource backupJob 'Microsoft.App/jobs@2024-03-01' = {
  name: '${prefix}-backup'
  location: location
  identity: identity
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Schedule'
      scheduleTriggerConfig: { cronExpression: backupSchedule, parallelism: 1, replicaCompletionCount: 1 }
      replicaTimeout: 1800
      replicaRetryLimit: 1
      registries: registries
      secrets: backupSecrets
    }
    template: {
      containers: [
        {
          name: 'backup'
          image: workerImage
          args: ['backup']
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: backupEnv
        }
      ]
    }
  }
}

resource restoreTestJob 'Microsoft.App/jobs@2024-03-01' = {
  name: '${prefix}-restore-test'
  location: location
  identity: identity
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Schedule'
      scheduleTriggerConfig: { cronExpression: restoreTestSchedule, parallelism: 1, replicaCompletionCount: 1 }
      replicaTimeout: 1800
      replicaRetryLimit: 0
      registries: registries
      secrets: backupSecrets
    }
    template: {
      containers: [
        {
          name: 'restore-test'
          image: workerImage
          args: ['restore-test']
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: backupEnv
        }
      ]
    }
  }
}

// Notfall: Produktionsdatenbank auf die neueste Sicherung zurücksetzen. Läuft
// nur, wenn jemand den Job startet (docs/betrieb.md); sichert vorher den
// aktuellen Stand.
resource restoreJob 'Microsoft.App/jobs@2024-03-01' = {
  name: '${prefix}-notfall-restore'
  location: location
  identity: identity
  properties: {
    environmentId: environmentId
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: 'Manual'
      manualTriggerConfig: { parallelism: 1, replicaCompletionCount: 1 }
      replicaTimeout: 3600
      replicaRetryLimit: 0
      registries: registries
      secrets: backupSecrets
    }
    template: {
      containers: [
        {
          name: 'restore'
          image: workerImage
          args: ['restore', 'latest', '--yes']
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: backupEnv
        }
      ]
    }
  }
}

output webId string = web.id
output backupJobName string = backupJob.name
output restoreTestJobName string = restoreTestJob.name
output webUrl string = 'https://${web.properties.configuration.ingress.fqdn}'
output workerJobName string = workerJob.name
output migrateJobName string = migrateJob.name
