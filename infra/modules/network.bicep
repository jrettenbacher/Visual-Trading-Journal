// VNet mit zwei Subnetzen, NAT Gateway mit fester IP und privater DNS-Zone für Postgres.
param location string
param prefix string
param postgresServerName string

resource natIp 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: '${prefix}-nat-ip'
  location: location
  sku: { name: 'Standard' }
  properties: {
    publicIPAllocationMethod: 'Static'
    publicIPAddressVersion: 'IPv4'
  }
}

resource nat 'Microsoft.Network/natGateways@2024-05-01' = {
  name: '${prefix}-nat'
  location: location
  sku: { name: 'Standard' }
  properties: {
    idleTimeoutInMinutes: 10
    publicIpAddresses: [{ id: natIp.id }]
  }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: '${prefix}-vnet'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.40.0.0/16'] }
    subnets: [
      {
        // Container Apps (Workload-Profile-Umgebung); aller Verkehr nach außen über das NAT Gateway
        name: 'apps'
        properties: {
          addressPrefix: '10.40.0.0/24'
          natGateway: { id: nat.id }
          // Zugang zum Storage Account der Sicherungen, der nur dieses Subnetz zulässt.
          serviceEndpoints: [{ service: 'Microsoft.Storage', locations: [location] }]
          delegations: [
            { name: 'apps', properties: { serviceName: 'Microsoft.App/environments' } }
          ]
        }
      }
      {
        // PostgreSQL Flexible Server, nur privat erreichbar
        name: 'db'
        properties: {
          addressPrefix: '10.40.2.0/24'
          delegations: [
            { name: 'pg', properties: { serviceName: 'Microsoft.DBforPostgreSQL/flexibleServers' } }
          ]
        }
      }
    ]
  }
}

resource pgDns 'Microsoft.Network/privateDnsZones@2024-06-01' = {
  name: '${postgresServerName}.private.postgres.database.azure.com'
  location: 'global'
}

resource pgDnsLink 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = {
  parent: pgDns
  name: '${prefix}-vnet-link'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: vnet.id }
  }
}

output appsSubnetId string = vnet.properties.subnets[0].id
output dbSubnetId string = vnet.properties.subnets[1].id
output postgresDnsZoneId string = pgDns.id
output natPublicIp string = natIp.properties.ipAddress
