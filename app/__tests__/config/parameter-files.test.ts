/**
 * The DB parameter files are referenced by path strings, not imports. They are
 * loaded with path.resolve(process.cwd(), <path>). The Azure and Google loaders
 * catch errors and silently drop the flags, so a wrong path only shows up as
 * missing parameters. This test checks that every referenced file exists and
 * loads with the same export the loaders use.
 */
import * as fs from "fs";
import * as path from "path";
import { auroraConfigs } from "../../src/config/backend/aws/aurorards/aurorards";
import { azureDatabaseConfig } from "../../src/config/backend/azure/azuredatabase/databases";
import { cloudSqlConfig } from "../../src/config/backend/google/cloudsql/cloudsql";

const PARAMETER_FILE_KEYS = [
  "dbClusterParameterGroupParametersFile", // AWS Aurora (aurorards.ts)
  "configurationParametersFile", // Azure PostgreSQL (databases.ts)
  "databaseFlagsFile", // Google Cloud SQL (cloudsql.ts)
];

const EXPECTED_FILES = [
  "src/config/backend/aws/aurorards/aurora-postgres-cluster-parameters.ts",
  "src/config/backend/azure/azuredatabase/postgres-parameters.ts",
  "src/config/backend/google/cloudsql/postgres-parameters.ts",
];

function referencedParameterFiles(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((item) => referencedParameterFiles(item, found));
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (PARAMETER_FILE_KEYS.includes(key) && typeof item === "string") {
        found.push(item);
      } else {
        referencedParameterFiles(item, found);
      }
    }
  }
  return found;
}

// Same resolution and export selection as the loaders in
// src/constructs/relationaldatabase/*.ts
function loadParameterFile(filePath: string): unknown {
  const absolutePath = path.resolve(process.cwd(), filePath);
  const module = require(absolutePath);
  return module.default || module[Object.keys(module)[0]];
}

describe("DB parameter files referenced by path", () => {
  const referenced = referencedParameterFiles({
    auroraConfigs,
    azureDatabaseConfig,
    cloudSqlConfig,
  });

  test("the config references exactly the expected files", () => {
    expect([...referenced].sort()).toEqual([...EXPECTED_FILES].sort());
  });

  test.each(EXPECTED_FILES)("%s exists and loads a non-empty list", (filePath) => {
    const absolutePath = path.resolve(process.cwd(), filePath);
    expect(fs.existsSync(absolutePath)).toBe(true);

    const parameters = loadParameterFile(filePath);
    expect(Array.isArray(parameters)).toBe(true);
    expect((parameters as unknown[]).length).toBeGreaterThan(0);
  });
});
