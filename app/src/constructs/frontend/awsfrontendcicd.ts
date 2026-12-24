import { CloudwatchLogGroup } from "@cdktn/provider-aws/lib/cloudwatch-log-group";
import { CodebuildProject } from "@cdktn/provider-aws/lib/codebuild-project";
import { CodebuildWebhook } from "@cdktn/provider-aws/lib/codebuild-webhook";
import { IamRole } from "@cdktn/provider-aws/lib/iam-role";
import { IamRolePolicy } from "@cdktn/provider-aws/lib/iam-role-policy";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Construct } from "constructs";
import { addTerraformDependency } from "../../utils/terraformdependency";
import { AwsDeliveryTarget } from "./deliverytypes";

/** CodeBuild project that builds the frontend site and uploads it to the site's bucket */
export interface AwsFrontendCicdParams {
  /** Construct ID part (idPart(name)) */
  id: string;
  /** Name of the IAM role of the project */
  roleName: string;
  /** CodeBuild project name (also the log group name suffix) */
  projectName: string;
  /** Log group of the build logs */
  logGroupName: string;
  logRetentionInDays: number;
  /** ARN of the CodeConnections connection to GitHub (looked up by the stack) */
  connectionArn: string;
  /** Repository clone URL */
  repositoryUrl: string;
  /** HEAD_REF pattern of the webhook (e.g. "^refs/heads/(dev)$") */
  triggerHeadRefPattern: string;
  computeType: string;
  image: string;
  buildspec: string;
  /** Bucket and CloudFront distribution the project may upload to */
  target: AwsDeliveryTarget;
}

/**
 * CodeBuild project of the frontend site: a dedicated service role (log group,
 * the connection, the site's bucket and distribution only), a dedicated log
 * group, no VPC, and a webhook for pushes to the configured branches.
 */
export function createAwsFrontendCicd(
  scope: Construct,
  provider: AwsProvider,
  params: AwsFrontendCicdParams,
): { codebuild: CodebuildProject; webhook: CodebuildWebhook; role: IamRole; policy: IamRolePolicy } {
  const prefix = `aws-fe-cicd-${params.id}`;

  const logGroup = new CloudwatchLogGroup(scope, `${prefix}-log-group`, {
    provider,
    name: params.logGroupName,
    retentionInDays: params.logRetentionInDays,
  });

  const role = new IamRole(scope, `${prefix}-role`, {
    provider,
    name: params.roleName,
    assumeRolePolicy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: { Service: "codebuild.amazonaws.com" },
          Action: "sts:AssumeRole",
        },
      ],
    }),
  });

  const policy = new IamRolePolicy(scope, `${prefix}-policy`, {
    provider,
    name: `${params.roleName}-cicd`,
    role: role.name,
    policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: ["logs:CreateLogStream", "logs:PutLogEvents"],
          Resource: [logGroup.arn, `${logGroup.arn}:*`],
        },
        {
          Effect: "Allow",
          Action: [
            "codeconnections:GetConnection",
            "codeconnections:GetConnectionToken",
            "codeconnections:UseConnection",
          ],
          Resource: [params.connectionArn],
        },
        {
          Effect: "Allow",
          Action: ["s3:ListBucket", "s3:GetBucketLocation"],
          Resource: [params.target.bucketArn],
        },
        {
          Effect: "Allow",
          Action: ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
          Resource: [`${params.target.bucketArn}/*`],
        },
        {
          Effect: "Allow",
          Action: ["cloudfront:CreateInvalidation"],
          Resource: [params.target.distributionArn],
        },
      ],
    }),
  });

  const codebuild = new CodebuildProject(scope, `${prefix}-project`, {
    provider,
    name: params.projectName,
    serviceRole: role.arn,
    artifacts: {
      type: "NO_ARTIFACTS",
    },
    environment: {
      computeType: params.computeType,
      image: params.image,
      type: "LINUX_CONTAINER",
      privilegedMode: false,
      environmentVariable: [
        { name: "S3_BUCKET", value: params.target.bucketName, type: "PLAINTEXT" },
        { name: "CLOUDFRONT_DISTRIBUTION_ID", value: params.target.distributionId, type: "PLAINTEXT" },
      ],
    },
    source: {
      type: "GITHUB",
      location: params.repositoryUrl,
      buildspec: params.buildspec,
      auth: { type: "CODECONNECTIONS", resource: params.connectionArn },
    },
    logsConfig: {
      cloudwatchLogs: {
        status: "ENABLED",
        groupName: params.logGroupName,
      },
    },
  });
  addTerraformDependency(codebuild, policy, logGroup);

  // The source must be readable through the connection first
  const webhook = new CodebuildWebhook(scope, `${prefix}-webhook`, {
    provider,
    projectName: codebuild.name,
    buildType: "BUILD",
    filterGroup: [
      {
        filter: [
          { type: "EVENT", pattern: "PUSH" },
          { type: "HEAD_REF", pattern: params.triggerHeadRefPattern },
        ],
      },
    ],
    dependsOn: [policy],
  });

  return { codebuild, webhook, role, policy };
}
