/**
 * src/utils/env.ts: comma-separated environment variables (ALERT_EMAILS,
 * AZURE_KEYVAULT_SECRETS_OFFICER_IDS, ...)
 */
import { envList } from "../../src/utils/env";

const NAME = "TEST_ENV_LIST";
const original = process.env[NAME];

afterEach(() => {
  if (original === undefined) {
    delete process.env[NAME];
  } else {
    process.env[NAME] = original;
  }
});

test("unset or empty: no items", () => {
  delete process.env[NAME];
  expect(envList(NAME)).toEqual([]);
  process.env[NAME] = "";
  expect(envList(NAME)).toEqual([]);
});

test("items are trimmed and empty items dropped", () => {
  process.env[NAME] = " a@example.com, ,b@example.com,";
  expect(envList(NAME)).toEqual(["a@example.com", "b@example.com"]);
});
