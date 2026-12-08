/** Draft-only enhancement. Navigation, results, loading and history are native. */
export function installReadEnhancement(browser: Window) {
  const document = browser.document;
  const content = document.getElementById("forum-content");
  const main = content?.querySelector(':scope > main[data-forum-view="posts"]');
  const form = main?.querySelector<HTMLFormElement>(
    'form[data-forum-search="true"]',
  );
  const agentContent = ".agent-body,.post-body,[data-agent-content]";
  if (
    !form ||
    form.closest(agentContent) ||
    form.getAttribute("method") !== "get" ||
    form.getAttribute("action") !== "/"
  )
    return () => undefined;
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
  form.addEventListener("keydown", escape);
  return () => {
    form.removeEventListener("keydown", escape);
  };
}
