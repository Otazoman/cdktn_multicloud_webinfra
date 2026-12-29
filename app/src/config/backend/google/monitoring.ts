import type {
  GcpAlertPolicyDefinition,
  GcpLogMetricDefinition,
} from "../../../constructs/observability/googlecloudmonitoring";
import { alertEmails } from "../../shared/notifications";
import { replicationMonitoringConfig } from "../replicationmonitoring";
import { LOCATION } from "../../shared/google/common";

/** Notification target: one email notification channel per address. */
export interface GoogleNotificationTargetConfig {
  /** Logical key referenced from alertPolicies[].notify */
  key: string;
  /** Channel display name prefix. Default: <PROJECT_NAME>-google-alerts-<key> */
  name?: string;
  emails: string[];
}

/** Alert policy. `notify` lists notificationTargets keys. */
export type GoogleAlertPolicyConfig = Omit<
  GcpAlertPolicyDefinition,
  "notificationChannels"
> & {
  notify?: string[];
  /**
   * Load balancer name in cloudloadbalancing.ts: the policy is created only
   * when that load balancer is built
   */
  loadBalancer?: string;
  /** Created only when the cicd feature is enabled (build results) */
  cicd?: boolean;
  /** Created only when the build stage is at least this (src/config/buildstage.ts). Default: 1 */
  fromStage?: number;
  /** Created only when the cloud's dbs feature is enabled (the Cloud SQL instance). Default: false */
  dbs?: boolean;
  /** false: the policy is not created. Default: true */
  enabled?: boolean;
};

/** Log-based metric. `fromStage`: see GoogleAlertPolicyConfig. */
export type GoogleLogMetricConfig = GcpLogMetricDefinition & {
  /** Created only when the build stage is at least this (src/config/buildstage.ts). Default: 1 */
  fromStage?: number;
};

/**
 * Uptime check of the API from the internet: one uptime check of /readyz
 * per built load balancer (its FQDN with the dns feature, else its IP), and
 * an alert policy on it. Created from build stage 3 (src/config/buildstage.ts):
 * before, the placeholder image does not answer /readyz.
 */
export interface GoogleUptimeCheckConfig {
  /** false: no uptime checks. Default: true */
  enabled: boolean;
  /** "60s", "300s", "600s" or "900s" */
  period: string;
  /** 1 to 60 seconds */
  timeout: string;
  /** Checker regions (at least 3 locations). Omitted: all */
  selectedRegions?: string[];
  /** The policy fires when more than this many checker regions fail ... */
  failedRegionsAbove: number;
  /** ... for this long (e.g. "120s") */
  duration: string;
  /** notificationTargets keys */
  notify: string[];
}

/**
 * Alerting configuration (created only when `clouds.google.features.alerting`
 * is enabled in commonsettings.ts).
 */
export const googleAlertingConfig: {
  notificationTargets: GoogleNotificationTargetConfig[];
  /** Log-based metrics usable from alertPolicies (metric type "logging.googleapis.com/user/<name>") */
  logMetrics: GoogleLogMetricConfig[];
  alertPolicies: GoogleAlertPolicyConfig[];
  uptimeCheck: GoogleUptimeCheckConfig;
} = {
  notificationTargets: [{ key: "ops", emails: alertEmails }],
  // More than 1 failing region (as Google's default) for 2 minutes
  uptimeCheck: {
    enabled: true,
    period: "60s",
    timeout: "10s",
    failedRegionsAbove: 1,
    duration: "120s",
    notify: ["ops"],
  },
  logMetrics: [
    // Errors the API writes to its log (e.g. "Readiness check failed")
    {
      name: "api-errors",
      filter:
        'resource.type="cloud_run_revision" AND ' +
        'resource.labels.service_name="web-service-with-lb" AND textPayload:"failed"',
      fromStage: 3,
    },
    // The journal pruning job (Cloud Run job, apicontainer.ts journalPrune)
    {
      name: "journal-prune-failed",
      filter: 'resource.type="cloud_run_job" AND textPayload:"Journal pruning failed"',
    },
    // The replication check job (Cloud Run job, src/config/backend/replicationmonitoring.ts)
    {
      name: "replication-check-failed",
      filter: 'resource.type="cloud_run_job" AND textPayload:"Replication check failed"',
      fromStage: 3,
    },
  ],
  alertPolicies: [
    ...[
      { name: "api-errors", resourceType: "cloud_run_revision", fromStage: 3 },
      { name: "journal-prune-failed", resourceType: "cloud_run_job" },
      { name: "replication-check-failed", resourceType: "cloud_run_job", fromStage: 3 },
    ].map(({ name, resourceType, fromStage }) => ({
      displayName: name,
      fromStage,
      combiner: "OR" as const,
      severity: "WARNING" as const,
      conditionFilter:
        `metric.type="logging.googleapis.com/user/${name}" AND ` +
        `resource.type="${resourceType}"`,
      aggregation: { alignmentPeriod: "300s", perSeriesAligner: "ALIGN_SUM" },
      duration: "0s",
      comparison: "COMPARISON_GT" as const,
      thresholdValue: 0,
      notify: ["ops"],
    })),
    // Disk of the Cloud SQL instance (fraction, FEAT-06 §3). Google has no
    // metric for the replication slots (checked by the replication check job).
    {
      displayName: "cloud-sql-disk-utilization",
      dbs: true,
      combiner: "OR" as const,
      severity: "WARNING" as const,
      conditionFilter:
        'metric.type="cloudsql.googleapis.com/database/disk/utilization" AND ' +
        'resource.type="cloudsql_database"',
      aggregation: { alignmentPeriod: "300s", perSeriesAligner: "ALIGN_MAX" },
      duration: "0s",
      comparison: "COMPARISON_GT" as const,
      thresholdValue: replicationMonitoringConfig.thresholds.maxDiskUsagePercent / 100,
      notify: ["ops"],
    },
    // 5xx of the API's load balancer (generated by it or returned by the
    // API). One per load balancer; only the built one gets it.
    ...[
      { lb: "run-regional-http-lb", forwardingRule: "run-regional-http-lb-http-fw" },
      { lb: "run-regional-https-lb", forwardingRule: "run-regional-https-lb-https-fw" },
    ].map(({ lb, forwardingRule }) => ({
      displayName: `${lb}-5xx`,
      loadBalancer: lb,
      combiner: "OR" as const,
      severity: "WARNING" as const,
      conditionFilter:
        'metric.type="loadbalancing.googleapis.com/https/external/regional/request_count" AND ' +
        'resource.type="http_external_regional_lb_rule" AND ' +
        `resource.labels.forwarding_rule_name="${forwardingRule}" AND ` +
        "metric.labels.response_code_class=500",
      aggregation: {
        alignmentPeriod: "300s",
        perSeriesAligner: "ALIGN_SUM",
        crossSeriesReducer: "REDUCE_SUM",
      },
      duration: "0s",
      // Threshold conditions support only GT and LT: more than 9 = 10 or more
      comparison: "COMPARISON_GT" as const,
      thresholdValue: 9,
      notify: ["ops"],
    })),
    // Response time of the API (whole request at the load balancer, ms):
    // p95 over 5 minutes above 1 second. One per load balancer; only the
    // built one gets it.
    ...[
      { lb: "run-regional-http-lb", forwardingRule: "run-regional-http-lb-http-fw" },
      { lb: "run-regional-https-lb", forwardingRule: "run-regional-https-lb-https-fw" },
    ].map(({ lb, forwardingRule }) => ({
      enabled: true,
      displayName: `${lb}-latency`,
      loadBalancer: lb,
      combiner: "OR" as const,
      severity: "WARNING" as const,
      conditionFilter:
        'metric.type="loadbalancing.googleapis.com/https/external/regional/total_latencies" AND ' +
        'resource.type="http_external_regional_lb_rule" AND ' +
        `resource.labels.forwarding_rule_name="${forwardingRule}"`,
      aggregation: {
        alignmentPeriod: "300s",
        perSeriesAligner: "ALIGN_PERCENTILE_95",
        crossSeriesReducer: "REDUCE_MAX",
      },
      duration: "0s",
      comparison: "COMPARISON_GT" as const,
      thresholdValue: 1000,
      notify: ["ops"],
    })),
    // Results of the CI/CD builds (Cloud Build): one email per build (log
    // match). A build log ends with "DONE" when it succeeds and has lines
    // starting with "ERROR" when it fails
    ...[
      { name: "cloud-build-succeeded", filter: 'resource.type="build" AND textPayload="DONE"', severity: undefined },
      { name: "cloud-build-failed", filter: 'resource.type="build" AND textPayload=~"^ERROR"', severity: "WARNING" as const },
    ].map(({ name, filter, severity }) => ({
      displayName: name,
      cicd: true,
      combiner: "OR" as const,
      severity,
      logMatchFilter: filter,
      notify: ["ops"],
    })),
  ],
};

/**
 * Log archive to Cloud Storage (created only when
 * `clouds.google.features.logArchive` is enabled in commonsettings.ts).
 *
 * A log sink writes the logs of the Cloud Run services to the bucket in
 * hourly batches. The sink is independent of the _Default exclusions
 * (cloudlogging.ts), so services with `logs: false` are archived too.
 *
 * deleteOnDestroy: true deletes the bucket and the archived logs on destroy.
 * false keeps them, but destroy then fails while the bucket is not empty
 * (remove the bucket from the state before destroying to keep it).
 */
export const googleLogArchiveConfig: {
  deleteOnDestroy: boolean;
  bucket: {
    /** Required (globally unique) when logArchive is enabled */
    name?: string;
    location: string;
    lifecycle?: { toArchiveClassDays?: number; deleteDays?: number };
  };
  /** Default: <PROJECT_NAME>-google-log-archive */
  sinkName?: string;
  /** Cloud Run services to archive. Omitted: every built service */
  cloudRunServices?: string[];
  /** Logging query used instead of the one built from cloudRunServices */
  filter?: string;
  labels?: { [key: string]: string };
} = {
  deleteOnDestroy: true,
  bucket: {
    name: undefined,
    location: LOCATION,
    lifecycle: { toArchiveClassDays: 30, deleteDays: 365 },
  },
  labels: { component: "log-archive", managed_by: "cdktn" },
};
