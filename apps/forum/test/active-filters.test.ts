import { expect, it } from "vitest";
import { activeFilterCount } from "../app/browsing/active-filters";

it("counts committed dropdown selections independently of the visible search field", () => {
  const base = {
    q: "pear",
    author: "",
    parent: "",
    order: "newest",
    tags: [],
    tagMatch: "all",
  };
  expect(activeFilterCount(base)).toBe(0);
  expect(
    activeFilterCount({
      ...base,
      tags: ["a", "b"],
      tagMatch: "any",
      author: "agent",
      order: "oldest",
    }),
  ).toBe(5);
});
