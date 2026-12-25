// ---------------------------------------------------------------------------
// Monitoring of the frontend certificates and the renewal job (FEAT-05 PR5).
// Notification targets are per cloud: an SNS topic (AWS, us-east-1), a
// notification channel (Google) and an action group (Azure).
//
// Recipients default to ALERT_EMAILS (src/config/shared/notifications.ts). Set
// FRONTEND_ALERT_EMAILS in .env.<env> (comma-separated) to send the frontend
// alerts elsewhere.
// ---------------------------------------------------------------------------

import { alertEmails } from "../shared/notifications";
import { PROJECT_NAME } from "../naming";
import { envList } from "../../utils/env";

const frontendAlertEmails: string[] = envList("FRONTEND_ALERT_EMAILS");

export const frontendNotifications = {
  /** Recipients of every frontend alert (default: ALERT_EMAILS) */
  emails: frontendAlertEmails.length > 0 ? frontendAlertEmails : alertEmails,

  aws: {
    /** SNS topic of the ACM expiry alarm (created in us-east-1 with the metric) */
    topicName: `${PROJECT_NAME}-frontend-cert-alerts`,
    /** Alarm when the certificate has at most this many days left */
    expiryThresholdDays: 30,
    /**
     * Alarm when the API of a site with the API route is unhealthy through its
     * entry (the AWS health check of the public name, /api/readyz). Needed when
     * the AWS API requires the origin header (FEAT-09 §4); only with
     * ORIGIN_VERIFY_TOKEN and build stage 3. Topic in us-east-1 (metric there).
     */
    apiHealth: {
      enabled: true,
      topicName: `${PROJECT_NAME}-frontend-api-health-alerts`,
    },
  },

  google: {
    /** Notification channel (email) of the uptime and SSL alerts */
    displayName: `${PROJECT_NAME}-frontend-ssl-alerts`,
    /** Alert when the certificate has at most this many days left (SSL expiry) */
    expiryThresholdDays: 30,
  },

  azure: {
    /** Action group of the renewal job alert */
    actionGroupName: `${PROJECT_NAME}-frontend-cert-alerts`,
    /** Frontend Log Analytics workspace (receives the renewal job logs) */
    logAnalytics: {
      workspaceName: `${PROJECT_NAME}-frontend-law`,
      retentionInDays: 30,
    },
  },
};
