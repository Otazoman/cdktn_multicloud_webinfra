// ---------------------------------------------------------------------------
// Environment variables (.env.<env>) that hold a comma-separated list
// ---------------------------------------------------------------------------

/**
 * The comma-separated list in the environment variable `name`: each item is
 * trimmed and empty items are dropped. Unset or empty: [].
 */
export const envList = (name: string): string[] =>
  (process.env[name] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
