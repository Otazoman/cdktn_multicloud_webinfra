import { Lazy, TerraformOutput, TerraformStack } from "cdktn";
import { Construct } from "constructs";
import { CloudId } from "../../../config/commonsettings";
import { isFeatureEnabled } from "../../../config/features";
import { API_LIVENESS_PATH } from "./apicontainer";
import { albConfigs } from "../../../config/shared/aws/albs";
import { apiContainerConfig } from "../../../config/shared/apicontainer";

// The API's health check URL behind each load balancer that is built, per
// stack: printed after the deploy (output api-health-urls; cdktn output)
const urlsByStack = new WeakMap<TerraformStack, Record<string, string>>();

/** A load balancer in front of the API (for the uptime checks) */
export interface ApiHealthTarget {
  lbName: string;
  https: boolean;
  /** FQDN when the cloud's public DNS (dns feature) is on, else the address */
  address: string;
  /** The load balancer answers 403 without the X-Origin-Verify header (FEAT-09 §2) */
  requiresHeader: boolean;
}
const targetsByStack = new WeakMap<TerraformStack, Partial<Record<CloudId, ApiHealthTarget[]>>>();

/** The load balancers recorded by addApiHealthUrl for `cloud` (built ones only) */
export function apiHealthTargets(scope: Construct, cloud: CloudId): ApiHealthTarget[] {
  return targetsByStack.get(TerraformStack.of(scope))?.[cloud] ?? [];
}

/**
 * The output's description: the origin check (FEAT-09 §2) is on when an AWS
 * ALB of the configuration requires the X-Origin-Verify header.
 */
function apiHealthUrlsDescription(): string {
  const description = "Health check URL of the API behind each load balancer";
  const originCheck =
    albConfigs.some((c) => c.build && c.verifyOrigin) &&
    apiContainerConfig.originVerify.token !== undefined;
  if (!originCheck) {
    return description;
  }
  return (
    `${description}. On AWS with the origin check, the URL answers 403 without the X-Origin-Verify ` +
    `header: curl -H "X-Origin-Verify: $ORIGIN_VERIFY_TOKEN" <url>`
  );
}

/**
 * Records the health check URL of a load balancer. `host` is the load
 * balancer's address (ALB DNS name, IP); its FQDN is used instead when the
 * cloud's public DNS (dns feature) is on. `requiresHeader`: the load balancer
 * answers 403 without the X-Origin-Verify header (no uptime check of it).
 */
export function addApiHealthUrl(
  scope: Construct,
  cloud: CloudId,
  lbName: string,
  https: boolean,
  host: string,
  fqdn?: string,
  requiresHeader = false,
): void {
  const stack = TerraformStack.of(scope);
  let urls = urlsByStack.get(stack);
  if (!urls) {
    urls = {};
    urlsByStack.set(stack, urls);
    new TerraformOutput(stack, "api-health-urls", {
      description: apiHealthUrlsDescription(),
      value: Lazy.anyValue({ produce: () => urlsByStack.get(stack) }),
    });
  }
  const address = isFeatureEnabled(cloud, "dns") && fqdn ? fqdn : host;
  urls[`${cloud}:${lbName}`] = `${https ? "https" : "http"}://${address}${API_LIVENESS_PATH}`;

  let targets = targetsByStack.get(stack);
  if (!targets) {
    targets = {};
    targetsByStack.set(stack, targets);
  }
  (targets[cloud] ??= []).push({ lbName, https, address, requiresHeader });
}
