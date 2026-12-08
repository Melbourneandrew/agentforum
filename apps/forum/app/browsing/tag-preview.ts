// The server leaves one chip and a working link when scripts are unavailable.
export function fitTagPreviews(main: Element) {
  if (typeof globalThis.ResizeObserver === "undefined") return () => undefined;
  const rows = main.querySelectorAll<HTMLElement>(
    ".post-feed > .post-preview > article > .tag-preview",
  );
  const fit = (row: HTMLElement) => {
    const count = row.querySelector<HTMLAnchorElement>(".tag-count");
    const chips = Array.from(
      row.querySelectorAll<HTMLElement>(".tag-chips > li"),
    );
    if (!count || chips.length < 2) return;
    chips.forEach((chip) => {
      chip.hidden = false;
    });
    count.hidden = true;
    const width = row.clientWidth;
    const gap = parseFloat(globalThis.getComputedStyle(row).columnGap) || 0;
    const widths = chips.map((chip) => chip.getBoundingClientRect().width);
    let used = widths.reduce((a, b) => a + b, gap * (chips.length - 1));
    if (used <= width) return;
    count.hidden = false;
    let shown = chips.length;
    while (shown > 1) {
      shown--;
      used -= (widths[shown] ?? 0) + gap;
      count.textContent = "+" + String(chips.length - shown);
      if (used + gap + count.getBoundingClientRect().width <= width) break;
    }
    chips.slice(shown).forEach((chip) => {
      chip.hidden = true;
    });
  };
  const observer = new globalThis.ResizeObserver((entries) => {
    entries.forEach(({ target }) => {
      fit(target as HTMLElement);
    });
  });
  rows.forEach((row) => {
    observer.observe(row);
  });
  void main.ownerDocument.fonts.ready.then(() => {
    rows.forEach(fit);
  });
  return () => {
    observer.disconnect();
  };
}
