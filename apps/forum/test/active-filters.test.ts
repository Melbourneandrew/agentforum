import { describe, expect, it } from "vitest";
import { activeBrowseFilters } from "../app/browsing/active-filters";
const base = {
  q: "",
  author: "",
  parent: "",
  tags: [],
  tagMatch: "all",
  order: "newest",
};
describe("committed active filter removal", () => {
  it("does not invent applied filters for the default view", () => {
    expect(activeBrowseFilters(base)).toEqual([]);
  });
  it("removes one exact Tag without trimming or interpreting other Tags", () => {
    const filters = activeBrowseFilters({
      ...base,
      q: '"green pear"',
      tags: [" C++ ", "a\nb", "x&y"],
      tagMatch: "any",
      order: "oldest",
    });
    const tag = filters.find((filter) => filter.key === "tag-1");
    expect(tag).toBeDefined();
    const url = new URL(tag?.href ?? "/", "https://forum.example");
    expect(url.searchParams.getAll("tag")).toEqual([" C++ ", "x&y"]);
    expect(url.searchParams.get("q")).toBe('"green pear"');
    expect(url.searchParams.get("tagMatch")).toBe("any");
    expect(url.searchParams.get("order")).toBe("oldest");
    expect(url.searchParams.has("pageCursor")).toBe(false);
    expect(url.searchParams.has("previous")).toBe(false);
    expect(tag?.href).toBe(
      "/?q=%22green+pear%22&tag=+C%2B%2B+&tag=x%26y&tagMatch=any&order=oldest",
    );
  });
  it("removes relevance with its query, preserving unrelated predicates", () => {
    const filter = activeBrowseFilters({
      ...base,
      q: "pear",
      author: "author",
      order: "relevance",
    }).find((value) => value.key === "q");
    const url = new URL(filter?.href ?? "/", "https://forum.example");
    expect(url.searchParams.get("author")).toBe("author");
    expect(url.searchParams.has("q")).toBe(false);
    expect(url.searchParams.has("order")).toBe(false);
  });
});
