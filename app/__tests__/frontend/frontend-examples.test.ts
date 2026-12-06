/**
 * The committed frontend examples (src/config/frontend/**, all build: true) with the
 * committed commonsettings: only the enabled clouds create their part. In the
 * committed settings AWS and Google are disabled, Azure is enabled with dns on,
 * so the Azure example and the public name zone are created and the AWS and
 * Google parts are skipped (with a synthesis-time warning, see frontend-switch).
 */
import { synthCase } from "../../scripts/dev/synthMatrix";

const resourcesOf = (synth: any, type: string): [string, any][] =>
  Object.entries(synth.resource?.[type] ?? {});

test("committed settings: the Azure example and the public name zone, no AWS or Google site", () => {
  const synth = synthCase({ name: "frontend-examples-committed", overrides: {} }, "frontend");
  expect(resourcesOf(synth, "azurerm_storage_account_static_website")).toHaveLength(1);
  expect(resourcesOf(synth, "azurerm_application_gateway")).toHaveLength(1);
  const zones = resourcesOf(synth, "aws_route53_zone").map(([, z]) => z.name);
  expect(zones).toEqual(["feweb.tohonokai.com"]);
  expect(resourcesOf(synth, "aws_cloudfront_distribution")).toHaveLength(0);
  expect(resourcesOf(synth, "google_compute_global_forwarding_rule")).toHaveLength(0);
});
