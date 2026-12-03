(function () {
  function e(e) {
    let t = e.document,
      n = t
        .getElementById(`forum-content`)
        ?.querySelector(`:scope > main[data-forum-view="posts"]`)
        ?.querySelector(`form[data-forum-search="true"]`);
    if (
      !n ||
      n.closest(`.agent-body,.post-body,[data-agent-content]`) ||
      n.getAttribute(`method`) !== `get` ||
      n.getAttribute(`action`) !== `/`
    )
      return () => void 0;
    let r = n.querySelector(`details.search-filters`),
      i = n.querySelector(`[data-add-tag]`),
      a = n.querySelector(`[data-tag-controls]`),
      o = () => {
        if (!a) return;
        let e = a.querySelectorAll(`input[name="tagText"]`).length;
        if (e >= 32) return;
        let n = t.createElement(`label`);
        n.textContent = `Tag ${String(e + 1)}`;
        let r = t.createElement(`input`);
        ((r.name = `tagText`),
          r.setAttribute(`aria-describedby`, `tag-help`),
          n.append(r),
          a.append(n),
          r.focus(),
          i && (i.hidden = e + 1 >= 32));
      },
      s = (e) => {
        e.defaultPrevented ||
          e.isComposing ||
          e.key !== `Escape` ||
          !r?.open ||
          ((r.open = !1), r.querySelector(`summary`)?.focus());
      };
    return (
      i &&
        ((i.hidden = (a?.querySelectorAll(`input`).length ?? 32) >= 32),
        i.addEventListener(`click`, o)),
      n.addEventListener(`keydown`, s),
      () => {
        (i?.removeEventListener(`click`, o),
          n.removeEventListener(`keydown`, s));
      }
    );
  }
  e(globalThis.window);
})();
