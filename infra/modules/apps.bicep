// Web-App (dauerhaft, 1 Replik) und Worker als Container Apps Jobs.
param location string
param prefix string
param environmentId string
param registryServer string
param identityId string
param keyVaultUri string
param imageTag string
param allowedSignupEmails string
<<<<<<< HEAD
@description('Cron in UTC. Alle 10 Minuten: arbeitet angeforderte Importe ab; der tägliche Import startet ab 07:30 Uhr deutscher Zeit einmal je Verbindung.')
param workerSchedule string = '*/10 * * * *'
=======
@description('Cron in UTC. 06:30 UTC = 07:30 Uhr MEZ (im Sommer 08:30 MESZ).')
param workerSchedule string = '30 6 * * *'
>>>>>>> origin/main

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
      secrets: kvSecrets
    }
    template: {
      containers: [
        {
          name: 'worker'
          image: workerImage
          args: ['run-once']
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: commonEnv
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

output webUrl string = 'https://${web.properties.configuration.ingress.fqdn}'
output workerJobName string = workerJob.name
output migrateJobName string = migrateJob.name
