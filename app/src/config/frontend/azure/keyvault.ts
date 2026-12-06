// ---------------------------------------------------------------------------
// Key Vault of the frontend (FEAT-05, Let's Encrypt certificates of the
// Application Gateways). Unlike the backend's vault (src/config/backend/azure/secrets.ts),
// it is reachable from the internet and protected by RBAC only (no private
// endpoint, decided in docs/ai/feat05_frontend_design.md §15.2 item 1).
// Created only when a built certificate uses LETS_ENCRYPT.
// ---------------------------------------------------------------------------

import { envScopedName } from "../../environment";
import { frontendAzureNetworkConfig } from "./network";

export const frontendAzureKeyVaultConfig = {
  /**
   * Globally unique, 3-24 characters (letters, digits, hyphens). Other
   * environments than dev get the environment name appended.
   */
  name: envScopedName("multicloud-fe-kv-001"),
  resourceGroupName: frontendAzureNetworkConfig.resourceGroupName,
  location: frontendAzureNetworkConfig.location,
  skuName: "standard",
  /** Days a deleted vault can be restored (7-90) */
  softDeleteRetentionDays: 7,
  /** When true, the vault cannot be purged until the retention ends */
  purgeProtectionEnabled: false,
  /**
   * Principals with "Key Vault Secrets Officer" (the identity that runs cdktn
   * is always added by the construct). None: the vault holds certificates only.
   */
  secretsOfficerPrincipalIds: [] as string[],
};
