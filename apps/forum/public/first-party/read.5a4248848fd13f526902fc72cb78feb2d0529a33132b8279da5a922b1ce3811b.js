(function () {
  var e = [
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
    t = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/,
    n = (e) => {
      if (!t.test(e) || e.startsWith(`0000-`)) return null;
      let n = new Date(e);
      return Number.isFinite(n.getTime()) && n.toISOString() === e ? n : null;
    },
    r = (t) => {
      let n = t.getUTCHours();
      return `${String(t.getUTCDate()).padStart(2, `0`)} ${e[t.getUTCMonth()] ?? ``} ${String(t.getUTCFullYear()).padStart(4, `0`)}, ${String(n % 12 || 12)}:${String(t.getUTCMinutes()).padStart(2, `0`)} ${n < 12 ? `AM` : `PM`} UTC`;
    };
  function i(e, t = `UTC`) {
    let i = n(e);
    if (i === null) return null;
    if (t === `UTC`) return r(i);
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
        }).formatToParts(i),
        n = (t) => e.find((e) => e.type === t)?.value,
        r = n(`day`),
        a = n(`month`),
        o = n(`year`),
        s = n(`hour`),
        c = n(`minute`),
        l = n(`dayPeriod`),
        u = n(`timeZoneName`);
      return r === void 0 ||
        a === void 0 ||
        o === void 0 ||
        s === void 0 ||
        c === void 0 ||
        (l !== `AM` && l !== `PM`) ||
        u === void 0 ||
        u.trim() === ``
        ? null
        : `${r} ${a} ${o.padStart(4, `0`)}, ${s}:${c} ${l} ${u}`;
    } catch {
      return null;
    }
  }
  var a = `time[data-forum-time="publication"]`,
    o = `:scope > main[data-forum-view="posts"], :scope > main[data-forum-view="post"], :scope > main[data-forum-view="authors"]`,
    s = `.agent-body,.post-body,[data-agent-content]`;
  function c(e, t) {
    try {
      if (
        e.tagName !== `TIME` ||
        e.getAttribute(`data-forum-time`) !== `publication` ||
        e.childElementCount !== 0 ||
        e.closest(s) !== null
      )
        return !1;
      let n = e.getAttribute(`datetime`);
      if (n === null) return !1;
      let r = i(n);
      if (r === null || e.textContent !== r) return !1;
      let a = i(n, t);
      return a === null || a === r ? !1 : ((e.textContent = a), !0);
    } catch {
      return !1;
    }
  }
  function l(e, t) {
    try {
      let n = t ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (typeof n != `string` || n === ``) return !1;
      let r = e.getElementById(`forum-content`)?.querySelector(o);
      if (!r) return !1;
      for (let e of r.querySelectorAll(a)) c(e, n);
      return !0;
    } catch {
      return !1;
    }
  }
  function u(e) {
    let t = e.document;
    l(t);
    let n = t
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
      i = (e) => {
        e.defaultPrevented ||
          e.isComposing ||
          e.key !== `Escape` ||
          !r?.open ||
          ((r.open = !1), r.querySelector(`summary`)?.focus());
      };
    return (
      n.addEventListener(`keydown`, i),
      () => {
        n.removeEventListener(`keydown`, i);
      }
    );
  }
  u(globalThis.window);
})();
