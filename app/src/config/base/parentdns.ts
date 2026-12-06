// ---------------------------------------------------------------------------
// Delegation of the public DNS zones from the parent zone
// (docs/getting-started.md, "Parent zone delegation")
//
// The public zones of the clouds (PUBLIC_DOMAIN of src/config/shared/<cloud>/common.ts,
// features.dns) are sub-domains of a parent zone in Route 53 of another AWS
// account. When state/<env>/parent-dns.json exists, cdktn writes the NS
// records of each public zone into the parent zone, assuming an IAM role of
// the parent account:
//
//   { "roleArn": "arn:aws:iam::<parent account>:role/cdktn-ns-delegation",
//     "hostedZoneId": "Z..." }
//
// The file is next to the Terraform state (not in Git: the role ARN contains
// the account ID) and is read at every synthesis, unlike .env.<env>, which
// the container reads at start (src/loaders/parentdns.ts). Without the file the NS
// records are registered by hand (the NS values are printed after the deploy).
// ---------------------------------------------------------------------------

export interface ParentDnsSettings {
  /** IAM role of the parent account that may change the NS records */
  roleArn: string;
  /** Route 53 hosted zone ID of the parent zone */
  hostedZoneId: string;
  /** AWS account ID of the parent zone (from roleArn) */
  accountId: string;
}

/** TTL (seconds) of the NS records in the parent zone */
export const PARENT_NS_TTL = 60;

/** File name of the parent zone settings, in state/<env>/ (src/loaders/parentdns.ts) */
export const PARENT_DNS_FILE_NAME = "parent-dns.json";
