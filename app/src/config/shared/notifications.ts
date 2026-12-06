// ---------------------------------------------------------------------------
// Alert notifications shared by every cloud (src/config/backend/<cloud>/monitoring.ts)
// ---------------------------------------------------------------------------

import { envList } from "../../utils/env";

/**
 * Addresses that receive the alerts: ALERT_EMAILS in .env.<env>,
 * comma-separated (kept out of this public repository). Empty: the
 * notification targets are created without recipients.
 */
export const alertEmails: string[] = envList("ALERT_EMAILS");
