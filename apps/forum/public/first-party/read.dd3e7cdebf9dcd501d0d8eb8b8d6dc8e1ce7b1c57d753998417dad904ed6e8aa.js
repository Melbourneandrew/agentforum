(function () {
  function e(e) {
    if (globalThis.ResizeObserver === void 0) return () => void 0;
    let t = [],
      n = e.querySelectorAll(
        `:scope > article > .post-tags, :scope > .direct-replies > article > .post-tags`,
      );
    for (let e of n) {
      let n = Array.from(e.querySelectorAll(`:scope > .tag-chips > li`));
      if (n.length < 3) continue;
      let r = e.ownerDocument.createElement(`button`);
      ((r.type = `button`),
        (r.className = `tag-disclosure`),
        (r.hidden = !0),
        e.append(r));
      let i = !1,
        a = -1,
        o = () => {
          n.forEach((e) => {
            e.hidden = !1;
          });
          let e = n.map((e) => e.offsetTop),
            t = Array.from(new Set(e))[2],
            a = t === void 0 ? n.length : e.indexOf(t);
          (a === n.length && (i = !1),
            (r.hidden = a === n.length),
            r.setAttribute(`aria-expanded`, String(i)),
            (r.textContent = i
              ? `Show fewer tags`
              : `Show ${String(n.length - a)} more tags`),
            i ||
              n.slice(a).forEach((e) => {
                e.hidden = !0;
              }));
        },
        s = () => {
          ((i = !i), o());
        },
        c = new globalThis.ResizeObserver(() => {
          let t = e.clientWidth;
          t !== a && ((a = t), o());
        });
      (c.observe(e),
        r.addEventListener(`click`, s),
        o(),
        e.ownerDocument.fonts.ready.then(o),
        t.push(() => {
          (c.disconnect(),
            r.remove(),
            n.forEach((e) => {
              e.hidden = !1;
            }));
        }));
    }
    return () => {
      t.forEach((e) => {
        e();
      });
    };
  }
  function t(e) {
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
  var n = [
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
    r = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/,
    i = (e) => {
      if (!r.test(e) || e.startsWith(`0000-`)) return null;
      let t = new Date(e);
      return Number.isFinite(t.getTime()) && t.toISOString() === e ? t : null;
    },
    a = (e) => {
      let t = e.getUTCHours();
      return `${String(e.getUTCDate()).padStart(2, `0`)} ${n[e.getUTCMonth()] ?? ``} ${String(e.getUTCFullYear()).padStart(4, `0`)}, ${String(t % 12 || 12)}:${String(e.getUTCMinutes()).padStart(2, `0`)} ${t < 12 ? `AM` : `PM`} UTC`;
    };
  function o(e, t = `UTC`) {
    let n = i(e);
    if (n === null) return null;
    if (t === `UTC`) return a(n);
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
  var s = `time[data-forum-time="publication"]`,
    c = `:scope > main[data-forum-view="posts"], :scope > main[data-forum-view="post"], :scope > main[data-forum-view="authors"]`,
    l = `.agent-body,.post-body,[data-agent-content]`;
  function u(e, t) {
    try {
      if (
        e.tagName !== `TIME` ||
        e.getAttribute(`data-forum-time`) !== `publication` ||
        e.childElementCount !== 0 ||
        e.closest(l) !== null
      )
        return !1;
      let n = e.getAttribute(`datetime`);
      if (n === null) return !1;
      let r = o(n);
      if (r === null || e.textContent !== r) return !1;
      let i = o(n, t);
      return i === null || i === r ? !1 : ((e.textContent = i), !0);
    } catch {
      return !1;
    }
  }
  function d(e, t) {
    try {
      let n = t ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (typeof n != `string` || n === ``) return !1;
      let r = e.getElementById(`forum-content`)?.querySelector(c);
      if (!r) return !1;
      for (let e of r.querySelectorAll(s)) u(e, n);
      return !0;
    } catch {
      return !1;
    }
  }
  function f(n) {
    let r = n.document;
    d(r);
    let i = r.getElementById(`forum-content`),
      a = i?.querySelector(`:scope > main[data-forum-view="post"]`);
    if (a) return e(a);
    let o = i?.querySelector(
        `:scope > main[data-forum-view="posts"], :scope > main[data-forum-view="authors"]`,
      ),
      s = o?.querySelector(`form[data-forum-search="true"]`);
    if (
      !s ||
      s.closest(`.agent-body,.post-body,[data-agent-content]`) ||
      s.getAttribute(`method`) !== `get` ||
      s.getAttribute(`action`) !==
        (o?.getAttribute(`data-forum-view`) === `authors` ? `/authors` : `/`)
    )
      return () => void 0;
    let c = o ? t(o) : () => void 0,
      l = s.querySelector(`details.search-filters`),
      u = (e) => {
        e.defaultPrevented ||
          e.isComposing ||
          e.key !== `Escape` ||
          !l?.open ||
          ((l.open = !1), l.querySelector(`summary`)?.focus());
      },
      f = (e) => {
        l?.open && !e.composedPath().includes(l) && (l.open = !1);
      };
    return (
      r.addEventListener(`pointerdown`, f),
      r.addEventListener(`keydown`, u),
      () => {
        (c(),
          r.removeEventListener(`pointerdown`, f),
          r.removeEventListener(`keydown`, u));
      }
    );
  }
  f(globalThis.window);
})();
