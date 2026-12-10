// Keep the complete server-rendered list when the browser cannot measure it.
export function enhanceDetailTags(main: Element) {
  if (typeof globalThis.ResizeObserver === "undefined") return () => undefined;
  const cleanups: (() => void)[] = [];
  const groups = main.querySelectorAll<HTMLElement>(
    ":scope > article > .post-tags, :scope > .direct-replies > article > .post-tags",
  );
  for (const group of groups) {
    const chips = Array.from(
      group.querySelectorAll<HTMLElement>(":scope > .tag-chips > li"),
    );
    const label = group.querySelector<HTMLElement>(".detail-tag-label");
    const list = group.querySelector<HTMLElement>(":scope > .tag-chips");
    if (!chips.length || !label || !list) continue;
    const button = group.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "tag-disclosure";
    button.hidden = true;
    group.append(button);
    let expanded = false;
    let lastWidth = -1;
    const update = () => {
      chips.forEach((chip) => {
        chip.hidden = false;
      });
      group.classList.add("tags-collapsed");
      const groupGap = parseFloat(globalThis.getComputedStyle(group).columnGap);
      const available =
        group.clientWidth - label.getBoundingClientRect().width - groupGap;
      list.hidden = false;
      const chipGap = parseFloat(globalThis.getComputedStyle(list).columnGap);
      const widths = chips.map((chip) => chip.getBoundingClientRect().width);
      let used = widths.reduce(
        (sum, w) => sum + w,
        chipGap * (chips.length - 1),
      );
      let shown = chips.length;
      if (used > available) {
        button.hidden = false;
        do {
          shown--;
          used -= (widths[shown] ?? 0) + (shown ? chipGap : 0);
          const hidden = chips.length - shown;
          button.textContent = hidden >= 100 ? "99+" : "+" + String(hidden);
        } while (
          shown &&
          used + groupGap + button.getBoundingClientRect().width > available
        );
      } else {
        expanded = false;
        button.hidden = true;
      }
      group.classList.toggle("tags-collapsed", !expanded);
      button.setAttribute("aria-expanded", String(expanded));
      button.setAttribute(
        "aria-label",
        expanded
          ? "Show fewer tags"
          : `Show ${String(chips.length - shown)} more tags`,
      );
      if (expanded) button.textContent = "Show fewer tags";
      else {
        chips.slice(shown).forEach((chip) => {
          chip.hidden = true;
        });
        list.hidden = shown === 0;
      }
    };
    const toggle = () => {
      expanded = !expanded;
      update();
    };
    const observer = new globalThis.ResizeObserver(() => {
      const width = group.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      update();
    });
    observer.observe(group);
    button.addEventListener("click", toggle);
    update();
    void group.ownerDocument.fonts.ready.then(update);
    cleanups.push(() => {
      observer.disconnect();
      button.remove();
      group.classList.remove("tags-collapsed");
      list.hidden = false;
      chips.forEach((chip) => {
        chip.hidden = false;
      });
    });
  }
  return () => {
    cleanups.forEach((cleanup) => {
      cleanup();
    });
  };
}
