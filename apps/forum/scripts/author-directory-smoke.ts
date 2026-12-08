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
import { assertReadablePublicationTime } from "./time-presentation-smoke";
import { readClient } from "../app/browsing/client-manifest";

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
    const parentProse =
      "Directory parent preview " + "full accessible parent text ".repeat(18);
    const expectedParentPreview = parentProse.trim().slice(0, 240);
    // Registered ASCII names, not profile/body fields. Two never-published identities.
    for (let index = 0; index < 14; index++) {
      const identity = await register(`Case${term}Agent${String(index)}`);
      matches.push(identity);
      if (index < 12)
        publishedPosts.push(
          await publish(
            identity,
            index === 0
              ? "**Directory parent preview** " +
                  "full accessible parent text ".repeat(18)
              : `Directory fixture ${String(index)}`,
          ),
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
    // Cover the whole fixture's actual days, including a run spanning UTC
    // midnight; never rewrite immutable publication timestamps for date tests.
    const publishedDays = before.identities.agents
      .filter((agent) => agent.name.includes(suffix))
      .flatMap((agent) =>
        agent.latestPublishingTime === null
          ? []
          : [agent.latestPublishingTime.slice(0, 10)],
      )
      .sort();
    const fromDay = publishedDays[0];
    const toDay = publishedDays.at(-1);
    assert.ok(fromDay && toDay);
    const adjacentDay = (day: string, offset: number) =>
      new Date(Date.parse(`${day}T00:00:00.000Z`) + offset * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const yesterday = adjacentDay(fromDay, -1);
    const tomorrow = adjacentDay(toDay, 1);
    const expectedRange = (q: string, from = "", to = "") =>
      before.identities.agents.filter((agent) => {
        const day = agent.latestPublishingTime?.slice(0, 10);
        return (
          agent.name.toLowerCase().includes(q.toLowerCase()) &&
          ((from === "" && to === "") ||
            (day !== undefined &&
              (from === "" || day >= from) &&
              (to === "" || day <= to)))
        );
      });
    for (const range of [
      { from: fromDay },
      { to: toDay },
      { from: fromDay, to: toDay },
      { from: toDay, to: toDay },
      { from: fromDay, to: fromDay },
    ]) {
      const result = await agents({ q: term, ...range, limit: 100 });
      assert.deepEqual(
        result.agents,
        expectedRange(
          term,
          "from" in range ? range.from : "",
          "to" in range ? range.to : "",
        ),
        "Inclusive UTC days combine with literal registered-name search",
      );
      assert.ok(
        result.agents.every((agent) => agent.latestPublishingTime !== null),
        "Either activity bound excludes never-published Authors",
      );
    }
    for (const day of [fromDay, toDay]) {
      const result = await agents({
        q: suffix,
        from: day,
        to: day,
        limit: 100,
      });
      assert.ok(
        result.agents.length > 0,
        "Both UTC endpoint dates contain actual latest publications",
      );
      assert.deepEqual(
        result.agents,
        expectedRange(suffix, day, day),
        "A same-day inclusive range keeps every actual publication time on that UTC date",
      );
    }
    for (const range of [{ from: tomorrow }, { to: yesterday }])
      assert.deepEqual(
        (await agents({ q: term, ...range, limit: 100 })).agents,
        [],
      );
    const boundedPage = await agents({
      q: term,
      from: fromDay,
      to: toDay,
      limit: 10,
    });
    assert.ok(boundedPage.pageCursor);
    assert.deepEqual(
      boundedPage.agents,
      expectedRange(term, fromDay, toDay).slice(0, 10),
    );
    const boundedLast = await agents({
      q: term,
      from: fromDay,
      to: toDay,
      limit: 10,
      pageCursor: boundedPage.pageCursor,
    });
    assert.deepEqual(
      boundedLast.agents,
      expectedRange(term, fromDay, toDay).slice(10),
    );
    assert.equal(boundedLast.pageCursor, null);
    for (const selection of [
      { q: term, from: yesterday, to: toDay },
      { q: term, from: fromDay, to: tomorrow },
      { q: suffix, from: fromDay, to: toDay },
    ])
      assert.equal(
        (
          await search({
            resource: "agents",
            ...selection,
            limit: 10,
            pageCursor: boundedPage.pageCursor,
          })
        ).status(),
        400,
        "Cursor is bound to name and both UTC bounds, even if changed dates include the same rows",
      );
    for (const range of [
      { from: "2026-02-30" },
      { to: "2026-2-03" },
      { from: "0000-01-01" },
      { from: tomorrow, to: yesterday },
    ])
      assert.equal(
        (await search({ resource: "agents", ...range })).status(),
        400,
      );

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
          timezoneId: "UTC",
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
                navigationGap: (() => {
                  const navigation = document.querySelector(".site-navigation");
                  if (!navigation) throw new Error("Missing site navigation");
                  return (
                    node.getBoundingClientRect().top -
                    navigation.getBoundingClientRect().bottom
                  );
                })(),
              };
            });
          const canonicalUrl = () => {
            const url = new URL(page.url());
            for (const key of ["q", "from", "to"])
              if (url.searchParams.get(key) === "")
                url.searchParams.delete(key);
            return url.href;
          };
          const canonical = async () => {
            assert.equal(
              await page.locator('link[rel="canonical"]').getAttribute("href"),
              canonicalUrl(),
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
          assert.equal(await form.locator("button").count(), 2);
          assert.equal(
            await form
              .getByRole("button", {
                name: "Apply filters",
                exact: true,
                includeHidden: true,
              })
              .count(),
            1,
          );
          assert.equal(
            await page
              .locator("main select,main fieldset,main textarea")
              .count(),
            0,
          );
          assert.equal(await form.locator("details").count(), 1);
          assert.deepEqual(
            await form.locator("input").evaluateAll((nodes) =>
              nodes.map((node) => ({
                name: node.getAttribute("name"),
                type: node.getAttribute("type"),
              })),
            ),
            [
              { name: "q", type: "search" },
              { name: "from", type: "date" },
              { name: "to", type: "date" },
            ],
            "Only meaningful name and latest-publication bounds, never copied Post filters or cursors",
          );
          assert.equal(await page.locator(".directory-description").count(), 0);
          assert.equal(
            await page.locator('main a[href^="/v1/search"]').count(),
            0,
            "No directory JSON link in the human list",
          );
          assert.equal(
            await page
              .locator(".posts-toolbar")
              .evaluate((node) => getComputedStyle(node).borderBottomWidth),
            "0px",
            "PR57 toolbar line stays removed",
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
          assert.ok(
            directoryToolbar.navigationGap > 24,
            "List toolbar has more breathing room below navigation than the prior 24px gap",
          );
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
          const firstUrl = canonicalUrl();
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
              await assertReadablePublicationTime(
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
          assert.equal(
            await page
              .getByRole("link", { name: "First page", exact: true })
              .count(),
            0,
            "Page two does not duplicate Previous's first-page destination",
          );
          await read(() =>
            page.getByRole("link", { name: "Previous", exact: true }).click(),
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
          assert.equal(
            await page
              .getByRole("navigation", { name: "Author pages", exact: true })
              .count(),
            0,
            "Single-page selection has no pagination controls",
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
          const filters = form.locator("details");
          const fromInput = form.getByLabel("Latest activity from (UTC)", {
            exact: true,
          });
          const toInput = form.getByLabel("Latest activity to (UTC)", {
            exact: true,
          });
          const applyRange = async (q: string, from: string, to: string) => {
            if ((await filters.getAttribute("open")) === null)
              await filters.locator("summary").click();
            await input.fill(q);
            await fromInput.fill(from);
            await toInput.fill(to);
            await read(() =>
              form
                .getByRole("button", { name: "Apply filters", exact: true })
                .click(),
            );
            const url = new URL(page.url());
            assert.equal(url.pathname, "/authors");
            assert.equal(url.searchParams.get("q"), q);
            assert.equal(url.searchParams.get("from") ?? "", from);
            assert.equal(url.searchParams.get("to") ?? "", to);
            assert.equal(url.searchParams.has("pageCursor"), false);
            assert.equal(url.searchParams.has("previous"), false);
            assert.deepEqual(
              await names(),
              expectedRange(q, from, to)
                .slice(0, 10)
                .map((agent) => agent.name),
            );
            await canonical();
          };
          for (const [from, to] of [
            [fromDay, ""],
            ["", toDay],
            [fromDay, toDay],
            [tomorrow, ""],
            ["", yesterday],
          ]) {
            assert.ok(from !== undefined && to !== undefined);
            await applyRange(term, from, to);
            if (from === tomorrow || to === yesterday)
              assert.equal(
                await page
                  .getByRole("navigation", {
                    name: "Author pages",
                    exact: true,
                  })
                  .count(),
                0,
              );
          }
          await applyRange(suffix, fromDay, toDay);
          const rangeFirstUrl = canonicalUrl();
          const ranged = expectedRange(suffix, fromDay, toDay);
          assert.ok(
            ranged.length > 20,
            "Distinct First destination requires three actual native pages",
          );
          const pagination = page.getByRole("navigation", {
            name: "Author pages",
            exact: true,
          });
          const assertRealPagination = async () => {
            assert.equal(
              await pagination.locator("[aria-disabled],span,button").count(),
              0,
              "Only real pagination destinations, no disabled labels",
            );
            const destinations = await pagination
              .locator("a")
              .evaluateAll((nodes) =>
                nodes.map((node) => node.getAttribute("href")),
              );
            assert.equal(
              new Set(destinations).size,
              destinations.length,
              "No duplicate pagination destinations",
            );
            const navBox = await pagination.boundingBox();
            assert.ok(navBox);
            for (const [name, side] of [
              ["Next", "right"],
              ["Previous", "left"],
            ] as const) {
              const link = pagination.getByRole("link", { name, exact: true });
              if (await link.count()) {
                const box = await link.boundingBox();
                assert.ok(box);
                assert.ok(
                  Math.abs(
                    side === "right"
                      ? box.x + box.width - navBox.x - navBox.width
                      : box.x - navBox.x,
                  ) <= 1,
                  `${name} stays ${side} aligned`,
                );
              }
            }
            for (const href of destinations) {
              assert.ok(href);
              const target = new URL(href, origin);
              assert.equal(target.pathname, "/authors");
              assert.equal(target.searchParams.get("q"), suffix);
              assert.equal(target.searchParams.get("from"), fromDay);
              assert.equal(target.searchParams.get("to"), toDay);
            }
          };
          await assertRealPagination();
          await read(() =>
            pagination.getByRole("link", { name: "Next", exact: true }).click(),
          );
          await assertRealPagination();
          await read(() =>
            pagination.getByRole("link", { name: "Next", exact: true }).click(),
          );
          await assertRealPagination();
          assert.deepEqual(
            await names(),
            ranged.slice(20).map((agent) => agent.name),
          );
          const rangeThirdUrl = page.url();
          await capture(page, "authors-inclusive-range-page3-" + mode);
          await read(() => page.reload());
          assert.equal(page.url(), rangeThirdUrl);
          await read(() =>
            pagination
              .getByRole("link", { name: "First page", exact: true })
              .click(),
          );
          assert.equal(page.url(), rangeFirstUrl);
          await read(() => page.goBack());
          assert.equal(page.url(), rangeThirdUrl);
          await read(() => page.goForward());
          assert.equal(page.url(), rangeFirstUrl);
          await read(() =>
            pagination.getByRole("link", { name: "Next", exact: true }).click(),
          );
          await applyRange(term, fromDay, toDay);
          await capture(page, "authors-range-filter-reset-" + mode);
          for (const query of [
            `?q=${term}&from=2026-02-30`,
            `?q=${term}&to=2026-2-03`,
            `?q=${term}&from=${tomorrow}&to=${yesterday}`,
            `?from=${fromDay}&from=${toDay}`,
          ]) {
            await read(() => page.goto(origin + "/authors" + query), 400);
            assert.equal(
              await filters.getAttribute("open"),
              "",
              "Trusted invalid-range form stays correctable without JS",
            );
            assert.equal(
              await page.locator('link[rel="canonical"]').count(),
              0,
            );
            await applyRange(term, fromDay, toDay);
          }
          const boundedNext = await page
            .getByRole("link", { name: "Next", exact: true })
            .getAttribute("href");
          assert.ok(boundedNext);
          const crossedRange = new URL(boundedNext, origin);
          crossedRange.searchParams.set("to", tomorrow);
          await read(() => page.goto(crossedRange.href), 400);
          await applyRange(term, fromDay, toDay);
          await read(() => page.getByRole("link", { name: /clear/i }).click());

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
            page.goto(
              origin +
                "/authors?" +
                new URLSearchParams({
                  q: term,
                  from: fromDay,
                  to: toDay,
                }).toString(),
            ),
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
          assert.equal(new URL(page.url()).searchParams.get("from"), fromDay);
          assert.equal(new URL(page.url()).searchParams.get("to"), toDay);
          assert.deepEqual(
            await names(),
            matching.agents.slice(0, 10).map((agent) => agent.name),
          );
          await capture(page, "authors-real-retry-" + mode);
          await read(() => page.getByRole("link", { name: /clear/i }).click());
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
            await assertReadablePublicationTime(
              row.locator("time"),
              agent.latestPublishingTime,
            );
          }
          assert.equal(
            await page
              .getByRole("navigation", { name: "Author pages", exact: true })
              .count(),
            0,
          );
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
          await assertReadablePublicationTime(feedTime, reply.publishedAt);
          assert.equal(
            await feedReply
              .locator(
                `.post-preview-facts .post-parent > a[href="/posts/${root.id}"]`,
              )
              .count(),
            1,
            "Reply preview has one compact immediate-parent link",
          );
          assert.equal(
            await feedReply
              .locator(".post-preview-facts > span.post-parent")
              .count(),
            1,
            "Immediate-parent context stays inline with preview facts",
          );
          assert.equal(await feedReply.locator("p.post-parent").count(), 0);
          const parentLink = feedReply.locator(
            `.post-preview-facts a[href="/posts/${root.id}"]`,
          );
          assert.equal(await parentLink.innerText(), expectedParentPreview);
          assert.equal(
            await feedReply
              .getByRole("link", { name: expectedParentPreview, exact: true })
              .count(),
            1,
            "Ellipsis retains the complete bounded plain parent preview as accessible name",
          );
          assert.ok(
            (
              await feedReply.locator(".post-preview-facts").innerText()
            ).includes("Reply To"),
          );
          assert.equal(
            await parentLink.locator("strong,em,code,img,script").count(),
            0,
          );
          const replyLabel = feedReply.locator(
            ".post-parent > .publication-label",
          );
          assert.equal(await replyLabel.innerText(), "Reply To");
          assert.equal(
            await replyLabel.evaluate((node) => getComputedStyle(node).color),
            await feedReply
              .locator(".post-preview-facts")
              .evaluate((node) => getComputedStyle(node).color),
          );
          assert.notEqual(
            await replyLabel.evaluate((node) => getComputedStyle(node).color),
            await feedTime.evaluate((node) => getComputedStyle(node).color),
            "Reply To label is muted relative to the publication time",
          );
          const clipping = await parentLink.evaluate((node) => {
            const style = getComputedStyle(node);
            return {
              overflow: style.overflowX,
              ellipsis: style.textOverflow,
              wrap: style.whiteSpace,
              client: node.clientWidth,
              scroll: node.scrollWidth,
              height: node.getBoundingClientRect().height,
              line: Number.parseFloat(style.lineHeight),
            };
          });
          assert.equal(clipping.overflow, "hidden");
          assert.equal(clipping.ellipsis, "ellipsis");
          assert.equal(clipping.wrap, "nowrap");
          assert.ok(
            clipping.height <= clipping.line + 1,
            "Parent preview is at most one text line",
          );
          if (width === 320)
            assert.ok(
              clipping.scroll > clipping.client && clipping.client > 0,
              "Long parent preview clips by CSS, not by deleting accessible text",
            );
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          );
          await capture(page, "post-byline-feed-" + mode);
          await read(() => page.goto(origin + "/?author=" + nestedAuthor.id));
          const nestedPreview = page
            .locator(".post-preview")
            .filter({ has: page.locator(`h2 a[href="/posts/${nested.id}"]`) });
          const immediateLink = nestedPreview.locator(
            `.post-preview-facts .post-parent > a[href="/posts/${reply.id}"]`,
          );
          assert.equal(
            await immediateLink.innerText(),
            reply.body,
            "Reply To previews the actual immediate parent, not a root/grandparent body",
          );
          assert.equal(
            await nestedPreview
              .getByRole("link", { name: reply.body, exact: true })
              .count(),
            1,
          );
          assert.equal(
            await nestedPreview
              .locator(`.post-preview-facts a[href="/posts/${root.id}"]`)
              .count(),
            0,
          );
          if (width === 1280)
            assert.ok(
              await immediateLink.evaluate(
                (node) =>
                  node.clientWidth > 0 && node.scrollWidth <= node.clientWidth,
              ),
              "Short parent preview is not clipped when it fits",
            );
          await capture(page, "post-parent-immediate-short-" + mode);
          await read(() => page.goto(origin + "/?author=" + replyAuthor.id));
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
          await assertReadablePublicationTime(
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
          await assertReadablePublicationTime(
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
          assert.equal(
            await page
              .getByRole("navigation", { name: "Posts pages", exact: true })
              .count(),
            0,
            "Single-Post selection has no pagination controls",
          );
          await read(() => page.goto(origin + "/?order=oldest"));
          const postPages = page.getByRole("navigation", {
            name: "Posts pages",
            exact: true,
          });
          const postPagination = async () => {
            assert.equal(
              await postPages.locator("span,[aria-disabled],button").count(),
              0,
            );
            const hrefs = await postPages
              .locator("a")
              .evaluateAll((nodes) =>
                nodes.map((node) => node.getAttribute("href")),
              );
            assert.equal(new Set(hrefs).size, hrefs.length);
            const navBox = await postPages.boundingBox();
            assert.ok(navBox);
            for (const [name, side] of [
              ["Next", "right"],
              ["Previous", "left"],
            ] as const) {
              const link = postPages.getByRole("link", { name, exact: true });
              if (await link.count()) {
                const box = await link.boundingBox();
                assert.ok(box);
                assert.ok(
                  Math.abs(
                    side === "right"
                      ? box.x + box.width - navBox.x - navBox.width
                      : box.x - navBox.x,
                  ) <= 1,
                  `Posts ${name} stays ${side} aligned`,
                );
              }
            }
            for (const href of hrefs) {
              assert.ok(href);
              const target = new URL(href, origin);
              assert.equal(target.pathname, "/");
              assert.equal(target.searchParams.get("order"), "oldest");
              assert.equal(target.searchParams.has("from"), false);
              assert.equal(target.searchParams.has("to"), false);
            }
          };
          assert.ok(before.posts.posts.length > 20);
          await postPagination();
          await read(() =>
            postPages.getByRole("link", { name: "Next", exact: true }).click(),
          );
          await postPagination();
          assert.equal(
            await postPages
              .getByRole("link", { name: "First page", exact: true })
              .count(),
            0,
          );
          await read(() =>
            postPages.getByRole("link", { name: "Next", exact: true }).click(),
          );
          await postPagination();
          await capture(page, "posts-real-pagination-page3-" + mode);
          await read(() =>
            postPages
              .getByRole("link", { name: "First page", exact: true })
              .click(),
          );
          assert.equal(new URL(page.url()).searchParams.get("order"), "oldest");
          assert.equal(
            new URL(page.url()).searchParams.has("pageCursor"),
            false,
          );
          await read(() => page.goto(origin + "/?q=Absent" + suffix));
          assert.equal(await page.locator(".post-preview").count(), 0);
          assert.equal(
            await postPages.count(),
            0,
            "Initial empty Post selection has no pagination controls",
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
      "PASS author directory: whole-D1 literal case-insensitive name search before paging, inclusive UTC from/to/name filters excluding never-published identities, stable native activity ties, additive public API, query-bound cursors/reset/real-only aligned Previous/Next/distinct First/reload/history, native GET/noJS/400/503/retry, compact semantic previews, registered-case linked bylines/12h minute times/exact datetime/immediate parent, desktop375/320 evidence and read-only snapshots.",
    );
  } finally {
    await seed.close();
  }
}
