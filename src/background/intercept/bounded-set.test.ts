import { expect, it } from "vitest";
import { BoundedSet } from "./bounded-set";

it("evicts the oldest entries first and refreshes re-added ones", () => {
  const s = new BoundedSet<string>(2);
  s.add("a").add("b").add("a").add("c");
  expect([...s]).toEqual(["a", "c"]);
});
