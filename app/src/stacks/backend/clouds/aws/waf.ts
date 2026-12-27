import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Construct } from "constructs";

import { apiContainerConfig } from "../../../../config/shared/apicontainer";
import { wafSettings } from "../../../../config/shared/waf";
import {
  createAwsApiWebAcl,
  createAwsApiWebAclAssociation,
} from "../../../../constructs/waf/awswafv2";
import {
  apiRateLimitOn,
  apiWafOn,
  CLIENT_IP_HEADER,
  LOGIN_PATH_SUFFIX,
} from "../../../../shared/waf";
import { idPart, resourceName } from "../../../../utils/naming";

/**
 * WAF of the API on AWS (FEAT-11 §4): one regional web ACL, associated with
 * each API ALB that checks the origin header (verifyOrigin). Does nothing
 * unless the AWS switch of the API WAF is on (src/config/shared/waf.ts).
 */
export function createAwsApiWaf(
  scope: Construct,
  provider: AwsProvider,
  albs: { name: string; arn: string }[],
): void {
  if (!apiWafOn("aws")) return;
  const token = apiContainerConfig.originVerify.token;
  if (token === undefined) {
    // assertApiWafSettings stops the synthesis before this point
    throw new Error("AWS API WAF: ORIGIN_VERIFY_TOKEN is not set (src/config/shared/waf.ts).");
  }
  if (albs.length === 0) {
    console.warn(
      "⚠️  Warning: the AWS API WAF is on but no ALB checks the X-Origin-Verify header " +
        "(verifyOrigin in src/config/shared/aws/albs.ts): no web ACL is associated.",
    );
    return;
  }

  const rateLimitOn = apiRateLimitOn("aws");
  const { acl } = createAwsApiWebAcl(scope, provider, {
    name: resourceName(undefined, "aws", "waf-acl-api"),
    managedRules: wafSettings.api.managedRules,
    rateLimit: rateLimitOn ? wafSettings.api.rateLimits : undefined,
    originHeader: { name: apiContainerConfig.originVerify.header, value: token },
    loginPath: LOGIN_PATH_SUFFIX,
    clientIpHeader: CLIENT_IP_HEADER,
  });
  for (const alb of albs) {
    createAwsApiWebAclAssociation(
      scope,
      provider,
      `waf-assoc-${idPart(alb.name)}`,
      acl.arn,
      alb.arn,
    );
  }
}
