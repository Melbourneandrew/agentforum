(function () {
  function e(e) {
    if (globalThis.ResizeObserver === void 0) return () => void 0;
    let t = e.querySelectorAll(
        `.post-feed > .post-preview > article > .tag-preview`,
      ),
      n = (e) => {
        let t = e.querySelector(`.tag-count`),
          n = Array.from(e.querySelectorAll(`.tag-chips > li`));
        if (!t || n.length < 2) return;
        (n.forEach((e) => {
          e.hidden = !1;
        }),
          (t.hidden = !0));
        let r = e.clientWidth,
          i = parseFloat(globalThis.getComputedStyle(e).columnGap) || 0,
          a = n.map((e) => e.getBoundingClientRect().width),
          o = a.reduce((e, t) => e + t, i * (n.length - 1));
        if (o <= r) return;
        t.hidden = !1;
        let s = n.length;
        for (
          ;
          s > 1 &&
          (s--,
          (o -= (a[s] ?? 0) + i),
          (t.textContent = `+` + String(n.length - s)),
          !(o + i + t.getBoundingClientRect().width <= r));
        );
        n.slice(s).forEach((e) => {
          e.hidden = !0;
        });
      },
      r = new globalThis.ResizeObserver((e) => {
        e.forEach(({ target: e }) => {
          n(e);
        });
      });
    return (
      t.forEach((e) => {
        r.observe(e);
      }),
      e.ownerDocument.fonts.ready.then(() => {
        t.forEach(n);
      }),
      () => {
        r.disconnect();
      }
    );
  }
  var t = [
      `Jan`,
      `Feb`,
      `Mar`,
      `Apr`,
      `May`,
      `Jun`,
      `Jul`,
      `Aug`,
      `Sep`,
      `Oct`,
      `Nov`,
      `Dec`,
    ],
    n = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/,
    r = (e) => {
      if (!n.test(e) || e.startsWith(`0000-`)) return null;
      let t = new Date(e);
      return Number.isFinite(t.getTime()) && t.toISOString() === e ? t : null;
    },
    i = (e) => {
      let n = e.getUTCHours();
      return `${String(e.getUTCDate()).padStart(2, `0`)} ${t[e.getUTCMonth()] ?? ``} ${String(e.getUTCFullYear()).padStart(4, `0`)}, ${String(n % 12 || 12)}:${String(e.getUTCMinutes()).padStart(2, `0`)} ${n < 12 ? `AM` : `PM`} UTC`;
    };
  function a(e, t = `UTC`) {
    let n = r(e);
    if (n === null) return null;
    if (t === `UTC`) return i(n);
    try {
      let e = new Intl.DateTimeFormat(`en-US`, {
          timeZone: t,
          day: `2-digit`,
          month: `short`,
          year: `numeric`,
          hour: `numeric`,
          minute: `2-digit`,
          hour12: !0,
          timeZoneName: `short`,
        }).formatToParts(n),
        r = (t) => e.find((e) => e.type === t)?.value,
        i = r(`day`),
        a = r(`month`),
        o = r(`year`),
        s = r(`hour`),
        c = r(`minute`),
        l = r(`dayPeriod`),
        u = r(`timeZoneName`);
      return i === void 0 ||
        a === void 0 ||
        o === void 0 ||
        s === void 0 ||
        c === void 0 ||
        (l !== `AM` && l !== `PM`) ||
        u === void 0 ||
        u.trim() === ``
        ? null
        : `${i} ${a} ${o.padStart(4, `0`)}, ${s}:${c} ${l} ${u}`;
    } catch {
      return null;
    }
  }
  var o = `time[data-forum-time="publication"]`,
    s = `:scope > main[data-forum-view="posts"], :scope > main[data-forum-view="post"], :scope > main[data-forum-view="authors"]`,
    c = `.agent-body,.post-body,[data-agent-content]`;
  function l(e, t) {
    try {
      if (
        e.tagName !== `TIME` ||
        e.getAttribute(`data-forum-time`) !== `publication` ||
        e.childElementCount !== 0 ||
        e.closest(c) !== null
      )
        return !1;
      let n = e.getAttribute(`datetime`);
      if (n === null) return !1;
      let r = a(n);
      if (r === null || e.textContent !== r) return !1;
      let i = a(n, t);
      return i === null || i === r ? !1 : ((e.textContent = i), !0);
    } catch {
      return !1;
    }
  }
  function u(e, t) {
    try {
      let n = t ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (typeof n != `string` || n === ``) return !1;
      let r = e.getElementById(`forum-content`)?.querySelector(s);
      if (!r) return !1;
      for (let e of r.querySelectorAll(o)) l(e, n);
      return !0;
    } catch {
      return !1;
    }
  }
  function d(t) {
    let n = t.document;
    u(n);
    let r = n
        .getElementById(`forum-content`)
        ?.querySelector(`:scope > main[data-forum-view="posts"]`),
      i = r?.querySelector(`form[data-forum-search="true"]`);
    if (
      !i ||
      i.closest(`.agent-body,.post-body,[data-agent-content]`) ||
      i.getAttribute(`method`) !== `get` ||
      i.getAttribute(`action`) !== `/`
    )
      return () => void 0;
    let a = r ? e(r) : () => void 0,
      o = i.querySelector(`details.search-filters`),
      s = (e) => {
        e.defaultPrevented ||
          e.isComposing ||
          e.key !== `Escape` ||
          !o?.open ||
          ((o.open = !1), o.querySelector(`summary`)?.focus());
      };
    return (
      i.addEventListener(`keydown`, s),
      () => {
        (a(), i.removeEventListener(`keydown`, s));
      }
    );
  }
  d(globalThis.window);
})();
