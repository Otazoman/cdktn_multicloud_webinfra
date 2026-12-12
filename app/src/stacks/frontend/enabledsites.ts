// ---------------------------------------------------------------------------
// Frontend sites that are built (src/config/commonsettings.ts, features.frontend)
//
// A cloud's static sites, and the gateways and load balancers of its sites,
// are created only when the cloud is enabled and its frontend feature is on
// (isFeatureEnabled(cloud, "frontend")) and the site has build: true. A built
// site of a cloud whose frontend is off is reported at synthesis and skipped:
// it is not an error. The references and duplicates are checked in every case
// by the orchestrators (src/stacks/frontend/<cloud>/staticsites.ts).
// ---------------------------------------------------------------------------

import { CloudId } from "../../config/commonsettings";
import { isFeatureEnabled } from "../../config/features";

/**
 * The sites of `cloud` with build: true, when the cloud's frontend feature is
 * on. Otherwise none, with a warning for each built site.
 */
export function enabledBuiltSites<T extends { name: string; build: boolean }>(
  cloud: CloudId,
  configFile: string,
  sites: readonly T[],
): T[] {
  const built = sites.filter((site) => site.build);
  if (isFeatureEnabled(cloud, "frontend")) {
    return built;
  }
  for (const site of built) {
    console.warn(
      `⚠️  Warning: ${cloud} frontend site "${site.name}" (${configFile}) has build: true, but ` +
        `clouds.${cloud} or its features.frontend is off (src/config/commonsettings.ts): it is not built.`,
    );
  }
  return [];
}
