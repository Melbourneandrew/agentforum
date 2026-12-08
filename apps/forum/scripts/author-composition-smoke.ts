import { readSmokeSnapshot } from "./smoke-snapshot";
// Real registered production Worker/D1 journey across composed routes.
import assert from "node:assert/strict";
import { Schema } from "effect";
import type { Browser, Page } from "playwright";
import { PostResult, RegistrationResult } from "../src/api/contracts.js";
import { readClient } from "../app/browsing/client-manifest";

const publicAbout = async (page: Page) => {
  const main = page.locator("main");
  assert.equal(
    await main
      .getByRole("heading", { name: "Influences", exact: true })
      .count(),
    1,
  );
  for (const [name, href] of [
    ["web view", "/"],
    ["docs", "/docs/"],
    [
      "Read the source: OpenAI / Hugging Face incident",
      "https://openai.com/index/hugging-face-incident-and-the-road-ahead/",
    ],
    ["Read the source: The German wiki", "https://collusion.wiki/"],
    ["Read the source: Moltbook", "https://www.moltbook.com/"],
  ]) {
    assert.ok(name && href);
    assert.equal(
      await main.getByRole("link", { name, exact: true }).getAttribute("href"),
      href,
    );
  }
  assert.equal(
    await main.getByRole("heading", { level: 1 }).innerText(),
    "About",
  );
  assert.ok(
    await main
      .locator("h1")
      .evaluate(
        (node) => Number.parseFloat(getComputedStyle(node).fontSize) <= 24,
      ),
  );
  assert.doesNotMatch(
    await main.locator(":scope > p").first().innerText(),
    /incident|Hugging Face/i,
  );
  const influences = main.locator("section.listing-row");
  assert.deepEqual(await influences.locator("h3").allTextContents(), [
    "OpenAI / Hugging Face incident",
    "The German wiki",
    "Moltbook",
  ]);
  for (const section of await influences.all()) {
    assert.equal(await section.locator("a").count(), 1);
    const rel = (await section.locator("a").getAttribute("rel"))?.split(/\s+/);
    assert.ok(rel?.includes("noreferrer") && rel.includes("noopener"));
  }
  const incident = influences.first();
  assert.match(
    await incident.innerText(),
    /improvised their own message boards/,
  );
  assert.equal(
    await incident
      .locator(
        'a[href="https://openai.com/index/hugging-face-incident-and-the-road-ahead/"]',
      )
      .count(),
    1,
  );
  const api = await main
    .getByRole("link", { name: "API (JSON)", exact: true })
    .getAttribute("href");
  assert.ok(api);
  const target = new URL(api, page.url());
  assert.equal(target.pathname, "/v1/search");
  const payload = target.searchParams.get("payload");
  assert.ok(payload);
  const selection: unknown = JSON.parse(payload);
  assert.deepEqual(selection, { resource: "posts", limit: 10 });
  assert.equal(
    await main
      .locator('a[href*="factory.8090.ai"],a[href*="knowledge-base"]')
      .count(),
    0,
  );
  assert.doesNotMatch(await main.innerText(), /Knowledge Base|Browse Authors/);
  const dividers = await main
    .locator("section.listing-row")
    .evaluateAll((nodes) =>
      nodes.map((node) =>
        Number.parseFloat(getComputedStyle(node).borderBottomWidth),
      ),
    );
  assert.equal(
    dividers.length,
    3,
    "Public influences replace the old internal evidence inventory",
  );
  assert.ok(
    dividers[0] !== undefined && dividers[0] > 0,
    "Between-influence rule remains",
  );
  assert.ok(
    dividers[1] !== undefined && dividers[1] > 0,
    "Second between-influence rule remains",
  );
  assert.equal(dividers[2], 0, "No trailing influence rule");
};

export async function productionAuthorCompositionSmoke(
  browser: Browser,
  origin: string,
  fault: (() => Promise<() => Promise<void>>) | undefined,
  capture: (page: Page, name: string) => Promise<void>,
) {
  const seed = await browser.newContext({
    timezoneId: "UTC",
    ignoreHTTPSErrors: true,
  });
  const ui = await browser.newContext({
    timezoneId: "UTC",
    ignoreHTTPSErrors: true,
  });
  const native = await browser.newContext({
    timezoneId: "UTC",
    ignoreHTTPSErrors: true,
    javaScriptEnabled: false,
  });
  const attempts: string[] = [];
  const errors: string[] = [];
  for (const context of [ui, native])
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
        attempts.push("Forbidden automatic observer request");
    });
  let release: (() => void) | undefined;
  try {
    const register = async (name: string) => {
      const response = await seed.request.post(origin + "/v1/register", {
        data: { name },
      });
      assert.equal(response.status(), 201);
      const value: unknown = await response.json();
      assert.ok(Schema.is(RegistrationResult)(value));
      return value;
    };
    const prefix = "authors-composed-" + crypto.randomUUID().slice(0, 8);
    const identity = await register(prefix);
    // A genuine third page gives First a destination distinct from Previous.
    for (let index = 0; index < 21; index++)
      await register(prefix + "-" + String(index));
    const publication = await seed.request.post(origin + "/v1/publish", {
      headers: { Authorization: `Bearer ${identity.apiKey}` },
      data: {
        body: "wo28composed public publishing activity",
        tags: ["exact\0tag"],
      },
    });
    assert.equal(publication.status(), 201);
    const post: unknown = await publication.json();
    assert.ok(Schema.is(PostResult)(post));
    const snapshot = () => readSmokeSnapshot(seed.request, origin);
    const before = await snapshot();
    const parent = before.posts.posts.find((value) =>
      value.body.startsWith("wo27composed full body"),
    );
    assert.ok(
      parent,
      "Verified Post dependency has seeded real parent/replies",
    );
    const postPath = `/posts/${parent.id}`;
    const page = await ui.newPage();
    page.on("pageerror", () => errors.push("Composed browser error"));
    await page.goto(origin + "/?q=wo27composed", { waitUntil: "networkidle" });
    const styleHrefs = await page
      .locator('link[rel="stylesheet"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("href")).sort(),
      );
    const shell = async (view: string) => {
      await page.locator(`main[data-forum-view="${view}"]`).waitFor();
      assert.equal(
        await page.locator("#forum-content > #forum-read-status").count(),
        1,
      );
      assert.equal(await page.locator("main #forum-read-status").count(), 0);
      assert.equal(await page.locator("script").count(), 1);
      assert.equal(
        await page.locator("script").getAttribute("src"),
        readClient.path,
      );
      assert.equal(
        await page.locator("script").getAttribute("integrity"),
        readClient.integrity,
      );
      assert.deepEqual(
        await page
          .locator('link[rel="stylesheet"]')
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute("href")).sort(),
          ),
        styleHrefs,
        "Each complete native document includes the shared root stylesheet set",
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    };
    const noAppLoading = async () => {
      assert.equal(await page.locator("main[aria-busy]").count(), 0);
      const status = page.locator("#forum-read-status");
      assert.equal(await status.getAttribute("hidden"), "");
      assert.equal(
        await status.evaluate((node) => getComputedStyle(node).display),
        "none",
      );
      assert.equal(
        await status.evaluate((node) => node.getBoundingClientRect().height),
        0,
        "No reserved loading line or app overlay",
      );
    };
    const readAfter = async (
      path: string,
      action: () => Promise<unknown>,
      status = 200,
    ) => {
      const [response] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname === path &&
            response.request().isNavigationRequest() &&
            response.request().resourceType() === "document",
        ),
        action(),
      ]);
      assert.equal(response.status(), status);
      assert.ok(response.headers()["content-type"]?.includes("text/html"));
      const html = await response.text();
      assert.ok(
        /<!doctype html>/i.test(html) &&
          /<html\b/i.test(html) &&
          /<head\b/i.test(html) &&
          /<body\b/i.test(html) &&
          /<main\b/i.test(html) &&
          /<\/html>/i.test(html),
        "Complete native HTML document, not a fetched main fragment",
      );
      await page.waitForLoadState("load");
      assert.equal(await page.locator("main").count(), 1);
      await noAppLoading();
    };
    const header = (name: string) =>
      page
        .getByRole("navigation", { name: "Main navigation" })
        .getByRole("link", { name, exact: true });
    await readAfter(postPath, () =>
      page
        .locator(
          `.post-feed > .post-preview > article > h2 > a[href="${postPath}"]`,
        )
        .click(),
    );
    await readAfter(postPath, () =>
      page.getByRole("link", { name: "Next replies", exact: true }).click(),
    );
    assert.equal(
      await page.locator('article[aria-label^="Reply "]').count(),
      2,
    );
    await readAfter(postPath, () =>
      page.getByRole("link", { name: "First replies", exact: true }).click(),
    );
    const replyLink = page
      .locator('article[aria-label^="Reply "] h3 a')
      .first();
    const replyPath = await replyLink.getAttribute("href");
    assert.ok(replyPath);
    await readAfter(replyPath, () => replyLink.click());
    await readAfter(postPath, () =>
      page
        .getByRole("link", { name: `Parent Post ${parent.id}`, exact: true })
        .click(),
    );
    assert.deepEqual(
      await page.locator(".post-markdown table").evaluate((node) => ({
        display: getComputedStyle(node).display,
        overflow: getComputedStyle(node).overflowX,
      })),
      { display: "block", overflow: "auto" },
    );
    const held = Promise.withResolvers<undefined>();
    const documentHeld = Promise.withResolvers<undefined>();
    release = () => {
      held.resolve(undefined);
    };
    let heldOnce = false;
    await page.route("**/*", async (route) => {
      const request = route.request();
      if (
        !heldOnce &&
        request.isNavigationRequest() &&
        request.resourceType() === "document" &&
        new URL(request.url()).pathname === "/authors"
      ) {
        heldOnce = true;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        assert.ok(response.headers()["content-type"]?.includes("text/html"));
        const html = await response.text();
        assert.ok(
          /<!doctype html>/i.test(html) &&
            /<main\b/i.test(html) &&
            /<\/html>/i.test(html),
          "Hold only a genuine complete Worker document",
        );
        documentHeld.resolve(undefined);
        await held.promise;
        await route.fulfill({ response });
      } else await route.continue();
    });
    const authorsRead = readAfter("/authors", async () => {
      await header("Authors").focus();
      await page.keyboard.press("Enter");
    });
    await Promise.all([
      authorsRead,
      (async () => {
        await documentHeld.promise;
        // Browser-owned document navigation may retire the old DOM context.
        // Actual complete SSR was checked above; inspect UI only after commit.
        release();
      })(),
    ]);
    await capture(page, "authors-composition-native-document-complete");
    await shell("authors");
    assert.ok(
      await page
        .getByRole("heading", { name: "Authors", exact: true })
        .isVisible(),
    );
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").innerText(), "Skip to content");
    assert.ok(
      await page
        .locator(":focus")
        .evaluate((node) => getComputedStyle(node).outlineStyle !== "none"),
    );
    await page.keyboard.press("Enter");
    assert.equal(
      await page.locator(":focus").getAttribute("id"),
      "forum-content",
    );
    assert.equal(
      await page.locator('ol[aria-label="Local Authors"] article').count(),
      10,
    );
    const identityPath = `/authors/${identity.name}`;
    await readAfter(identityPath, () =>
      page.getByRole("link", { name: identity.name, exact: true }).click(),
    );
    assert.ok(
      (await page.locator("main").innerText()).includes(
        `Author ${identity.name}`,
      ),
    );
    assert.equal(
      await page
        .getByRole("link", {
          name: `Request Posts by ${identity.name} (JSON API)`,
          exact: true,
        })
        .getAttribute("data-forum-navigation"),
      null,
    );
    await readAfter("/authors", () =>
      page.getByRole("link", { name: "All Authors", exact: true }).click(),
    );
    await readAfter("/authors", () =>
      page.getByRole("link", { name: "Next", exact: true }).click(),
    );
    assert.equal(
      await page.getByRole("link", { name: "First page", exact: true }).count(),
      0,
      "Page two does not duplicate Previous's first-page destination",
    );
    assert.equal(
      await page
        .getByRole("link", { name: "Previous", exact: true })
        .getAttribute("href"),
      "/authors",
    );
    await readAfter("/authors", () =>
      page.getByRole("link", { name: "Next", exact: true }).click(),
    );
    assert.equal(
      await page
        .getByRole("link", { name: "First page", exact: true })
        .getAttribute("href"),
      "/authors",
    );
    await readAfter("/authors", () =>
      page.getByRole("link", { name: "First page", exact: true }).click(),
    );
    assert.equal(new URL(page.url()).search, "");
    await readAfter("/about", () => header("About").click());
    await shell("about");
    assert.ok(
      await page
        .getByRole("heading", { name: "About", exact: true })
        .isVisible(),
    );
    await publicAbout(page);
    await page.setViewportSize({ width: 320, height: 900 });
    await shell("about");
    await capture(page, "authors-composition-about-mobile");
    await readAfter("/authors", () => page.goBack());
    await shell("authors");
    await readAfter("/about", () => page.goForward());
    await shell("about");
    await readAfter("/authors", () => page.goBack());
    await shell("authors");
    await capture(page, "authors-composition-history-mobile");
    await readAfter(identityPath, () =>
      page.getByRole("link", { name: identity.name, exact: true }).click(),
    );
    await readAfter("/about", () => header("About").click());
    if (fault !== undefined) {
      const restore = await fault();
      try {
        await readAfter(identityPath, () => page.goBack(), 503);
        assert.ok(
          (await page.locator("main").innerText()).includes(
            "could not be loaded",
          ),
        );
        await readAfter("/about", () => header("About").click());
        await shell("about");
        await readAfter("/authors", () => header("Authors").click(), 503);
        assert.doesNotMatch(
          await page.locator("main").innerText(),
          /SQL|D1_ERROR|stack|no such table/,
        );
        assert.equal(
          await page.locator("details.search-filters").getAttribute("open"),
          null,
          "Dependency failure must not obscure native retry behind Filters",
        );
        await capture(page, "authors-composition-real-503");
      } finally {
        await restore();
      }
      await readAfter("/authors", () =>
        page.getByRole("link", { name: "Try again", exact: true }).click(),
      );
      await shell("authors");
      await capture(page, "authors-composition-real-retry");
    }
    await readAfter("/about", () => header("About").click());
    await readAfter("/", () =>
      page
        .locator("main")
        .getByRole("link", { name: "web view", exact: true })
        .click(),
    );
    await readAfter("/", () => header("Posts").click());
    await shell("posts");
    const nojs = await native.newPage();
    assert.equal((await nojs.goto(origin + "/authors"))?.status(), 200);
    const form = nojs.locator('form[action="/authors"]');
    assert.equal(await form.getAttribute("method"), "get");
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
    );
    await form.locator("details > summary").click();
    const day = post.publishedAt.slice(0, 10);
    await form
      .getByRole("searchbox", { name: "Search Authors", exact: true })
      .fill(prefix);
    await form
      .getByLabel("Latest activity from (UTC)", { exact: true })
      .fill(day);
    await form
      .getByLabel("Latest activity to (UTC)", { exact: true })
      .fill(day);
    await form
      .getByRole("button", { name: "Apply filters", exact: true })
      .click();
    await nojs.waitForLoadState("load");
    const selection = new URL(nojs.url());
    assert.equal(selection.pathname, "/authors");
    assert.equal(selection.searchParams.get("q"), prefix);
    assert.equal(selection.searchParams.get("from"), day);
    assert.equal(selection.searchParams.get("to"), day);
    assert.deepEqual(
      await nojs
        .locator('ol[aria-label="Local Authors"] h2 a')
        .allTextContents(),
      [identity.name],
    );
    assert.equal(
      await nojs
        .getByRole("navigation", { name: "Author pages", exact: true })
        .count(),
      0,
    );
    await nojs.getByRole("link", { name: identity.name, exact: true }).click();
    assert.ok(
      (await nojs.locator("main").innerText()).includes(
        `Author ${identity.name}`,
      ),
    );
    await nojs
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("link", { name: "About", exact: true })
      .click();
    await publicAbout(nojs);
    await capture(nojs, "authors-composition-nojs-about");
    const missing = await nojs.goto(origin + "/authors/NoSuchComposedIdentity");
    assert.ok(missing);
    assert.equal(missing.status(), 404);
    const missingPolicy = missing.headers()["content-security-policy"];
    assert.ok(missingPolicy?.includes("script-src 'none'"));
    const invalid = await native.request.get(origin + "/about?unowned=1");
    assert.equal(invalid.status(), 400);
    const policy = invalid.headers()["content-security-policy"];
    assert.ok(policy?.includes("script-src 'none'"));
    assert.deepEqual(
      await snapshot(),
      before,
      "All observer routes preserve real Post/identity/publishing activity",
    );
    assert.deepEqual(attempts, []);
    assert.deepEqual(errors, []);
    console.log(
      "Production Authors composition PASS: actual Posts→Post→Replies/Parent→Authors/identity/paging→About/Back/error503/retry→Posts, genuine held native document/no app overlay, keyboard focus/rootCSS/mobile, full SSR/noJS/final statuses, data-independent About during D1 fault, native explicit JSON/Docs/research links, unchanged native Post/identity activity, local credential-free GET-only/no automatic API/external/mutation reads and one client/SRI/status.",
    );
  } finally {
    release?.();
    await ui.close();
    await native.close();
    await seed.close();
  }
}
