export const subnets = [
  {
    name: "web-subnet",
    resourceName: "my-azure-vnet-web-subnet",
    cidr: "10.2.10.0/24",
    // Associate with NAT Gateway for outbound internet access
    natGatewayEnabled: true,
  },
  {
    name: "web-appgw-subnet",
    resourceName: "my-azure-vnet-web-appgw-subnet",
    cidr: "10.2.11.0/24",
    natGatewayEnabled: true,
  },
  {
    name: "app-subnet",
    resourceName: "my-azure-vnet-app-subnet",
    cidr: "10.2.20.0/24",
    // VMs reside here — NAT Gateway required for outbound internet access
    natGatewayEnabled: true,
  },
  {
    // Subnet for Azure Files Private Endpoints only.
    // privateEndpointNetworkPoliciesEnabled must be false for Private Endpoints.
    //
    // IMPORTANT: natGatewayEnabled must be false for this subnet.
    // Azure known limitation (https://learn.microsoft.com/azure/private-link/private-endpoint-overview#limitations):
    // Associating a NAT Gateway with a subnet that has privateEndpointNetworkPolicies "Disabled"
    // rewrites VNet system routes and breaks reachability to link-local addresses
    // 168.63.129.16 (Azure DNS) and 169.254.169.254 (Azure IMDS) for ALL VMs in the VNet.
    // This causes Bastion, SSH, WALinuxAgent, and sudo hostname resolution to fail across the VNet.
    name: "private-endpoint-subnet",
    resourceName: "my-azure-vnet-private-endpoint-subnet",
    cidr: "10.2.40.0/24",
    privateEndpointNetworkPoliciesEnabled: false,
    natGatewayEnabled: false,
  },
  {
    name: "db-postgres-subnet",
    resourceName: "my-azure-vnet-db-postgres-subnet",
    cidr: "10.2.32.0/24",
    // Delegated subnets cannot have NAT Gateway associated —
    // Azure does not support NAT Gateway on subnets delegated to managed PaaS services.
    natGatewayEnabled: false,
    delegations: [
      {
        name: "Microsoft.DBforPostgreSQL-flexibleServers",
        serviceName: "Microsoft.DBforPostgreSQL/flexibleServers",
      },
    ],
  },
  {
    name: "aca-subnet",
    resourceName: "my-azure-vnet-aca-subnet",
    cidr: "10.2.50.0/23",
    natGatewayEnabled: true,
    delegations: [
      {
        name: "aca-delegation",
        serviceName: "Microsoft.App/environments",
      },
    ],
  },
  {
    // Build agents of the Managed DevOps Pool (src/config/shared/azure/cicd.ts). The
    // agents need outbound internet access (GitHub, package registries).
    name: "devops-pool-subnet",
    resourceName: "my-azure-vnet-devops-pool-subnet",
    cidr: "10.2.60.0/24",
    natGatewayEnabled: true,
    delegations: [
      {
        name: "devops-pool-delegation",
        serviceName: "Microsoft.DevOpsInfrastructure/pools",
      },
    ],
  },
];

export const bastionSubnetcidr = "10.2.110.0/24";
