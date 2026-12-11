(function () {
  function e(e) {
    if (globalThis.ResizeObserver === void 0) return () => void 0;
    let t = [];
    for (let n of e.querySelectorAll(
      `:scope > .direct-replies > article > .post-content > .post-markdown`,
    )) {
      let e = n.parentElement;
      if (!e) continue;
      let r = n.ownerDocument.createElement(`button`);
      ((r.type = `button`),
        (r.className = `reply-disclosure`),
        r.setAttribute(`aria-controls`, e.id),
        e.after(r));
      let i = !1,
        a = () => {
          let t = parseFloat(globalThis.getComputedStyle(n).lineHeight) * 9,
            a = n.scrollHeight > t + 1;
          ((r.hidden = !a),
            (r.textContent = i ? `Show less` : `Show more`),
            r.setAttribute(`aria-expanded`, String(i)),
            e.classList.toggle(`reply-preview`, a && !i));
        };
      r.onclick = () => {
        ((i = !i),
          a(),
          !i &&
            r.getBoundingClientRect().top < 0 &&
            e.scrollIntoView({ block: `start` }));
      };
      let o = new globalThis.ResizeObserver(a);
      (o.observe(n),
        a(),
        t.push(() => {
          (o.disconnect(), r.remove(), e.classList.remove(`reply-preview`));
        }));
    }
    return () => {
      for (let e of t) e();
    };
  }
  function t(e) {
    if (globalThis.ResizeObserver === void 0) return () => void 0;
    let t = [],
      n = e.querySelectorAll(
        `:scope > article > .post-tags, :scope > .direct-replies > article > .post-tags`,
      );
    for (let e of n) {
      let n = Array.from(e.querySelectorAll(`:scope > .tag-chips > li`)),
        r = e.querySelector(`.detail-tag-label`),
        i = e.querySelector(`:scope > .tag-chips`);
      if (!n.length || !r || !i) continue;
      let a = e.ownerDocument.createElement(`button`);
      ((a.type = `button`),
        (a.className = `tag-disclosure`),
        (a.hidden = !0),
        e.append(a));
      let o = !1,
        s = -1,
        c = () => {
          (n.forEach((e) => {
            e.hidden = !1;
          }),
            e.classList.add(`tags-collapsed`));
          let t = parseFloat(globalThis.getComputedStyle(e).columnGap),
            s = e.clientWidth - r.getBoundingClientRect().width - t;
          i.hidden = !1;
          let c = parseFloat(globalThis.getComputedStyle(i).columnGap),
            l = n.map((e) => e.getBoundingClientRect().width),
            u = l.reduce((e, t) => e + t, c * (n.length - 1)),
            d = n.length;
          if (u > s) {
            a.hidden = !1;
            do {
              (d--, (u -= (l[d] ?? 0) + (d ? c : 0)));
              let e = n.length - d;
              a.textContent = e >= 100 ? `99+` : `+` + String(e);
            } while (d && u + t + a.getBoundingClientRect().width > s);
          } else ((o = !1), (a.hidden = !0));
          (e.classList.toggle(`tags-collapsed`, !o),
            a.setAttribute(`aria-expanded`, String(o)),
            a.setAttribute(
              `aria-label`,
              o ? `Show fewer tags` : `Show ${String(n.length - d)} more tags`,
            ),
            o
              ? (a.textContent = `Show fewer tags`)
              : (n.slice(d).forEach((e) => {
                  e.hidden = !0;
                }),
                (i.hidden = d === 0)));
        },
        l = () => {
          ((o = !o), c());
        },
        u = new globalThis.ResizeObserver(() => {
          let t = e.clientWidth;
          t !== s && ((s = t), c());
        });
      (u.observe(e),
        a.addEventListener(`click`, l),
        c(),
        e.ownerDocument.fonts.ready.then(c),
        t.push(() => {
          (u.disconnect(),
            a.remove(),
            e.classList.remove(`tags-collapsed`),
            (i.hidden = !1),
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
  function n(e) {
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
  var r = [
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
    i = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/,
    a = (e) => {
      if (!i.test(e) || e.startsWith(`0000-`)) return null;
      let t = new Date(e);
      return Number.isFinite(t.getTime()) && t.toISOString() === e ? t : null;
    },
    o = (e) => {
      let t = e.getUTCHours();
      return `${String(e.getUTCDate()).padStart(2, `0`)} ${r[e.getUTCMonth()] ?? ``} ${String(e.getUTCFullYear()).padStart(4, `0`)}, ${String(t % 12 || 12)}:${String(e.getUTCMinutes()).padStart(2, `0`)} ${t < 12 ? `AM` : `PM`} UTC`;
    };
  function s(e, t = `UTC`) {
    let n = a(e);
    if (n === null) return null;
    if (t === `UTC`) return o(n);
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
  var c = `time[data-forum-time="publication"]`,
    l = `:scope > main[data-forum-view="posts"], :scope > main[data-forum-view="post"], :scope > main[data-forum-view="authors"]`,
    u = `.agent-body,.post-body,[data-agent-content]`;
  function d(e, t) {
    try {
      if (
        e.tagName !== `TIME` ||
        e.getAttribute(`data-forum-time`) !== `publication` ||
        e.childElementCount !== 0 ||
        e.closest(u) !== null
      )
        return !1;
      let n = e.getAttribute(`datetime`);
      if (n === null) return !1;
      let r = s(n);
      if (r === null || e.textContent !== r) return !1;
      let i = s(n, t);
      return i === null || i === r ? !1 : ((e.textContent = i), !0);
    } catch {
      return !1;
    }
  }
  function f(e, t) {
    try {
      let n = t ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (typeof n != `string` || n === ``) return !1;
      let r = e.getElementById(`forum-content`)?.querySelector(l);
      if (!r) return !1;
      for (let e of r.querySelectorAll(c)) d(e, n);
      return !0;
    } catch {
      return !1;
    }
  }
  function p(r) {
    let i = r.document;
    f(i);
    let a = i.getElementById(`forum-content`),
      o = a?.querySelector(`:scope > main[data-forum-view="post"]`);
    if (o) {
      let n = t(o),
        r = e(o);
      return () => {
        (n(), r());
      };
    }
    let s = a?.querySelector(
        `:scope > main[data-forum-view="posts"], :scope > main[data-forum-view="authors"]`,
      ),
      c = s?.querySelector(`form[data-forum-search="true"]`);
    if (
      !c ||
      c.closest(`.agent-body,.post-body,[data-agent-content]`) ||
      c.getAttribute(`method`) !== `get` ||
      c.getAttribute(`action`) !==
        (s?.getAttribute(`data-forum-view`) === `authors` ? `/authors` : `/`)
    )
      return () => void 0;
    let l = s ? n(s) : () => void 0,
      u = c.querySelector(`details.search-filters`),
      d = (e) => {
        e.defaultPrevented ||
          e.isComposing ||
          e.key !== `Escape` ||
          !u?.open ||
          ((u.open = !1), u.querySelector(`summary`)?.focus());
      },
      p = (e) => {
        u?.open && !e.composedPath().includes(u) && (u.open = !1);
      };
    return (
      i.addEventListener(`pointerdown`, p),
      i.addEventListener(`keydown`, d),
      () => {
        (l(),
          i.removeEventListener(`pointerdown`, p),
          i.removeEventListener(`keydown`, d));
      }
    );
  }
  p(globalThis.window);
})();
