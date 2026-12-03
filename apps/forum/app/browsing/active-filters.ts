import type { BrowseControls } from "./data.server";
import { encodeTagControl } from "./tag-control";
import { changedBrowseHref } from "./read-target";

/** Links remove committed predicates, never draft values or pagination tokens. */
export const activeBrowseFilters = (controls: BrowseControls) => {
  const params = new URLSearchParams({
    q: controls.q,
    author: controls.author,
    parent: controls.parent,
    tagMatch: controls.tagMatch,
    order: controls.order,
  });
  for (const tag of controls.tags) params.append("tag", tag);
  const filters: { key: string; label: string; href: string }[] = [];
  for (const [key, label] of [
    ["q", "Search"],
    ["author", "Author"],
    ["parent", "Replies to"],
    ["tagMatch", "Tag matching"],
    ["order", "Order"],
  ] as const) {
    const value = params.get(key);
    if (
      !value ||
      (key === "order" && value === "newest") ||
      (key === "tagMatch" && (value === "all" || controls.tags.length === 0))
    )
      continue;
    const next = new URLSearchParams(params);
    next.delete(key);
    // Removing the query also removes the now-invalid relevance ordering.
    if (key === "q" && controls.order === "relevance") next.delete("order");
    filters.push({
      key,
      label: `${label}: ${value}`,
      href: changedBrowseHref(next),
    });
  }
  controls.tags.forEach((tag, index) => {
    const next = new URLSearchParams(params);
    next.delete("tag");
    controls.tags.forEach((item, current) => {
      if (current !== index) next.append("tag", item);
    });
    filters.push({
      key: `tag-${String(index)}`,
      label: `Tag: ${encodeTagControl(tag)}`,
      href: changedBrowseHref(next),
    });
  });
  return filters;
};
