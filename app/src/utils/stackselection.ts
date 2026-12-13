// ---------------------------------------------------------------------------
// Stacks synthesized by app.ts (CDKTN_STACKS)
//
// cdktn synthesizes every stack of the app, also when the command names only
// some of them (`cdktn deploy base frontend`): a configuration error of the
// backend then stops a frontend deploy. CDKTN_STACKS (comma-separated) limits
// the app to the named stacks, for example
//   CDKTN_STACKS=base,frontend cdktn deploy base frontend
// Unset or empty: all stacks.
// ---------------------------------------------------------------------------

import { envList } from "./env";

/** The stacks of the app, in deploy order */
export const STACK_NAMES = ["base", "backend", "frontend"] as const;
export type StackName = (typeof STACK_NAMES)[number];

/** Environment variable that selects the stacks */
export const STACK_SELECTION_VARIABLE = "CDKTN_STACKS";

const isStackName = (name: string): name is StackName =>
  (STACK_NAMES as readonly string[]).includes(name);

/**
 * The stacks named in CDKTN_STACKS (all stacks when it is unset or empty).
 * An unknown name is an error, so that a typo does not silently drop a stack.
 */
export function selectedStacks(): Set<StackName> {
  const names = envList(STACK_SELECTION_VARIABLE);
  if (names.length === 0) return new Set(STACK_NAMES);
  const unknown = names.filter((name) => !isStackName(name));
  if (unknown.length > 0) {
    throw new Error(
      `${STACK_SELECTION_VARIABLE}: unknown stack ${unknown.map((n) => `"${n}"`).join(", ")} ` +
        `(stacks: ${STACK_NAMES.join(", ")})`,
    );
  }
  return new Set(names.filter(isStackName));
}
