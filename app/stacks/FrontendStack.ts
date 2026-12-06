import { LocalBackend, TerraformStack } from "cdktn";
import { Construct } from "constructs";
import * as path from "path";
import { currentEnv } from "../config/environment";
import { createAwsStaticSites } from "../frontends/aws/staticsites";
import { createAzureStaticSites } from "../frontends/azure/staticsites";
import { createGoogleStaticSites } from "../frontends/google/staticsites";
import { createProviders } from "../providers/providers";
import {
  createFrontendAwsCertAlarms,
  createFrontendCertJobAlert,
  createFrontendGoogleSslMonitoring,
  createFrontendLogWorkspace,
} from "../resources/frontendMonitoring";
import {
  createFrontendPublicRecords,
  createFrontendPublicZones,
  frontendCloudEndpoints,
  frontendPublicNameSpecs,
  publicNamesByCloud,
} from "../resources/frontendPublicName";

/**
 * FrontendStack
 *
 * Frontend sites (config/frontend/): the static sites of each cloud. Deployed
 * after BaseStack (the public zones are looked up by name); it does not
 * depend on MultiCloudBackendStack (app.ts).
 */
export class FrontendStack extends TerraformStack {
  constructor(scope: Construct, id: string) {
    super(scope, id);

    // ── State per environment: state/<DEPLOY_ENV>/frontend.tfstate
    // (local, not in Git)
    new LocalBackend(this, {
      path: path.join(process.cwd(), "state", currentEnv(), "frontend.tfstate"),
    });

    // ── Providers (declared only in providers/providers.ts) ────────────────
    const providers = createProviders(this);

    // ── Public names (FEAT-05 PR5): the zone first, the certificates validate in it
    const publicZones = createFrontendPublicZones(this, providers, frontendPublicNameSpecs());
    const publicNames = publicNamesByCloud(publicZones);

    // ── Static sites per cloud ──────────────────────────────────────────────
    // The renewal job's logs go to the frontend workspace (created before the job's environment)
    const azureLogs = createFrontendLogWorkspace(this, providers);
    const aws = createAwsStaticSites(this, providers, publicNames.aws);
    const google = createGoogleStaticSites(this, providers, publicNames.google);
    const azure = createAzureStaticSites(
      this,
      providers,
      publicNames.azure,
      azureLogs?.logAnalyticsWorkspace?.id,
    );

    // ── Weighted records of the public names (after the clouds' endpoints)
    const endpoints = frontendCloudEndpoints({ aws, google, azure });
    publicZones.forEach((zone) => createFrontendPublicRecords(this, providers, zone, endpoints));

    // ── Certificate expiry and renewal monitoring (config/frontend/notifications.ts)
    createFrontendAwsCertAlarms(
      this,
      providers,
      aws.flatMap((e) => (e.certificateArn ? [{ key: e.site, arn: e.certificateArn }] : [])),
    );
    createFrontendGoogleSslMonitoring(
      this,
      providers,
      google.filter((e) => e.certificate).map((e) => ({ key: e.site, hostName: e.hostName })),
    );
    createFrontendCertJobAlert(this, providers, azureLogs);
  }
}
