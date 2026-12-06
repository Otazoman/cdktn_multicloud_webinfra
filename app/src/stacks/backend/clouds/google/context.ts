import { CloudRunV2Job } from "@cdktn/provider-google/lib/cloud-run-v2-job";
import { SecretManagerSecret } from "@cdktn/provider-google/lib/secret-manager-secret";
import { CloudRunV2Service } from "@cdktn/provider-google/lib/cloud-run-v2-service";
import { ComputeSubnetwork } from "@cdktn/provider-google/lib/compute-subnetwork";
import { ITerraformDependable } from "cdktn";
import { DataGoogleDnsManagedZone } from "@cdktn/provider-google/lib/data-google-dns-managed-zone";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { Construct } from "constructs";
import { Providers } from "../../../../providers/providers";
import { GoogleResourcesOutput, GoogleVpcResources } from "./types";

/** Values shared between the Google Cloud feature modules. */
export interface GoogleBuildContext {
  scope: Construct;
  providers: Providers;
  googleProvider: GoogleProvider;
  output: GoogleResourcesOutput;
  subnetsByName: Record<string, ComputeSubnetwork>;
  googleVpcResources: GoogleVpcResources;
  publicZones: Record<string, DataGoogleDnsManagedZone>;
  psaDependencies: ITerraformDependable[] | undefined;
  /** Cloud Run services by name, set by the containers feature */
  cloudRunServices: Record<string, CloudRunV2Service>;
  /** Secret Manager secrets by key (src/config/backend/google/secrets.ts), set by the dbs feature */
  dbSecrets?: Map<string, SecretManagerSecret>;
  /** Journal pruning jobs by the Cloud Run service whose image they run, set by the containers feature */
  journalPruneJobs: Record<string, CloudRunV2Job>;
  /** Replication check jobs by the Cloud Run service whose image they run, set by the containers feature */
  replicationCheckJobs: Record<string, CloudRunV2Job>;
}
