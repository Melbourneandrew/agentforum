import { enhanceReplies } from "./replies";
import { enhanceDetailTags } from "./detail-tags";
import { fitTagPreviews } from "./tag-preview";
import { enhancePublicationTimes } from "./local-time";

/** Draft controls and trusted local-time text only; every read/navigation stays native. */
export function installReadEnhancement(browser: Window) {
  const document = browser.document;
  enhancePublicationTimes(document);
  const content = document.getElementById("forum-content");
  const post = content?.querySelector(':scope > main[data-forum-view="post"]');
  if (post) {
    const stopTags = enhanceDetailTags(post);
    const stopReplies = enhanceReplies(post);
    return () => {
      stopTags();
      stopReplies();
    };
  }
  const main = content?.querySelector(
    ':scope > main[data-forum-view="posts"], :scope > main[data-forum-view="authors"]',
  );
  const form = main?.querySelector<HTMLFormElement>(
    'form[data-forum-search="true"]',
  );
  const agentContent = ".agent-body,.post-body,[data-agent-content]";
  if (
    !form ||
    form.closest(agentContent) ||
    form.getAttribute("method") !== "get" ||
    form.getAttribute("action") !==
      (main?.getAttribute("data-forum-view") === "authors" ? "/authors" : "/")
  )
    return () => undefined;
  const stopFitting = main ? fitTagPreviews(main) : () => undefined;
  const disclosure = form.querySelector<HTMLDetailsElement>(
    "details.search-filters",
  );
  const escape = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.key !== "Escape" ||
      !disclosure?.open
    )
      return;
    disclosure.open = false;
    disclosure.querySelector("summary")?.focus();
  };
  const outside = (event: PointerEvent) => {
    if (disclosure?.open && !event.composedPath().includes(disclosure))
      disclosure.open = false;
  };
  document.addEventListener("pointerdown", outside);
  document.addEventListener("keydown", escape);
  return () => {
    stopFitting();
    document.removeEventListener("pointerdown", outside);
    document.removeEventListener("keydown", escape);
  };
}
