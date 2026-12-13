import { LocalBackend, TerraformStack } from "cdktn";
import { Construct } from "constructs";
import * as path from "path";
import { currentEnv } from "../../config/environment";
import { createAwsStaticSites } from "./aws/staticsites";
import { createAzureStaticSites } from "./azure/staticsites";
import { createGoogleStaticSites } from "./google/staticsites";
import { createFrontendDelivery, emptyDeliveryTargets } from "./delivery";
import { createProviders } from "../../providers/providers";
import {
  createFrontendAwsCertAlarms,
  createFrontendCertJobAlert,
  createFrontendGoogleSslMonitoring,
  createFrontendLogWorkspace,
} from "./monitoring";
import {
  createFrontendPublicRecords,
  createFrontendPublicZones,
  frontendCloudEndpoints,
  frontendPublicNameSpecs,
  publicNamesByCloud,
} from "./publicname";

/**
 * FrontendStack
 *
 * Frontend sites (src/config/frontend/): the static sites of each cloud. Deployed
 * after BaseStack (the public zones are looked up by name); it does not
 * depend on BackendStack (app.ts).
 */
export class FrontendStack extends TerraformStack {
  constructor(scope: Construct, id: string) {
    super(scope, id);

    // ── State per environment: state/<DEPLOY_ENV>/frontend.tfstate
    // (local, not in Git)
    new LocalBackend(this, {
      path: path.join(process.cwd(), "state", currentEnv(), "frontend.tfstate"),
    });

    // ── Providers (declared only in src/providers/providers.ts) ────────────────
    const providers = createProviders(this);

    // ── Public names (FEAT-05 PR5): the zone first, the certificates validate in it
    const publicZones = createFrontendPublicZones(this, providers, frontendPublicNameSpecs());
    const publicNames = publicNamesByCloud(publicZones);

    // ── Static sites per cloud ──────────────────────────────────────────────
    // The renewal job's logs go to the frontend workspace (created before the job's environment)
    const azureLogs = createFrontendLogWorkspace(this, providers);
    // Each cloud records its sites' buckets / storage accounts for the delivery
    const deliveryTargets = emptyDeliveryTargets();
    const aws = createAwsStaticSites(this, providers, publicNames.aws, deliveryTargets);
    const google = createGoogleStaticSites(this, providers, publicNames.google, deliveryTargets);
    const azure = createAzureStaticSites(
      this,
      providers,
      publicNames.azure,
      azureLogs?.logAnalyticsWorkspace?.id,
      deliveryTargets,
    );

    // ── Delivery from GitHub Actions (src/config/frontend/delivery.ts; off by default)
    createFrontendDelivery(this, providers, deliveryTargets);

    // ── Weighted records of the public names (after the clouds' endpoints)
    const endpoints = frontendCloudEndpoints({ aws, google, azure });
    publicZones.forEach((zone) => createFrontendPublicRecords(this, providers, zone, endpoints));

    // ── Certificate expiry and renewal monitoring (src/config/frontend/notification.ts)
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
