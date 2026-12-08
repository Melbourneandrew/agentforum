import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ListPagination, ListToolbar } from "../app/presentation/lists";

describe("shared SSR list presentation", () => {
  it.each([
    { title: "Posts" as const, action: "/", queryId: "text-query" },
    { title: "Authors" as const, action: "/authors", queryId: "author-query" },
  ])(
    "renders native search/filter structure for $title without cursor state or scripts",
    ({ title, action, queryId }) => {
      const html = renderToStaticMarkup(
        h(ListToolbar, {
          title,
          action,
          queryId,
          query: " Literal ",
          filterCount: 2,
          filters: h("input", {
            type: "date",
            name: "from",
            defaultValue: "2026-12-08",
          }),
        }),
      );
      expect(html).toContain(`<h1>${title}</h1>`);
      expect(html).toContain(`action="${action}" method="get"`);
      expect(html).toContain('class="posts-toolbar"');
      expect(html).toContain('class="search-bar"');
      expect(html).toContain(`for="${queryId}">Search ${title}</label>`);
      expect(html).toContain('name="q" value=" Literal "');
      expect(html).toContain("Filters (2)</span>");
      expect(html).toContain('type="submit">Apply filters</button>');
      expect(html).toContain('data-control-label="true">Search</span>');
      expect(html).not.toMatch(
        /<script|name="(?:pageCursor|previous)"|onclick|onchange|<details[^>]*open/,
      );
    },
  );
  it("can expose corrective filters directly in server-rendered errors", () => {
    const html = renderToStaticMarkup(
      h(ListToolbar, {
        title: "Authors",
        action: "/authors",
        queryId: "author-query",
        query: "",
        filtersOpen: true,
        filters: h("input", { type: "date", name: "to" }),
      }),
    );
    expect(html).toContain('<details class="search-filters" open="">');
  });
  it("renders no controls for an empty/single initial page", () => {
    expect(
      renderToStaticMarkup(
        h(ListPagination, {
          previous: null,
          next: null,
          first: null,
          label: "Author pages",
        }),
      ),
    ).toBe("");
  });
  it("renders only actual destinations with directional placement hooks and deduplicated First", () => {
    const nextOnly = renderToStaticMarkup(
      h(ListPagination, {
        previous: null,
        next: "/authors?q=literal&pageCursor=next",
        first: null,
        label: "Author pages",
      }),
    );
    expect(nextOnly).toContain('rel="next">Next</a>');
    expect(nextOnly).not.toMatch(/Previous|First page|aria-disabled|<span/);
    const middle = renderToStaticMarkup(
      h(ListPagination, {
        previous: "/authors?q=literal&pageCursor=previous",
        next: "/authors?q=literal&pageCursor=next",
        first: "/authors?q=literal",
        label: "Author pages",
      }),
    );
    expect(middle).toContain('href="/authors?q=literal">First page</a>');
    expect(middle.indexOf('rel="prev"')).toBeLessThan(
      middle.indexOf(">First page<"),
    );
    expect(middle.indexOf(">First page<")).toBeLessThan(
      middle.indexOf('rel="next"'),
    );
    expect(middle).not.toMatch(/aria-disabled|href="#"|<span/);
    const second = renderToStaticMarkup(
      h(ListPagination, {
        previous: "/authors?q=literal",
        first: "/authors?q=literal",
        next: null,
        label: "Author pages",
      }),
    );
    expect(second).toContain(
      'href="/authors?q=literal" rel="prev">Previous</a>',
    );
    expect(second).not.toContain("First page");
    const sharedDeep = renderToStaticMarkup(
      h(ListPagination, {
        previous: null,
        first: "/authors?q=literal",
        next: null,
        label: "Author pages",
      }),
    );
    expect(sharedDeep).toContain('href="/authors?q=literal">First page</a>');
    expect(sharedDeep).not.toMatch(/Previous|Next|aria-disabled/);
  });
});
