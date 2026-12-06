import { CertificateManagerCertificate } from "@cdktn/provider-google/lib/certificate-manager-certificate";
import { CertificateManagerCertificateMap } from "@cdktn/provider-google/lib/certificate-manager-certificate-map";
import { CertificateManagerCertificateMapEntry } from "@cdktn/provider-google/lib/certificate-manager-certificate-map-entry";
import { CertificateManagerDnsAuthorization } from "@cdktn/provider-google/lib/certificate-manager-dns-authorization";
import { ComputeManagedSslCertificate } from "@cdktn/provider-google/lib/compute-managed-ssl-certificate";
import { ComputeRegionSslCertificate } from "@cdktn/provider-google/lib/compute-region-ssl-certificate";
import { DnsRecordSet } from "@cdktn/provider-google/lib/dns-record-set";
import { AwsProvider } from "@cdktn/provider-aws/lib/provider";
import { Route53Record } from "@cdktn/provider-aws/lib/route53-record";
import { GoogleProvider } from "@cdktn/provider-google/lib/provider";
import { Construct } from "constructs";
import * as fs from "fs";

import { addTerraformDependency } from "../../utils/terraformDependency";
import { idPart } from "../../utils/naming";

/**
 * Configuration interface for creating a GCP SSL certificate.
 *
 * mode CERTIFICATE_MANAGER (REGIONAL only):
 *  - Google-managed certificate of Certificate Manager (issued and renewed
 *    by Google), authorized by DNS
 *  - Requires domains, region, dnsZone and dnsAuthorizationNames
 *
 * Otherwise, by `type`:
 *
 * GLOBAL:
 *  - Uses Google-managed SSL certificate
 *  - Requires domains
 *
 * REGIONAL:
 *  - Uses self-managed SSL certificate
 *  - Requires private key and certificate files
 */
export interface GcpCertificateConfig {
  name: string;
  /** Construct ID suffix (Terraform address). Defaults to `name` */
  id?: string;
  project?: string;
  type: "GLOBAL" | "REGIONAL";
  mode?: "CERTIFICATE_MANAGER" | "IMPORT";

  // Used for GLOBAL managed certificate and CERTIFICATE_MANAGER
  domains?: string[];

  // Used for REGIONAL self-managed certificate and CERTIFICATE_MANAGER
  region?: string;
  privateKeyPath?: string;
  certificatePath?: string;

  // Used for CERTIFICATE_MANAGER
  /** Public zone (Cloud DNS) that receives the authorization CNAME records */
  dnsZone?: { name: string; project: string };
  /** DNS authorization name per domain */
  dnsAuthorizationNames?: Record<string, string>;
}

/**
 * Creates a Google SSL certificate depending on the mode and the load
 * balancer scope.
 *
 * CERTIFICATE_MANAGER:
 *  - Creates a regional DNS authorization and its CNAME record per domain,
 *    and a regional Google-managed certificate of Certificate Manager
 *  - certificateId is passed to the target proxy's
 *    certificateManagerCertificates
 *
 * GLOBAL:
 *  - Creates a Google-managed SSL certificate
 *
 * REGIONAL:
 *  - Creates a self-managed SSL certificate
 */
export function createGoogleCertificate(
  scope: Construct,
  provider: GoogleProvider,
  config: GcpCertificateConfig,
) {
  if (config.mode === "CERTIFICATE_MANAGER") {
    return createCertificateManagerCertificate(scope, provider, config);
  }

  // GLOBAL Load Balancer → Google Managed SSL
  if (config.type === "GLOBAL") {
    if (!config.domains || config.domains.length === 0) {
      throw new Error("Domains are required for GLOBAL managed certificate.");
    }

    const cert = new ComputeManagedSslCertificate(
      scope,
      `cert-${config.id ?? config.name}`,
      {
        provider,
        name: config.name,
        project: config.project,
        managed: {
          domains: config.domains,
        },
      },
    );

    return {
      certificate: cert,
      certificateName: cert.name,
      certificateId: cert.id,
    };
  }

  // REGIONAL Load Balancer → Self-managed SSL
  if (!config.region) {
    throw new Error("Region is required for REGIONAL certificate.");
  }

  if (!config.privateKeyPath || !config.certificatePath) {
    throw new Error(
      "Regional certificate requires privateKeyPath and certificatePath.",
    );
  }

  const cert = new ComputeRegionSslCertificate(
    scope,
    `cert-${config.id ?? config.name}`,
    {
      provider,
      name: config.name,
      project: config.project,
      region: config.region,
      privateKey: fs.readFileSync(config.privateKeyPath).toString(),
      certificate: fs.readFileSync(config.certificatePath).toString(),
    },
  );

  return {
    certificate: cert,
    certificateName: cert.name,
    certificateId: cert.id,
  };
}

/**
 * Regional Google-managed certificate of Certificate Manager. Regional
 * certificates support DNS authorization only, and a regional DNS
 * authorization must be of type PER_PROJECT_RECORD. One authorization covers
 * one domain.
 */
function createCertificateManagerCertificate(
  scope: Construct,
  provider: GoogleProvider,
  config: GcpCertificateConfig,
) {
  if (config.type !== "REGIONAL") {
    throw new Error(
      `Certificate Manager certificates are supported for REGIONAL load balancers only (${config.name}).`,
    );
  }
  if (!config.region || !config.domains || config.domains.length === 0) {
    throw new Error(
      `Certificate Manager certificate requires region and domains (${config.name}).`,
    );
  }
  const { dnsZone } = config;
  if (!dnsZone) {
    throw new Error(
      `Certificate Manager certificate requires dnsZone (${config.name}).`,
    );
  }

  const id = config.id ?? config.name;
  const authorizations = config.domains.map((domain) => {
    const authorizationName = config.dnsAuthorizationNames?.[domain];
    if (!authorizationName) {
      throw new Error(
        `Certificate Manager certificate requires a DNS authorization name for ${domain} (${config.name}).`,
      );
    }
    const authorization = new CertificateManagerDnsAuthorization(
      scope,
      `cert-dnsauth-${id}-${idPart(domain)}`,
      {
        provider,
        name: authorizationName,
        project: config.project,
        location: config.region,
        domain,
        type: "PER_PROJECT_RECORD",
      },
    );

    // CNAME record that Google checks to issue and renew the certificate
    const record = authorization.dnsResourceRecord.get(0);
    const recordSet = new DnsRecordSet(
      scope,
      `cert-dnsauth-rec-${id}-${idPart(domain)}`,
      {
        provider,
        project: dnsZone.project,
        managedZone: dnsZone.name,
        name: record.name,
        type: record.type,
        ttl: 300,
        rrdatas: [record.data],
      },
    );
    return { authorization, recordSet };
  });

  const cert = new CertificateManagerCertificate(scope, `cert-${id}`, {
    provider,
    name: config.name,
    project: config.project,
    location: config.region,
    managed: {
      domains: config.domains,
      dnsAuthorizations: authorizations.map((a) => a.authorization.id),
    },
  });
  // Issuance starts once the certificate exists: create the records first
  addTerraformDependency(
    cert,
    authorizations.map((a) => a.recordSet),
  );

  return {
    certificate: cert,
    certificateName: cert.name,
    certificateId: cert.id,
  };
}

/* =====================================================
   GLOBAL certificates (global external Application LB)
   Certificates of Certificate Manager in location "global", used through a
   certificate map. The REGIONAL functions above are not changed.
===================================================== */

/** Global certificate of Certificate Manager (scope DEFAULT) for a certificate map. */
export interface GlobalCertificateConfig {
  /** Certificate resource name */
  name: string;
  /** Construct ID suffix (Terraform address) */
  id: string;
  project?: string;
  mode: "CERTIFICATE_MANAGER" | "IMPORT";

  /** CERTIFICATE_MANAGER: domains; one DNS authorization per domain */
  domains?: string[];
  /** CERTIFICATE_MANAGER: DNS authorization name per domain */
  dnsAuthorizationNames?: Record<string, string>;
  /** CERTIFICATE_MANAGER: Cloud DNS zone per domain that receives the CNAME records */
  dnsZones?: Record<string, { name: string; project: string }>;
  /**
   * CERTIFICATE_MANAGER: Route 53 zone ID per domain. Its CNAME record is
   * written to that zone with route53Provider instead of a Cloud DNS zone
   * (a domain may be in dnsZones or here, not both)
   */
  route53Zones?: Record<string, string>;
  /** Route 53 provider of route53Zones (the zone's account) */
  route53Provider?: AwsProvider;

  /** IMPORT: PEM certificate file (chain included) */
  certificatePath?: string;
  /** IMPORT: PEM private key file */
  privateKeyPath?: string;
}

/**
 * Global certificate of Certificate Manager.
 *
 * CERTIFICATE_MANAGER: Google-managed certificate with DNS authorization
 * (PER_PROJECT_RECORD, location global). One authorization per domain, and
 * its CNAME record is written to the domain's Cloud DNS zone. The certificate
 * waits for the records.
 *
 * IMPORT: self-managed certificate (PEM files) of Certificate Manager. It is
 * not renewed by Google.
 */
export function createGoogleGlobalCertificate(
  scope: Construct,
  provider: GoogleProvider,
  config: GlobalCertificateConfig,
) {
  if (config.mode === "IMPORT") {
    if (!config.certificatePath || !config.privateKeyPath) {
      throw new Error(
        `Global certificate "${config.name}" (IMPORT) requires certificatePath and privateKeyPath.`,
      );
    }
    const cert = new CertificateManagerCertificate(scope, `cert-${config.id}`, {
      provider,
      name: config.name,
      project: config.project,
      location: "global",
      scope: "DEFAULT",
      selfManaged: {
        pemCertificate: fs.readFileSync(config.certificatePath).toString(),
        pemPrivateKey: fs.readFileSync(config.privateKeyPath).toString(),
      },
    });
    return { certificate: cert, certificateId: cert.id };
  }

  const domains = config.domains ?? [];
  if (domains.length === 0) {
    throw new Error(`Global certificate "${config.name}" requires domains.`);
  }
  const authorizations = domains.map((domain) => {
    const authorizationName = config.dnsAuthorizationNames?.[domain];
    if (!authorizationName) {
      throw new Error(
        `Global certificate "${config.name}" requires a DNS authorization name for ${domain}.`,
      );
    }
    const dnsZone = config.dnsZones?.[domain];
    const route53Zone = config.route53Zones?.[domain];
    if (!dnsZone && !route53Zone) {
      throw new Error(
        `Global certificate "${config.name}" requires the DNS zone (dnsZones or route53Zones) of ${domain}.`,
      );
    }
    if (route53Zone && !config.route53Provider) {
      throw new Error(`Global certificate "${config.name}": route53Zones needs route53Provider.`);
    }
    const authorization = new CertificateManagerDnsAuthorization(
      scope,
      `cert-dnsauth-${config.id}-${idPart(domain)}`,
      {
        provider,
        name: authorizationName,
        project: config.project,
        location: "global",
        domain,
        type: "PER_PROJECT_RECORD",
      },
    );

    // CNAME record that Google checks to issue and renew the certificate
    const record = authorization.dnsResourceRecord.get(0);
    // Route 53 zone (frontend public name) or Cloud DNS zone of the domain
    if (route53Zone && config.route53Provider) {
      const recordSet = new Route53Record(
        scope,
        `cert-dnsauth-rec-r53-${config.id}-${idPart(domain)}`,
        {
          provider: config.route53Provider,
          zoneId: route53Zone,
          name: record.name,
          type: record.type,
          ttl: 300,
          records: [record.data],
        },
      );
      return { authorization, recordSet };
    }
    if (!dnsZone) {
      throw new Error(`Global certificate "${config.name}" requires the Cloud DNS zone of ${domain}.`);
    }
    const recordSet = new DnsRecordSet(
      scope,
      `cert-dnsauth-rec-${config.id}-${idPart(domain)}`,
      {
        provider,
        project: dnsZone.project,
        managedZone: dnsZone.name,
        name: record.name,
        type: record.type,
        ttl: 300,
        rrdatas: [record.data],
      },
    );
    return { authorization, recordSet };
  });

  const cert = new CertificateManagerCertificate(scope, `cert-${config.id}`, {
    provider,
    name: config.name,
    project: config.project,
    location: "global",
    scope: "DEFAULT",
    managed: {
      domains,
      dnsAuthorizations: authorizations.map((a) => a.authorization.id),
    },
  });
  // Issuance starts once the certificate exists: create the records first
  addTerraformDependency(
    cert,
    authorizations.map((a) => a.recordSet),
  );

  return { certificate: cert, certificateId: cert.id };
}

/** Certificate map (global) with one entry per host name. */
export interface GlobalCertificateMapConfig {
  /** Construct ID suffix (Terraform address) */
  id: string;
  /** Certificate map resource name */
  name: string;
  project?: string;
  /** One entry per host name; certificateId is the certificate that serves it */
  entries: Array<{ hostname: string; certificateId: string }>;
}

/**
 * Global certificate map (Certificate Manager) of a global external
 * Application Load Balancer: the HTTPS proxy picks the certificate by host
 * name from the entries.
 */
export function createGoogleCertificateMap(
  scope: Construct,
  provider: GoogleProvider,
  config: GlobalCertificateMapConfig,
) {
  const map = new CertificateManagerCertificateMap(scope, `cert-map-${config.id}`, {
    provider,
    name: config.name,
    project: config.project,
  });

  for (const entry of config.entries) {
    // Entry names: lowercase letters, digits and hyphens, up to 63 characters
    const hostSlug = entry.hostname.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    new CertificateManagerCertificateMapEntry(
      scope,
      `cert-map-entry-${config.id}-${idPart(entry.hostname)}`,
      {
        provider,
        name: `${config.name}-${hostSlug}`.slice(0, 63).replace(/-+$/, ""),
        project: config.project,
        map: map.name,
        hostname: entry.hostname,
        certificates: [entry.certificateId],
      },
    );
  }

  return { map };
}
