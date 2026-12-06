/**
 * Google Cloud module (registered in src/stacks/backend/clouds/registry.ts).
 *
 * Resource creation order:
 *
 *   1. VPC / Subnets / Firewall / NAT                            index.ts
 *   2. Public DNS Zone          (features.dns)                   dns.ts
 *   3. Filestore                (features.storage)               storage.ts
 *   4. Cloud SQL                (features.dbs)                   database.ts
 *   4.5. Secret Manager         (features.dbs)                   secrets.ts
 *   5. GCE                      (features.vms)                   compute.ts
 *   6. Cloud Run + Load Balancer, 7. DNS A-records
 *                               (features.containers [+ dns])    container.ts
 *   8. Artifact Registry + Cloud Build (features.cicd)           cicd.ts
 *   9. Log Buckets / Sinks / _Default exclusions
 *                               (VPN, features.containers)       logging.ts
 *  10. Notification Channels / Alert Policies
 *                               (features.alerting)              monitoring.ts
 *  11. Log archive to Cloud Storage (features.logArchive)        logarchive.ts
 *
 * Subnet Construct references are passed directly so Terraform destroys
 * dependent resources before the subnets (fix for the subnet zombie-deletion
 * issue). Values shared between the modules are passed as
 * GoogleBuildContext (context.ts).
 */

import { ComputeSubnetwork } from "@cdktn/provider-google/lib/compute-subnetwork";
import { DataGoogleDnsManagedZone } from "@cdktn/provider-google/lib/data-google-dns-managed-zone";
import { Providers } from "../../../../providers/providers";
import { resourceName } from "../../../../utils/naming";
import { Construct } from "constructs";

import { isCloudEnabled } from "../../../../config/features";
import { googleVpcResourcesparams } from "../../../../config/backend/google/vpc/vpc";
import { createGoogleVpcResources } from "../../../../constructs/vpcnetwork/googlevpc";
import { GoogleResourcesOutput, GoogleVpcResources } from "./types";
import { GoogleBuildContext } from "./context";
import { lookupGooglePublicZones } from "./dns";
import { createGoogleStorage } from "./storage";
import { createGoogleDatabases } from "./database";
import { createGoogleSecretResources } from "./secrets";
import { createGoogleVms } from "./compute";
import { createGoogleContainers } from "./container";
import { createGoogleCicd } from "./cicd";
import { createGoogleLogging } from "./logging";
import { createGoogleMonitoring } from "./monitoring";
import { createGoogleLogArchiveResources } from "./logarchive";

export const createGoogleResources = (
  scope: Construct,
  providers: Providers,
): GoogleResourcesOutput => {
  const googleProvider = providers.google;
  const output: GoogleResourcesOutput = {};

  // ──────────────────────────────────────────────
  // 1. VPC
  // ──────────────────────────────────────────────
  if (!isCloudEnabled("google")) {
    return output;
  }

  const vpcRaw = createGoogleVpcResources(
    scope,
    googleProvider,
    googleVpcResourcesparams,
  );

  // Build a name-keyed map of subnets so downstream resources can look them up
  // by logical name without resorting to fragile string-token comparisons.
  const subnetsByName: Record<string, ComputeSubnetwork> = {};
  googleVpcResourcesparams.subnets.forEach((cfg, idx) => {
    // Register by the actual subnet name (resourceName in subnets.ts)
    const fullName = resourceName(
      cfg.resourceName,
      "google",
      "subnet",
      cfg.name,
    );
    subnetsByName[fullName] = vpcRaw.subnets[idx];
    // Also register by short name for convenience
    subnetsByName[cfg.name] = vpcRaw.subnets[idx];
  });

  const googleVpcResources: GoogleVpcResources = {
    vpc: vpcRaw.vpc,
    subnets: vpcRaw.subnets,
    subnetsByName,
    proxySubnets: vpcRaw.proxySubnets ?? [],
    ingressrules: vpcRaw.ingressrules,
    egressrules: vpcRaw.egressrules,
    vpcLabels: googleVpcResourcesparams.vpcLabels,
  };

  output.vpc = googleVpcResources;


  // Populated by lookupGooglePublicZones (zones of the base stack), used by createGoogleContainers
  const publicZones: Record<string, DataGoogleDnsManagedZone> = {};

  const ctx: GoogleBuildContext = {
    scope,
    providers,
    googleProvider,
    output,
    subnetsByName,
    googleVpcResources,
    publicZones,
    // Private Service Access dependencies, set by the first of
    // storage / dbs / cicd that creates the PSA connection
    psaDependencies: undefined,
    cloudRunServices: {},
    journalPruneJobs: {},
    replicationCheckJobs: {},
  };

  lookupGooglePublicZones(ctx);
  createGoogleStorage(ctx);
  createGoogleDatabases(ctx);
  createGoogleSecretResources(ctx);
  createGoogleVms(ctx);
  createGoogleContainers(ctx);
  createGoogleCicd(ctx);
  createGoogleLogging(ctx);
  createGoogleMonitoring(ctx);
  createGoogleLogArchiveResources(ctx);

  return output;
};
