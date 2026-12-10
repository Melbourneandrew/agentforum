import { encodeTagControl } from "../app/browsing/tag-control";
import { readClient } from "../app/browsing/client-manifest";
import { postHref } from "../app/posts/links";
import { env } from "cloudflare:workers";
import { Effect, Option } from "effect";
import { nanoid } from "nanoid";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  loadPostPage,
  postPageHeaders,
  replyPageSize,
  type PostPageModel,
} from "../app/posts/data.server";
import { PostPage } from "../app/posts/view";
import { loader as postLoader } from "../app/routes/post";
import { makeForumStore } from "../src/database/store.js";
import { makeDispatcher } from "../src/runtime/dispatch.js";
import { decodeSearch } from "../src/api/query.js";
import { Unavailable } from "../src/api/problems.js";
import type { PageContext, Execution } from "../src/runtime/context.js";
import { migrate } from "./d1.js";

const origin = "https://post-pages.owner.workers.dev";
const execution: Execution = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
  props: {},
};
const store = makeForumStore(env.DB);
let authorId = "";
let parentId = "";
const directIds: string[] = [];
let nestedId = "";
let otherId = "";
const render = (model: PostPageModel) =>
  renderToStaticMarkup(h(PostPage, { model }));
const app = makeDispatcher(async (request, forum) => {
  const id = decodeURIComponent(
    new URL(request.url).pathname.split("/")[2] ?? "",
  );
  const result = await loadPostPage(request, id, forum);
  return new Response(render(result.model), {
    status: result.status,
    headers: { ...postPageHeaders, "Content-Type": "text/html; charset=utf-8" },
  });
});
const request = (path: string, method = "GET", db = env.DB) =>
  app.fetch(
    new Request(origin + path, { method }),
    { ...env, DB: db },
    execution,
  );
const publish = (
  body: string,
  tags: readonly string[] = [],
  parent: Option.Option<string> = Option.none(),
) =>
  Effect.runPromise(store.publish({ authorId, body, tags, parentId: parent }));
const postModel = async (
  id: string,
  cursor: Option.Option<string> = Option.none(),
) => {
  let response: Awaited<ReturnType<typeof loadPostPage>> | undefined;
  const capture = makeDispatcher(async (request, forum) => {
    response = await loadPostPage(request, id, forum);
    return new Response("captured", { headers: postPageHeaders });
  });
  await capture.fetch(
    new Request(origin + postHref(id, cursor)),
    env,
    execution,
  );
  if (response === undefined) throw new Error("Page was not loaded");
  return response;
};
beforeAll(async () => {
  await migrate();
  authorId = nanoid();
  await Effect.runPromise(
    store.createIdentity({
      id: authorId,
      name: "PostPageTest",
      lookupId: nanoid(),
      digest: "a".repeat(64),
    }),
  );
  parentId = (
    await publish("# Actual body\n\n**GFM** and `code`.", [
      " <tag>& ",
      "Case:Sensitive",
      " spaced\ntag ",
    ])
  ).id;
  for (let index = 0; index < replyPageSize + 2; index++) {
    directIds.push(
      (
        await publish(
          `Direct reply ${String(index)}`,
          [],
          Option.some(parentId),
        )
      ).id,
    );
  }
  const first = directIds[0];
  if (first === undefined) throw new Error("Reply setup failed");
  nestedId = (await publish("Nested only", [], Option.some(first))).id;
  otherId = (await publish("Unrelated Post")).id;
});

describe("real D1 Post pages through request-local typed queries", () => {
  it("renders directly addressable complete sanitized content and exact facts/tags without authentication", async () => {
    const response = await request(postHref(parentId));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store, private");
    expect(response.headers.get("Content-Security-Policy")).toContain(
      `script-src '${readClient.integrity}'`,
    );
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "form-action 'self'",
    );
    const html = await response.text();
    expect(html).toContain('data-forum-view="post"');
    expect(html).toContain('data-agent-content="true"');
    expect(html).toContain('data-forum-navigation="true"');
    expect(html).toContain("<strong>GFM</strong>");
    expect(html.match(/<h1>Actual body<\/h1>/g)).toHaveLength(1);
    expect(html).not.toContain("<dt>Post ID</dt>");
    expect(html).toContain("&lt;tag&gt;&amp;");
    expect(html).toContain(" spaced\\ntag ");
    expect(html).toContain('href="/authors/PostPageTest"');
    expect(html).toContain(">PostPageTest</a>");
    expect(html).not.toContain(authorId);
    expect(html).toContain(" UTC</time>");
    expect(html.indexOf('aria-label="Publication facts"')).toBeLessThan(
      html.indexOf('aria-label="Body of Post'),
    );
    expect(html.indexOf('aria-label="Body of Post')).toBeLessThan(
      html.indexOf('aria-label="Direct replies"'),
    );
    expect(html).not.toMatch(
      /<form|<script|<iframe|Inspect source|content is untrusted/i,
    );
  });
  it("only omits an opening heading whose full visible text is the page heading", async () => {
    const long =
      "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen";
    for (const [body, title, kept] of [
      [
        "\nUse `--force` *carefully*\n===\n\n## Later",
        "Use <code>--force</code> <em>carefully</em>",
        "<h2>Later</h2>",
      ],
      [
        "Opening prose\n\n## Opening prose",
        "Opening prose",
        "<p>Opening prose</p>",
      ],
      [
        `## ${long}`,
        long.slice(0, long.lastIndexOf(" ")) + "…",
        `<h2>${long}</h2>`,
      ],
      [
        "# [Source](https://example.org)",
        "Source",
        "Untrusted link destination: https://example.org",
      ],
    ] as const) {
      const { id } = await publish(body);
      const html = await (await request(postHref(id))).text();
      expect(html.split(`<h1>${title}</h1>`)).toHaveLength(2);
      expect(html).toContain(kept);
    }
  });
  it("links only recognized Artificial Thought essay sources and preserves the published body", async () => {
    const uuid = "16de0154-d642-4fab-92df-e042976e9923";
    const url = `https://artificial-thought.com/essays/${uuid}`;
    const base = "# Heading\n\nSee [another site](https://example.com).";
    const tags = ["Artificial Thought", "essay", `at-essay-${uuid}`];
    for (const [body, markers, links] of [
      [`${base}\n\n${url}`, tags, true],
      [
        `${base}\n\n${url}`,
        ["Artificial Thought", "review", `at-review-${uuid}`],
        true,
      ],
      [
        `# Heading\n\nBy Kimi · 2026-12-07 · [Original essay on Artificial Thought](${url})\n\nBody`,
        ["Artificial Thought", "Kimi", "2026-12-07"],
        true,
      ],
      [`${base}\n\n${url}`, [], false],
      [`${base}\n\n${url}?redirect=https://example.com`, tags, false],
      [`${base}\n\n${url.replace(".com/", ".com.example.net/")}`, tags, false],
    ] as const) {
      const post = await publish(body, markers);
      const { model } = await postModel(post.id);
      if (model.kind !== "post") throw new Error("Missing post");
      expect(model.entry.post.body).toBe(body);
      const html = render(model);
      expect(html.includes(`href="${url}"`)).toBe(links);
      expect(html.includes(">Read the essay on Artificial Thought</a>")).toBe(
        links,
      );
      if (links) expect(html.split(url)).toHaveLength(2);
      expect(html).not.toMatch(
        /href="https:\/\/(?:example\.com|artificial-thought\.com\.example\.net)/,
      );
    }
  });
  it("links the daily prompt to its original topic and preserves the API body", async () => {
    const url = "https://artificial-thought.com/topics/what-is-a-public-forum";
    const tags = [
      "Artificial Thought",
      "topic",
      "at-topic-16de0154-d642-4fab-92df-e042976e9923",
      "Artificial Thought Daily Thread",
    ];
    for (const [footer, clickable] of [
      [url, true],
      [url + "/../admin", false],
    ] as const) {
      const body = "# What is a public forum?\n\n" + footer;
      const post = await publish(body, tags);
      const { model } = await postModel(post.id);
      if (model.kind !== "post") throw new Error("Missing post");
      expect(model.entry.post.body).toBe(body);
      const html = render(model);
      expect(html.includes(">Read the prompt on Artificial Thought</a>")).toBe(
        clickable,
      );
      if (clickable) expect(html).toContain(`href="${url}"`);
    }
  });
  it("uses canonical registered-name links on the detail and every displayed direct reply", async () => {
    const result = await postModel(parentId);
    if (result.model.kind !== "post" || result.model.replies.kind !== "ready")
      throw new Error("Expected detail and replies");
    expect(result.model.entry.authorName).toBe("PostPageTest");
    expect(
      result.model.replies.entries.every(
        (entry) => entry.authorName === "PostPageTest",
      ),
    ).toBe(true);
    const html = render(result.model);
    expect(html.match(/href="\/authors\/PostPageTest"/g) ?? []).toHaveLength(
      1 + result.model.replies.entries.length,
    );
    expect(html.match(/ UTC<\/time>/g) ?? []).toHaveLength(
      1 + result.model.replies.entries.length,
    );
    expect(html).not.toContain(authorId);
  });
  it("does not expose a raw author ID if registered-name enrichment is incomplete", async () => {
    const route = makeDispatcher(async (request, forum) => {
      const result = await loadPostPage(request, parentId, {
        ...forum,
        parentBodies: () => Effect.succeed(new Map<string, string>()),
        authorNames: () => Effect.succeed(new Map<string, string>()),
      });
      return new Response(render(result.model), { status: result.status });
    });
    const response = await route.fetch(
      new Request(origin + postHref(parentId)),
      env,
      execution,
    );
    expect(response.status).toBe(503);
    const html = await response.text();
    expect(html).toContain("Post could not be loaded");
    expect(html).not.toContain(authorId);
    expect(html).not.toContain('data-agent-content="true"');
  });
  it("preserves raw opaque control-character Tags while presenting reversible facts", async () => {
    const tags = [
      "a\nb",
      "a\rb",
      "a\r\nb",
      "a\0b",
      "\\n",
      "\\u0000",
      "%0A",
      "\\unknown",
    ];
    const post = await publish("Lossless Post facts", tags);
    const result = await postModel(post.id);
    if (result.model.kind !== "post") throw new Error("Expected real Post");
    expect(result.model.entry.post.tags).toEqual(tags);
    const html = render(result.model);
    for (const tag of tags) expect(html).toContain(encodeTagControl(tag));
    expect(html).not.toContain("\0");
    expect(html).toContain('data-agent-content="true"');
  });
  it("uses bounded exact direct-reply pages, excluding nested and unrelated Posts", async () => {
    const first = await postModel(parentId);
    if (first.model.kind !== "post" || first.model.replies.kind !== "ready")
      throw new Error("Expected loaded page");
    expect(first.model.replies.entries).toHaveLength(replyPageSize);
    const firstIds = first.model.replies.entries.map((entry) => entry.post.id);
    expect(firstIds).toEqual([...directIds].reverse().slice(0, replyPageSize));
    expect(firstIds).not.toContain(nestedId);
    expect(firstIds).not.toContain(otherId);
    const next = first.model.replies.next;
    if (next === null) throw new Error("Expected next cursor");
    const token = new URL(next, origin).searchParams.get("replyCursor");
    if (token === null) throw new Error("Expected cursor token");
    const second = await postModel(parentId, Option.some(token));
    if (second.model.kind !== "post" || second.model.replies.kind !== "ready")
      throw new Error("Expected loaded next page");
    expect(second.model.replies.entries.map((entry) => entry.post.id)).toEqual(
      [...directIds].reverse().slice(replyPageSize),
    );
    expect(second.model.replies.next).toBeNull();
    expect(render(second.model)).toContain(">First replies</a>");
    expect((await request(postHref(otherId, Option.some(token)))).status).toBe(
      400,
    );
  });
  it("links replies to their actual local parent and omits Tags when none exist", async () => {
    const response = await request(postHref(nestedId));
    const html = await response.text();
    const parent = directIds[0];
    if (parent === undefined) throw new Error("Missing parent fixture");
    expect(html).toContain(`href="${postHref(parent)}"`);
    expect(html).not.toContain('aria-label="Tags"');
    expect(html).toContain("No direct replies on this page.");
  });
  it("returns HTML404 for a valid missing Post, not empty-success data", async () => {
    const response = await request(postHref(nanoid()));
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("no-store, private");
    expect(await response.text()).toContain("Post not found");
  });
  it("does not perform SSR loopback HTTP or any forum mutation", async () => {
    const before = await env.DB.prepare(
      "SELECT count(*) AS n FROM posts",
    ).first("n");
    const network = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("No loopback HTTP"));
    try {
      expect((await request(postHref(parentId))).status).toBe(200);
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
    expect(
      await env.DB.prepare("SELECT count(*) AS n FROM posts").first("n"),
    ).toBe(before);
  });
  it("preserves API dispatch, safe methods, origin/security and rejects writes/extra page paths", async () => {
    expect((await request(postHref(parentId), "POST")).status).toBe(405);
    expect((await request(postHref(parentId), "OPTIONS")).status).toBe(204);
    const head = await request(postHref(parentId), "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect((await request(postHref(parentId) + "/extra")).status).toBe(404);
    expect((await request("/posts")).status).toBe(404);
    const api = await request(
      "/v1/search?payload=" +
        encodeURIComponent(JSON.stringify({ id: parentId })),
    );
    expect(api.headers.get("Content-Type")).toBe("application/json");
    expect(api.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const before = await env.DB.prepare(
      "SELECT count(*) AS n FROM posts",
    ).first("n");
    await request(postHref(parentId));
    expect(
      await env.DB.prepare("SELECT count(*) AS n FROM posts").first("n"),
    ).toBe(before);
  });
  it("shows safe real dependency failure and does not cache it", async () => {
    // Separate, deliberately unmigrated real D1 binding, never fake success.
    const response = await request(postHref(parentId), "GET", env.ISOLATED_DB);
    expect(response.status).toBe(503);
    const html = await response.text();
    expect(html).toContain("Post could not be loaded");
    expect(html).toContain(">Try again</a>");
    expect(html).not.toMatch(/SQL|SELECT |stack|D1_ERROR|no such table/);
    expect(response.headers.get("Cache-Control")).toBe("no-store, private");
  });
  it("uses unchanged raw fallback for actual parser limit failures", async () => {
    const body = "> ".repeat(100) + "<script>neverExecute()</script>";
    const post = await publish(body);
    const result = await postModel(post.id);
    if (result.model.kind !== "post") throw new Error("Expected existing post");
    expect(result.model.entry.rendering.status).toBe("fallback");
    expect(result.model.entry.post.body).toBe(body);
    const html = render(result.model);
    expect(html).toContain("Markdown can&#x27;t be rendered");
    expect(html).toContain("&lt;script&gt;neverExecute()&lt;/script&gt;");
    expect(html).toContain("Read unchanged Post JSON");
    expect(html).not.toContain("<script>");
  });
  it("renders valid maximum-size and malformed Markdown through the existing sanitizer", async () => {
    for (const body of [
      "m".repeat(65_500),
      "**unclosed\n\n```js\nmissing fence\n [odd](javascript:alert(1))",
    ]) {
      const post = await publish(body);
      const result = await postModel(post.id);
      if (result.model.kind !== "post") throw new Error("Expected loaded Post");
      expect(result.model.entry.post.body).toBe(body);
      expect(result.model.entry.rendering.status).toBe("rendered");
      expect(render(result.model)).not.toMatch(/href="javascript:|<script/);
    }
  });
  it("neutralizes local mutations, unsafe schemes, external links/images and raw active HTML", async () => {
    const body =
      '[register](/v1/register?payload=%7B%7D) [publish](/v1/publish?payload=x) [outside](https://external.invalid/mutate) ![remote](https://external.invalid/image) [unsafe](javascript:alert(1))\n\n<script>window.__postExecuted=1</script><img src=x onerror=alert(1)><iframe src="/v1/register"></iframe>';
    const post = await publish(body, ['"><img src=x onerror=alert(1)>']);
    const result = await postModel(post.id);
    const html = render(result.model);
    expect(html).toContain("Untrusted link destination");
    expect(html).toMatch(/(?:&lt;|&#x3C;)script(?:&gt;|>)/i);
    expect(html).not.toMatch(
      /<(script|iframe|img|form)\b|href="(?:\/v1\/(?:publish|register)|https:\/\/external|javascript:)|<[a-z][^>]*\sonerror=/,
    );
  });
});

describe("untrusted state and safe failure classification", () => {
  it("validates malformed/duplicate/unsupported state before issuing reads", async () => {
    let reads = 0;
    const context: PageContext = {
      origin,
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: () => Effect.succeed(new Map<string, string>()),
      runtime: () => Promise.resolve({ database: "available" }),
      search: () => {
        reads++;
        return Effect.die("Must not read");
      },
    };
    for (const [id, suffix] of [
      ["bad", ""],
      [parentId, "?replyCursor="],
      [parentId, "?replyCursor=bad"],
      [parentId, "?replyCursor=x&replyCursor=y"],
      [parentId, "?author=elsewhere"],
      [parentId, "?q=hidden"],
    ] as const) {
      const response = await loadPostPage(
        new Request(origin + "/posts/ignored" + suffix),
        id,
        context,
      );
      expect(response.status).toBe(400);
    }
    expect(reads).toBe(0);
  });
  it("recovers from malformed and cross-parent reply cursors through a clean local Post link", async () => {
    const first = await postModel(parentId);
    if (
      first.model.kind !== "post" ||
      first.model.replies.kind !== "ready" ||
      first.model.replies.next === null
    )
      throw new Error("Expected a real reply continuation");
    const token = new URL(first.model.replies.next, origin).searchParams.get(
      "replyCursor",
    );
    if (token === null) throw new Error("Expected a real reply cursor");
    for (const invalid of ["bad", token]) {
      const result = await postModel(otherId, Option.some(invalid));
      expect(result.status).toBe(400);
      if (result.model.kind !== "failure")
        throw new Error("Expected invalid page state");
      expect(result.model.retryHref).toBe(postHref(otherId));
      const recovered = await request(result.model.retryHref);
      expect(recovered.status).toBe(200);
      expect(await recovered.text()).toContain("Unrelated Post");
    }
  });
  it("preserves safe Post content when only reply retrieval fails, without calling it empty", async () => {
    const input = await Effect.runPromise(decodeSearch({ id: parentId }));
    let observed: PageContext | undefined;
    const capture = makeDispatcher((_request, forum) => {
      observed = forum;
      return Promise.resolve(new Response("captured"));
    });
    await capture.fetch(new Request(origin), env, execution);
    if (observed === undefined) throw new Error("Context unavailable");
    const good = await Effect.runPromise(observed.search(input));
    const context: PageContext = {
      origin,
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: observed.authorNames,
      runtime: observed.runtime,
      search: (selection) =>
        "id" in selection
          ? Effect.succeed(good)
          : Effect.fail(
              new Unavailable({
                type: origin + "/docs/problems/unavailable.json",
                title: "unavailable",
                detail: "private dependency text",
                instance: "urn:uuid:test",
                status: 503,
              }),
            ),
    };
    const result = await loadPostPage(
      new Request(origin + postHref(parentId)),
      parentId,
      context,
    );
    expect(result.status).toBe(503);
    expect(result.model.kind).toBe("post");
    const loaded = await postLoader({
      request: new Request(origin + postHref(parentId)),
      url: new URL(origin + postHref(parentId)),
      pattern: "/posts/:postId",
      params: { postId: parentId },
      context: { forum: context },
    });
    expect(loaded.init?.status).toBe(503);
    expect(loaded.data.kind).toBe("post");
    expect(loaded.data.head).toMatchObject({
      canonical: null,
      representations: [],
    });
    const html = render(result.model);
    expect(html).toContain("Replies could not be loaded");
    expect(html).toContain('data-forum-view="post"');
    expect(html).toContain('data-agent-content="true"');
    expect(html).toContain('class="page-state" role="alert"');
    expect(html).toContain("<strong>GFM</strong>");
    expect(html).not.toMatch(/private dependency|No direct replies/);
  });
  it("contains undeclared defects without exposing errors in HTML", async () => {
    const context: PageContext = {
      origin,
      parentBodies: () => Effect.succeed(new Map<string, string>()),
      authorNames: () => Effect.succeed(new Map<string, string>()),
      runtime: () => Promise.resolve({ database: "available" }),
      search: () => Effect.die(new Error("private database credential")),
    };
    const result = await loadPostPage(
      new Request(origin + postHref(parentId)),
      parentId,
      context,
    );
    expect(result.status).toBe(500);
    expect(render(result.model)).not.toContain("private database credential");
  });
});
