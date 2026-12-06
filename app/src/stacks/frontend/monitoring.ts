// ---------------------------------------------------------------------------
// Cross-cloud: monitoring of the frontend certificates (FEAT-05 PR5,
// src/config/frontend/notifications.ts). Each cloud alerts on its own certificate
// expiry, through its own notification target:
//   AWS    - ACM DaysToExpiry alarm (metric in us-east-1) -> SNS topic (us-east-1)
//   Google - uptime check (validateSsl) + SSL expiry alert policy -> email channel
//   Azure  - frontend Log Analytics workspace for the renewal job logs, and a
//            scheduled query alert on a failed renewal -> action group
// ---------------------------------------------------------------------------

import { CloudwatchMetricAlarm } from "@cdktn/provider-aws/lib/cloudwatch-metric-alarm";
import { MonitoringAlertPolicy } from "@cdktn/provider-google/lib/monitoring-alert-policy";
import { MonitoringNotificationChannel } from "@cdktn/provider-google/lib/monitoring-notification-channel";
import { MonitoringUptimeCheckConfig } from "@cdktn/provider-google/lib/monitoring-uptime-check-config";
import { Construct } from "constructs";

import { createAwsSnsTopics } from "../../constructs/observability/awssns";
import { AzureMonitorResources } from "../../constructs/observability/azuremonitor";
import { isFeatureEnabled } from "../../config/features";
import { azureFrontendAppGwConfigs } from "../../config/frontend/azure/appgateways";
import { azureStaticSiteConfigs } from "../../config/frontend/azure/staticsites";
import { frontendAzureNetworkConfig } from "../../config/frontend/azure/network";
import { frontendNotifications } from "../../config/frontend/notifications";
import { PROJECT_NAME } from "../../config/shared/google/common";
import { Providers } from "../../providers/providers";
import { idPart, resourceName } from "../../utils/naming";

/** Seconds in one day (CloudWatch period, Google SSL expiry threshold) */
const SECONDS_PER_DAY = 86400;

/** An ACM certificate of a frontend site (us-east-1) to watch */
export interface FrontendAwsCertificate {
  key: string;
  arn: string;
}

/**
 * ACM DaysToExpiry alarm per certificate. The metric and the topic are in
 * us-east-1 (the CloudFront certificates' region). Created only with
 * certificates.
 */
export function createFrontendAwsCertAlarms(
  scope: Construct,
  providers: Providers,
  certificates: FrontendAwsCertificate[],
): void {
  if (certificates.length === 0) return;
  const usEast1 = providers.awsUsEast1();
  const topics = createAwsSnsTopics(scope, usEast1, [
    {
      key: "frontend-cert-expiry",
      name: frontendNotifications.aws.topicName,
      emails: frontendNotifications.emails,
    },
  ]);
  const topic = topics["frontend-cert-expiry"];
  for (const cert of certificates) {
    new CloudwatchMetricAlarm(scope, `frontend-cert-expiry-${idPart(cert.key)}`, {
      provider: usEast1,
      alarmName: `${PROJECT_NAME}-frontend-cert-expiry-${idPart(cert.key)}`,
      alarmDescription: `ACM certificate ${cert.key} expires within ${frontendNotifications.aws.expiryThresholdDays} days`,
      namespace: "AWS/CertificateManager",
      metricName: "DaysToExpiry",
      dimensions: { CertificateArn: cert.arn },
      statistic: "Minimum",
      period: SECONDS_PER_DAY,
      evaluationPeriods: 1,
      comparisonOperator: "LessThanOrEqualToThreshold",
      threshold: frontendNotifications.aws.expiryThresholdDays,
      treatMissingData: "breaching",
      alarmActions: [topic.arn],
      okActions: [topic.arn],
    });
  }
}

/**
 * Google: uptime check of a dedicated site's host name with validateSsl, and
 * an alert policy on the remaining SSL certificate lifetime.
 */
export function createFrontendGoogleSslMonitoring(
  scope: Construct,
  providers: Providers,
  hosts: Array<{ key: string; hostName: string }>,
): void {
  if (hosts.length === 0) return;
  const provider = providers.google;
  // One email channel per recipient (no channel when there are no recipients)
  const channels = frontendNotifications.emails.map(
    (address, i) =>
      new MonitoringNotificationChannel(scope, `frontend-ssl-channel-${i}`, {
        provider,
        project: PROJECT_NAME,
        displayName: `${frontendNotifications.google.displayName} ${i + 1}`,
        type: "email",
        labels: { email_address: address },
      }),
  );
  for (const host of hosts) {
    const check = new MonitoringUptimeCheckConfig(scope, `frontend-ssl-uptime-${idPart(host.key)}`, {
      provider,
      project: PROJECT_NAME,
      displayName: `${host.hostName} (frontend)`,
      timeout: "10s",
      period: "300s",
      monitoredResource: { type: "uptime_url", labels: { project_id: PROJECT_NAME, host: host.hostName } },
      httpCheck: { path: "/", port: 443, useSsl: true, validateSsl: true },
    });
    new MonitoringAlertPolicy(scope, `frontend-ssl-expiry-${idPart(host.key)}`, {
      provider,
      project: PROJECT_NAME,
      displayName: `${host.hostName} SSL certificate expires soon`,
      combiner: "OR",
      notificationChannels: channels.map((channel) => channel.name),
      conditions: [
        {
          displayName: "SSL certificate lifetime below threshold",
          conditionThreshold: {
            filter: `metric.type="monitoring.googleapis.com/uptime_check/time_until_ssl_cert_expires" AND resource.type="uptime_url" AND metric.label.check_id="${check.uptimeCheckId}"`,
            comparison: "COMPARISON_LT",
            thresholdValue: frontendNotifications.google.expiryThresholdDays * SECONDS_PER_DAY,
            duration: "0s",
            aggregations: [{ alignmentPeriod: "1200s", perSeriesAligner: "ALIGN_NEXT_OLDER" }],
          },
        },
      ],
    });
  }
}

/**
 * Frontend Log Analytics workspace (renewal job logs). Created before the
 * Container Apps environment of the job, which sends its logs there.
 */
export function createFrontendLogWorkspace(
  scope: Construct,
  providers: Providers,
): AzureMonitorResources | undefined {
  // Only with a Let's Encrypt renewal job (Azure enabled)
  const letsEncrypt =
    azureStaticSiteConfigs.some(
      (s) =>
        s.build &&
        s.entry.type === "dedicated" &&
        s.entry.certificateConfig.enabled &&
        s.entry.certificateConfig.mode === "LETS_ENCRYPT",
    ) ||
    azureFrontendAppGwConfigs.some(
      (gw) => gw.build && gw.certificateConfig.enabled && gw.certificateConfig.mode === "LETS_ENCRYPT",
    );
  if (!isFeatureEnabled("azure", "frontend") || !letsEncrypt) return undefined;
  return new AzureMonitorResources(scope, "frontend-azure-logs", providers.azure, {
    resourceGroupName: frontendAzureNetworkConfig.resourceGroupName,
    location: frontendAzureNetworkConfig.location,
    logAnalyticsWorkspace: {
      name: frontendNotifications.azure.logAnalytics.workspaceName,
      retentionInDays: frontendNotifications.azure.logAnalytics.retentionInDays,
    },
  });
}

/**
 * Failure lines of the renewal job in the console logs (scripts/azure/cert-renew.sh
 * prints "[cert-renew]" lines; the script is shared with the backend job and is
 * not changed for the alert).
 */
export const CERT_RENEWAL_CONSOLE_FAILURE_QUERY =
  'ContainerAppConsoleLogs_CL | where Log_s has "[cert-renew]" and (Log_s has "returned HTTP" or Log_s has "ERROR")';

/**
 * Error lines of the renewal job's Container Apps environment in the system
 * logs (ContainerAppSystemLogs_CL: EnvironmentName_s, Log_s). Covers failures
 * the script never sees: image pull, container start, revision errors.
 */
export function certEnvironmentSystemErrorQuery(): string {
  const environment = resourceName(
    frontendAzureNetworkConfig.names.certEnvironment,
    "azure",
    "frontend-cert-env",
  );
  return `ContainerAppSystemLogs_CL | where EnvironmentName_s == "${environment}" and Log_s has "Error"`;
}

/** Shared settings of the renewal alerts: every 15 minutes, any failure, to the action group */
function renewalAlertCommon() {
  return {
    severity: 1,
    evaluationFrequency: "PT15M",
    windowDuration: "PT15M",
    timeAggregationMethod: "Count" as const,
    operator: "GreaterThan" as const,
    threshold: 0,
    actionGroups: [frontendNotifications.azure.actionGroupName],
  };
}

/**
 * Scheduled query alerts on a failed renewal (console marker and system errors
 * of the job's environment) to the frontend action group.
 * with an error), to the action group of the frontend notifications.
 */
export function createFrontendCertJobAlert(
  scope: Construct,
  providers: Providers,
  logs: AzureMonitorResources | undefined,
): void {
  const workspaceId = logs?.logAnalyticsWorkspace?.id;
  if (!workspaceId) return;
  new AzureMonitorResources(scope, "frontend-azure-cert-alert", providers.azure, {
    resourceGroupName: frontendAzureNetworkConfig.resourceGroupName,
    location: frontendAzureNetworkConfig.location,
    actionGroups: [
      {
        name: frontendNotifications.azure.actionGroupName,
        shortName: "fe-cert",
        emailReceivers: frontendNotifications.emails.map((address, i) => ({
          name: `frontend-cert-${i}`,
          emailAddress: address,
        })),
      },
    ],
    logAlerts: [
      // Console: the failure marker written by the ERR trap of scripts/azure/cert-renew.sh
      {
        name: `${PROJECT_NAME}-frontend-cert-renewal-failed`,
        scopes: [workspaceId],
        query: CERT_RENEWAL_CONSOLE_FAILURE_QUERY,
        ...renewalAlertCommon(),
        description: "Frontend certificate renewal job failed (console log marker)",
      },
      // System: errors of the Container Apps environment (job start, image pull, revision errors)
      {
        key: "frontend-cert-renewal-system",
        name: `${PROJECT_NAME}-frontend-cert-env-failed`,
        scopes: [workspaceId],
        query: certEnvironmentSystemErrorQuery(),
        ...renewalAlertCommon(),
        description: "Frontend certificate job environment reported an error (system log)",
      },
    ],
  });
}
