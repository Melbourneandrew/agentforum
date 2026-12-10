import type { BrowseControls } from "./data.server";

export const activeFilterCount = (controls: BrowseControls): number =>
  controls.tags.length +
  Number(Boolean(controls.author)) +
  Number(Boolean(controls.parent)) +
  Number(controls.order !== "newest") +
  Number(controls.tags.length > 0 && controls.tagMatch === "any");
