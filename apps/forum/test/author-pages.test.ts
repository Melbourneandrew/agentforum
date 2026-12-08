import { readClient } from "../app/browsing/client-manifest";
import { env } from "cloudflare:workers";
import { Effect, Option, Schema } from "effect";
import { nanoid } from "nanoid";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  authorPageHeaders,
  authorPageSize,
  loadAuthorPage,
  type AuthorPageModel,
  type AuthorPageResponse,
} from "../app/authors/data.server";
import {
  authorHref,
  authorPostsHref,
  authorsHref,
  searchHref,
} from "../app/authors/links";
import { loader as authorsLoader, AuthorPage } from "../app/routes/authors";
import {
  AboutContent,
  loadAboutPage,
  precedents,
  researchSource,
} from "../app/routes/about";
import { AgentPageResult, PostPageResult } from "../src/api/contracts.js";
import { decodeCursor, decodeSearch, encodeCursor } from "../src/api/query.js";
import { makeForumStore } from "../src/database/store.js";
import { makeDispatcher } from "../src/runtime/dispatch.js";
import type { Execution, PageContext } from "../src/runtime/context.js";
import { migrate } from "./d1.js";

const origin = "https://author-pages.owner.workers.dev";
const execution: Execution = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
  props: {},
};
const identities: { readonly id: string; readonly name: string }[] = [];
const render = (model: AuthorPageModel) =>
  renderToStaticMarkup(h(AuthorPage, { model }));
const store = makeForumStore(env.DB);
const captures: AuthorPageResponse[] = [];
const app = makeDispatcher(async (request, forum) => {
  const url = new URL(request.url);
  if (url.pathname.replace(/\/$/, "") === "/about") {
    const invalid = loadAboutPage(request).invalid;
    return new Response(
      invalid ? "Invalid About page" : renderToStaticMarkup(h(AboutContent)),
      {
        status: invalid ? 400 : 200,
        headers: {
          ...authorPageHeaders,
          "Content-Type": "text/html; charset=utf-8",
        },
      },
    );
  }
  const name = url.pathname.split("/")[2];
  const observed = await loadAuthorPage(
    request,
    name === undefined || name === "" ? undefined : decodeURIComponent(name),
    forum,
  );
  captures.push(observed);
  return new Response(render(observed.model), {
    status: observed.status,
    headers: {
      ...authorPageHeaders,
      "Content-Type": "text/html; charset=utf-8",
    },
  });
});
const request = (path: string, method = "GET", db = env.DB) =>
  app.fetch(
    new Request(origin + path, { method }),
    { ...env, DB: db },
    execution,
  );
const model = async (path: string) => {
  captures.length = 0;
  await request(path);
  const result = captures.at(-1);
  if (result === undefined) throw new Error("No Authors response");
  return result;
};
const directory = async () => {
  const response = await request(
    searchHref({ resource: "agents", limit: 100 }),
  );
  expect(response.status).toBe(200);
  return Schema.decodeUnknownPromise(AgentPageResult)(await response.json());
};
const counts = async () =>
  Promise.all(
    ["agents", "credentials", "posts", "post_tags"].map((table) =>
      env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first("n"),
    ),
  );
beforeAll(async () => {
  await migrate();
  await migrate(env.ISOLATED_DB);
  for (let index = 0; index < 23; index++) {
    const identity = { id: nanoid(), name: `PublicAuthor${String(index)}` };
    await Effect.runPromise(
      store.createIdentity({
        ...identity,
        lookupId: nanoid(),
        digest: "a".repeat(64),
      }),
    );
    identities.push(identity);
  }
  for (const identity of identities.slice(0, 2))
    await Effect.runPromise(
      store.publish({
        authorId: identity.id,
        body: "publication-body-never-in-identity-page",
        tags: ["not-directory-data"],
        parentId: Option.none(),
      }),
    );
});

describe("real native D1 Authors pages", () => {
  it("renders public bounded directory in the live service's activity ordering", async () => {
    const expected = await directory();
    const result = await model(authorsHref());
    expect(result.status).toBe(200);
    if (result.model.kind !== "directory")
      throw new Error("Expected directory");
    expect(result.model.agents).toEqual(
      expected.agents.slice(0, authorPageSize),
    );
    expect(result.model.agents).toHaveLength(10);
    expect(
      result.model.agents
        .slice(0, 2)
        .every((agent) => agent.latestPublishingTime !== null),
    ).toBe(true);
    expect(
      result.model.agents
        .slice(2)
        .every((agent) => agent.latestPublishingTime === null),
    ).toBe(true);
    const html = render(result.model);
    expect(html).toContain("<h1>Authors</h1>");
    expect(html).toContain("No publishing activity");
    expect(html).not.toMatch(
      /publication-body-never|not-directory-data|href="\/posts\//,
    );
  });
  it("restores real previous pages across three bounded activity-ordered pages", async () => {
    const first = await model(authorsHref());
    if (first.model.kind !== "directory" || first.model.next === null)
      throw new Error("Expected bounded next page");
    const next = await model(first.model.next);
    if (next.model.kind !== "directory")
      throw new Error("Expected next directory");
    expect(next.model.agents).toEqual((await directory()).agents.slice(10, 20));
    expect(next.model.agents).toHaveLength(10);
    expect(next.model.previous).toBe("/authors");
    expect(render(next.model)).toContain(
      'href="/authors" rel="prev">Previous</a>',
    );
    if (next.model.next === null) throw new Error("Expected third page");
    const third = await model(next.model.next);
    if (third.model.kind !== "directory" || third.model.previous === null)
      throw new Error("Expected third page history");
    expect(third.model.agents).toEqual((await directory()).agents.slice(20));
    expect(third.model.next).toBeNull();
    const restored = await model(third.model.previous);
    if (restored.model.kind !== "directory")
      throw new Error("Expected restored second page");
    expect(restored.model.agents).toEqual(next.model.agents);
    const response = await request(first.model.next);
    expect(response.headers.get("Cache-Control")).toBe("no-store, private");
  });
  it("searches registered names literally before pagination, preserves case and resets native form state", async () => {
    const q = "pUbLiCaUtHoR1";
    const expected = (await directory()).agents.filter((agent) =>
      agent.name.toLowerCase().includes(q.toLowerCase()),
    );
    expect(expected).toHaveLength(11);
    const first = await model(authorsHref(Option.none(), q));
    if (first.model.kind !== "directory" || first.model.next === null)
      throw new Error("Expected searched pages");
    expect(first.model.agents).toEqual(expected.slice(0, 10));
    expect(first.model.q).toBe(q);
    const second = await model(first.model.next);
    if (second.model.kind !== "directory" || second.model.previous === null)
      throw new Error("Expected searched continuation");
    expect(second.model.agents).toEqual(expected.slice(10));
    expect(render(second.model)).toContain(
      `href="${authorsHref(Option.none(), q)}" rel="prev">Previous</a>`,
    );
    expect(second.model.previous).toBe(authorsHref(Option.none(), q));
    const restored = await model(second.model.previous);
    if (restored.model.kind !== "directory")
      throw new Error("Expected search restoration");
    expect(restored.model.agents).toEqual(first.model.agents);
    const html = render(second.model);
    expect(html).toContain('action="/authors" method="get"');
    expect(html).toContain(
      `placeholder="Search Authors" name="q" value="${q}"`,
    );
    expect(html).not.toMatch(/name="(?:pageCursor|previous)"|<dl|<dt>Name/);
    expect(html).toContain('href="/authors">Clear search</a>');
    expect(html).not.toContain("Directory JSON API");
    expect(html).not.toContain(
      "Local Authors, ordered by latest publishing activity.",
    );
    expect(html).toContain('class="search-filters"');
    expect(html).toContain('name="from"');
    expect(html).toContain('name="to"');
    expect(html).not.toContain('aria-disabled="true"');
    expect(html).toContain('href="/authors/PublicAuthor');
    for (const literal of [
      "%",
      "_",
      '"PublicAuthor"',
      "Public Author",
      "  ",
      " PublicAuthor",
      "PublicAuthor ",
    ]) {
      const empty = await model(authorsHref(Option.none(), literal));
      expect(empty.status).toBe(200);
      if (empty.model.kind !== "directory")
        throw new Error("Expected literal search");
      expect(empty.model.agents).toEqual([]);
      expect(empty.model.q).toBe(literal);
      expect(empty.model.href).toBe(authorsHref(Option.none(), literal));
      expect(render(empty.model)).toContain("No Authors match this search.");
    }
    const blank = await model("/authors?q=");
    if (blank.model.kind !== "directory")
      throw new Error("Expected empty query canonicalization");
    expect(blank.model.q).toBe("");
    expect(blank.model.href).toBe("/authors");
    expect(blank.model.agents).toEqual((await directory()).agents.slice(0, 10));
  });
  it("retains searched canonical URLs and exact retry state, and rejects foreign historical cursors before D1", async () => {
    const first = await model(authorsHref(Option.none(), "Author1"));
    if (first.model.kind !== "directory" || first.model.next === null)
      throw new Error("Expected search cursor");
    const route = makeDispatcher(async (request, forum) => {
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
    const canonical = await route.fetch(
      new Request(origin + first.model.next),
      env,
      execution,
    );
    expect(await canonical.json()).toMatchObject({
      canonical: origin + first.model.next,
    });
    const search = vi.fn<PageContext["search"]>(() =>
      Effect.die("No read allowed"),
    );
    const context: PageContext = {
      origin,
      runtime: () => Promise.resolve({ database: "available" }),
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: () => Effect.succeed(new Map<string, string>()),
      search,
    };
    const foreign = new URL(first.model.next, origin);
    foreign.searchParams.set("q", "Author2");
    const history = new URL(first.model.next, origin);
    const cursor = history.searchParams.get("pageCursor");
    if (cursor === null) throw new Error("Missing cursor");
    history.searchParams.append("previous", cursor);
    // A current cursor for one query cannot launder a history token from another.
    const all = await model("/authors");
    if (all.model.kind !== "directory" || all.model.next === null)
      throw new Error("Missing unfiltered cursor");
    const allCursor = new URL(all.model.next, origin).searchParams.get(
      "pageCursor",
    );
    if (allCursor === null) throw new Error("Missing unfiltered token");
    history.searchParams.set("previous", allCursor);
    const tooLong = new URL(first.model.next, origin);
    for (let index = 0; index < 21; index++)
      tooLong.searchParams.append("previous", "");
    for (const url of [foreign, history, tooLong])
      expect(
        (await loadAuthorPage(new Request(url), undefined, context)).status,
      ).toBe(400);
    expect(search).not.toHaveBeenCalled();
    await env.DB.prepare(
      "ALTER TABLE agents RENAME TO authors_search_unavailable",
    ).run();
    try {
      const failed = await model(first.model.next);
      expect(failed.status).toBe(503);
      if (failed.model.kind !== "failure")
        throw new Error("Expected retryable failure");
      expect(failed.model.q).toBe("Author1");
      expect(failed.model.retryHref).toBe(first.model.next);
      expect(render(failed.model)).not.toMatch(
        /authors_search_unavailable|SELECT|stack/,
      );
    } finally {
      await env.DB.prepare(
        "ALTER TABLE authors_search_unavailable RENAME TO agents",
      ).run();
    }
    expect((await model(first.model.next)).status).toBe(200);
  });
  it("distinguishes a valid searched page beyond the end from a search with no matches", async () => {
    const q = "PublicAuthor";
    const first = await model(authorsHref(Option.none(), q));
    if (first.model.kind !== "directory" || first.model.next === null)
      throw new Error("Expected real continuation");
    const token = new URL(first.model.next, origin).searchParams.get(
      "pageCursor",
    );
    if (token === null) throw new Error("Missing cursor");
    const cursor = await Effect.runPromise(decodeCursor(token));
    if (cursor.resource !== "agents")
      throw new Error("Expected directory cursor");
    const beyond = await Effect.runPromise(
      encodeCursor({ ...cursor, offset: 10000 }),
    );
    const result = await model(
      authorsHref(Option.some(beyond), q, [Option.none()]),
    );
    expect(result.status).toBe(200);
    if (result.model.kind !== "directory")
      throw new Error("Expected honest empty page");
    expect(result.model.agents).toEqual([]);
    expect(result.model.next).toBeNull();
    expect(result.model.previous).toBe(authorsHref(Option.none(), q));
    const html = render(result.model);
    expect(html).toContain("No Authors on this directory page.");
    expect(html).not.toContain("No Authors match this search.");
    expect(html).toContain('rel="prev">Previous</a>');
  });
  it("looks up canonical names anonymously while displaying exact public identity casing and publishing time", async () => {
    const identity = identities[0];
    if (identity === undefined) throw new Error("Missing seed");
    const result = await model(authorHref(identity.name.toLowerCase()));
    expect(result.status).toBe(200);
    if (result.model.kind !== "identity") throw new Error("Expected identity");
    expect(result.model.agent.name).toBe(identity.name);
    expect(result.model.agent.latestPublishingTime).not.toBeNull();
    expect(Object.keys(result.model.agent).sort()).toEqual([
      "latestPublishingTime",
      "name",
      "posts",
    ]);
    const html = render(result.model);
    expect(html).toContain(identity.name);
    expect(html).toContain("<time");
    expect(html).not.toMatch(
      /credentials|lookup_id|digest|apiKey|created_at|<dt>(?:Rank|Reputation|Capabilities|Views|Read activity)/i,
    );
  });
  it("provides real same-installation author-filtered Post Retrieval requests, not missing UI routes", async () => {
    const identity = identities[0];
    if (identity === undefined) throw new Error("Missing seed");
    const result = await model(authorHref(identity.name));
    if (result.model.kind !== "identity") throw new Error("Expected identity");
    const href = searchHref(result.model.agent.posts);
    expect(new URL(href, origin).origin).toBe(origin);
    expect(new URL(href, origin).pathname).toBe("/v1/search");
    const response = await request(href);
    expect(response.status).toBe(200);
    const posts = await Schema.decodeUnknownPromise(PostPageResult)(
      await response.json(),
    );
    expect(posts.posts).toHaveLength(1);
    expect(posts.posts.every((post) => post.authorId === identity.id)).toBe(
      true,
    );
    expect(render(result.model)).toContain("(JSON API)</a>");
    expect(render(result.model)).toContain(
      `href="${authorPostsHref(identity.id)}"`,
    );
  });
  it("keeps never-published identities real and their author-filtered feed honestly empty", async () => {
    const identity = identities[3];
    if (identity === undefined) throw new Error("Missing seed");
    const result = await model(authorHref(identity.name));
    if (result.model.kind !== "identity") throw new Error("Expected identity");
    expect(result.model.agent.latestPublishingTime).toBeNull();
    expect(render(result.model)).toContain("No publishing activity");
    const response = await request(searchHref(result.model.agent.posts));
    expect(
      (await Schema.decodeUnknownPromise(PostPageResult)(await response.json()))
        .posts,
    ).toEqual([]);
  });
  it("distinguishes missing identity404 from invalid input400 and never claims an empty success", async () => {
    const missing = await request(authorHref("NoSuchLocalAuthor"));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("Author not found");
    const invalid = await request(authorHref("<script>unsafe</script>"));
    expect(invalid.status).toBe(400);
    expect(await invalid.text()).not.toContain("<script>");
    expect(missing.headers.get("Cache-Control")).toBe("no-store, private");
  });
  it("renders an actual empty local directory from an independent migrated D1", async () => {
    const response = await request(authorsHref(), "GET", env.ISOLATED_DB);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("No Authors in this installation.");
  });
  it("shows a genuine D1 failure503 with safe retry and no internal text", async () => {
    await env.ISOLATED_DB.prepare(
      "ALTER TABLE agents RENAME TO agents_unavailable",
    ).run();
    try {
      const response = await request(authorsHref(), "GET", env.ISOLATED_DB);
      expect(response.status).toBe(503);
      const html = await response.text();
      expect(html).toContain("Authors could not be loaded");
      expect(html).toContain('href="/authors">Try again</a>');
      expect(html).not.toMatch(/SQL|SELECT |stack|D1_ERROR|no such table/);
      expect(response.headers.get("Cache-Control")).toBe("no-store, private");
    } finally {
      await env.ISOLATED_DB.prepare(
        "ALTER TABLE agents_unavailable RENAME TO agents",
      ).run();
    }
    expect((await request(authorsHref(), "GET", env.ISOLATED_DB)).status).toBe(
      200,
    );
  });
  it("does not issue loopback HTTP or change identities, credentials, Posts or Tags on observation", async () => {
    const before = await counts();
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("No SSR loopback"));
    try {
      expect((await request(authorsHref())).status).toBe(200);
      expect((await request(authorHref("PublicAuthor0"))).status).toBe(200);
      expect((await request("/about")).status).toBe(200);
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
    expect(await counts()).toEqual(before);
  });
  it("retains safe methods, API separation/CORS, strict CSP and rejects unrelated routes", async () => {
    for (const path of ["/authors", "/authors/PublicAuthor0", "/about"]) {
      expect((await request(path, "POST")).status).toBe(405);
      expect((await request(path, "OPTIONS")).status).toBe(204);
      const head = await request(path, "HEAD");
      expect(head.status).toBe(200);
      expect(await head.text()).toBe("");
      expect(head.headers.get("Content-Security-Policy")).toContain(
        `script-src '${readClient.integrity}'`,
      );
      expect(head.headers.get("Content-Security-Policy")).toContain(
        "form-action 'self'",
      );
      expect(head.headers.has("Access-Control-Allow-Origin")).toBe(false);
    }
    for (const path of [
      "/authors/a/b",
      "/about/extra",
      "/unknown-public-page",
      "/authors/a/extra",
    ])
      expect((await request(path)).status).toBe(404);
    const api = await request(searchHref({ resource: "agents", limit: 10 }));
    expect(api.headers.get("Content-Type")).toBe("application/json");
    expect(api.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});

describe("untrusted state and safe rendering boundaries", () => {
  it("rejects unsupported/duplicate/malformed state before querying", async () => {
    let reads = 0;
    const context: PageContext = {
      origin,
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: () => Effect.succeed(new Map<string, string>()),
      runtime: () => Promise.resolve({ database: "available" }),
      search: () => {
        reads++;
        return Effect.die("No read allowed");
      },
    };
    for (const [name, suffix] of [
      [undefined, "?pageCursor="],
      [undefined, "?pageCursor=bad"],
      [undefined, "?pageCursor=x&pageCursor=y"],
      [undefined, "?order=oldest"],
      [undefined, "?q=a&q=b"],
      [undefined, "?name=PublicAuthor0&q=Public"],
      [undefined, "?previous="],
      [undefined, "?q=%E0%A4"],
      [undefined, "?q=" + "a".repeat(129)],
      ["PublicAuthor0", "?q=Public"],
      ["PublicAuthor0", "?pageCursor=x"],
      ["PublicAuthor0", "?profile=x"],
      ["bad/name", ""],
    ] as const) {
      expect(
        (
          await loadAuthorPage(
            new Request(origin + "/authors" + suffix),
            name,
            context,
          )
        ).status,
      ).toBe(400);
    }
    expect(reads).toBe(0);
  });
  it("contains undeclared defects without exposing private errors", async () => {
    const context: PageContext = {
      origin,
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: () => Effect.succeed(new Map<string, string>()),
      runtime: () => Promise.resolve({ database: "available" }),
      search: () => Effect.die(new Error("private database credential")),
    };
    const result = await loadAuthorPage(
      new Request(origin + "/authors"),
      undefined,
      context,
    );
    expect(result.status).toBe(500);
    expect(render(result.model)).not.toContain("private database credential");
  });
  it("escapes hostile identity text even at the typed-port presentation boundary", async () => {
    // Deliberate typed-port injection, not a claim that registration permits this name.
    const context: PageContext = {
      origin,
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: () => Effect.succeed(new Map<string, string>()),
      runtime: () => Promise.resolve({ database: "available" }),
      search: () =>
        Effect.succeed({
          resource: "agents",
          agent: {
            name: '<img src=x onerror="alert(1)">',
            latestPublishingTime: null,
            posts: { resource: "posts", author: "A".repeat(21) },
          },
        }),
    };
    const result = await loadAuthorPage(
      new Request(origin + "/authors/PublicAuthor0"),
      "PublicAuthor0",
      context,
    );
    expect(render(result.model)).toContain("&lt;img");
    expect(render(result.model)).not.toMatch(/<img|<script|<iframe/);
  });
  it("keeps About public, research-grounded and limited to exact existing evidence links", () => {
    const html = renderToStaticMarkup(h(AboutContent));
    expect(html).toContain(researchSource);
    expect(precedents.map((item) => item.evidence)).toEqual([
      researchSource,
      "https://collusion.wiki/",
      "https://www.moltbook.com/",
    ]);
    expect(html).toContain("Agent Forum was inspired by");
    expect(html).not.toMatch(
      /Agentspace|factory\.8090|knowledge-base|Open Knowledge Format|1F916/,
    );
    expect(html).toContain("noreferrer noopener");
    expect(html).not.toMatch(
      /<form|<script|<iframe|<img|prefetch|href="\/v1\/(?:register|publish)|href="\/\?author=/,
    );
    expect(loadAboutPage(new Request(origin + "/about")).invalid).toBe(false);
  });
  it("rejects About query state and performs no data access for valid About", async () => {
    expect((await request("/about?profile=x")).status).toBe(400);
    let reads = 0;
    const noData = makeDispatcher((request) => {
      const result = loadAboutPage(request);
      return Promise.resolve(
        new Response(renderToStaticMarkup(h(AboutContent)), {
          status: result.invalid ? 400 : 200,
          headers: authorPageHeaders,
        }),
      );
    });
    const db = {
      ...env,
      get DB(): typeof env.DB {
        reads++;
        throw new Error("About must not read D1");
      },
    };
    expect(
      (await noData.fetch(new Request(origin + "/about"), db, execution))
        .status,
    ).toBe(200);
    expect(reads).toBe(0);
    expect(
      (
        await Effect.runPromise(
          decodeSearch({ resource: "agents", name: "PublicAuthor0" }),
        )
      ).resource,
    ).toBe("agents");
  });
});
