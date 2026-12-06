import { Construct } from "constructs";
import { DnsManagedZone } from "@cdktn/provider-google/lib/dns-managed-zone";
import { DnsZone } from "@cdktn/provider-azurerm/lib/dns-zone";
import { Route53Zone } from "@cdktn/provider-aws/lib/route53-zone";
import { CloudId } from "../../config/commonsettings";
import { Providers } from "../../providers/providers";
import { AwsResourcesOutput } from "./aws/types";
import { AzureResourcesOutput } from "./azure/types";
import { GoogleResourcesOutput } from "./google/types";

/**
 * Public DNS zones of the base stack by cloud and domain (features.dns).
 * The backend stack looks them up by name instead.
 */
export interface PublicZones {
  aws: Record<string, Route53Zone>;
  google: Record<string, DnsManagedZone>;
  azure: Record<string, DnsZone>;
}

/** Output of each cloud's orchestrator, keyed by cloud. */
export interface CloudOutputs {
  aws: AwsResourcesOutput;
  google: GoogleResourcesOutput;
  azure: AzureResourcesOutput;
}

/** Creates all per-cloud resources of one cloud. */
export type CloudModule<K extends CloudId> = (
  scope: Construct,
  providers: Providers,
) => CloudOutputs[K];

/**
 * Everything cross-cloud modules (VPN, private DNS) need, passed as a single
 * argument so that adding a cloud does not change their signatures.
 */
export interface CloudContext {
  scope: Construct;
  providers: Providers;
  outputs: CloudOutputs;
}
