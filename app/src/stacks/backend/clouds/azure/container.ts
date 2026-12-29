import { ContainerAppJob } from "@cdktn/provider-azurerm/lib/container-app-job";
import { DataAzurermContainerApp } from "@cdktn/provider-azurerm/lib/data-azurerm-container-app";
import { DnsARecord } from "@cdktn/provider-azurerm/lib/dns-a-record";
import { RoleAssignment } from "@cdktn/provider-azurerm/lib/role-assignment";
import { TerraformResource } from "cdktn";
import * as path from "path";

import { azureAcaConfigs, azureAcaEnvironmentDefaults, azureAcaEnvironmentSettings } from "../../../../config/backend/azure/containerapps";
import { azureAppGwConfigs } from "../../../../config/shared/azure/applicationgateways";
import { azureApiRateLimitRules } from "./waf";
import { apiContainerConfig } from "../../../../config/shared/apicontainer";
import { replicationMonitoringConfig } from "../../../../config/backend/replicationmonitoring";
import { buildStage } from "../../../../loaders/buildstage";
import { AzureAppGwSettings } from "../../../../config/shared/azure/applicationgateways";
import { azureCertRenewalConfig } from "../../../../config/shared/azure/certrenewal";
import { subnets as azureSubnetConfigs } from "../../../../config/backend/azure/vnet/subnets";
import { isFeatureEnabled } from "../../../../config/features";
import {
  allowedOriginEnvironment,
  API_LIVENESS_PATH,
  API_READINESS_PATH,
  apiContainerSettings,
  apiLocalDbHost,
  apiSecretValues,
  JOURNAL_PRUNE_COMMAND,
  journalPruneEnvironment,
  REPLICATION_CHECK_COMMAND,
  replicationCheckEnvironment,
} from "../apicontainer";
import { createAzureContainerAppResources } from "../../../../constructs/container/azureaca";
import { createAzureCertRenewalJob } from "../../../../constructs/container/azurecertjob";
import {
  createAzureAcaPrivateDnsResources,
} from "../../../../constructs/dns/privatezone/azureprivatezone";
import {
  AzureAppGwSslCertificate,
  createAzureAppGwResources,
} from "../../../../constructs/loadbalancer/azureappgw";
import { AzureAppGwResourcesWithDns } from "./types";
import { LoadBalancerDnsInfo } from "../common";
import { NAME_RULES, resourceName, idPart } from "../../../../utils/naming";
import { addTerraformDependency } from "../../../../utils/terraformdependency";
import { addApiHealthUrl } from "../healthurls";
import { assertUniqueLoadBalancerHostNames } from "../../../../shared/hostnames";
import { AzureBuildContext } from "./context";
import { azureCicdDeployTarget } from "./cicd";
import { createAzureIdentityWithRoles } from "../../../../constructs/iam/azureidentity";
import { ContainerAppEnvironment } from "@cdktn/provider-azurerm/lib/container-app-environment";

/** 6-7. Container Apps, Application Gateway and DNS A-records (feature: containers) */
export function createAzureContainers(ctx: AzureBuildContext): void {
  const { scope, azureProvider, output, azureVnetResources, publicZones, acrRegistryMap, containerApps, azureMonitor, logArchive } = ctx;

  // ──────────────────────────────────────────────
  // 6. ACA + AppGW  (features.containers)
  // ──────────────────────────────────────────────
  if (isFeatureEnabled("azure", "containers")) {
    if (!azureAcaConfigs) {
      // no container config – skip
    } else {
      // 6a. ACA
      const envMap = new Map<string, ContainerAppEnvironment>();
      const acaFqdnMap = new Map<string, string>();
      const internalEnvDnsMap = new Map<
        string,
        { defaultDomain: string; staticIpAddress: string; apps: string[] }
      >();
      const acaInstancesMeta: Array<{ cnameRecordName: string; fqdn: string }> =
        [];

      azureAcaConfigs
        .filter((c) => c.build)
        .forEach((config) => {
          const subnet = config.subnetName
            ? azureVnetResources.subnets[config.subnetName]
            : undefined;

          const envSettings = {
            ...azureAcaEnvironmentDefaults,
            ...azureAcaEnvironmentSettings[config.environmentName],
          };
          const workspaceId = azureMonitor?.logAnalyticsWorkspace?.id;
          if (envSettings.logs && !workspaceId) {
            throw new Error(
              `Container Apps environment "${config.environmentName}" logs need the ` +
                `Log Analytics Workspace: set azureMonitorConfig.isEnabled to true, or logs ` +
                `to false (azureAcaEnvironmentSettings in src/config/backend/azure/containerapps.ts).`,
            );
          }

          // Deploy target of the Azure pipeline: CI/CD updates the image,
          // which the app pulls from the ACR with an AcrPull-only identity.
          let registry: { server: string; identityId: string } | undefined;
          let pullRoles: RoleAssignment[] = [];
          const cicdTarget = azureCicdDeployTarget();
          const isCicdTarget = cicdTarget?.containerAppName === config.name;
          if (cicdTarget && isCicdTarget) {
            const acr = acrRegistryMap.get(cicdTarget.acrName);
            if (!acr) {
              throw new Error(
                `Container App "${config.name}" (CI/CD deploy target): ACR "${cicdTarget.acrName}" ` +
                  `not found (or build: false) in src/config/backend/azure/cicd.ts`,
              );
            }
            const pull = createAzureIdentityWithRoles(scope, azureProvider, {
              name: cicdTarget.pullIdentityName,
              resourceGroupName: config.resourceGroupName,
              location: config.location,
              grants: [{ key: "acr-pull", role: "AcrPull", scope: acr.id }],
            });
            registry = { server: acr.loginServer, identityId: pull.identity.id };
            pullRoles = pull.roleAssignments;
          }

          // The API (src/config/shared/apicontainer.ts): the app CI/CD deploys to, when
          // Azure has a database. The password comes from the Key Vault
          // secret, which is set from the Azure VM: referenced only once
          // azureSecretReady (a missing secret stops the revision).
          const api = isCicdTarget
            ? apiContainerSettings(scope, "azure", () =>
                apiLocalDbHost(
                  "azure",
                  (output.dbResources ?? [])
                    .filter((d) => d.type === "postgresql")
                    .map((d) => ({ name: d.cnameRecordName ?? d.fqdn, host: d.fqdn })),
                ),
              )
            : undefined;
          let keyVaultSecrets:
            | { name: string; keyVaultSecretId: string; identityId: string }[]
            | undefined;
          let secretEnv: { name: string; secretName: string }[] | undefined;
          let secretRoles: RoleAssignment[] = [];
          if (api && apiContainerConfig.azureSecretReady(buildStage())) {
            if (!ctx.keyVault) {
              throw new Error(
                `Container App "${config.name}" (API): the Key Vault (dbs feature) is required ` +
                  `by apiContainerConfig.azureSecretReady`,
              );
            }
            const secretName = apiContainerConfig.passwordSecretKey;
            const reader = createAzureIdentityWithRoles(scope, azureProvider, {
              name: resourceName(undefined, "azure", "identity", `${config.name}-secrets`),
              resourceGroupName: config.resourceGroupName,
              location: config.location,
              grants: [
                {
                  key: "kv-secrets-user",
                  role: "Key Vault Secrets User",
                  scope: ctx.keyVault.id,
                },
              ],
            });
            keyVaultSecrets = [
              {
                name: secretName,
                keyVaultSecretId: `${ctx.keyVault.vaultUri}secrets/${secretName}`,
                identityId: reader.identity.id,
              },
            ];
            secretEnv = api.passwordVariables.map((name) => ({ name, secretName }));
            secretRoles = reader.roleAssignments;
          }
          // API-23 / FEAT-09 §11: the values set in the environment, as secrets of the
          // app (the Key Vault is private); the jobs serve no HTTP and do not get them
          const valueSettings = api ? apiSecretValues() : [];
          const tokenSecrets =
            valueSettings.length > 0
              ? valueSettings.map((s) => ({ name: s.key, value: s.value }))
              : undefined;
          const tokenEnv = valueSettings.map((s) => ({ name: s.variable, secretName: s.key }));
          const probes = api && apiContainerConfig.readinessProbe(buildStage());

          const aca = createAzureContainerAppResources(
            scope,
            azureProvider,
            {
              ...config,
              allowedSourceRanges: config.allowedSourceSubnets?.map((name) => {
                const subnet = azureSubnetConfigs.find((s) => s.name === name);
                if (!subnet) {
                  throw new Error(
                    `Container App "${config.name}": allowedSourceSubnets "${name}" not found in src/config/backend/azure/vnet/subnets.ts`,
                  );
                }
                return subnet.cidr;
              }),
              env: api
                ? [...(config.env ?? []), ...api.environment, ...allowedOriginEnvironment()]
                : config.env,
              keyVaultSecrets,
              valueSecrets: tokenSecrets,
              secretEnv:
                secretEnv || tokenEnv.length > 0 ? [...(secretEnv ?? []), ...tokenEnv] : undefined,
              readinessProbePath: probes ? API_READINESS_PATH : undefined,
              livenessProbePath: probes ? API_LIVENESS_PATH : undefined,
              ignoreImageChanges: isCicdTarget,
              registry,
              infrastructureSubnetId: subnet?.id,
              environmentLogs:
                envSettings.logs && workspaceId
                  ? {
                      logAnalyticsWorkspaceId: workspaceId,
                      diagnosticSettingName: resourceName(
                        envSettings.diagnosticSettingName,
                        "azure",
                        "aca-env-diagnostic-setting",
                        config.environmentName,
                      ),
                      archiveStorageAccountId: logArchive?.environments.includes(
                        config.environmentName,
                      )
                        ? logArchive.storageAccount.id
                        : undefined,
                    }
                  : undefined,
            },
            envMap,
          );

          acrRegistryMap.forEach((registry) => {
            addTerraformDependency(aca.app, registry);
          });
          // The pull role must exist before the app pulls from the ACR
          pullRoles.forEach((role) => addTerraformDependency(aca.app, role));
          // ... and the Key Vault role before it reads the secret
          secretRoles.forEach((role) => addTerraformDependency(aca.app, role));

          // Journal pruning job (src/config/shared/apicontainer.ts journalPrune): the
          // API's image (read from the deployed app; CI/CD updates the job
          // afterwards), settings, registry and secret, in the same
          // environment (VNet).
          if (api && apiContainerConfig.journalPrune.enabled(buildStage())) {
            if (!keyVaultSecrets || !secretEnv) {
              throw new Error(
                `Container App "${config.name}": the journal pruning job needs the database password ` +
                  `(apiContainerConfig.azureSecretReady)`,
              );
            }
            const prune = apiContainerConfig.journalPrune;
            const deployed = new DataAzurermContainerApp(
              scope,
              `journal-prune-api-image-${idPart(config.name)}`,
              {
                provider: azureProvider,
                name: aca.app.name,
                resourceGroupName: config.resourceGroupName,
                dependsOn: [aca.app],
              },
            );
            const identityIds = [
              ...new Set([
                ...(registry ? [registry.identityId] : []),
                ...keyVaultSecrets.map((s) => s.identityId),
              ]),
            ];
            const job = new ContainerAppJob(scope, `journal-prune-${idPart(config.name)}`, {
              provider: azureProvider,
              name: resourceName(prune.names.azure, "azure", "journal-prune", undefined, NAME_RULES.azureContainerApp),
              location: config.location,
              resourceGroupName: config.resourceGroupName,
              containerAppEnvironmentId: aca.environment.id,
              replicaTimeoutInSeconds: 1800,
              replicaRetryLimit: 1,
              scheduleTriggerConfig: {
                cronExpression: prune.schedules.azure,
                parallelism: 1,
                replicaCompletionCount: 1,
              },
              identity: { type: "UserAssigned", identityIds },
              registry: registry
                ? [{ server: registry.server, identity: registry.identityId }]
                : undefined,
              secret: keyVaultSecrets.map((s) => ({
                name: s.name,
                keyVaultSecretId: s.keyVaultSecretId,
                identity: s.identityId,
              })),
              template: {
                container: [
                  {
                    name: "journal-prune",
                    image: deployed.template.get(0).container.get(0).image,
                    command: JOURNAL_PRUNE_COMMAND,
                    cpu: 0.25,
                    memory: "0.5Gi",
                    env: [
                      ...(api.environment ?? []),
                      ...journalPruneEnvironment(),
                      ...secretEnv,
                    ],
                  },
                ],
              },
            });
            job.addOverride("lifecycle", {
              ignore_changes: ["template[0].container[0].image"],
            });
            pullRoles.forEach((role) => addTerraformDependency(job, role));
            secretRoles.forEach((role) => addTerraformDependency(job, role));
            ctx.journalPruneJobs.set(config.name, job);
          }

          // Replication check job (src/config/backend/replicationmonitoring.ts): the same
          // shape as the journal pruning job, with its own command and schedule
          if (api && replicationMonitoringConfig.job.enabled(buildStage())) {
            if (!keyVaultSecrets || !secretEnv) {
              throw new Error(
                `Container App "${config.name}": the replication check job needs the database password ` +
                  `(apiContainerConfig.azureSecretReady)`,
              );
            }
            const check = replicationMonitoringConfig.job;
            const deployed = new DataAzurermContainerApp(
              scope,
              `replication-check-api-image-${idPart(config.name)}`,
              {
                provider: azureProvider,
                name: aca.app.name,
                resourceGroupName: config.resourceGroupName,
                dependsOn: [aca.app],
              },
            );
            const identityIds = [
              ...new Set([
                ...(registry ? [registry.identityId] : []),
                ...keyVaultSecrets.map((s) => s.identityId),
              ]),
            ];
            const job = new ContainerAppJob(scope, `replication-check-${idPart(config.name)}`, {
              provider: azureProvider,
              // "repl-check": the full word does not fit in the 32 characters Azure allows
              name: resourceName(check.names.azure, "azure", "repl-check", undefined, NAME_RULES.azureContainerApp),
              location: config.location,
              resourceGroupName: config.resourceGroupName,
              containerAppEnvironmentId: aca.environment.id,
              replicaTimeoutInSeconds: 300,
              replicaRetryLimit: 0,
              scheduleTriggerConfig: {
                cronExpression: check.schedules.azure,
                parallelism: 1,
                replicaCompletionCount: 1,
              },
              identity: { type: "UserAssigned", identityIds },
              registry: registry
                ? [{ server: registry.server, identity: registry.identityId }]
                : undefined,
              secret: keyVaultSecrets.map((s) => ({
                name: s.name,
                keyVaultSecretId: s.keyVaultSecretId,
                identity: s.identityId,
              })),
              template: {
                container: [
                  {
                    name: "replication-check",
                    image: deployed.template.get(0).container.get(0).image,
                    command: REPLICATION_CHECK_COMMAND,
                    cpu: 0.25,
                    memory: "0.5Gi",
                    env: [
                      ...(api.environment ?? []),
                      ...replicationCheckEnvironment(),
                      ...secretEnv,
                    ],
                  },
                ],
              },
            });
            job.addOverride("lifecycle", {
              ignore_changes: ["template[0].container[0].image"],
            });
            pullRoles.forEach((role) => addTerraformDependency(job, role));
            secretRoles.forEach((role) => addTerraformDependency(job, role));
            ctx.replicationCheckJobs.set(config.name, job);
          }

          containerApps.set(config.name, aca.app);

          if (aca.fqdn) {
            acaFqdnMap.set(config.name, aca.fqdn);
          }

          // Collect for Private DNS Zone (internal ACA)
          if (config.internal === true && aca.environment) {
            const envName = config.environmentName;
            const existing = internalEnvDnsMap.get(envName);
            if (existing) {
              existing.apps.push(config.name);
            } else {
              internalEnvDnsMap.set(envName, {
                defaultDomain: aca.environment.defaultDomain,
                staticIpAddress: aca.environment.staticIpAddress,
                apps: [config.name],
              });
            }
          }

          // Collect ACA FQDN metadata for Private Zone
          if (config.cnameRecordName && aca.fqdn) {
            acaInstancesMeta.push({
              cnameRecordName: config.cnameRecordName,
              fqdn: aca.fqdn,
            });
          }
        });

      output.acaInstances = acaInstancesMeta;

      // Private DNS Zones for internal ACA environments
      const vnetId = azureVnetResources.vnet.id;
      internalEnvDnsMap.forEach((envDns, envName) => {
        const envConfig = azureAcaConfigs.find(
          (c) => c.build && c.environmentName === envName,
        );
        if (envConfig) {
          createAzureAcaPrivateDnsResources(scope, azureProvider, {
            resourceGroupName: envConfig.resourceGroupName,
            virtualNetworkId: vnetId,
            defaultDomain: envDns.defaultDomain,
            staticIpAddress: envDns.staticIpAddress,
            apps: envDns.apps,
            vnetLinkName: envConfig.privateDnsVnetLinkName,
          });
        }
      });

      // 6b. AppGW (injects ACA FQDNs into backend pools)
      if (azureAppGwConfigs) {
        assertUniqueLoadBalancerHostNames(
          "azure",
          "src/config/shared/azure/applicationgateways.ts",
          azureAppGwConfigs.filter((config) => config.build),
        );
        const azureAppGws: AzureAppGwResourcesWithDns[] = azureAppGwConfigs
          .filter((config) => config.build)
          .map(({ verifyOrigin, wafLogs, ...config }) => {
            const subnet = azureVnetResources.subnets[config.subnetName];
            if (!subnet) {
              throw new Error(
                `Subnet ${config.subnetName} not found for Azure AppGW`,
              );
            }

            const backendsWithResolvedFqdns = config.backends.map((be) => {
              const originalFqdns: string[] = be.targetFqdns ?? [];
              const resolvedFqdns = originalFqdns.map((nameOrFqdn: string) => {
                const resolvedFqdn = acaFqdnMap.get(nameOrFqdn);
                return resolvedFqdn ?? nameOrFqdn;
              });
              return resolvedFqdns.length > 0
                ? { ...be, targetFqdns: resolvedFqdns }
                : be;
            });

            const certificates = resolveAppGwCertificates(ctx, config, envMap);

            // FEAT-09 §2, §7: the header every request must carry (src/config/shared/azure/
            // applicationgateways.ts verifyOrigin). verifyOrigin and wafLogs are not passed to the construct.
            const isWaf = config.sku.name === "WAF_v2";
            const originToken = apiContainerConfig.originVerify.token;
            const checksOrigin = verifyOrigin === true && originToken !== undefined;
            if (checksOrigin && !isWaf) {
              console.warn(
                `⚠️  Warning: Application Gateway "${config.name}" uses sku ${config.sku.name}, which does not ` +
                  "check the X-Origin-Verify header: only the API checks it. Use WAF_v2 (src/config/shared/azure/applicationgateways.ts).",
              );
            }
            if (checksOrigin && isWaf && config.wafConfig?.firewallMode === "Detection") {
              console.warn(
                `⚠️  Warning: Application Gateway "${config.name}" is in Detection mode: its custom rules only log, ` +
                  "so the gateway does not refuse requests without the X-Origin-Verify header.",
              );
            }
            const requiredHeader =
              checksOrigin && isWaf
                ? {
                    name: apiContainerConfig.originVerify.header,
                    value: originToken,
                    exemptPaths: apiContainerConfig.originVerify.exemptPaths,
                  }
                : undefined;

            // FEAT-09 §7: the WAF log (WAF_v2 only) goes to the Log Analytics workspace of azureMonitorConfig
            const workspaceId = azureMonitor?.logAnalyticsWorkspace?.id;
            if (wafLogs && isWaf && !workspaceId) {
              console.warn(
                `⚠️  Warning: Application Gateway "${config.name}": wafLogs needs the Log Analytics Workspace ` +
                  "(set azureMonitorConfig.isEnabled to true). The WAF log is not sent.",
              );
            }
            const resources = createAzureAppGwResources(scope, azureProvider, {
              ...config,
              backends: backendsWithResolvedFqdns,
              subnetId: subnet.id,
              sslCertificates: certificates.sslCertificates,
              identityIds: certificates.identityIds,
              requiredHeader,
              // FEAT-11 §4: the rate limit rules of the API (WAF_v2 only; none unless the Azure rate limits are on)
              wafCustomRules: [
                ...(config.wafCustomRules ?? []),
                ...(isWaf ? azureApiRateLimitRules() : []),
              ],
              wafLogWorkspaceId: wafLogs && isWaf ? workspaceId : undefined,
            });
            // Let's Encrypt: the certificate is in the Key Vault and the
            // gateway's identity can read it before the gateway is created
            addTerraformDependency(resources.appGw, certificates.dependencies);

            addTerraformDependency(resources.appGw, azureVnetResources.subnets);

            if (azureVnetResources.nsgs) {
              Object.values(azureVnetResources.nsgs).forEach((nsg) => {
                addTerraformDependency(resources.appGw, nsg);
              });
            }

            if (azureVnetResources.nsgRules) {
              Object.values(azureVnetResources.nsgRules)
                .flat()
                .forEach((rule) => {
                  addTerraformDependency(resources.appGw, rule);
                });
            }

            if (azureVnetResources.subnetAssociations) {
              azureVnetResources.subnetAssociations.forEach((association) => {
                addTerraformDependency(resources.appGw, association);
              });
            }

            azureAcaConfigs
              .filter((c) => c.build)
              .forEach((acaConfig) => {
                const env = envMap.get(acaConfig.environmentName);
                if (env) {
                  addTerraformDependency(resources.appGw, env);
                }
              });

            const dnsInfo: LoadBalancerDnsInfo = {
              subdomain: config.dnsConfig?.subdomain || "",
              fqdn: config.dnsConfig?.fqdn,
            };
            addApiHealthUrl(
              scope,
              "azure",
              config.name,
              config.listeners.some((l) => l.protocol === "Https"),
              resources.publicIp.ipAddress,
              config.dnsConfig?.fqdn,
            );

            return { ...resources, dnsInfo };
          });

        output.lbs = azureAppGws;
        ctx.appGwsByName = Object.fromEntries(
          azureAppGwConfigs.filter((c) => c.build).map((c, i) => [c.name, azureAppGws[i]]),
        );

        // ──────────────────────────────────────────────
        // 7. DNS A-records
        // ──────────────────────────────────────────────
        if (isFeatureEnabled("azure", "dns")) {
          const extractHostName = (
            fqdn: string | undefined,
            zoneName: string,
          ): string => {
            if (!fqdn) return "@";
            const f = fqdn.toLowerCase().replace(/\.$/, "");
            const z = zoneName.toLowerCase().replace(/\.$/, "");
            if (f === z) return "@";
            const zoneIndex = f.lastIndexOf("." + z);
            if (zoneIndex !== -1) return f.substring(0, zoneIndex);
            return f.split(".")[0];
          };

          azureAppGws.forEach((appGw) => {
            const zone = publicZones[appGw.dnsInfo.subdomain];
            if (zone) {
              new DnsARecord(scope, `azure-a-rec-${idPart(appGw.dnsInfo.fqdn || appGw.dnsInfo.subdomain)}`, {
                provider: azureProvider,
                name: extractHostName(appGw.dnsInfo.fqdn, zone.name),
                resourceGroupName: zone.resourceGroupName,
                zoneName: zone.name,
                ttl: 300,
                targetResourceId: appGw.publicIp.id,
              });
            }
          });
        }
      }
    }
  }

}

/**
 * Certificates of an Application Gateway. LETS_ENCRYPT entries get a renewal
 * job (issued during the deploy) and are referenced from the Key Vault with
 * the gateway's user-assigned identity; IMPORT entries are the PFX files.
 */
function resolveAppGwCertificates(
  ctx: AzureBuildContext,
  config: AzureAppGwSettings,
  envMap: Map<string, ContainerAppEnvironment>,
): {
  sslCertificates: AzureAppGwSslCertificate[];
  identityIds?: string[];
  dependencies: TerraformResource[];
} {
  const { scope, providers, azureProvider, publicZones } = ctx;
  const entries = config.sslCertificates ?? [];
  const letsEncrypt = entries.filter((c) => c.mode === "LETS_ENCRYPT");

  const importCertificate = (c: (typeof entries)[number]): AzureAppGwSslCertificate => {
    if (!c.data || !c.password) {
      throw new Error(
        `Application Gateway "${config.name}": certificate "${c.name}" (IMPORT) needs data and password`,
      );
    }
    return { name: c.name, data: c.data, password: c.password };
  };
  if (letsEncrypt.length === 0) {
    return { sslCertificates: entries.map(importCertificate), dependencies: [] };
  }

  const label = `Application Gateway "${config.name}" (Let's Encrypt certificates)`;
  const keyVault = ctx.keyVault;
  if (!keyVault) {
    throw new Error(`${label}: the Key Vault (src/config/backend/azure/secret.ts) was not created`);
  }
  const zone = publicZones[config.dnsConfig?.subdomain ?? ""];
  if (!zone) {
    throw new Error(
      `${label}: the public zone of dnsConfig.subdomain (features.dns) is required`,
    );
  }
  const environment = envMap.get(azureCertRenewalConfig.environmentName);
  if (!environment) {
    throw new Error(
      `${label}: Container Apps environment "${azureCertRenewalConfig.environmentName}" ` +
        `(src/config/shared/azure/certrenewal.ts) is not built`,
    );
  }

  const gateway = createAzureIdentityWithRoles(scope, azureProvider, {
    name: resourceName(config.identityName, "azure", "identity", config.name),
    resourceGroupName: config.resourceGroupName,
    location: config.location,
    grants: [{ key: "kv-secrets-user", role: "Key Vault Secrets User", scope: keyVault.id }],
  });

  const issued = letsEncrypt.map((c) => {
    if (!c.domains?.length || !c.keyVaultCertificateName) {
      throw new Error(`${label}: certificate "${c.name}" needs domains and keyVaultCertificateName`);
    }
    const job = createAzureCertRenewalJob(scope, azureProvider, providers.null(), {
      certificateName: c.keyVaultCertificateName,
      jobName: resourceName(
        c.renewalJobName,
        "azure",
        "cert-renew",
        c.name,
        NAME_RULES.azureContainerApp,
      ),
      location: config.location,
      resourceGroupName: config.resourceGroupName,
      containerAppEnvironmentId: environment.id,
      image: azureCertRenewalConfig.image,
      cpu: azureCertRenewalConfig.cpu,
      memory: azureCertRenewalConfig.memory,
      cronExpression: azureCertRenewalConfig.cronExpression,
      replicaTimeoutSeconds: azureCertRenewalConfig.replicaTimeoutSeconds,
      scriptPath: path.join(process.cwd(), "scripts", "azure", "cert-renew.sh"),
      environment: {
        keyVaultUri: keyVault.vaultUri,
        domains: c.domains,
        acmeServer: azureCertRenewalConfig.acmeDirectories[c.acmeServer ?? "production"],
        renewBeforeDays: azureCertRenewalConfig.renewBeforeDays,
        legoVersion: azureCertRenewalConfig.lego.version,
        legoSha256: azureCertRenewalConfig.lego.linuxAmd64Sha256,
        zoneResourceGroupName: zone.resourceGroupName,
        zoneName: zone.name,
      },
      dnsZoneId: zone.id,
      keyVaultId: keyVault.id,
      deployWait: {
        scriptPath: path.join(process.cwd(), "scripts", "azure", "cert-job-wait.sh"),
        timeoutSeconds: azureCertRenewalConfig.deployWaitTimeoutSeconds,
      },
    });
    // The job reaches the Key Vault through its private endpoint
    addTerraformDependency(job.issued, ctx.keyVaultPrivateAccess ?? []);
    return job.issued;
  });
  // The NS records of the public zone are created by the base stack, which
  // the backend stack depends on (app.ts), so the issuance during the
  // deploy runs after the delegation: no explicit dependency is needed here.

  return {
    sslCertificates: entries.map((c) =>
      c.mode === "LETS_ENCRYPT"
        ? {
            name: c.name,
            // Without a version: the gateway picks up renewed versions
            keyVaultSecretId: `${keyVault.vaultUri}secrets/${c.keyVaultCertificateName}`,
          }
        : importCertificate(c),
    ),
    identityIds: [gateway.identity.id],
    dependencies: [...issued, ...gateway.roleAssignments],
  };
}
