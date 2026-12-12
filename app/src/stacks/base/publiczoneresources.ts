import { Construct } from "constructs";
import { createAwsPublicZones } from "./publiczones/aws";
import { createAzurePublicZones } from "./publiczones/azure";
import { createGooglePublicZones } from "./publiczones/google";
import { PublicZones } from "../../shared/types";
import { Providers } from "../../providers/providers";

/**
 * Cross-cloud: the public DNS zones of every cloud (features.dns, listed in
 * src/config/publiczones.ts). Created by the base stack only; the backend stack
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
