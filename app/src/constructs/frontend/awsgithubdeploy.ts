import { DataAwsIamOpenidConnectProvider } from "@cdktn/provider-aws/lib/data-aws-iam-openid-connect-provider";
import { IamOpenidConnectProvider } from "@cdktn/provider-aws/lib/iam-openid-connect-provider";
import { IamRole } from "@cdktn/provider-aws/lib/iam-role";
import { IamRolePolicy } from "@cdktn/provider-aws/lib/iam-role-policy";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Construct } from "constructs";
import { AwsDeliveryTarget, GITHUB_OIDC_ISSUER } from "./deliverytypes";

export interface AwsGithubDeployParams {
  /** Construct ID part (idPart(key ?? name)) */
  id: string;
  /** "create": this stack creates the GitHub OIDC provider. "existing": it is looked up by its URL */
  oidcProvider: "create" | "existing";
  /** Name of the IAM role GitHub Actions assumes */
  roleName: string;
  /** Subject of the GitHub token, e.g. repo:owner/repo:environment:dev */
  subject: string;
  /** Bucket and CloudFront distribution the role may deploy to */
  target: AwsDeliveryTarget;
  tags?: Record<string, string>;
}

/**
 * IAM role for GitHub Actions (OpenID Connect): trusted for one subject, allowed to
 * sync the static site's bucket and to invalidate its CloudFront distribution.
 */
export function createAwsGithubDeployRole(
  scope: Construct,
  provider: AwsProvider,
  params: AwsGithubDeployParams,
): { role: IamRole; oidcProviderArn: string } {
  const prefix = `aws-gh-deploy-${params.id}`;

  let oidcProviderArn: string;
  if (params.oidcProvider === "create") {
    const oidc = new IamOpenidConnectProvider(scope, `${prefix}-oidc-provider`, {
      provider,
      url: GITHUB_OIDC_ISSUER,
      clientIdList: ["sts.amazonaws.com"],
      tags: params.tags,
    });
    oidcProviderArn = oidc.arn;
  } else {
    const oidc = new DataAwsIamOpenidConnectProvider(scope, `${prefix}-oidc-provider-data`, {
      provider,
      url: GITHUB_OIDC_ISSUER,
    });
    oidcProviderArn = oidc.arn;
  }

  const trustPolicy = {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Federated: oidcProviderArn },
        Action: "sts:AssumeRoleWithWebIdentity",
        Condition: {
          StringEquals: {
            "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
            "token.actions.githubusercontent.com:sub": params.subject,
          },
        },
      },
    ],
  };

  const role = new IamRole(scope, `${prefix}-role`, {
    provider,
    name: params.roleName,
    assumeRolePolicy: JSON.stringify(trustPolicy),
    tags: params.tags,
  });

  new IamRolePolicy(scope, `${prefix}-policy`, {
    provider,
    name: `${params.roleName}-deploy`,
    role: role.id,
    policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: ["s3:ListBucket"],
          Resource: [params.target.bucketArn],
        },
        {
          Effect: "Allow",
          Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
          Resource: [`${params.target.bucketArn}/*`],
        },
        {
          Effect: "Allow",
          Action: ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"],
          Resource: [params.target.distributionArn],
        },
      ],
    }),
  });

  return { role, oidcProviderArn };
}
