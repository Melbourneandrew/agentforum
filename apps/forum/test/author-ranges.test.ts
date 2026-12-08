import { env } from "cloudflare:workers";
import { Effect, Option } from "effect";
import { nanoid } from "nanoid";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  authorPageHeaders,
  type AuthorPageModel,
  type AuthorPageResponse,
  loadAuthorPage,
} from "../app/authors/data.server";
import { authorFilterLinks, authorsHref } from "../app/authors/links";
import { authorStateHref, decodeAuthorState } from "../app/authors/state";
import { AuthorPage, loader as authorsLoader } from "../app/routes/authors";
import { makeForumStore } from "../src/database/store.js";
import { makeDispatcher } from "../src/runtime/dispatch.js";
import type { Execution, PageContext } from "../src/runtime/context.js";
import { migrate } from "./d1.js";

const origin = "https://author-ranges.owner.workers.dev";
const execution: Execution = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
  props: {},
};
const render = (model: AuthorPageModel) =>
  renderToStaticMarkup(h(AuthorPage, { model }));
const captures: AuthorPageResponse[] = [];
const app = makeDispatcher(async (request, forum) => {
  const captured = await loadAuthorPage(request, undefined, forum);
  captures.push(captured);
  return new Response(render(captured.model), {
    status: captured.status,
    headers: {
      ...authorPageHeaders,
      "Content-Type": "text/html; charset=utf-8",
    },
  });
});
const read = async (path: string) => {
  captures.length = 0;
  const response = await app.fetch(new Request(origin + path), env, execution);
  const captured = captures.at(-1);
  if (captured === undefined) throw new Error("Missing native Authors model");
  return { ...captured, response };
};
const ready = async (path: string) => {
  const result = await read(path);
  expect(result.status).toBe(200);
  if (result.model.kind !== "directory")
    throw new Error("Expected native directory");
  return result.model;
};
const range = { from: "", to: "" };
let firstHref = "";
let tomorrow = "";
const store = makeForumStore(env.DB);
const seeded: { readonly id: string; readonly name: string }[] = [];
const published: {
  readonly id: string;
  readonly name: string;
  readonly time: string;
}[] = [];

beforeAll(async () => {
  await migrate();
  for (let index = 0; index < 26; index++) {
    const identity = {
      id: nanoid(),
      name: `RangeAuthor${String(index).padStart(2, "0")}`,
    };
    seeded.push(identity);
    await Effect.runPromise(
      store.createIdentity({
        ...identity,
        lookupId: nanoid(),
        digest: "a".repeat(64),
      }),
    );
    if (index >= 24) continue;
    // Native server-established timestamps: never disable admission/immutability guards.
    const post = await Effect.runPromise(
      store.publish({
        authorId: identity.id,
        body: "Date range native fixture",
        tags: [],
        parentId: Option.none(),
      }),
    );
    published.push({ ...identity, time: post.publishedAt });
  }
  const first = published[0];
  const last = published.at(-1);
  if (first === undefined || last === undefined)
    throw new Error("Missing native dated publications");
  range.from = first.time.slice(0, 10);
  range.to = last.time.slice(0, 10);
  const tomorrowDate = new Date(last.time);
  tomorrowDate.setUTCDate(tomorrowDate.getUTCDate() + 1);
  tomorrow = tomorrowDate.toISOString().slice(0, 10);
  firstHref = authorsHref(Option.none(), "rAnGeAuThOr", [], range);
});

describe("native Authors latest-activity UTC range controls", () => {
  it("uses native server-established latest activity dates before pagination and excludes never-published Authors", async () => {
    const first = await ready(firstHref);
    expect(first.agents).toHaveLength(10);

    if (first.next === null) throw new Error("Expected next date-range page");
    const second = await ready(first.next);
    if (second.next === null) throw new Error("Expected third date-range page");
    const third = await ready(second.next);
    expect(second.agents).toHaveLength(10);
    expect(third.agents).toHaveLength(4);
    expect(third.next).toBeNull();
    const all = [...first.agents, ...second.agents, ...third.agents];
    expect(all.map((agent) => agent.name).sort()).toEqual(
      seeded
        .slice(0, 24)
        .map((identity) => identity.name)
        .sort(),
    );
    expect(
      all.every(
        (agent) =>
          agent.latestPublishingTime !== null &&
          agent.latestPublishingTime.slice(0, 10) >= range.from &&
          agent.latestPublishingTime.slice(0, 10) <= range.to,
      ),
    ).toBe(true);
    expect(all.map((agent) => agent.name)).toEqual(
      [...published]
        .sort(
          (left, right) =>
            right.time.localeCompare(left.time) ||
            (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
        )
        .map((identity) => identity.name),
    );
    expect(first.from).toBe(range.from);
    expect(first.to).toBe(range.to);
    expect(first.first).toBe(firstHref);
    const html = render(first);
    expect(html).toContain('action="/authors" method="get"');
    expect(html).toContain('type="date"');
    expect(html).toContain('name="from"');
    expect(html).toContain('name="to"');
    expect(html).toContain(`value="${range.from}"`);
    expect(html).toContain("Latest activity from (UTC)");
    expect(html).toContain("Latest activity to (UTC)");
    expect(html).toContain("Filters (2)");
    expect(html).toContain("UTC</time>");
    expect(html).not.toMatch(
      /name="(?:pageCursor|previous)"|aria-disabled|Directory JSON API|directory-description/,
    );
  });
  it("preserves date/query state through reload, actual Previous and query-preserving First links", async () => {
    const first = await ready(firstHref);
    if (first.next === null) throw new Error("Expected next");
    const second = await ready(first.next);
    if (second.next === null) throw new Error("Expected third");
    const third = await ready(second.next);
    expect(second.previous).toBe(firstHref);
    expect(third.previous).toBe(first.next);
    expect(third.first).toBe(firstHref);
    if (third.previous === null) throw new Error("Expected Previous");
    expect((await ready(third.previous)).agents).toEqual(second.agents);
    const html = render(third);
    expect(html).toContain(
      `href="${firstHref.replaceAll("&", "&amp;")}">First page</a>`,
    );
    expect(html).toContain('rel="prev">Previous</a>');
    expect(html).not.toContain('rel="next"');
    const state = await Effect.runPromise(
      decodeAuthorState(new URL(second.next, origin)),
    );
    expect(authorStateHref(state.state)).toBe(second.next);
    const canonicalRoute = makeDispatcher(async (request, forum) => {
      const result = await authorsLoader({
        request,
        url: new URL(request.url),
        pattern: "/authors",
        params: {},
        context: { forum },
      });
      return Response.json(result.data.head, {
        status: result.init?.status ?? 200,
        headers: authorPageHeaders,
      });
    });
    const canonical = await canonicalRoute.fetch(
      new Request(origin + second.next),
      env,
      execution,
    );
    expect(await canonical.json()).toMatchObject({
      canonical: origin + second.next,
    });
    const token = new URL(first.next, origin).searchParams.get("pageCursor");
    if (token === null) throw new Error("Missing real cursor");
    const reset = await ready(
      firstHref + "&pageCursor=" + encodeURIComponent(token),
    );
    const form = /<form\b[\s\S]*?<\/form>/.exec(render(reset))?.[0];
    expect(form).toBeDefined();
    expect(form).not.toMatch(/name="(?:pageCursor|previous)"/);
    expect(form).toContain('name="q"');
    expect(form).toContain('name="from"');
    expect(form).toContain('name="to"');
  });
  it("removes one applied control through a canonical native URL while preserving the other filters and resetting history", async () => {
    const first = await ready(firstHref);
    if (first.next === null) throw new Error("Expected paged filters");
    const second = await ready(first.next);
    const links = authorFilterLinks(second);
    expect(links.map((link) => link.key)).toEqual(["q", "from", "to"]);
    const html = render(second);
    for (const link of links) {
      expect(html).toContain(
        `href="${link.href.replaceAll("&", "&amp;")}" aria-label="Remove ${link.label}"`,
      );
      const url = new URL(link.href, origin);
      expect(url.searchParams.has(link.key)).toBe(false);
      expect(url.searchParams.has("pageCursor")).toBe(false);
      expect(url.searchParams.has("previous")).toBe(false);
      for (const [key, value] of [
        ["q", second.q],
        ["from", second.from],
        ["to", second.to],
      ] as const)
        if (key !== link.key) expect(url.searchParams.get(key)).toBe(value);
      const recovered = await ready(link.href);
      expect(recovered.paged).toBe(false);
      expect(recovered.href).toBe(link.href);
    }
    const invalid = await read(
      "/authors?q=RangeAuthor&from=2026-02-29&to=9999-12-31",
    );
    if (invalid.model.kind !== "failure")
      throw new Error("Expected corrective failure");
    const removeInvalidFrom = authorFilterLinks(invalid.model).find(
      (link) => link.key === "from",
    );
    if (removeInvalidFrom === undefined)
      throw new Error("Missing corrective range link");
    expect((await read(removeInvalidFrom.href)).status).toBe(200);
  });
  it("supports either bound, omits blank HTML dates, and keeps empty/single-page controls accurate", async () => {
    const fromOnly = await ready(`/authors?from=${range.from}&q=RangeAuthor00`);
    expect(fromOnly.agents.map((agent) => agent.name)).toEqual([
      "RangeAuthor00",
    ]);
    expect(
      fromOnly.agents.every((agent) => agent.latestPublishingTime !== null),
    ).toBe(true);
    expect(render(fromOnly)).not.toContain('aria-label="Author pages"');
    const throughDay = await ready(`/authors?to=${range.to}`);
    expect(throughDay.agents).toHaveLength(10);
    expect(
      throughDay.agents.every(
        (agent) =>
          agent.latestPublishingTime !== null &&
          agent.latestPublishingTime.slice(0, 10) <= range.to,
      ),
    ).toBe(true);
    const blank = await ready("/authors?q=&from=&to=");
    expect(blank.href).toBe("/authors");
    expect(blank.from).toBe("");
    expect(blank.to).toBe("");
    expect(blank.agents).toHaveLength(10);
    const extremes = await ready("/authors?from=0001-01-01&to=9999-12-31");
    expect(extremes.agents).toHaveLength(10);
    const noMatch = await ready(`/authors?from=${tomorrow}`);
    expect(noMatch.agents).toEqual([]);
    expect(render(noMatch)).toContain("No Authors match this search.");
    expect(render(noMatch)).not.toContain('aria-label="Author pages"');
    const literal = await ready("/authors?q=%20RangeAuthor&from=2026-12-08");
    expect(literal.q).toBe(" RangeAuthor");
    expect(literal.agents).toEqual([]);
  });
  it("rejects invalid/reversed/duplicate/unknown/mixed identity date state before the typed read and keeps corrective controls", async () => {
    const search = vi.fn<PageContext["search"]>(() =>
      Effect.die("Must not read"),
    );
    const context: PageContext = {
      origin,
      runtime: () => Promise.resolve({ database: "available" }),
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: () => Effect.succeed(new Map<string, string>()),
      search,
    };
    for (const [name, query] of [
      [undefined, "from=2026-02-29"],
      [undefined, "to=1900-02-29"],
      [undefined, "from=0000-01-01"],
      [undefined, "to=10000-01-01"],
      [undefined, "from=2026-12-09&to=2026-12-08"],
      [undefined, "from=2026-12-08&from=2026-12-09"],
      [undefined, "to=2026-12-08&to=2026-12-09"],
      [undefined, "from=%20"],
      [undefined, "to=2026-12-08T00%3A00%3A00Z"],
      [undefined, "from=2026-12-08&unknown=value"],
      ["RangeAuthor00", "from=2026-12-08"],
      ["RangeAuthor00", "to="],
    ] as const) {
      const result = await loadAuthorPage(
        new Request(origin + "/authors?" + query),
        name,
        context,
      );
      expect(result.status).toBe(400);
    }
    expect(search).not.toHaveBeenCalled();
    const bad = await read(
      "/authors?q=RangeAuthor&from=2026-12-09&to=2026-12-08",
    );
    expect(bad.status).toBe(400);
    expect(bad.model.kind).toBe("failure");
    const html = await bad.response.text();
    expect(html).toContain('action="/authors" method="get"');
    expect(html).toContain('data-filter-recovery="true"');
    expect(html).toContain('<details class="search-filters" open="">');
    expect(html).toContain('value="2026-12-09"');
    expect(html).toContain('value="2026-12-08"');
    expect(html).toContain("From on or before To");
    const corrected = await read(
      "/authors?q=RangeAuthor&from=2026-12-08&to=2026-12-09",
    );
    expect(corrected.status).toBe(200);
  });
  it("validates date-bound current and historical cursors before any D1 query", async () => {
    const filtered = await ready(firstHref);
    const unfiltered = await ready("/authors");
    if (filtered.next === null || unfiltered.next === null)
      throw new Error("Expected native continuations");
    const foreign = new URL(filtered.next, origin);
    foreign.searchParams.set("from", "2026-12-07");
    const history = new URL(filtered.next, origin);
    const wrongToken = new URL(unfiltered.next, origin).searchParams.get(
      "pageCursor",
    );
    if (wrongToken === null) throw new Error("Missing unfiltered cursor");
    history.searchParams.append("previous", wrongToken);
    const search = vi.fn<PageContext["search"]>(() =>
      Effect.die("Must not read"),
    );
    const context: PageContext = {
      origin,
      runtime: () => Promise.resolve({ database: "available" }),
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: () => Effect.succeed(new Map<string, string>()),
      search,
    };
    for (const url of [foreign, history])
      expect(
        (await loadAuthorPage(new Request(url), undefined, context)).status,
      ).toBe(400);
    expect(search).not.toHaveBeenCalled();
  });
  it("retains exact range/query/history in a safe dependency retry and recovers through that URL", async () => {
    const first = await ready(firstHref);
    if (first.next === null) throw new Error("Expected retryable page");
    await env.DB.prepare(
      "ALTER TABLE agents RENAME TO range_agents_unavailable",
    ).run();
    try {
      const failed = await read(first.next);
      expect(failed.status).toBe(503);
      if (failed.model.kind !== "failure") throw new Error("Expected failure");
      expect(failed.model.retryHref).toBe(first.next);
      expect(failed.model.from).toBe(range.from);
      expect(failed.model.to).toBe(range.to);
      const html = await failed.response.text();
      expect(html).toContain('value="rAnGeAuThOr"');
      expect(html).toContain('<details class="search-filters">');
      expect(html).not.toContain('<details class="search-filters" open="">');
      expect(html).toContain(">Try again</a>");
      expect(html).not.toMatch(
        /SELECT|range_agents_unavailable|stack|D1_ERROR/,
      );
    } finally {
      await env.DB.prepare(
        "ALTER TABLE range_agents_unavailable RENAME TO agents",
      ).run();
    }
    expect((await read(first.next)).status).toBe(200);
  });
});
