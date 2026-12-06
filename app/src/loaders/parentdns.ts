// ---------------------------------------------------------------------------
// Parent zone settings loader (src/config/base/parentdns.ts describes the file)
//
// The file is read when it is needed (synthesis), never at import time:
// src/config/ holds values only (AGENTS.md section 8).
// ---------------------------------------------------------------------------

import * as fs from "fs";
import * as path from "path";
import { currentEnv } from "../config/environment";
import { PARENT_DNS_FILE_NAME } from "../config/base/parentdns";
import type { ParentDnsSettings } from "../config/base/parentdns";

/** state/<env>/parent-dns.json (next to the Terraform state) */
export const parentDnsFile = (): string =>
  path.join(process.cwd(), "state", currentEnv(), PARENT_DNS_FILE_NAME);

/** The parent zone settings of the current environment, if the file exists */
export function parentDnsSettings(): ParentDnsSettings | undefined {
  const file = parentDnsFile();
  if (!fs.existsSync(file)) {
    return undefined;
  }
  const content = JSON.parse(fs.readFileSync(file, "utf8"));
  const roleArn = content?.roleArn;
  const hostedZoneId = content?.hostedZoneId;
  const accountId =
    typeof roleArn === "string" ? /^arn:aws:iam::(\d{12}):role\/.+$/.exec(roleArn)?.[1] : undefined;
  if (!accountId) {
    throw new Error(
      `${file}: roleArn must be an IAM role ARN (arn:aws:iam::<12-digit account>:role/<name>), got ${JSON.stringify(roleArn)}`,
    );
  }
  if (typeof hostedZoneId !== "string" || hostedZoneId === "") {
    throw new Error(`${file}: hostedZoneId must be the parent hosted zone ID, got ${JSON.stringify(hostedZoneId)}`);
  }
  return { roleArn, hostedZoneId, accountId };
}
