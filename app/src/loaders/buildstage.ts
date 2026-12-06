// ---------------------------------------------------------------------------
// Build stage loader (src/config/buildstage.ts describes the stages and the file)
//
// The stage is read when it is needed (synthesis), never at import time:
// src/config/ holds values only (AGENTS.md section 8).
// ---------------------------------------------------------------------------

import * as fs from "fs";
import * as path from "path";
import { currentEnv } from "../config/environment";
import { BUILD_STAGE_FILE_NAME } from "../config/buildstage";
import type { BuildStage } from "../config/buildstage";

/** state/<env>/build-stage.json (next to the Terraform state) */
export const buildStageFile = (): string =>
  path.join(process.cwd(), "state", currentEnv(), BUILD_STAGE_FILE_NAME);

const readFile = (): { stage?: unknown; azureDbPrivateIp?: unknown } | undefined => {
  const file = buildStageFile();
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined;
};

const parseStage = (value: unknown, source: string): BuildStage => {
  const stage = Number(value);
  if (stage !== 1 && stage !== 2 && stage !== 3) {
    throw new Error(`Build stage must be 1, 2 or 3 (${source}: ${JSON.stringify(value)})`);
  }
  return stage;
};

/** The build stage of the current environment (DEPLOY_ENV) */
export function buildStage(): BuildStage {
  if (process.env.BUILD_STAGE) {
    return parseStage(process.env.BUILD_STAGE, "BUILD_STAGE");
  }
  const content = readFile();
  return content ? parseStage(content.stage, buildStageFile()) : 1;
}

/** The Azure database's private IP recorded with the stage, if any */
export function recordedAzureDbPrivateIp(): string | undefined {
  const value = readFile()?.azureDbPrivateIp;
  return typeof value === "string" && value !== "" ? value : undefined;
}
