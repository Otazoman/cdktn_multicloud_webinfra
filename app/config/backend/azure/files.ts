import { envScopedName } from "../../environment";
import { LOCATION, RESOURCE_GROUP } from "../../shared/azure/common";

export const azureFilesConfigs = [
  {
    // Not used by the API: build it when the application needs shared files
    build: false,
    // Globally unique; other environments than dev get the environment name appended
    accountName: envScopedName("stcatappdata001", { hyphen: false }),
    // Private endpoint names (omitted: default name). privateDnsZoneVnetLink is
    // used by the account that creates the shared privatelink DNS zone.
    names: {
      privateEndpoint: "pe-stcatappdata001",
      privateServiceConnection: "psc-stcatappdata001",
      privateDnsZoneGroup: "pe-dns-group-stcatappdata001",
      privateDnsZoneVnetLink: "files-privatelink-vnet-link",
    },
    resourceGroupName: RESOURCE_GROUP,
    location: LOCATION,
    shareName: "app-shared1-files-20260223",
    // File share protocol: "SMB" (default, Windows/Linux) or "NFS" (Linux only)
    // NFS requirements: tier must be "Premium", replicationType "LRS" or "ZRS",
    //                   privateEndpointEnabled must be true (NFS requires VNet integration),
    //                   quotaInGb must be >= 100
    enabledProtocol: "NFS" as "SMB" | "NFS",
    quotaInGb: 100,
    tier: "Premium" as "TransactionOptimized" | "Hot" | "Cool" | "Premium",
    replicationType: "LRS" as "LRS" | "GRS" | "RAGRS" | "ZRS",
    tags: {
      Department: "IT",
    },
    // Private Endpoint configuration (subnet within VNet for private access)
    privateEndpointEnabled: true,
    subnetKey: "private-endpoint-subnet", // Key matching subnets.ts
    // Allowed IP ranges for Azure Portal / Storage Explorer access (in addition to Private Endpoint).
    // These IPs bypass the network firewall (defaultAction: Deny).
    // Leave empty [] to restrict access to Private Endpoint only.
    // Example: ["150.9.100.236"] to allow a specific developer IP
    allowedIpRanges: ["150.9.100.236"] as string[],
    // DNS CNAME record name registered in azure.inner private zone
    cnameRecordName: "files-shared1",
  },
];
