// Storage Account für die logischen Datenbanksicherungen (pg_dump des Workers).
// Ergänzt die automatischen Backups von PostgreSQL (Wiederherstellung auf einen
// Zeitpunkt, 14 Tage) um Sicherungen, die das Löschen des Servers überstehen.
param location string
param name string
@description('Managed Identity der Container; bekommt Schreib- und Leserecht auf die Sicherungen.')
param identityPrincipalId string
@description('Subnetz der Container Apps; nur von dort ist der Speicher erreichbar.')
param appsSubnetId string
@description('Zusätzliche öffentliche IP-Adressen mit Zugriff, z. B. zum Herunterladen einer Sicherung.')
param allowedIps array = []
@description('Sicherungen werden nach so vielen Tagen gelöscht.')
param retentionDays int = 35

var containerName = 'db-backups'

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: name
  location: location
  // GRS: zweite Kopie in Germany North, die Daten bleiben in Deutschland.
  sku: { name: 'Standard_GRS' }
  kind: 'StorageV2'
  properties: {
    accessTier: 'Cool'
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    // Nur Entra-Anmeldung (Managed Identity, Portal mit Rolle), keine Kontoschlüssel.
    allowSharedKeyAccess: false
    defaultToOAuthAuthentication: true
    publicNetworkAccess: 'Enabled'
    networkAcls: {
      defaultAction: 'Deny'
      bypass: 'AzureServices'
      virtualNetworkRules: [{ id: appsSubnetId, action: 'Allow' }]
      ipRules: [for ip in allowedIps: { value: ip, action: 'Allow' }]
    }
    encryption: {
      keySource: 'Microsoft.Storage'
      requireInfrastructureEncryption: true
      services: {
        blob: { enabled: true, keyType: 'Account' }
      }
    }
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    // Versehentlich gelöschte Sicherungen bleiben 14 Tage wiederherstellbar.
    deleteRetentionPolicy: { enabled: true, days: 14 }
    containerDeleteRetentionPolicy: { enabled: true, days: 14 }
  }
}

resource container 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: containerName
  properties: { publicAccess: 'None' }
}

resource lifecycle 'Microsoft.Storage/storageAccounts/managementPolicies@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    policy: {
      rules: [
        {
          name: 'alte-sicherungen-loeschen'
          enabled: true
          type: 'Lifecycle'
          definition: {
            filters: { blobTypes: ['blockBlob'], prefixMatch: ['${containerName}/vtj/'] }
            actions: {
              baseBlob: { delete: { daysAfterCreationGreaterThan: retentionDays } }
            }
          }
        }
      ]
    }
  }
}

var blobDataContributorRoleId = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
resource blobContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: container
  name: guid(container.id, identityPrincipalId, blobDataContributorRoleId)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', blobDataContributorRoleId)
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
  }
}

output accountName string = storage.name
output containerName string = containerName
