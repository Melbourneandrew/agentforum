(function () {
  function e(e) {
    let t = e.document
      .getElementById(`forum-content`)
      ?.querySelector(`:scope > main[data-forum-view="posts"]`)
      ?.querySelector(`form[data-forum-search="true"]`);
    if (
      !t ||
      t.closest(`.agent-body,.post-body,[data-agent-content]`) ||
      t.getAttribute(`method`) !== `get` ||
      t.getAttribute(`action`) !== `/`
    )
      return () => void 0;
    let n = t.querySelector(`details.search-filters`),
      r = (e) => {
        e.defaultPrevented ||
          e.isComposing ||
          e.key !== `Escape` ||
          !n?.open ||
          ((n.open = !1), n.querySelector(`summary`)?.focus());
      };
    return (
      t.addEventListener(`keydown`, r),
      () => {
        t.removeEventListener(`keydown`, r);
      }
    );
  }
  e(globalThis.window);
})();
