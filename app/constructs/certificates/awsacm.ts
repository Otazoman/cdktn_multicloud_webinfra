import * as fs from "fs";
import { AcmCertificate } from "@cdktn/provider-aws/lib/acm-certificate";
import { AcmCertificateValidation } from "@cdktn/provider-aws/lib/acm-certificate-validation";
import { DataAwsRoute53Zone } from "@cdktn/provider-aws/lib/data-aws-route53-zone";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Route53Record } from "@cdktn/provider-aws/lib/route53-record";
import { Fn } from "cdktn";
import { Construct } from "constructs";

/* -------------------- Interfaces -------------------- */

export interface AwsCertificateConfig {
  /**
   * Construct ID key (Terraform address). Defaults to `name`. To rename
   * the resource without replacing it in state, set this to the old value.
   */
  key?: string;
  name: string;
  mode: "AWS_MANAGED" | "IMPORT"; // Switch between auto-renewal or file-based import
  // Parameters for AWS_MANAGED mode
  domainName?: string;
  /** Public zone of the validation records (looked up by name) */
  zoneName?: string;
  /**
   * Zone ID of the validation records, used instead of the zoneName lookup
   * (a zone created in the same stack has no data source yet)
   */
  zoneId?: string;
  /**
   * Zone ID per name, for names in another zone than zoneId / zoneName.
   * Keys are the names as they appear in domainName and subjectAlternativeNames
   */
  zoneIdOfName?: Record<string, string>;
  subjectAlternativeNames?: string[];
  // Parameters for IMPORT mode
  certificatePath?: string;
  privateKeyPath?: string;
  certificateChainPath?: string;
}

/**
 * Centrally manages ACM certificates by either importing files or requesting via DNS validation.
 */
export function createAwsCertificate(
  scope: Construct,
  provider: AwsProvider,
  config: AwsCertificateConfig,
) {
  // --- Case 1: Import existing certificate files ---
  if (config.mode === "IMPORT") {
    if (!config.certificatePath || !config.privateKeyPath) {
      throw new Error(
        `Import mode requires certificatePath and privateKeyPath for ${config.name}`,
      );
    }

    // Read file contents from local disk to upload to AWS ACM
    const cert = new AcmCertificate(scope, `cert-import-${config.key ?? config.name}`, {
      provider,
      certificateBody: fs.readFileSync(config.certificatePath, "utf8"),
      privateKey: fs.readFileSync(config.privateKeyPath, "utf8"),
      certificateChain: config.certificateChainPath
        ? fs.readFileSync(config.certificateChainPath, "utf8")
        : undefined,
    });

    return {
      certificate: cert,
      certificateArn: cert.arn,
    };
  }

  // --- Case 2: Request new certificate with DNS validation ---
  if (!config.domainName || (!config.zoneName && !config.zoneId)) {
    throw new Error(
      `Managed mode requires domainName and zoneName (or zoneId) for ${config.name}`,
    );
  }

  // Validation zone: zoneId when given, otherwise looked up by zoneName
  const defaultZoneId =
    config.zoneId ??
    new DataAwsRoute53Zone(scope, `zone-${config.key ?? config.name}`, {
      provider,
      name: config.zoneName,
    }).zoneId;

  // Request certificate from ACM
  const cert = new AcmCertificate(scope, `cert-${config.key ?? config.name}`, {
    provider,
    domainName: config.domainName,
    subjectAlternativeNames: config.subjectAlternativeNames,
    validationMethod: "DNS",
    lifecycle: { createBeforeDestroy: true },
  });

  // ACM returns one validation option per name, in an order that is not known
  // at synthesis. So one record is created per name (index 0..n-1), and each
  // record takes its values from the option at that index. Index 0 keeps the
  // original resource ID, so a single-name certificate synthesizes as before.
  const names = [config.domainName, ...(config.subjectAlternativeNames ?? [])];
  const zoneIdOf = (name: string): string => config.zoneIdOfName?.[name] ?? defaultZoneId;
  const distinctZones = new Set(names.map(zoneIdOf));
  const validationRecords = names.map((_, index) => {
    const option = cert.domainValidationOptions.get(index);
    // Names in one zone: the zone ID directly. Names in several zones: the
    // zone of the option's own domain name, which does not depend on the order
    const zoneId =
      distinctZones.size === 1
        ? defaultZoneId
        : Fn.lookup(
            Object.fromEntries(names.map((name) => [name, zoneIdOf(name)])),
            option.domainName,
          );
    return new Route53Record(
      scope,
      index === 0
        ? `record-${config.key ?? config.name}`
        : `record-${config.key ?? config.name}-${index}`,
      {
        provider,
        zoneId,
        name: option.resourceRecordName,
        type: option.resourceRecordType,
        records: [option.resourceRecordValue],
        ttl: 60,
        // A wildcard and its apex share one validation record: the second
        // identical record overwrites the first instead of failing
        allowOverwrite: names.length > 1 ? true : undefined,
      },
    );
  });

  // Resource to represent the validation process; deployment will wait until status is "ISSUED"
  const validation = new AcmCertificateValidation(scope, `val-${config.key ?? config.name}`, {
    provider,
    certificateArn: cert.arn,
    validationRecordFqdns: validationRecords.map((record) => record.fqdn),
  });

  return {
    certificate: cert,
    certificateArn: validation.certificateArn,
    hostedZoneId: defaultZoneId,
  };
}
