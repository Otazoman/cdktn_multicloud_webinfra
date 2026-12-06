import { LOCATION, RESOURCE_GROUP } from "../../shared/azure/common";

/* Azure Virtual Machine (VM) configurations */
export const azureVmsConfigparams = [
  {
    build: true,
    name: "example-vm-1",
    nicName: "example-vm-1-nic",
    nicIpConfigurationName: "internal",
    resourceGroupName: RESOURCE_GROUP,
    location: LOCATION,
    size: "Standard_B1s",
    adminUsername: "azureuser",
    publicKeyPath: "pubkey/azurevmauthkey.pub",
    osDisk: {
      caching: "ReadWrite",
      storageAccountType: "Standard_LRS",
      diskSizeGb: 30,
    },
    sourceImageReference: {
      publisher: "Canonical",
      offer: "ubuntu-24_04-lts",
      sku: "server",
      version: "latest",
    },
    subnetKey: "app-subnet",
    tags: {
      Name: "MyAzureVM1",
      Owner: "Team-A",
    },
    vmInitScriptPath: "./scripts/vm_init.sh",
  },
];
