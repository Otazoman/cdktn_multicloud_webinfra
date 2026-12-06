import { Construct } from "constructs";
import { createAwsPublicZones } from "../backend/clouds/aws/dns";
import { createAzurePublicZones } from "../backend/clouds/azure/dns";
import { createGooglePublicZones } from "../backend/clouds/google/dns";
import { PublicZones } from "../backend/clouds/types";
import { Providers } from "../providers/providers";

/**
 * Cross-cloud: the public DNS zones of every cloud (features.dns, listed in
 * config/publiczones.ts). Created by the base stack only; the backend stack
 * looks them up by name.
 */
export const createPublicZoneResources = (
  scope: Construct,
  providers: Providers,
): PublicZones => ({
  aws: createAwsPublicZones(scope, providers.aws),
  google: createGooglePublicZones(scope, providers.google),
  azure: createAzurePublicZones(scope, providers.azure),
});
