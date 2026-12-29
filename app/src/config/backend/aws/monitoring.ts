import type {
  AwsMetricAlarmDefinition,
  AwsMetricFilterDefinition,
} from "../../../constructs/observability/awscloudwatch";
import { alertEmails } from "../../shared/notifications";
import { replicationMonitoringConfig } from "../replicationmonitoring";
import { auroraConfigs } from "./aurorards/aurorards";

/** Notification target: one SNS topic with email subscriptions. */
export interface AwsNotificationTargetConfig {
  /** Logical key referenced from alarms[].notify */
  key: string;
  /** SNS topic name. Default: <PROJECT_NAME>-aws-alerts-<key> */
  name?: string;
  /** Each recipient must confirm the subscription email before it is active. */
  emails: string[];
  tags?: { [key: string]: string };
}

/** Metric filter. `fromStage`: see AwsAlarmConfig. */
export type AwsMetricFilterConfig = AwsMetricFilterDefinition & {
  /** Created only when the build stage is at least this (src/config/buildstage.ts). Default: 1 */
  fromStage?: number;
};

/** CloudWatch alarm. `notify` lists notificationTargets keys. */
export type AwsAlarmConfig = Omit<
  AwsMetricAlarmDefinition,
  "alarmActions" | "okActions"
> & {
  notify?: string[];
  /** Created only when the build stage is at least this (src/config/buildstage.ts). Default: 1 */
  fromStage?: number;
  /**
   * ALB name in albs.ts: the alarm is created only when that ALB is built,
   * with its `LoadBalancer` dimension (e.g. for HTTPCode_ELB_5XX_Count)
   */
  loadBalancer?: string;
  /** Also notify the `notify` targets when the alarm returns to OK. Default: false */
  notifyOnOk?: boolean;
  /** Created only when the cloud's dbs feature is enabled (the Aurora cluster of apiContainerConfig). Default: false */
  dbs?: boolean;
  /** false: the alarm is not created. Default: true */
  enabled?: boolean;
};

/**
 * Uptime check of the API from the internet: one Route 53 health check of
 * /readyz per built ALB (its FQDN with the dns feature, else its DNS name),
 * and an alarm on its HealthCheckStatus. Route 53 health check metrics exist
 * only in us-east-1, so the alarms and their SNS topics (the `notify`
 * targets, with their own email subscriptions to confirm) are created there.
 * Created from build stage 3 (src/config/buildstage.ts): before, the placeholder
 * image does not answer /readyz.
 */
export interface AwsUptimeCheckConfig {
  /** false: no health checks. Default: true */
  enabled: boolean;
  /** Seconds between checks: 30 (standard) or 10 (fast, charged more) */
  requestInterval: number;
  /** Consecutive failures before the endpoint is unhealthy */
  failureThreshold: number;
  /** notificationTargets keys */
  notify: string[];
}

/**
 * Alerting configuration (created only when `clouds.aws.features.alerting`
 * is enabled in commonsettings.ts).
 */
export const awsAlertingConfig: {
  notificationTargets: AwsNotificationTargetConfig[];
  /**
   * CloudWatch Log Metric Filters. Add entries here to extract custom
   * metrics (e.g. error counts) from the log groups in cloudwatchlogs.ts.
   */
  metricFilters: AwsMetricFilterConfig[];
  /**
   * CloudWatch Metric Alarms on built-in AWS metrics or on the custom
   * metrics produced by metricFilters.
   */
  alarms: AwsAlarmConfig[];
  uptimeCheck: AwsUptimeCheckConfig;
  /**
   * Results of the CI/CD builds (CodeBuild projects that are built, with
   * the cicd feature): EventBridge sends each result to the targets.
   * `notify` lists notificationTargets keys. undefined: none
   */
  buildNotifications?: {
    /** CodeBuild build-status values: SUCCEEDED, FAILED, STOPPED */
    states: string[];
    notify: string[];
  };
} = {
  notificationTargets: [{ key: "ops", emails: alertEmails }],
  uptimeCheck: { enabled: true, requestInterval: 30, failureThreshold: 3, notify: ["ops"] },
  buildNotifications: { states: ["SUCCEEDED", "FAILED", "STOPPED"], notify: ["ops"] },
  metricFilters: [
    // Errors the API writes to its log (e.g. "Readiness check failed",
    // "Idle connection to ... failed"). The job failures have their own
    // alerts (journal-prune-failed, replication-check-failed) and are excluded
    // here (CloudWatch Logs exclusion terms: -"phrase")
    {
      name: "api-errors",
      logGroupName: "/aws/ecs/api-service",
      pattern: '"failed" -"Replication check failed" -"Journal pruning failed"',
      metricName: "ApiErrors",
      metricNamespace: "Custom/API",
      fromStage: 3,
    },
    // The journal pruning job runs the API task definition (same log group)
    {
      name: "journal-prune-failed",
      logGroupName: "/aws/ecs/api-service",
      pattern: '"Journal pruning failed"',
      metricName: "JournalPruneFailed",
      metricNamespace: "Custom/API",
    },
    // The replication check job (src/config/backend/replicationmonitoring.ts): same task
    // definition and log group
    {
      name: "replication-check-failed",
      logGroupName: "/aws/ecs/api-service",
      pattern: '"Replication check failed"',
      metricName: "ReplicationCheckFailed",
      metricNamespace: "Custom/API",
      fromStage: 3,
    },
  ],
  alarms: [
    ...[
      { alarmName: "api-errors", metricName: "ApiErrors", fromStage: 3 },
      { alarmName: "journal-prune-failed", metricName: "JournalPruneFailed" },
      { alarmName: "replication-check-failed", metricName: "ReplicationCheckFailed", fromStage: 3 },
    ].map((a) => ({
      ...a,
      namespace: "Custom/API",
      statistic: "Sum",
      comparisonOperator: "GreaterThanOrEqualToThreshold" as const,
      threshold: 1,
      period: 300,
      evaluationPeriods: 1,
      // Log alarms: the metric gets values only on failures, so a period without
      // log lines must count as normal. Otherwise the alarm stays in ALARM after recovery.
      treatMissingData: "notBreaching" as const,
      notify: ["ops"],
    })),
    // 5xx of the API's ALB: generated by the ALB (e.g. no healthy target) or
    // returned by the API. One set per ALB; only the built ALB gets them.
    ...["plain-http-alb", "managed-https-alb"].flatMap((alb) =>
      [
        { suffix: "elb-5xx", metricName: "HTTPCode_ELB_5XX_Count" },
        { suffix: "target-5xx", metricName: "HTTPCode_Target_5XX_Count" },
      ].map(({ suffix, metricName }) => ({
        alarmName: `${alb}-${suffix}`,
        loadBalancer: alb,
        namespace: "AWS/ApplicationELB",
        metricName,
        statistic: "Sum",
        comparisonOperator: "GreaterThanOrEqualToThreshold" as const,
        threshold: 10,
        period: 300,
        evaluationPeriods: 1,
        notify: ["ops"],
      })),
    ),
    // Retained WAL of the Aurora cluster's replication slots (bytes; the
    // threshold of src/config/backend/replicationmonitoring.ts, FEAT-06 §3). Aurora
    // storage grows by itself: this alarm warns about the cost, not a stop.
    {
      alarmName: "aurora-transaction-logs-disk-usage",
      alarmDescription: "Transaction logs (replication slot WAL) of the Aurora cluster are above the limit",
      namespace: "AWS/RDS",
      metricName: "TransactionLogsDiskUsage",
      dimensions: { DBClusterIdentifier: auroraConfigs[0].clusterIdentifier },
      statistic: "Maximum",
      comparisonOperator: "GreaterThanThreshold" as const,
      threshold: replicationMonitoringConfig.thresholds.maxSlotWalBytes,
      period: 300,
      evaluationPeriods: 1,
      notify: ["ops"],
      dbs: true,
    },
    // Response time of the API (seconds until the target starts to answer):
    // p95 over 5 minutes above 1 second. One per ALB; only the built ALB
    // gets it.
    ...["plain-http-alb", "managed-https-alb"].map((alb) => ({
      enabled: true,
      alarmName: `${alb}-latency`,
      loadBalancer: alb,
      namespace: "AWS/ApplicationELB",
      metricName: "TargetResponseTime",
      extendedStatistic: "p95",
      comparisonOperator: "GreaterThanThreshold" as const,
      threshold: 1,
      period: 300,
      evaluationPeriods: 1,
      notify: ["ops"],
    })),
  ],
};

/**
 * Log archive to S3 (created only when `clouds.aws.features.logArchive` is
 * enabled in commonsettings.ts).
 *
 * mode:
 * - "firehose": continuous delivery (subscription filter -> Firehose -> S3,
 *   one delivery stream per log group). Objects are gzip-compressed
 *   CloudWatch Logs records under <prefix>/YYYY/MM/DD/HH/. Charged per GB
 *   ingested by Firehose. A log group can have at most 2 subscription filters.
 * - "export": once per schedule (EventBridge Scheduler -> Lambda ->
 *   CreateExportTask -> S3). Each run exports the last full UTC day that
 *   ended at least 12 hours ago (log data can take up to 12 hours to become
 *   exportable) to <prefix>/YYYY/MM/DD/. Log groups are exported one at a
 *   time (one export task per account); the Lambda times out after 15 min.
 *
 * deleteOnDestroy: true deletes the bucket and the archived logs on destroy.
 * false keeps them, but destroy then fails while the bucket is not empty
 * (remove the bucket from the state before destroying to keep it).
 */
export const awsLogArchiveConfig: {
  deleteOnDestroy: boolean;
  mode: "firehose" | "export";
  bucket: {
    /** Required (globally unique) when logArchive is enabled */
    name?: string;
    lifecycle?: { transitionToGlacierDays?: number; expireDays?: number };
  };
  /** Log groups to archive. Names must exist in cloudwatchlogs.ts */
  logGroups: string[];
  firehose: { bufferingSizeMb: number; bufferingIntervalSeconds: number };
  export: {
    scheduleExpression: string;
    scheduleExpressionTimezone?: string;
    lambdaLogRetentionDays: number;
  };
  /**
   * Optional names. Defaults: <PROJECT_NAME>-aws-log-archive-<role> and, per
   * log group, <PROJECT_NAME>-aws-log-archive-<log group> (stream /
   * subscription filter).
   */
  names?: {
    logsRoleName?: string;
    firehoseRoleName?: string;
    lambdaName?: string;
    lambdaRoleName?: string;
    scheduleName?: string;
    schedulerRoleName?: string;
    streamNames?: Record<string, string>;
    subscriptionFilterNames?: Record<string, string>;
  };
  tags?: { [key: string]: string };
} = {
  deleteOnDestroy: true,
  mode: "firehose",
  bucket: {
    name: undefined,
    lifecycle: { transitionToGlacierDays: 30, expireDays: 365 },
  },
  logGroups: ["/aws/ecs/api-service"],
  firehose: { bufferingSizeMb: 5, bufferingIntervalSeconds: 300 },
  export: {
    scheduleExpression: "cron(0 2 * * ? *)",
    scheduleExpressionTimezone: "Asia/Tokyo",
    lambdaLogRetentionDays: 14,
  },
  tags: { Component: "LogArchive", ManagedBy: "CDKTN" },
};
