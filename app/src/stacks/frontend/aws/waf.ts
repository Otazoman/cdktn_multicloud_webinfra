import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Construct } from "constructs";

import { wafSettings } from "../../../config/shared/waf";
import { createAwsFrontendWebAcl } from "../../../constructs/waf/awswafv2";
import { frontendWafOn } from "../../../shared/waf";
import { resourceName } from "../../../utils/naming";

/**
 * CloudFront web ACL of the AWS frontend (FEAT-11 §5), shared by the built
 * distributions. Returns its ARN, or undefined when the AWS switch of the
 * frontend WAF is off (src/config/shared/waf.ts). The provider is us-east-1
 * (CLOUDFRONT scope), passed in by the static sites.
 */
export function createAwsFrontendWaf(
  scope: Construct,
  usEast1: AwsProvider,
): string | undefined {
  if (!frontendWafOn("aws")) return undefined;
  const { acl } = createAwsFrontendWebAcl(scope, usEast1, {
    name: resourceName(undefined, "aws", "waf-acl-frontend"),
    rateLimit: wafSettings.frontend.rateLimits,
  });
  return acl.arn;
}
