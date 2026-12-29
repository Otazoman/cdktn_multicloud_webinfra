// ---------------------------------------------------------------------------
// Replication monitoring (FEAT-06, API-20a;
// docs/ai/feat06_replication_monitoring_design.md §3–§5)
//
// The thresholds and the replication check job of every cloud:
// - the job runs `node dist/replication-check.js` (application
//   src/replication-check.ts) with the API's image and settings, on a
//   schedule of its own (every 5 minutes), and fails with a "Replication
//   check failed" log line on any problem (src/config/backend/<cloud>/monitoring.ts
//   and src/config/backend/azure/monitoring.ts alert on it)
// - the thresholds are passed to the job as environment variables and also
//   used by the native metric alarms of the databases (src/config/backend/<cloud>/
//   monitoring.ts, src/config/backend/azure/monitoring.ts)
// ---------------------------------------------------------------------------

import type { BuildStage } from "../buildstage";
import type { CloudId } from "../commonsettings";

const GIB = 1024 * 1024 * 1024;

export const replicationMonitoringConfig = {
  thresholds: {
    /**
     * WAL a replication slot may retain, in bytes. REPLICATION_MAX_SLOT_WAL_BYTES
     * for the job; the Azure and AWS alarms use the same value.
     */
    maxSlotWalBytes: GIB,
    /**
     * Minutes since a subscription last received a message before the check
     * fails. REPLICATION_MAX_RECEIVE_DELAY_MINUTES for the job.
     */
    maxReceiveDelayMinutes: 10,
    /**
     * Disk usage in percent above which the database alarms fire (Azure
     * storage_percent; Google Cloud SQL disk/utilization takes the fraction).
     */
    maxDiskUsagePercent: 80,
  },
  job: {
    /**
     * Build stage 3 (after CI/CD has deployed the API), like the journal
     * pruning job (src/config/shared/apicontainer.ts journalPrune.enabled)
     */
    enabled: (stage: BuildStage): boolean => stage >= 3,
    /** Every 5 minutes, per cloud, each cloud's own syntax */
    schedules: {
      /** EventBridge Scheduler, in timeZone */
      aws: "cron(0/5 * * * ? *)",
      /** Cloud Scheduler (unix cron), in timeZone */
      google: "*/5 * * * *",
      /** Container Apps Jobs: UTC only */
      azure: "*/5 * * * *",
    },
    timeZone: "Etc/UTC",
    /** Job names (omitted: <PROJECT_NAME>-<cloud>-replication-check; Azure: <PROJECT_NAME>-azure-repl-check, 32 characters at most) */
    names: {} as Partial<Record<CloudId, string>>,
  },
};
