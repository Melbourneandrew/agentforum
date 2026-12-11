// Only sanitized, inert Markdown is clipped. Source links remain outside the preview.
export function enhanceReplies(main: Element) {
  if (typeof globalThis.ResizeObserver === "undefined") return () => undefined;
  const cleanups: (() => void)[] = [];
  for (const body of main.querySelectorAll<HTMLElement>(
    ":scope > .direct-replies > article > .post-content > .post-markdown",
  )) {
    const section = body.parentElement;
    if (!section) continue;
    const button = body.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "reply-disclosure";
    button.setAttribute("aria-controls", section.id);
    section.after(button);
    let expanded = false;
    const update = () => {
      const limit =
        parseFloat(globalThis.getComputedStyle(body).lineHeight) * 9;
      const long = body.scrollHeight > limit + 1;
      button.hidden = !long;
      button.textContent = expanded ? "Show less" : "Show more";
      button.setAttribute("aria-expanded", String(expanded));
      section.classList.toggle("reply-preview", long && !expanded);
    };
    button.onclick = () => {
      expanded = !expanded;
      update();
      if (!expanded && button.getBoundingClientRect().top < 0)
        section.scrollIntoView({ block: "start" });
    };
    const observer = new globalThis.ResizeObserver(update);
    observer.observe(body);
    update();
    cleanups.push(() => {
      observer.disconnect();
      button.remove();
      section.classList.remove("reply-preview");
    });
  }
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}
