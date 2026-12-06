// ---------------------------------------------------------------------------
// Backend cross-cloud settings: the entry of the backend stack, the
// counterpart of src/config/frontend/sites.ts. It names the settings that the
// backend's clouds share and points to where each one is defined. The
// definitions stay in those files, so each cloud's settings are still found
// next to its code (see docs/configuration/*.md).
//
//   CI/CD          src/config/backend/cicd.ts (repository and trigger)
//                  src/config/backend/aws/cicd/cicdsettings.ts (awsCicdConfigs)
//                  src/config/backend/google/cicdsettings.ts (googleCicdConfigs)
//                  src/config/shared/azure/cicd.ts (azureDevOpsConfig; in src/shared/
//                  because src/providers/providers.ts reads it)
//   Replication    src/config/backend/replicationmonitoring.ts
//   API container  src/config/shared/apicontainer.ts
//   VPN            src/config/backend/vpn/addressPlan.ts
//
// Consumers in src/stacks/backend/ import these settings from here.
// ---------------------------------------------------------------------------

export { appRepository, appRepositoryUrl, cicdTrigger } from "./cicd";
export { awsCicdConfigs } from "./aws/cicd/cicdsettings";
export { googleCicdConfigs } from "./google/cicdsettings";
export { azureDevOpsConfig } from "../shared/azure/cicd";
export { replicationMonitoringConfig } from "./replicationmonitoring";
export { apiContainerConfig } from "../shared/apicontainer";
export { vpnAddressPlan } from "./vpn/addressPlan";
