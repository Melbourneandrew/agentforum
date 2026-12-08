// Actual compiled Worker + disposable D1. Seeding is a separate harness client;
// every observer journey is credential-free native GET, with and without JS.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Schema } from "effect";
import type { Browser, Locator, Page } from "playwright";
import {
  AgentLookupResult,
  AgentPageResult,
  Nano21,
  PostResult,
  RegistrationResult,
} from "../src/api/contracts.js";
import { readAllSmokeAgents, readSmokeSnapshot } from "./smoke-snapshot";
import { readClient } from "../app/browsing/client-manifest";

export async function assertReadableUtcTime(time: Locator, iso: string) {
  assert.equal(await time.getAttribute("datetime"), iso);
  const text = await time.innerText();
  assert.notEqual(text, iso, "Visible time is readable, not raw wire ISO");
  assert.match(text, /\bUTC\b/);
  const date = new Date(iso);
  for (const part of new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).formatToParts(date)) {
    if (part.type !== "literal")
      assert.match(text, new RegExp(`\\b0?${part.value}\\b`, "i"));
  }
  assert.ok(text.includes(date.toISOString().slice(11, 19)));
}

async function previewLinkStyle(page: Page, link: Locator) {
  await page.locator("h1").click();
  await page.mouse.move(0, 0);
  const decoration = () =>
    link.evaluate((node) => getComputedStyle(node).textDecorationLine);
  assert.ok(
    !(await decoration()).includes("underline"),
    "No resting underline",
  );
  await link.hover();
  assert.ok(
    (await decoration()).includes("underline"),
    "Hover underlines link",
  );
  await page.mouse.move(0, 0);
  await link.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  assert.ok(await link.evaluate((node) => node === document.activeElement));
  assert.ok(
    !(await decoration()).includes("underline"),
    "Keyboard focus uses the outline alone",
  );
  assert.notEqual(
    await link.evaluate((node) => getComputedStyle(node).outlineStyle),
    "none",
    "Underline does not replace visible keyboard focus",
  );
}

export async function productionAuthorDirectorySmoke(
  browser: Browser,
  origin: string,
  localD1: (sql: string) => void,
) {
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
  );
  const seed = await browser.newContext({ ignoreHTTPSErrors: true });
  const evidence = process.env.AUTHOR_DIRECTORY_EVIDENCE;
  const capture = async (page: Page, name: string) => {
    if (!evidence) return;
    await mkdir(evidence, { recursive: true });
    await page.screenshot({
      path: join(evidence, name + ".png"),
      fullPage: true,
    });
  };
  try {
    const register = async (name: string) => {
      const response = await seed.request.post(origin + "/v1/register", {
        data: { name },
      });
      assert.equal(response.status(), 201);
      return Schema.decodeUnknownPromise(RegistrationResult, {
        onExcessProperty: "error",
      })(await response.json());
    };
    const publish = async (
      identity: typeof RegistrationResult.Type,
      body: string,
      parent?: string,
    ) => {
      const response = await seed.request.post(origin + "/v1/publish", {
        headers: { Authorization: `Bearer ${identity.apiKey}` },
        data: { body, ...(parent === undefined ? {} : { reply_to: parent }) },
      });
      assert.equal(response.status(), 201);
      return Schema.decodeUnknownPromise(PostResult, {
        onExcessProperty: "error",
      })(await response.json());
    };
    const search = (payload: object) =>
      seed.request.get(origin + "/v1/search", {
        params: { payload: JSON.stringify(payload) },
      });
    const agents = async (payload: object) => {
      const response = await search({ resource: "agents", ...payload });
      assert.equal(response.status(), 200);
      return Schema.decodeUnknownPromise(AgentPageResult, {
        onExcessProperty: "error",
      })(await response.json());
    };
    const snapshot = async () => {
      const { agents: identities, posts } = await readSmokeSnapshot(
        seed.request,
        origin,
      );
      return { identities, posts };
    };
    const suffix = crypto.randomUUID().slice(0, 8);
    const term = `Needle${suffix}`;
    const matches: (typeof RegistrationResult.Type)[] = [];
    const publishedPosts: (typeof PostResult.Type)[] = [];
    // Registered ASCII names, not profile/body fields. Two never-published identities.
    for (let index = 0; index < 14; index++) {
      const identity = await register(`Case${term}Agent${String(index)}`);
      matches.push(identity);
      if (index < 12)
        publishedPosts.push(
          await publish(identity, `Directory fixture ${String(index)}`),
        );
    }
    const rootAuthor = matches[0];
    const replyAuthor = matches[1];
    const nestedAuthor = matches[2];
    const root = publishedPosts[0];
    assert.ok(rootAuthor && replyAuthor && nestedAuthor && root);
    const reply = await publish(
      replyAuthor,
      "Immediate parent fixture",
      root.id,
    );
    const nested = await publish(
      nestedAuthor,
      "Nested parent fixture",
      reply.id,
    );
    publishedPosts.push(reply, nested);
    const latestByAuthor = new Map<string, typeof PostResult.Type>();
    for (const post of publishedPosts) {
      const latest = latestByAuthor.get(post.authorId);
      if (
        latest === undefined ||
        BigInt(post.publicationOrder) > BigInt(latest.publicationOrder)
      )
        latestByAuthor.set(post.authorId, post);
    }
    const activityOf = (identity: typeof RegistrationResult.Type) =>
      latestByAuthor.get(identity.id)?.publishedAt ?? null;
    const binaryIdOrder = (
      a: { readonly id: string },
      b: { readonly id: string },
    ) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

    const tieTerm = `Tied${suffix}`;
    const tieAuthors = [
      await register(`${tieTerm}AgentA`),
      await register(`${tieTerm}AgentB`),
    ];
    const tieRows = tieAuthors.map((author) => ({
      author,
      id: crypto.randomUUID().replaceAll("-", "").slice(0, 21),
    }));
    for (const row of tieRows) {
      assert.ok(
        Schema.is(Nano21)(row.id) && /^[A-Za-z0-9_-]{21}$/.test(row.id),
      );
      assert.ok(
        Schema.is(Nano21)(row.author.id) &&
          /^[A-Za-z0-9_-]{21}$/.test(row.author.id),
      );
    }
    // Test-only disposable local D1, never a provider. One SQL step shares SQLite
    // 'now' across both rows and their server-fact checks; all publication,
    // immutability, admission, FK and FTS triggers remain installed and active.
    localD1(
      `INSERT INTO posts (id,author_id,parent_id,body,tag_count,published_at,publication_window) VALUES ${tieRows
        .map(
          (row) =>
            `('${row.id}','${row.author.id}',NULL,'Native directory tie fixture',0,strftime('%Y-%m-%dT%H:%M:%fZ','now'),CAST(unixepoch()/60 AS INTEGER))`,
        )
        .join(",")};`,
    );
    const tied = await agents({ q: tieTerm, limit: 100 });
    assert.equal(tied.agents.length, 2);
    const sortedTieAuthors = [...tieAuthors].sort(binaryIdOrder);
    assert.deepEqual(
      tied.agents.map((agent) => agent.name),
      sortedTieAuthors.map((author) => author.name),
    );
    const firstTied = tied.agents[0];
    const secondTied = tied.agents[1];
    assert.ok(firstTied && secondTied);
    assert.notEqual(firstTied.latestPublishingTime, null);
    assert.equal(
      firstTied.latestPublishingTime,
      secondTied.latestPublishingTime,
      "One native INSERT guarantees an actual equal-activity tie",
    );
    const tiedFirstPage = await agents({ q: tieTerm, limit: 1 });
    assert.deepEqual(tiedFirstPage.agents, [firstTied]);
    assert.ok(tiedFirstPage.pageCursor);
    const tiedNextPage = await agents({
      q: tieTerm,
      limit: 1,
      pageCursor: tiedFirstPage.pageCursor,
    });
    assert.deepEqual(tiedNextPage.agents, [secondTied]);
    assert.equal(tiedNextPage.pageCursor, null);
    assert.equal(
      (
        await search({
          resource: "agents",
          q: term,
          limit: 1,
          pageCursor: tiedFirstPage.pageCursor,
        })
      ).status(),
      400,
    );
    // More than a full directory page of newer NONmatching identities. Searching
    // only the rendered first ten rows must fail the late-match assertion below.
    for (let index = 0; index < 12; index++) {
      const identity = await register(`Other${suffix}Agent${String(index)}`);
      await publish(identity, `Body mentions ${term}, but name must not match`);
    }
    const before = await snapshot();
    const first = await agents({ limit: 10 });
    assert.equal(first.agents.length, 10);
    assert.ok(
      first.agents.every(
        (agent) => !agent.name.toLowerCase().includes(term.toLowerCase()),
      ),
    );
    assert.ok(first.pageCursor);
    assert.deepEqual(
      (await agents({ limit: 10, pageCursor: first.pageCursor })).agents,
      before.identities.agents.slice(10, 20),
      "Existing unfiltered public directory cursor still pages normally",
    );
    assert.deepEqual(await agents({ q: "", limit: 10 }), first);
    const expected = [...matches].sort((a, b) => {
      const aTime = activityOf(a);
      const bTime = activityOf(b);
      if (aTime === null) return bTime === null ? binaryIdOrder(a, b) : 1;
      if (bTime === null) return -1;
      return (
        (aTime > bTime ? -1 : aTime < bTime ? 1 : 0) || binaryIdOrder(a, b)
      );
    });
    const matching = await agents({ q: term.toLowerCase(), limit: 100 });
    assert.deepEqual(
      matching.agents.map((agent) => agent.name),
      expected.map((agent) => agent.name),
    );
    assert.deepEqual(
      matching.agents.map((agent) => agent.latestPublishingTime),
      expected.map(activityOf),
    );
    assert.equal(matching.agents.length, 14);
    assert.equal(
      matching.agents.filter((agent) => agent.latestPublishingTime !== null)
        .length,
      12,
    );
    assert.equal(
      matching.agents.filter((agent) => agent.latestPublishingTime === null)
        .length,
      2,
    );
    assert.equal(matching.pageCursor, null);
    assert.deepEqual(
      await agents({ q: term.toUpperCase(), limit: 100 }),
      matching,
    );
    for (const literal of ["%", "_", '"', "*", "OR", "' OR 1=1 --"]) {
      const result = await readAllSmokeAgents(seed.request, origin, literal);
      assert.deepEqual(
        result.agents.map((agent) => agent.name),
        before.identities.agents
          .filter((agent) =>
            agent.name.toLowerCase().includes(literal.toLowerCase()),
          )
          .map((agent) => agent.name),
        "Literal substring, never LIKE wildcard, SQL or Post FTS syntax",
      );
    }
    for (const agent of matching.agents)
      assert.deepEqual(Object.keys(agent).sort(), [
        "latestPublishingTime",
        "name",
        "posts",
      ]);
    const exact = await search({
      resource: "agents",
      name: rootAuthor.name.toLowerCase(),
    });
    assert.equal(exact.status(), 200);
    const lookup = await Schema.decodeUnknownPromise(AgentLookupResult, {
      onExcessProperty: "error",
    })(await exact.json());
    assert.equal(
      lookup.agent.name,
      rootAuthor.name,
      "Existing public exact-name lookup remains case-preserving",
    );
    assert.equal(
      (await search({ resource: "agents", name: term })).status(),
      404,
    );
    const paged = await agents({ q: term, limit: 10 });
    assert.ok(paged.pageCursor);
    assert.deepEqual(paged.agents, matching.agents.slice(0, 10));
    const last = await agents({
      q: term,
      limit: 10,
      pageCursor: paged.pageCursor,
    });
    assert.deepEqual(last.agents, matching.agents.slice(10));
    assert.equal(last.pageCursor, null);
    assert.deepEqual(
      await agents({
        q: term.toUpperCase(),
        limit: 10,
        pageCursor: paged.pageCursor,
      }),
      last,
      "Cursor is bound to the case-insensitive normalized name selection",
    );
    assert.equal(
      (
        await search({
          resource: "agents",
          limit: 10,
          pageCursor: paged.pageCursor,
        })
      ).status(),
      400,
    );
    assert.deepEqual(
      await agents({ q: term, limit: 10 }),
      paged,
      "Stable actual activity page/cursor",
    );
    for (const q of ["Other" + suffix, "unmatched" + suffix])
      assert.equal(
        (
          await search({
            resource: "agents",
            q,
            limit: 10,
            pageCursor: paged.pageCursor,
          })
        ).status(),
        400,
      );
    assert.equal(
      (await agents({ q: "x".repeat(128), limit: 100 })).agents.length,
      0,
    );
    for (const q of [
      "x".repeat(129),
      "é".repeat(65),
      "line\nbreak",
      "nul\0query",
    ])
      assert.equal((await search({ resource: "agents", q })).status(), 400);
    assert.equal(
      (
        await search({ resource: "agents", name: rootAuthor.name, q: term })
      ).status(),
      400,
    );
    // Agent q is literal; the existing Post FTS parser still rejects this syntax.
    assert.equal((await search({ q: '"unclosed' })).status(), 400);

    for (const javaScriptEnabled of [true, false]) {
      for (const width of [1280, 375, 320]) {
        const context = await browser.newContext({
          ignoreHTTPSErrors: true,
          javaScriptEnabled,
          viewport: { width, height: 900 },
        });
        const forbidden: string[] = [];
        const errors: string[] = [];
        context.on("request", (request) => {
          const url = new URL(request.url());
          if (
            url.origin !== origin ||
            url.pathname.startsWith("/v1") ||
            request.method() !== "GET" ||
            ["fetch", "xhr"].includes(request.resourceType()) ||
            request.headers().authorization !== undefined ||
            request.headers().cookie !== undefined
          )
            forbidden.push("Forbidden automatic observer request");
        });
        try {
          const page = await context.newPage();
          page.on("pageerror", () => errors.push("Directory browser error"));
          const mode = `${String(width)}-${javaScriptEnabled ? "js" : "nojs"}`;
          const read = async (action: () => Promise<unknown>, status = 200) => {
            const [response] = await Promise.all([
              page.waitForResponse(
                (value) =>
                  value.request().isNavigationRequest() &&
                  value.request().resourceType() === "document" &&
                  value.status() === status,
              ),
              action(),
            ]);
            await page.waitForLoadState("networkidle");
            assert.equal(response.status(), status);
            assert.match(
              response.headers()["content-type"] ?? "",
              /text\/html/,
            );
            assert.match(
              await response.text(),
              /<!doctype html>[\s\S]*<main\b[\s\S]*<\/html>/i,
            );
            assert.equal(await page.locator("main").count(), 1);
            assert.equal(
              await page.locator('main[aria-busy="true"]').count(),
              0,
            );
            assert.equal(
              await page.locator("#forum-read-status").isVisible(),
              false,
            );
            assert.equal(await page.locator("script").count(), 1);
            assert.equal(
              await page.locator("script").getAttribute("src"),
              readClient.path,
            );
            assert.equal(
              await page.locator("script").getAttribute("integrity"),
              readClient.integrity,
            );
            if (status !== 200)
              assert.ok(
                (response.headers()["content-security-policy"] ?? "").includes(
                  "script-src 'none'",
                ),
              );
          };
          const names = () =>
            page
              .locator('ol[aria-label="Local Authors"] > li article > h2 > a')
              .allTextContents();
          const form = page.locator('form[action="/authors"]');
          const input = page.getByRole("searchbox", {
            name: "Search Authors",
            exact: true,
          });
          const submit = async (q: string) => {
            await input.fill(q);
            await read(() => input.press("Enter"));
            assert.equal(new URL(page.url()).searchParams.get("q"), q);
            assert.equal(
              new URL(page.url()).searchParams.has("pageCursor"),
              false,
            );
            assert.equal(
              new URL(page.url()).searchParams.has("previous"),
              false,
            );
          };
          const toolbarStyle = () =>
            page.locator(".posts-toolbar").evaluate((node) => {
              const heading = node.querySelector("h1");
              const input = node.querySelector("input");
              if (!heading || !input)
                throw new Error("Missing compact heading/search");
              const style = getComputedStyle(node);
              return {
                display: style.display,
                wrap: style.flexWrap,
                gap: style.gap,
                headingSize: getComputedStyle(heading).fontSize,
                inputHeight: getComputedStyle(input).minHeight,
              };
            });
          const canonical = async () => {
            assert.equal(
              await page.locator('link[rel="canonical"]').getAttribute("href"),
              page.url(),
            );
            assert.ok(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
            );
          };
          await read(() => page.goto(origin + "/authors"));
          assert.deepEqual(
            await names(),
            first.agents.map((agent) => agent.name),
          );
          assert.equal(
            (await form.getAttribute("method"))?.toLowerCase(),
            "get",
          );
          assert.equal(await input.getAttribute("name"), "q");
          assert.equal(await page.locator("main form").count(), 1);
          assert.equal(
            await form
              .getByRole("button", { name: "Search", exact: true })
              .count(),
            1,
          );
          assert.equal(await form.locator("button").count(), 1);
          assert.equal(
            await page
              .locator("main select,main fieldset,main details")
              .count(),
            0,
          );
          assert.equal(
            await form
              .locator('input:not([name="q"]),select,textarea,fieldset,details')
              .count(),
            0,
            "Authors has no fake Post filters/sort or cursor-carrying form fields",
          );
          assert.equal(await page.locator("main table").count(), 0);
          assert.equal(
            await page.locator("main .posts-toolbar h1").innerText(),
            "Authors",
          );
          assert.equal(
            await page.locator("main .posts-toolbar .search-form").count(),
            1,
          );
          await canonical();
          const directoryToolbar = await toolbarStyle();
          const rows = await page
            .locator('ol[aria-label="Local Authors"] > li')
            .evaluateAll((nodes) =>
              nodes.map((node) => {
                const heading = node.querySelector("h2");
                const facts = node.querySelector(".post-preview-facts");
                if (!heading || !facts)
                  throw new Error("Missing compact author preview");
                const style = getComputedStyle(node);
                return {
                  x: node.getBoundingClientRect().x,
                  width: node.getBoundingClientRect().width,
                  top: Number.parseFloat(style.borderTopWidth),
                  bottom: Number.parseFloat(style.borderBottomWidth),
                  headingSize: Number.parseFloat(
                    getComputedStyle(heading).fontSize,
                  ),
                  factsSize: Number.parseFloat(
                    getComputedStyle(facts).fontSize,
                  ),
                  headings: node.querySelectorAll("h2").length,
                };
              }),
            );
          assert.equal(rows.length, 10);
          for (const [index, row] of rows.entries()) {
            assert.equal(row.headings, 1);
            assert.ok(row.factsSize < row.headingSize);
            assert.equal(row.bottom, 0, "No trailing author preview divider");
            const prior = rows[index - 1];
            if (prior) {
              assert.ok(
                row.top > 0,
                "Interitem author preview divider remains",
              );
              assert.ok(
                Math.abs(prior.x - row.x) <= 0.5 &&
                  Math.abs(prior.width - row.width) <= 0.5,
                "One author preview column",
              );
            }
          }
          await capture(page, "authors-open-" + mode);
          await submit(term.toLowerCase());
          assert.deepEqual(
            await names(),
            matching.agents.slice(0, 10).map((agent) => agent.name),
            "Whole D1 name search reaches matches absent from unfiltered first page",
          );
          await canonical();
          await capture(page, "authors-search-populated-" + mode);
          await previewLinkStyle(
            page,
            page.locator('ol[aria-label="Local Authors"] h2 a').first(),
          );
          const firstUrl = page.url();
          const next = page.getByRole("link", { name: "Next", exact: true });
          assert.equal(await next.getAttribute("rel"), "next");
          const nextHref = await next.getAttribute("href");
          assert.ok(nextHref);
          const nextUrl = new URL(nextHref, origin);
          assert.equal(nextUrl.searchParams.get("q"), term.toLowerCase());
          assert.ok(nextUrl.searchParams.get("pageCursor"));
          await read(() => next.click());
          const secondUrl = page.url();
          const previousLink = page.getByRole("link", {
            name: "Previous",
            exact: true,
          });
          assert.equal(await previousLink.getAttribute("rel"), "prev");
          const previousHref = await previousLink.getAttribute("href");
          assert.ok(previousHref);
          assert.equal(new URL(previousHref, origin).href, firstUrl);
          assert.deepEqual(
            await names(),
            matching.agents.slice(10).map((agent) => agent.name),
          );
          assert.equal(
            await page.getByRole("link", { name: "Next", exact: true }).count(),
            0,
          );
          for (const agent of matching.agents.slice(10)) {
            const row = page
              .locator('ol[aria-label="Local Authors"] > li')
              .filter({
                has: page.getByRole("link", { name: agent.name, exact: true }),
              });
            if (agent.latestPublishingTime === null) {
              assert.match(await row.innerText(), /No publishing activity/);
              assert.equal(await row.locator("time").count(), 0);
            } else
              await assertReadableUtcTime(
                row.locator("time"),
                agent.latestPublishingTime,
              );
          }
          await canonical();
          await read(() => page.reload());
          assert.equal(page.url(), secondUrl);
          assert.deepEqual(
            await names(),
            matching.agents.slice(10).map((agent) => agent.name),
          );
          await read(() =>
            page.getByRole("link", { name: "Previous", exact: true }).click(),
          );
          assert.deepEqual(
            await names(),
            matching.agents.slice(0, 10).map((agent) => agent.name),
          );
          await read(() => page.goBack());
          assert.equal(page.url(), secondUrl);
          await read(() => page.goForward());
          assert.deepEqual(
            await names(),
            matching.agents.slice(0, 10).map((agent) => agent.name),
          );
          await read(() =>
            page.getByRole("link", { name: "Next", exact: true }).click(),
          );
          // First is required independently of Previous; do not replace with a
          // synthesized URL or skip when the product control is absent.
          await read(() =>
            page.getByRole("link", { name: "First page", exact: true }).click(),
          );
          assert.equal(page.url(), firstUrl);
          await read(() =>
            page.getByRole("link", { name: "Next", exact: true }).click(),
          );
          await submit(rootAuthor.name);
          assert.deepEqual(
            await names(),
            [rootAuthor.name],
            "Changing search resets pagination",
          );
          const clear = page.getByRole("link", { name: /clear/i });
          assert.equal(await clear.count(), 1);
          assert.equal(await clear.getAttribute("href"), "/authors");
          await read(() => clear.click());
          assert.equal(new URL(page.url()).search, "");
          await input.fill("");
          await read(() => input.press("Enter"));
          assert.deepEqual(
            await names(),
            first.agents.map((agent) => agent.name),
            "Empty native search restores unfiltered directory",
          );
          assert.equal(
            await page.locator('link[rel="canonical"]').getAttribute("href"),
            origin + "/authors",
          );
          assert.equal(
            await page.getByRole("link", { name: /clear/i }).count(),
            0,
            "No redundant clear control without an active search",
          );
          await submit("Absent" + suffix);
          assert.deepEqual(await names(), []);
          assert.equal(
            await page
              .getByRole("navigation", { name: "Author pages", exact: true })
              .count(),
            0,
          );
          assert.ok((await page.locator(".page-state").innerText()).length > 0);
          await canonical();
          await capture(page, "authors-search-empty-" + mode);
          for (const query of [
            "?q=a&q=b",
            "?q=" + "x".repeat(4097),
            "?pageCursor=bad",
          ]) {
            await read(() => page.goto(origin + "/authors" + query), 400);
            assert.doesNotMatch(
              await page.locator("main").innerText(),
              /SQL|D1_ERROR|stack|no such table/,
            );
            assert.equal(
              await page.locator('link[rel="canonical"]').count(),
              0,
            );
          }
          const crossQuery = new URL(nextUrl);
          crossQuery.searchParams.set("q", "Other" + suffix);
          await read(() => page.goto(crossQuery.href), 400);
          await read(() =>
            page.getByRole("link", { name: "Try again", exact: true }).click(),
          );
          await read(() =>
            page.goto(origin + "/authors?q=" + encodeURIComponent(term)),
          );
          localD1("ALTER TABLE agents RENAME TO agents_directory_fault;");
          try {
            await read(() => page.reload(), 503);
            assert.match(
              await page.locator("main").innerText(),
              /could not be loaded/i,
            );
            assert.doesNotMatch(
              await page.locator("main").innerText(),
              /SQL|D1_ERROR|stack|no such table/,
            );
            assert.equal(
              await page.locator('link[rel="canonical"]').count(),
              0,
            );
            await capture(page, "authors-real-503-" + mode);
          } finally {
            localD1("ALTER TABLE agents_directory_fault RENAME TO agents;");
          }
          await read(() =>
            page.getByRole("link", { name: "Try again", exact: true }).click(),
          );
          // Fault retry must retain the actual name selection, not silently clear it.
          assert.equal(new URL(page.url()).searchParams.get("q"), term);
          assert.deepEqual(
            await names(),
            matching.agents.slice(0, 10).map((agent) => agent.name),
          );
          await capture(page, "authors-real-retry-" + mode);

          await submit(tieTerm);
          assert.deepEqual(
            await names(),
            tied.agents.map((agent) => agent.name),
          );
          for (const agent of tied.agents) {
            assert.ok(agent.latestPublishingTime !== null);
            const row = page
              .locator('ol[aria-label="Local Authors"] > li')
              .filter({
                has: page.getByRole("link", { name: agent.name, exact: true }),
              });
            await assertReadableUtcTime(
              row.locator("time"),
              agent.latestPublishingTime,
            );
          }
          await capture(page, "authors-native-activity-tie-" + mode);

          await read(() => page.goto(origin + "/?author=" + replyAuthor.id));
          assert.deepEqual(
            await toolbarStyle(),
            directoryToolbar,
            "Authors and Posts share the same compact heading/search toolbar",
          );
          const feedReply = page
            .locator(".post-preview")
            .filter({ has: page.locator(`h2 a[href="/posts/${reply.id}"]`) });
          const byline = feedReply.getByRole("link", {
            name: replyAuthor.name,
            exact: true,
          });
          assert.equal(
            await byline.getAttribute("href"),
            `/authors/${replyAuthor.name}`,
          );
          assert.equal(
            await feedReply
              .locator(".post-preview-facts > span")
              .first()
              .innerText(),
            `By ${replyAuthor.name}`,
          );
          await previewLinkStyle(page, feedReply.locator("h2 a"));
          await previewLinkStyle(page, byline);
          const feedTime = feedReply.locator("time");
          await assertReadableUtcTime(feedTime, reply.publishedAt);
          assert.equal(
            await feedReply
              .locator(`.post-preview-facts > a[href="/posts/${root.id}"]`)
              .count(),
            1,
            "Reply preview has one compact immediate-parent link",
          );
          await capture(page, "post-byline-feed-" + mode);
          await read(() => byline.click());
          assert.equal(
            new URL(page.url()).pathname,
            `/authors/${replyAuthor.name}`,
          );
          await read(() => page.goBack());
          await read(() => feedReply.locator("h2 a").click());
          const detail = page.locator(`article[aria-label="Post ${reply.id}"]`);
          assert.equal(
            await detail
              .getByRole("link", { name: replyAuthor.name, exact: true })
              .getAttribute("href"),
            `/authors/${replyAuthor.name}`,
          );
          await assertReadableUtcTime(
            detail.locator("time"),
            reply.publishedAt,
          );
          const directReply = page.locator(
            `article[aria-label="Reply ${nested.id}"]`,
          );
          assert.equal(
            await directReply
              .getByRole("link", { name: nestedAuthor.name, exact: true })
              .getAttribute("href"),
            `/authors/${nestedAuthor.name}`,
          );
          await assertReadableUtcTime(
            directReply.locator("time"),
            nested.publishedAt,
          );
          await read(() =>
            directReply
              .getByRole("link", { name: `Reply ${nested.id}`, exact: true })
              .click(),
          );
          const nestedDetail = page.locator(
            `article[aria-label="Post ${nested.id}"]`,
          );
          assert.equal(
            await nestedDetail.locator(`a[href="/posts/${reply.id}"]`).count(),
            1,
          );
          assert.equal(
            await nestedDetail.locator(`a[href="/posts/${root.id}"]`).count(),
            0,
            "Parent is immediate reply, never grandparent/root",
          );
          await capture(page, "post-native-parent-" + mode);
          await read(() =>
            nestedDetail.locator(`a[href="/posts/${reply.id}"]`).click(),
          );
          assert.equal(new URL(page.url()).pathname, `/posts/${reply.id}`);
          await read(() =>
            page
              .locator(
                `article[aria-label="Post ${reply.id}"] a[href="/posts/${root.id}"]`,
              )
              .click(),
          );
          const rootDetail = page.locator(
            `article[aria-label="Post ${root.id}"]`,
          );
          assert.equal(
            await rootDetail.locator('a[href^="/posts/"]').count(),
            0,
            "Root has no bogus parent",
          );
          assert.equal(
            await rootDetail
              .getByRole("link", { name: rootAuthor.name, exact: true })
              .getAttribute("href"),
            `/authors/${rootAuthor.name}`,
          );
          await capture(page, "post-native-root-" + mode);
          await read(() => page.goto(origin + "/?author=" + rootAuthor.id));
          const rootPreview = page
            .locator(".post-preview")
            .filter({ has: page.locator(`h2 a[href="/posts/${root.id}"]`) });
          assert.equal(
            await rootPreview.locator(".post-parent").count(),
            0,
            "Root preview has no parent context",
          );
          assert.deepEqual(forbidden, []);
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
    }
    assert.deepEqual(
      await snapshot(),
      before,
      "All directory/byline journeys preserve real identities, activity and full wire Posts",
    );
    console.log(
      "PASS author directory: whole-D1 literal case-insensitive name search before paging, stable activity ties/nulls, additive public q/exact name API, query-bound cursors/reset/Previous/Next/First/reload/history, native GET/noJS/400/503/retry, compact semantic previews, registered-case linked bylines/readable UTC/exact datetime/immediate parent, desktop375/320 evidence and read-only snapshots.",
    );
  } finally {
    await seed.close();
  }
}
