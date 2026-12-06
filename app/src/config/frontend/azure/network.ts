// ---------------------------------------------------------------------------
// Azure network and resource group of the frontend (FEAT-05). The frontend has
// its own VNet, separate from the backend's (src/config/backend/azure/vnet/vnet.ts): the
// Application Gateways of the static sites live in its subnet.
//
// The resource group is created by hand, not by cdktn: it must exist before
// the deploy (the frontend stack only looks it up through its resources).
// ---------------------------------------------------------------------------

import { LOCATION, RESOURCE_GROUP } from "../../shared/azure/common";

export const frontendAzureNetworkConfig = {
  /**
   * Resource group of the frontend resources. Created by hand (not by cdktn);
   * the default is the backend's RESOURCE_GROUP (src/config/shared/azure/common.ts).
   */
  resourceGroupName: RESOURCE_GROUP,
  location: LOCATION,
  /** VNet address space: must not overlap the other VNets (src/config/backend/azure/vnet/vnet.ts, 10.2.0.0/16) */
  vnetAddressSpace: "10.200.0.0/16",
  /** Subnet of the Application Gateways (dedicated: only gateways are placed in it) */
  appGwSubnetCidr: "10.200.0.0/24",
  // Names (omitted: <PROJECT_NAME>-azure-<kind>)
  names: {} as {
    vnet?: string;
    appGwSubnet?: string;
    /** Container Apps environment of the certificate renewal job (no VNet) */
    certEnvironment?: string;
  },
};
