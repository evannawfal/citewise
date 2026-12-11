import { expect, test } from "vitest";

// Fails on purpose, to check that a pull request can be merged while CI is
// red. This pull request is closed without merging.
test("fails on purpose", () => {
  expect(1).toBe(2);
});
