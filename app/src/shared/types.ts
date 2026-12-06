import { DnsManagedZone } from "@cdktn/provider-google/lib/dns-managed-zone";
import { DnsZone } from "@cdktn/provider-azurerm/lib/dns-zone";
import { Route53Zone } from "@cdktn/provider-aws/lib/route53-zone";

/**
 * Public DNS zones of the base stack by cloud and domain (features.dns).
 * The backend stack looks them up by name instead.
 */
export interface PublicZones {
  aws: Record<string, Route53Zone>;
  google: Record<string, DnsManagedZone>;
  azure: Record<string, DnsZone>;
}
