import { gcpPublicZoneNames } from "../config/publiczones";
import { resourceName } from "../utils/naming";

/**
 * Resource name of the public zone of a domain. Shared by the base stack
 * (creates the zone), the backend stack (looks it up) and the frontend stack.
 */
export function googlePublicZoneName(domain: string): string {
  return resourceName(
    gcpPublicZoneNames[domain],
    "google",
    "public-zone",
    domain.replace(/\./g, "-"),
  );
}
