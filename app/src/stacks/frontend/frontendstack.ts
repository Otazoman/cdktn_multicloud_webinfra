import { LocalBackend, TerraformStack } from "cdktn";
import { Construct } from "constructs";
import * as path from "path";
import { currentEnv } from "../../config/environment";
import { createAwsStaticSites } from "./aws/staticsites";
import { createAzureStaticSites } from "./azure/staticsites";
import { createGoogleStaticSites } from "./google/staticsites";
import { createFrontendCicd, emptyDeliveryTargets } from "./cicd";
import { createProviders } from "../../providers/providers";
import { validateApiAllowedOrigin } from "./apiroute";
import { assertApiWafSettings, assertFrontendWafSettings } from "../../shared/waf";
import {
  createFrontendApiHealthAlarms,
  createFrontendAwsCertAlarms,
  createFrontendCertJobAlert,
  createFrontendGoogleSslMonitoring,
  createFrontendLogWorkspace,
  FrontendApiHealthCheck,
  warnAwsApiWithoutPublicName,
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

    // ── API origin (ALLOWED_ORIGIN) against the built sites' public names, before any resource
    validateApiAllowedOrigin();
    assertApiWafSettings();
    assertFrontendWafSettings();

    // ── Providers (declared only in src/providers/providers.ts) ────────────────
    const providers = createProviders(this);

    // ── Public names (FEAT-05 PR5): the zone first, the certificates validate in it
    const publicZones = createFrontendPublicZones(this, providers, frontendPublicNameSpecs());
    const publicNames = publicNamesByCloud(publicZones);

    // ── Static sites per cloud ──────────────────────────────────────────────
    // The renewal job's logs go to the frontend workspace (created before the job's environment)
    const azureLogs = createFrontendLogWorkspace(this, providers);
    // Each cloud records its sites' buckets / storage accounts for the CI/CD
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

    // ── CI/CD of the site per cloud (src/config/frontend/cicd.ts; off by default)
    createFrontendCicd(this, providers, deliveryTargets);

    // ── Weighted records of the public names (after the clouds' endpoints)
    const endpoints = frontendCloudEndpoints({ aws, google, azure });
    const apiHealthChecks: FrontendApiHealthCheck[] = [];
    publicZones.forEach((zone) => {
      const healthChecks = createFrontendPublicRecords(this, providers, zone, endpoints);
      if (healthChecks.aws && zone.spec.site.api?.enabled) {
        apiHealthChecks.push({ site: zone.spec.site.name, healthCheck: healthChecks.aws });
      }
    });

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
    createFrontendApiHealthAlarms(this, providers, apiHealthChecks);
    warnAwsApiWithoutPublicName();
  }
}
