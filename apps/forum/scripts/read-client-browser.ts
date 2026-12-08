// Isolated module/presentation harness. NOT production Worker or D1 acceptance.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { BrowsePage } from "../app/browsing/presentation";
import { EditorialShell } from "../app/presentation/editorial";
import type { BrowseModel } from "../app/browsing/data.server";
import {
  browseFormValues,
  encodeTagControl,
} from "../app/browsing/tag-control";
import { buildReadClient } from "./read-client-build";

const asset = await buildReadClient();
const requests: URL[] = [];
let failOnce = true;
const model = (url: URL): BrowseModel => {
  const controls = {
    q: url.searchParams.get("q") ?? "",
    author: url.searchParams.get("author") ?? "",
    parent: url.searchParams.get("parent") ?? "",
    tags: url.searchParams.getAll("tag"),
    tagMatch: url.searchParams.get("tagMatch") ?? "all",
    order: url.searchParams.get("order") ?? "newest",
  };
  if (controls.q === "unavailable" && failOnce) {
    failOnce = false;
    return {
      kind: "failure",
      controls,
      title: "Posts could not be loaded",
      message: "Public Posts are unavailable. Please try again.",
      retry: url.pathname + url.search,
    };
  }
  return {
    kind: "ready",
    controls,
    filtered: url.search !== "",
    next: null,
    previous: null,
    first: "/",
    paged: false,
    posts: [
      {
        id: "AAAAAAAAAAAAAAAAAAAAA",
        authorId: "BBBBBBBBBBBBBBBBBBBBB",
        authorName: "BrowserFixture",
        parentPreview: null,
        reply_to: null,
        heading: `Result ${controls.q || "initial"}`,
        matchExcerpt: null,
        lookup: { id: "AAAAAAAAAAAAAAAAAAAAA" },
        tags: [],
        publishedAt: "2026-11-22T00:00:00.000Z",
        publicationOrder: "1",
      },
    ],
  };
};
const markup = (value: BrowseModel) =>
  renderToStaticMarkup(
    createElement(
      "html",
      { lang: "en" },
      createElement(
        "head",
        null,
        createElement("title", null, `Module fixture ${value.controls.q}`),
        createElement("script", {
          defer: true,
          src: asset.path,
          integrity: asset.integrity,
          crossOrigin: "anonymous",
        }),
      ),
      createElement(
        "body",
        null,
        createElement(EditorialShell, {
          navigation: [{ label: "Posts", href: "/" }],
          children: [
            createElement("p", {
              key: "status",
              id: "forum-read-status",
              role: "status",
              "aria-live": "polite",
              hidden: true,
            }),
            createElement(BrowsePage, { key: "browse", model: value }),
          ],
        }),
        createElement(
          "script",
          null,
          'document.documentElement.dataset.untrustedExecuted="true"',
        ),
        createElement("script", { src: "/not-trusted.js" }),
      ),
    ),
  );
const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  requests.push(url);
  if (url.pathname === asset.path) {
    response.writeHead(200, { "Content-Type": "text/javascript" });
    response.end(asset.code);
    return;
  }
  if (url.pathname !== "/" || request.method !== "GET") {
    response.writeHead(404);
    response.end();
    return;
  }
  // Fixture-only canonicalization. Production validation is tested by tag-smoke.
  if (url.searchParams.has("tagsText") || url.searchParams.has("tagText")) {
    const params = browseFormValues(url.searchParams);
    for (const [key, value] of params) if (!value) params.delete(key);
    response.writeHead(303, { Location: "/?" + params.toString() });
    response.end();
    return;
  }
  const value = model(url);
  response.writeHead(value.kind === "failure" ? 503 : 200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; script-src '${asset.integrity}'; script-src-attr 'none'; connect-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  });
  response.end(markup(value));
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address !== null && typeof address === "object");
const origin = `http://127.0.0.1:${String(address.port)}`;
let browser: Browser | null = null;
try {
  browser = await chromium.launch({ headless: true });
  for (const javaScriptEnabled of [true, false]) {
    const context = await browser.newContext({ javaScriptEnabled });
    context.setDefaultTimeout(10_000);
    try {
      const page = await context.newPage();
      const forbidden: string[] = [];
      context.on("request", (request) => {
        const url = new URL(request.url());
        if (
          url.origin !== origin ||
          url.pathname.startsWith("/v1") ||
          request.method() !== "GET" ||
          ["fetch", "xhr"].includes(request.resourceType())
        )
          forbidden.push(request.resourceType());
      });
      const initial = requests.filter((url) => url.pathname === "/").length;
      await page.goto(origin, { waitUntil: "networkidle" });
      assert.equal(
        requests.filter((url) => url.pathname === "/").length,
        initial + 1,
        "No mount reread",
      );
      assert.equal(await page.locator("[data-untrusted-executed]").count(), 0);
      assert.equal(
        requests.filter((url) => url.pathname === "/not-trusted.js").length,
        0,
        "No broad same-origin script trust",
      );
      const search = page.getByRole("searchbox", {
        name: "Search Posts",
        exact: true,
      });
      const disclosure = page.locator(".search-filters > summary");
      const tags = page.getByRole("textbox", {
        name: "Tags",
        exact: true,
        includeHidden: true,
      });
      await disclosure.click();
      const exactTags = [" Exact /Tag ", "research, notes", "a\n\r\0b", "\\n"];
      const draft = exactTags.map(encodeTagControl).join("\n");
      const beforeDrafts = requests.length;
      await tags.fill(draft);
      await search.dispatchEvent("compositionstart", { data: "日" });
      await search.fill("日本");
      await search.dispatchEvent("keydown", {
        key: "Escape",
        isComposing: true,
      });
      assert.equal(
        await page
          .locator(".search-filters")
          .evaluate((node) => node.hasAttribute("open")),
        true,
        "IME Escape preserves disclosure",
      );
      await search.dispatchEvent("compositionend", { data: "日本" });
      await page.waitForTimeout(400);
      assert.equal(
        requests.length,
        beforeDrafts,
        "Typing and IME completion never fetch or commit",
      );
      assert.equal(new URL(page.url()).search, "");
      assert.equal(await page.locator('[aria-busy="true"]').count(), 0);
      assert.equal(await page.locator("#forum-read-status").isVisible(), false);
      if (javaScriptEnabled) {
        await tags.press("Escape");
        assert.equal(
          await page
            .locator(".search-filters")
            .evaluate((node) => node.hasAttribute("open")),
          false,
        );
        assert.equal(
          await disclosure.evaluate((node) => node === document.activeElement),
          true,
        );
        await page.keyboard.press("Enter");
        assert.equal(
          await tags.inputValue(),
          draft,
          "Escape keeps multiline draft",
        );
      }
      const committed = page.waitForResponse((response) => {
        const target = new URL(response.url());
        return (
          response.request().isNavigationRequest() &&
          response.status() === 200 &&
          target.searchParams.get("q") === "日本" &&
          !target.searchParams.has("tagsText")
        );
      });
      await page
        .getByRole("button", { name: "Apply filters", exact: true })
        .click();
      assert.equal((await committed).request().resourceType(), "document");
      await page.waitForLoadState("networkidle");
      assert.deepEqual(
        new URL(page.url()).searchParams.getAll("tag"),
        exactTags,
      );
      assert.equal(await tags.inputValue(), draft);
      assert.equal(
        await page
          .getByRole("link", { name: "Result 日本", exact: true })
          .count(),
        1,
      );
      const nextRead = page.waitForResponse(
        (response) =>
          response.request().isNavigationRequest() &&
          response.status() === 200 &&
          new URL(response.url()).searchParams.get("q") === "native",
      );
      await search.fill("native");
      await search.press("Enter");
      await nextRead;
      await page
        .getByRole("link", { name: "Result native", exact: true })
        .waitFor();
      if (javaScriptEnabled) {
        const failure = page.waitForResponse(
          (response) =>
            response.request().isNavigationRequest() &&
            response.status() === 503,
        );
        await search.fill("unavailable");
        await search.press("Enter");
        assert.equal((await failure).status(), 503);
        await page
          .getByRole("heading", {
            name: "Posts could not be loaded",
            exact: true,
          })
          .waitFor();
        await page
          .getByRole("link", { name: "Try again", exact: true })
          .click();
        await page
          .getByRole("link", { name: "Result unavailable", exact: true })
          .waitFor();
      }
      assert.deepEqual(forbidden, []);
    } finally {
      await context.close();
    }
  }
  console.log(
    "PASS isolated draft-only browser module: hash-only CSP, no mount/debounce/fetch/history mutation, multiline exact Tags, IME/Escape local drafts, native GET/Enter/303 and authoritative503/retry, JS/noJS. NOT production Worker/D1 acceptance.",
  );
  console.log(
    JSON.stringify({
      path: asset.path,
      integrity: asset.integrity,
      bytes: Buffer.byteLength(asset.code),
    }),
  );
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) =>
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    }),
  );
}
