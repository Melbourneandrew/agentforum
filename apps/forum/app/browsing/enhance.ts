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
  const add = form.querySelector<HTMLButtonElement>("[data-add-tag]");
  const tags = form.querySelector<HTMLElement>("[data-tag-controls]");
  const appendTag = () => {
    if (!tags) return;
    const index = tags.querySelectorAll('input[name="tagText"]').length;
    if (index >= 32) return;
    const label = document.createElement("label");
    label.textContent = `Tag ${String(index + 1)}`;
    const input = document.createElement("input");
    input.name = "tagText";
    input.setAttribute("aria-describedby", "tag-help");
    label.append(input);
    tags.append(label);
    input.focus();
    if (add) add.hidden = index + 1 >= 32;
  };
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
  if (add) {
    add.hidden = (tags?.querySelectorAll("input").length ?? 32) >= 32;
    add.addEventListener("click", appendTag);
  }
  form.addEventListener("keydown", escape);
  return () => {
    add?.removeEventListener("click", appendTag);
    form.removeEventListener("keydown", escape);
  };
}
