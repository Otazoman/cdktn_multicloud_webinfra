import { IamRole } from "@cdktn/provider-aws/lib/iam-role";
import { IamRolePolicy } from "@cdktn/provider-aws/lib/iam-role-policy";
import { SchedulerSchedule } from "@cdktn/provider-aws/lib/scheduler-schedule";
import { Route53Record } from "@cdktn/provider-aws/lib/route53-record";
import * as fs from "fs";

import { albConfigs } from "../../../../config/shared/aws/albs";
import { awsEcsClusterSettings, awsEcsConfigs } from "../../../../config/backend/aws/ecs";
import { apiContainerConfig } from "../../../../config/shared/apicontainer";
import { awsCicdConfigs } from "../../../../config/backend/aws/cicd";
import { replicationMonitoringConfig } from "../../../../config/backend/replicationmonitoring";
import { buildStage } from "../../../../loaders/buildstage";
import {
  allowedOriginEnvironment,
  API_READINESS_PATH,
  apiContainerSettings,
  apiLocalDbHost,
  apiSecretValues,
  JOURNAL_PRUNE_COMMAND,
  journalPruneEnvironment,
  REPLICATION_CHECK_COMMAND,
  replicationCheckEnvironment,
} from "../apicontainer";
import { isFeatureEnabled } from "../../../../config/features";
import { createAwsCertificate } from "../../../../constructs/certificates/awsacm";
import {
  AutoScalingConfig,
  createAwsEcsFargateResources,
} from "../../../../constructs/container/awsecs";
import { createAwsAlbResources } from "../../../../constructs/loadbalancer/awsalb";
import { createAwsApiWaf } from "./waf";
import { AwsAlbResourcesWithDns } from "./types";
import { LoadBalancerDnsInfo } from "../common";

import { addTerraformDependency } from "../../../../utils/terraformdependency";
import { addApiHealthUrl } from "../healthurls";
import { assertUniqueLoadBalancerHostNames } from "../../../../shared/hostnames";
import { AwsBuildContext } from "./context";
import { idPart, resourceName } from "../../../../utils/naming";

/** 6-7. ACM certificates, ALB, ECS and DNS A-records (feature: containers) */
export function createAwsContainers(ctx: AwsBuildContext): void {
  const { scope, awsProvider, output, awsVpcResources, iamResources, publicZones, getSecurityGroupId, getIamRoleArn, getLogGroup } = ctx;

  // ──────────────────────────────────────────────
  // 6. ACM Certificate + ALB + ECS
  // ──────────────────────────────────────────────
  if (isFeatureEnabled("aws", "containers") && albConfigs) {
    assertUniqueLoadBalancerHostNames(
      "aws",
      "src/config/shared/aws/albs.ts",
      albConfigs.filter((config) => config.build),
    );
    // The ALBs that check the origin header: the WAF of the API is associated with them (FEAT-11)
    const wafAlbs: { name: string; arn: string }[] = [];
    const awsAlbs: AwsAlbResourcesWithDns[] = albConfigs
      .filter((config) => config.build)
      .map(({ verifyOrigin, ...config }) => {
        let certificateArn: string | undefined;
        // FEAT-09 §2: the header every request must carry (src/config/shared/aws/albs.ts verifyOrigin).
        // verifyOrigin itself is not passed to the construct.
        const originToken = apiContainerConfig.originVerify.token;
        const requiredHeader =
          verifyOrigin && originToken !== undefined
            ? { name: apiContainerConfig.originVerify.header, value: originToken }
            : undefined;

        if (
          config.certificateConfig &&
          config.certificateConfig.enabled &&
          config.certificateConfig.domains?.length > 0
        ) {
          const certConfig = config.certificateConfig;

          if (certConfig.mode === "IMPORT") {
            const certPath = certConfig.certificatePath;
            const keyPath = certConfig.privateKeyPath;

            if (!certPath || !keyPath) {
              console.warn(
                `⚠️  Warning: Certificate paths not specified for ${config.name}.`,
              );
            } else if (!fs.existsSync(certPath) || !fs.existsSync(keyPath)) {
              console.warn(
                `⚠️  Warning: Certificate files not found for ${config.name}.`,
              );
            } else {
              const certResult = createAwsCertificate(scope, awsProvider, {
                name: `${config.name}-cert`,
                key: `${config.key ?? config.name}-cert`,
                mode: "IMPORT",
                certificatePath: certPath,
                privateKeyPath: keyPath,
                certificateChainPath: certConfig.certificateChainPath,
              });
              certificateArn = certResult.certificateArn;
            }
          } else if (certConfig.mode === "AWS_MANAGED") {
            const targetZone = publicZones[certConfig.validationZone ?? ""];

            if (!targetZone) {
              console.warn(
                `⚠️  Warning: DNS zone "${
                  certConfig.validationZone
                }" not found for ${config.name}.`,
              );
            } else {
              const certResult = createAwsCertificate(scope, awsProvider, {
                name: `${config.name}-cert`,
                key: `${config.key ?? config.name}-cert`,
                mode: "AWS_MANAGED",
                domainName: certConfig.domains[0],
                zoneName: targetZone.name,
                subjectAlternativeNames: certConfig.domains.slice(1),
              });
              certificateArn = certResult.certificateArn;
            }
          }
        }

        // An HTTPS listener without a certificate is rejected by AWS at
        // deploy time; warn at synth time instead.
        if (!certificateArn) {
          const httpsListeners = [config.listenerConfig, ...(config.additionalListeners ?? [])]
            .filter((l) => l.protocol === "HTTPS" && !l.certificateArn)
            .map((l) => l.name ?? `port ${l.port}`);
          if (httpsListeners.length > 0) {
            console.warn(
              `⚠️  Warning: ALB "${config.name}" has HTTPS listeners (${httpsListeners.join(", ")}) ` +
                `but no certificate (certificateConfig in src/config/shared/aws/albs.ts; AWS_MANAGED needs ` +
                `features.dns). The deploy will fail: AWS requires a certificate for HTTPS listeners.`,
            );
          }
        }

        const albResources = createAwsAlbResources(
          scope,
          awsProvider,
          {
            ...config,
            // The API target groups check /readyz from build stage 3 (src/config/shared/aws/albs.ts)
            targetGroups: config.targetGroups.map((tg) => ({
              ...tg,
              healthCheckPath: apiContainerConfig.readinessProbe(buildStage())
                ? API_READINESS_PATH
                : tg.healthCheckPath,
            })),
            listenerConfig: {
              ...config.listenerConfig,
              certificateArn,
            },
            requiredHeader,
            securityGroupIds: config.securityGroupNames.map((name) =>
              getSecurityGroupId(name),
            ),
            subnetIds: config.subnetNames.map((name) => {
              const subnet = awsVpcResources.subnetsByName[name];
              if (!subnet)
                throw new Error(`Subnet ${name} not found for AWS ALB`);
              return subnet.id;
            }),
          },
          awsVpcResources.vpc.id,
        );

        addTerraformDependency(albResources.alb, awsVpcResources);
        Object.values(albResources.targetGroups).forEach((tg) =>
          addTerraformDependency(tg, awsVpcResources),
        );
        if (verifyOrigin) {
          wafAlbs.push({ name: config.name, arn: albResources.alb.arn });
        }

        const dnsInfo: LoadBalancerDnsInfo = {
          subdomain: config.dnsConfig?.subdomain || "",
          fqdn: config.dnsConfig?.fqdn,
          dnsName: albResources.alb.dnsName,
        };

        return { ...albResources, dnsInfo, certificateArn };
      });

    // WAF of the API (FEAT-11 §4): associated with the ALBs that check the origin header
    createAwsApiWaf(scope, awsProvider, wafAlbs);

    // ECS (ALB ARNs now available)
    if (awsEcsConfigs) {
      // ECS services deployed by CI/CD run the API
      const apiServiceNames = new Set(
        awsCicdConfigs
          .filter((c) => c.build && c.deployTarget)
          .map((c) => c.deployTarget.ecsServiceName),
      );
      awsEcsConfigs
        .filter((c) => c.build)
        .forEach((config) => {
          let targetGroupArn: string | undefined;
          let targetGroupArnGreen: string | undefined;
          let listenerArn: string | undefined;
          let testListenerArn: string | undefined;
          let productionListenerRuleArn: string | undefined;
          let testListenerRuleArn: string | undefined;

          for (const albRes of awsAlbs) {
            if (
              config.targetGroupName &&
              albRes.targetGroups[config.targetGroupName]
            ) {
              targetGroupArn = albRes.targetGroups[config.targetGroupName].arn;
            }
            if (
              config.targetGroupNameGreen &&
              albRes.targetGroups[config.targetGroupNameGreen]
            ) {
              targetGroupArnGreen =
                albRes.targetGroups[config.targetGroupNameGreen].arn;
            }

            const listenerName = config.listenerName as
              | string
              | undefined;
            const testListenerName = config.testListenerName as
              | string
              | undefined;

            if (listenerName && albRes.listeners?.[listenerName]) {
              listenerArn = albRes.listeners[listenerName].arn;
            } else if (albRes.listener) {
              listenerArn = albRes.listener.arn;
            }

            if (testListenerName && albRes.listeners?.[testListenerName]) {
              testListenerArn = albRes.listeners[testListenerName].arn;
            }

            if (listenerName && albRes.namedListenerRules?.[listenerName]) {
              productionListenerRuleArn =
                albRes.namedListenerRules[listenerName].arn;
            }

            if (
              testListenerName &&
              albRes.namedListenerRules?.[testListenerName]
            ) {
              testListenerRuleArn =
                albRes.namedListenerRules[testListenerName].arn;
            }
          }

          const isBlueGreen = config.deploymentStrategy === "BLUE_GREEN";

          // Resolve IAM roles and CloudWatch Log Group directly from the
          // names configured in ecs.ts, instead of hardcoded role names.
          const executionRoleArn = getIamRoleArn(
            config.executionRoleName,
            `ECS service "${config.name}" (executionRoleName)`,
          );
          const taskRoleArn = getIamRoleArn(
            config.taskRoleName,
            `ECS service "${config.name}" (taskRoleName)`,
          );
          const infraRoleArn = isBlueGreen
            ? getIamRoleArn(
                // Missing name: getIamRoleArn throws "not found"
                config.infraRoleName ?? "",
                `ECS service "${config.name}" (infraRoleName)`,
              )
            : undefined;

          // ALBRequestCountPerTarget needs "<ALB ARN suffix>/<TG ARN suffix>".
          // Blue/green switches traffic between two target groups, so the
          // metric of one group drops to zero after each deployment.
          const autoScaling: AutoScalingConfig | undefined = config.autoScaling;
          let requestCountResourceLabel: string | undefined;
          if (autoScaling?.enabled && autoScaling.requestCountPerTarget) {
            if (isBlueGreen) {
              throw new Error(
                `ECS service "${config.name}": autoScaling.requestCountPerTarget is only ` +
                  `supported with the ROLLING deployment strategy.`,
              );
            }
            const albRes = awsAlbs.find(
              (res) => config.targetGroupName && res.targetGroups[config.targetGroupName],
            );
            if (!albRes || !config.targetGroupName) {
              throw new Error(
                `ECS service "${config.name}": autoScaling.requestCountPerTarget needs the ` +
                  `target group "${config.targetGroupName}" of an ALB in src/config/shared/aws/albs.ts.`,
              );
            }
            requestCountResourceLabel = `${albRes.alb.arnSuffix}/${albRes.targetGroups[config.targetGroupName].arnSuffix}`;
          }

          // The API (src/config/shared/apicontainer.ts): the ECS service CI/CD deploys
          // to, when AWS has a database. The password comes from Secrets
          // Manager, read by the execution role when a task starts.
          const api = apiServiceNames.has(config.name)
            ? apiContainerSettings(scope, "aws", () =>
                apiLocalDbHost("aws", [
                  ...(output.dbResources?.auroraClusters ?? []).map((c) => ({
                    name: c.clusterIdentifier,
                    host: c.endpoint,
                  })),
                  ...(output.dbResources?.rdsInstances ?? []).map((r) => ({
                    name: r.identifier,
                    host: r.address,
                  })),
                ]),
              )
            : undefined;
          let apiSecretPolicy: IamRolePolicy | undefined;
          let apiSecrets: { name: string; valueFrom: string }[] | undefined;
          if (api) {
            const secret = ctx.dbSecrets?.get(apiContainerConfig.passwordSecretKey);
            if (!secret) {
              throw new Error(
                `ECS service "${config.name}" (API): secret "${apiContainerConfig.passwordSecretKey}" ` +
                  `not found in src/config/backend/aws/secret.ts`,
              );
            }
            apiSecrets = api.passwordVariables.map((name) => ({
              name,
              valueFrom: secret.arn,
            }));
            // API-23 / FEAT-09 §11: the values set in the environment (ORIGIN_VERIFY_TOKEN, SESSION_SECRET)
            const valueSecretArns: string[] = [];
            for (const value of apiSecretValues()) {
              const valueSecret = ctx.dbSecrets?.get(value.key);
              if (valueSecret) {
                apiSecrets.push({ name: value.variable, valueFrom: valueSecret.arn });
                valueSecretArns.push(valueSecret.arn);
              }
            }
            apiSecretPolicy = new IamRolePolicy(
              scope,
              `ecs-api-secret-policy-${idPart(config.name)}`,
              {
                provider: awsProvider,
                name: `${config.name}-read-db-api-password`,
                role: iamResources.createdRoles[config.executionRoleName].name,
                policy: JSON.stringify({
                  Version: "2012-10-17",
                  Statement: [
                    {
                      Effect: "Allow",
                      Action: ["secretsmanager:GetSecretValue"],
                      Resource: [secret.arn, ...valueSecretArns],
                    },
                  ],
                }),
              },
            );
          }

          const logGroupName = config.cloudwatchLogGroupName as string;
          const logGroup = getLogGroup(
            logGroupName,
            `ECS service "${config.name}" (cloudwatchLogGroupName)`,
          );

          const ecs = createAwsEcsFargateResources(scope, awsProvider, {
            ...config,
            securityGroupIds: config.securityGroupNames.map(
              (name) => awsVpcResources.securityGroupMapping[name],
            ),
            subnetIds: config.subnetNames.map(
              (name) => awsVpcResources.subnetsByName[name].id,
            ),
            containerConfig: {
              name: config.containerName,
              image: config.image,
              cpu: parseInt(config.cpu),
              memory: parseInt(config.memory),
              containerPort: config.port,
              hostPort: config.port,
              environment: api
                ? [
                    ...(config.environment ?? []),
                    ...api.environment,
                    ...allowedOriginEnvironment(),
                  ]
                : config.environment,
              secrets: apiSecrets,
            },
            targetGroupArn,
            targetGroupArnGreen,
            listenerArn,
            testListenerArn,
            productionListenerRuleArn,
            testListenerRuleArn,
            // IAM roles resolved from ecs.ts role names above
            executionRoleArn,
            taskRoleArn,
            infraRoleArn,
            // CloudWatch Log Group resolved from ecs.ts above
            cloudwatchLogGroupName: logGroupName,
            containerInsights:
              awsEcsClusterSettings[config.clusterName]?.containerInsights,
            requestCountResourceLabel,
          });

          addTerraformDependency(ecs.service, awsVpcResources.vpc);
          addTerraformDependency(ecs.taskDefinition, iamResources);
          addTerraformDependency(ecs.taskDefinition, logGroup);
          if (apiSecretPolicy) {
            addTerraformDependency(ecs.service, apiSecretPolicy);
          }

          // Journal pruning job (src/config/shared/apicontainer.ts journalPrune): runs
          // the latest revision of the API's task definition, which CI/CD
          // registers with each deployed image, with the command overridden.
          if (api && apiContainerConfig.journalPrune.enabled(buildStage())) {
            const prune = apiContainerConfig.journalPrune;
            const jobName = resourceName(prune.names.aws, "aws", "journal-prune");
            const schedulerRole = new IamRole(scope, `journal-prune-scheduler-role-${idPart(config.name)}`, {
              provider: awsProvider,
              name: `${jobName}-scheduler`,
              assumeRolePolicy: JSON.stringify({
                Version: "2012-10-17",
                Statement: [
                  {
                    Effect: "Allow",
                    Principal: { Service: "scheduler.amazonaws.com" },
                    Action: "sts:AssumeRole",
                  },
                ],
              }),
            });
            const schedulerPolicy = new IamRolePolicy(
              scope,
              `journal-prune-scheduler-policy-${idPart(config.name)}`,
              {
                provider: awsProvider,
                name: "run-journal-prune-task",
                role: schedulerRole.name,
                policy: JSON.stringify({
                  Version: "2012-10-17",
                  Statement: [
                    {
                      Effect: "Allow",
                      Action: ["ecs:RunTask"],
                      Resource: [
                        ecs.taskDefinition.arnWithoutRevision,
                        `${ecs.taskDefinition.arnWithoutRevision}:*`,
                      ],
                    },
                    {
                      Effect: "Allow",
                      Action: ["iam:PassRole"],
                      Resource: [executionRoleArn, taskRoleArn],
                    },
                  ],
                }),
              },
            );
            const schedule = new SchedulerSchedule(scope, `journal-prune-${idPart(config.name)}`, {
              provider: awsProvider,
              name: jobName,
              scheduleExpression: prune.schedules.aws,
              scheduleExpressionTimezone: prune.timeZone,
              flexibleTimeWindow: { mode: "OFF" },
              target: {
                arn: ecs.cluster.arn,
                roleArn: schedulerRole.arn,
                retryPolicy: { maximumRetryAttempts: 2 },
                ecsParameters: {
                  // Without a revision: the latest ACTIVE revision
                  taskDefinitionArn: ecs.taskDefinition.arnWithoutRevision,
                  launchType: "FARGATE",
                  networkConfiguration: {
                    // Like the service (src/constructs/container/awsecs.ts)
                    assignPublicIp: false,
                    securityGroups: config.securityGroupNames.map(
                      (name) => awsVpcResources.securityGroupMapping[name],
                    ),
                    subnets: config.subnetNames.map(
                      (name) => awsVpcResources.subnetsByName[name].id,
                    ),
                  },
                },
                input: JSON.stringify({
                  containerOverrides: [
                    {
                      name: config.containerName,
                      command: JOURNAL_PRUNE_COMMAND,
                      environment: journalPruneEnvironment(),
                    },
                  ],
                }),
              },
            });
            addTerraformDependency(schedule, schedulerPolicy);
          }

          // Replication check job (src/config/backend/replicationmonitoring.ts): the same
          // task definition as the journal pruning job, with its own command
          // and schedule.
          if (api && replicationMonitoringConfig.job.enabled(buildStage())) {
            const check = replicationMonitoringConfig.job;
            const jobName = resourceName(check.names.aws, "aws", "replication-check");
            const schedulerRole = new IamRole(scope, `replication-check-scheduler-role-${idPart(config.name)}`, {
              provider: awsProvider,
              name: `${jobName}-scheduler`,
              assumeRolePolicy: JSON.stringify({
                Version: "2012-10-17",
                Statement: [
                  {
                    Effect: "Allow",
                    Principal: { Service: "scheduler.amazonaws.com" },
                    Action: "sts:AssumeRole",
                  },
                ],
              }),
            });
            const schedulerPolicy = new IamRolePolicy(
              scope,
              `replication-check-scheduler-policy-${idPart(config.name)}`,
              {
                provider: awsProvider,
                name: "run-replication-check-task",
                role: schedulerRole.name,
                policy: JSON.stringify({
                  Version: "2012-10-17",
                  Statement: [
                    {
                      Effect: "Allow",
                      Action: ["ecs:RunTask"],
                      Resource: [
                        ecs.taskDefinition.arnWithoutRevision,
                        `${ecs.taskDefinition.arnWithoutRevision}:*`,
                      ],
                    },
                    {
                      Effect: "Allow",
                      Action: ["iam:PassRole"],
                      Resource: [executionRoleArn, taskRoleArn],
                    },
                  ],
                }),
              },
            );
            const schedule = new SchedulerSchedule(scope, `replication-check-${idPart(config.name)}`, {
              provider: awsProvider,
              name: jobName,
              scheduleExpression: check.schedules.aws,
              scheduleExpressionTimezone: check.timeZone,
              flexibleTimeWindow: { mode: "OFF" },
              target: {
                arn: ecs.cluster.arn,
                roleArn: schedulerRole.arn,
                retryPolicy: { maximumRetryAttempts: 2 },
                ecsParameters: {
                  taskDefinitionArn: ecs.taskDefinition.arnWithoutRevision,
                  launchType: "FARGATE",
                  networkConfiguration: {
                    assignPublicIp: false,
                    securityGroups: config.securityGroupNames.map(
                      (name) => awsVpcResources.securityGroupMapping[name],
                    ),
                    subnets: config.subnetNames.map(
                      (name) => awsVpcResources.subnetsByName[name].id,
                    ),
                  },
                },
                input: JSON.stringify({
                  containerOverrides: [
                    {
                      name: config.containerName,
                      command: REPLICATION_CHECK_COMMAND,
                      environment: replicationCheckEnvironment(),
                    },
                  ],
                }),
              },
            });
            addTerraformDependency(schedule, schedulerPolicy);
          }
        });
    }

    output.lbs = awsAlbs;
    ctx.albsByName = Object.fromEntries(
      albConfigs.filter((c) => c.build).map((c, i) => [c.name, awsAlbs[i]]),
    );
    albConfigs
      .filter((c) => c.build)
      .forEach((c, i) =>
        addApiHealthUrl(
          scope,
          "aws",
          c.name,
          c.listenerConfig.protocol === "HTTPS",
          awsAlbs[i].alb.dnsName,
          c.dnsConfig?.fqdn,
          // The uptime check cannot send the header (FEAT-09 §4)
          Boolean(c.verifyOrigin && apiContainerConfig.originVerify.token !== undefined),
        ),
      );

    // ──────────────────────────────────────────────
    // 7. DNS A-records (ALB alias records)
    // ──────────────────────────────────────────────
    if (isFeatureEnabled("aws", "dns")) {
      awsAlbs.forEach((alb) => {
        const zone = publicZones[alb.dnsInfo.subdomain];
        if (zone) {
          new Route53Record(scope, `aws-a-rec-${idPart(alb.dnsInfo.fqdn || alb.dnsInfo.subdomain)}`, {
            provider: awsProvider,
            zoneId: zone.zoneId,
            name: alb.dnsInfo.fqdn || alb.dnsInfo.subdomain,
            type: "A",
            alias: {
              name: alb.alb.dnsName,
              zoneId: alb.alb.zoneId,
              evaluateTargetHealth: true,
            },
          });
        }
      });
    }
  }

}
