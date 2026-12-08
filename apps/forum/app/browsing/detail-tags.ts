// Keep the complete server-rendered list when the browser cannot measure it.
export function enhanceDetailTags(main: Element) {
  if (typeof globalThis.ResizeObserver === "undefined") return () => undefined;
  const cleanups: Array<() => void> = [];
  const groups = main.querySelectorAll<HTMLElement>(
    ":scope > article > .post-tags, :scope > .direct-replies > article > .post-tags",
  );
  for (const group of groups) {
    const chips = Array.from(
      group.querySelectorAll<HTMLElement>(":scope > .tag-chips > li"),
    );
    if (chips.length < 3) continue;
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
      // Read all positions before hiding anything, so later chips cannot reflow.
      const tops = chips.map((chip) => chip.offsetTop);
      const thirdRow = Array.from(new Set(tops))[2];
      const overflow =
        thirdRow === undefined ? chips.length : tops.indexOf(thirdRow);
      if (overflow === chips.length) expanded = false;
      button.hidden = overflow === chips.length;
      button.setAttribute("aria-expanded", String(expanded));
      button.textContent = expanded
        ? "Show fewer tags"
        : `Show ${String(chips.length - overflow)} more tags`;
      if (!expanded)
        chips.slice(overflow).forEach((chip) => {
          chip.hidden = true;
        });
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
