import { CloudwatchLogGroup } from "@cdktn/provider-aws/lib/cloudwatch-log-group";
import { CloudwatchLogMetricFilter } from "@cdktn/provider-aws/lib/cloudwatch-log-metric-filter";
import { CloudwatchMetricAlarm } from "@cdktn/provider-aws/lib/cloudwatch-metric-alarm";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Construct } from "constructs";
import { addTerraformDependency } from "../../utils/terraformdependency";

/**
 * Configuration for a CloudWatch Log Group.
 */
export interface AwsLogGroupDefinition {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  /** The name of the log group. */
  name: string;
  /** Specifies the number of days you want to retain log events in the specified log group. Default is 0 (infinite). */
  retentionInDays?: number;
  /** Optional Key-value map of resource tags. */
  tags?: { [key: string]: string };
}

/**
 * Configuration for a CloudWatch Log Metric Filter.
 */
export interface AwsMetricFilterDefinition {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  /** A symbolic name for the metric filter. */
  name: string;
  /** The name of the log group to associate the metric filter with (can be a local name or an external one). */
  logGroupName: string;
  /** A valid CloudWatch Logs filter pattern for extracting metric data (e.g., '"[ERROR]"'). */
  pattern: string;
  /** The name of the CloudWatch metric to which the monitor information should be published. */
  metricName: string;
  /** The destination namespace of the CloudWatch metric. */
  metricNamespace: string;
  /** The value to publish to the CloudWatch metric when a filter pattern matches. Default is "1". */
  value?: string;
  /** The value to emit when a filter pattern does not match a log event. */
  defaultValue?: string;
}

/**
 * Configuration for a CloudWatch Metric Alarm.
 */
export interface AwsMetricAlarmDefinition {
  /**
   * Construct ID key (Terraform address). Defaults to `alarmName`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  /** The descriptive name for the alarm. */
  alarmName: string;
  /** The arithmetic operation to use when comparing the specified Statistic and Threshold. */
  comparisonOperator:
    | "GreaterThanOrEqualToThreshold"
    | "GreaterThanThreshold"
    | "LessThanThreshold"
    | "LessThanOrEqualToThreshold";
  /** The number of periods over which data is compared to the specified threshold. */
  evaluationPeriods: number;
  /** The name for the alarm's associated metric. */
  metricName: string;
  /** The namespace for the alarm's associated metric. */
  namespace: string;
  /** The dimensions for the alarm's associated metric (e.g. { ClusterName: "main-cluster", ServiceName: "api-service" }). */
  dimensions?: { [key: string]: string };
  /** The period in seconds over which the specified statistic is applied. (e.g., 60, 300). */
  period: number;
  /** The statistic to apply to the alarm's associated metric (e.g., "SampleCount", "Average", "Sum", "Minimum", "Maximum"). Set this or extendedStatistic. */
  statistic?: string;
  /** Percentile statistic instead of `statistic` (e.g. "p95"). */
  extendedStatistic?: string;
  /** The value against which the specified statistic is compared. */
  threshold: number;
  /** The list of actions to execute when this alarm transitions into an ALARM state (e.g., SNS Topic ARNs). */
  alarmActions?: string[];
  /** The list of actions to execute when this alarm transitions into an OK state (e.g., SNS Topic ARNs). */
  okActions?: string[];
  /** The description for the alarm. */
  alarmDescription?: string;
  /**
   * How a period without data counts: "missing", "ignore", "breaching" or
   * "notBreaching". Unset: the CloudWatch default ("missing"), so the alarm
   * keeps its last state while no data arrives.
   */
  treatMissingData?: "missing" | "ignore" | "breaching" | "notBreaching";
}

/**
 * Configuration interface for the AwsCloudWatchResources construct.
 */
export interface AwsCloudWatchResourcesConfig {
  /** Array of CloudWatch Log Group definitions. Optional. */
  logGroups?: AwsLogGroupDefinition[];
  /** Array of Log Metric Filter definitions. Optional. */
  metricFilters?: AwsMetricFilterDefinition[];
  /** Array of Metric Alarm definitions. Optional. */
  metricAlarms?: AwsMetricAlarmDefinition[];
  /** Optional lifecycle hooks or custom operations to execute during creation. */
  hooks?: {
    onLogGroupCreated?: (
      logGroup: CloudwatchLogGroup,
      definition: AwsLogGroupDefinition,
    ) => void;
    onMetricFilterCreated?: (
      filter: CloudwatchLogMetricFilter,
      definition: AwsMetricFilterDefinition,
    ) => void;
    onMetricAlarmCreated?: (
      alarm: CloudwatchMetricAlarm,
      definition: AwsMetricAlarmDefinition,
    ) => void;
  };
}

/**
 * A flexible construct to manage independent CloudWatch Logs, Metric Filters,
 * and Metric Alarms with explicit resource separation and lifecycle hooks.
 */
export class AwsCloudWatchResources extends Construct {
  /** Map of created CloudwatchLogGroup instances, accessible by their configured name. */
  public readonly createdLogGroups: Record<string, CloudwatchLogGroup> = {};
  /** Map of created CloudwatchLogMetricFilter instances, accessible by their configured name. */
  public readonly createdMetricFilters: Record<
    string,
    CloudwatchLogMetricFilter
  > = {};
  /** Map of created CloudwatchMetricAlarm instances, accessible by their configured alarmName. */
  public readonly createdMetricAlarms: Record<string, CloudwatchMetricAlarm> =
    {};

  constructor(
    scope: Construct,
    id: string,
    provider: AwsProvider,
    config: AwsCloudWatchResourcesConfig,
  ) {
    super(scope, id);

    // 1. Independent CloudWatch Log Groups Creation
    if (config.logGroups) {
      config.logGroups.forEach((logDef) => {
        const sanitizedId = (logDef.key ?? logDef.name).replace(/[^a-zA-Z0-9-_]/g, "-");

        const logGroup = new CloudwatchLogGroup(
          this,
          `aws-log-group-${sanitizedId}`,
          {
            provider: provider,
            name: logDef.name,
            retentionInDays: logDef.retentionInDays,
            tags: logDef.tags,
          },
        );

        this.createdLogGroups[logDef.name] = logGroup;

        if (config.hooks?.onLogGroupCreated) {
          config.hooks.onLogGroupCreated(logGroup, logDef);
        }
      });
    }

    // 2. Independent CloudWatch Log Metric Filters Creation
    if (config.metricFilters) {
      config.metricFilters.forEach((filterDef) => {
        const sanitizedId = (filterDef.key ?? filterDef.name).replace(/[^a-zA-Z0-9-_]/g, "-");

        // Safely evaluate whether the targeted Log Group was created locally inside this construct
        const localLogGroup = this.createdLogGroups[filterDef.logGroupName];
        const finalLogGroupName = localLogGroup
          ? localLogGroup.name
          : filterDef.logGroupName;

        const metricFilter = new CloudwatchLogMetricFilter(
          this,
          `aws-metric-filter-${sanitizedId}`,
          {
            provider: provider,
            name: filterDef.name,
            logGroupName: finalLogGroupName,
            pattern: filterDef.pattern,
            metricTransformation: {
              name: filterDef.metricName,
              namespace: filterDef.metricNamespace,
              value: filterDef.value ?? "1",
              defaultValue: filterDef.defaultValue,
            },
          },
        );

        // If local log group exists, ensure explicit deployment order graph to avoid race conditions
        if (localLogGroup) {
          addTerraformDependency(metricFilter, localLogGroup);
        }

        this.createdMetricFilters[filterDef.name] = metricFilter;

        if (config.hooks?.onMetricFilterCreated) {
          config.hooks.onMetricFilterCreated(metricFilter, filterDef);
        }
      });
    }

    // 3. Independent CloudWatch Metric Alarms Creation
    if (config.metricAlarms) {
      config.metricAlarms.forEach((alarmDef) => {
        const sanitizedId = (alarmDef.key ?? alarmDef.alarmName).replace(/[^a-zA-Z0-9-_]/g, "-");
        if (!alarmDef.statistic === !alarmDef.extendedStatistic) {
          throw new Error(
            `Alarm "${alarmDef.alarmName}": set either statistic or extendedStatistic`,
          );
        }

        const metricAlarm = new CloudwatchMetricAlarm(
          this,
          `aws-metric-alarm-${sanitizedId}`,
          {
            provider: provider,
            alarmName: alarmDef.alarmName,
            comparisonOperator: alarmDef.comparisonOperator,
            evaluationPeriods: alarmDef.evaluationPeriods,
            metricName: alarmDef.metricName,
            namespace: alarmDef.namespace,
            dimensions: alarmDef.dimensions,
            period: alarmDef.period,
            statistic: alarmDef.statistic,
            extendedStatistic: alarmDef.extendedStatistic,
            threshold: alarmDef.threshold,
            alarmActions: alarmDef.alarmActions,
            okActions: alarmDef.okActions,
            alarmDescription: alarmDef.alarmDescription,
            treatMissingData: alarmDef.treatMissingData,
          },
        );

        // Ensure dependency sorting if this alarm watches a metric generated by a local metric filter
        // (Compare the definitions: the created filter's metricTransformation
        // returns a Terraform reference, not the configured values.)
        const localFilterDef = config.metricFilters?.find(
          (f) =>
            f.metricName === alarmDef.metricName &&
            f.metricNamespace === alarmDef.namespace,
        );
        const localFilter = localFilterDef
          ? this.createdMetricFilters[localFilterDef.name]
          : undefined;
        if (localFilter) {
          addTerraformDependency(metricAlarm, localFilter);
        }

        this.createdMetricAlarms[alarmDef.alarmName] = metricAlarm;

        if (config.hooks?.onMetricAlarmCreated) {
          config.hooks.onMetricAlarmCreated(metricAlarm, alarmDef);
        }
      });
    }
  }
}
