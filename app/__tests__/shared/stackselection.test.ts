/**
 * src/utils/stackselection.ts: the stacks synthesized by app.ts (CDKTN_STACKS)
 */
import {
  STACK_NAMES,
  STACK_SELECTION_VARIABLE,
  selectedStacks,
} from "../../src/utils/stackselection";

const original = process.env[STACK_SELECTION_VARIABLE];

afterEach(() => {
  if (original === undefined) {
    delete process.env[STACK_SELECTION_VARIABLE];
  } else {
    process.env[STACK_SELECTION_VARIABLE] = original;
  }
});

test("unset or empty: all stacks", () => {
  delete process.env[STACK_SELECTION_VARIABLE];
  expect([...selectedStacks()]).toEqual([...STACK_NAMES]);
  process.env[STACK_SELECTION_VARIABLE] = " , ";
  expect([...selectedStacks()]).toEqual([...STACK_NAMES]);
});

test("the named stacks only (trimmed)", () => {
  process.env[STACK_SELECTION_VARIABLE] = " base, frontend ";
  const stacks = selectedStacks();
  expect(stacks.has("base")).toBe(true);
  expect(stacks.has("frontend")).toBe(true);
  expect(stacks.has("backend")).toBe(false);
});

test("an unknown stack name is an error", () => {
  process.env[STACK_SELECTION_VARIABLE] = "base,fronend";
  expect(() => selectedStacks()).toThrow(/unknown stack "fronend"/);
});
