// ---------------------------------------------------------------------------
// Monitoring of the frontend certificates and the renewal job (FEAT-05 PR5).
// Notification targets are per cloud: an SNS topic (AWS, us-east-1), a
// notification channel (Google) and an action group (Azure).
//
// Recipients default to ALERT_EMAILS (config/backend/notifications.ts). Set
// FRONTEND_ALERT_EMAILS in .env.<env> (comma-separated) to send the frontend
// alerts elsewhere.
// ---------------------------------------------------------------------------

import { alertEmails } from "../backend/notifications";
import { PROJECT_NAME } from "../naming";

const frontendAlertEmails: string[] = (process.env.FRONTEND_ALERT_EMAILS ?? "")
  .split(",")
  .map((address) => address.trim())
  .filter((address) => address !== "");

export const frontendNotifications = {
  /** Recipients of every frontend alert (default: ALERT_EMAILS) */
  emails: frontendAlertEmails.length > 0 ? frontendAlertEmails : alertEmails,

  aws: {
    /** SNS topic of the ACM expiry alarm (created in us-east-1 with the metric) */
    topicName: `${PROJECT_NAME}-frontend-cert-alerts`,
    /** Alarm when the certificate has at most this many days left */
    expiryThresholdDays: 30,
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
