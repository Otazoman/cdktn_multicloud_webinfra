import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { DataAwsRoute53Zone } from "@cdktn/provider-aws/lib/data-aws-route53-zone";
import { SecretsmanagerSecret } from "@cdktn/provider-aws/lib/secretsmanager-secret";
import { Construct } from "constructs";
import { AwsIamResources } from "../../../../constructs/iam/awsiam";
import { AwsCloudWatchResources } from "../../../../constructs/observability/awscloudwatch";
import { AwsAlbResourcesWithDns, AwsResourcesOutput, AwsVpcResources } from "./types";

/** Values shared between the AWS feature modules. */
export interface AwsBuildContext {
  scope: Construct;
  awsProvider: AwsProvider;
  /** us-east-1 provider (Route 53 health check alarms), created on first use */
  awsUsEast1Provider: () => AwsProvider;
  output: AwsResourcesOutput;
  awsVpcResources: AwsVpcResources;
  cloudwatchResources: AwsCloudWatchResources;
  iamResources: AwsIamResources;
  publicZones: Record<string, DataAwsRoute53Zone>;
  getSecurityGroupId: (name: string) => string;
  getIamRoleArn: (roleName: string, contextLabel: string) => string;
  getLogGroup: (
    logGroupName: string,
    contextLabel: string,
  ) => AwsCloudWatchResources["createdLogGroups"][string];
  /** Secrets Manager secrets by key (src/config/backend/aws/secrets.ts), set by the dbs feature */
  dbSecrets?: Map<string, SecretsmanagerSecret>;
  /** ALBs by name (src/config/shared/aws/alb.ts), set by the containers feature */
  albsByName?: Record<string, AwsAlbResourcesWithDns>;
}
