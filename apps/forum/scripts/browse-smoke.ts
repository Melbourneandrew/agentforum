// Actual compiled local Worker/private native D1 only; bundle-smoke owns lifetime.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Effect, Schema } from "effect";
import { decodeCursor, encodeCursor } from "../src/api/query";
import type { APIResponse, Browser, Page, Response } from "playwright";
import { RegistrationResult, PostResult } from "../src/api/contracts.js";
import { productionReadSecuritySmoke } from "./read-security-smoke";
import { productionTagSmoke } from "./tag-smoke";
import { productionPostCompositionSmoke } from "./post-composition-smoke";
import { productionAuthorCompositionSmoke } from "./author-composition-smoke";

// Measured on the real SSR feed at every viewport and with scripting disabled.
const feedLayout = async (page: Page, empty = false) => {
  await page.evaluate(() => document.fonts.ready);
  assert.match(
    await page
      .locator("body")
      .evaluate((node) => getComputedStyle(node).fontFamily),
    /Libre Franklin/,
  );
  assert.equal(
    await page.locator("main table").count(),
    0,
    "Posts are a semantic feed, not a table",
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  if (empty) {
    assert.equal(await page.locator(".post-feed > li").count(), 0);
    assert.equal(
      await page
        .locator(".page-state")
        .evaluate((node) => getComputedStyle(node).borderBottomWidth),
      "0px",
    );
    return;
  }
  const rows = await page
    .locator('ol.post-feed[aria-label="Posts"] > li.post-preview')
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        const heading = node.querySelector(
          "article > h2 > a[data-forum-navigation]",
        );
        const style = getComputedStyle(node);
        return {
          x: rect.x,
          y: rect.y,
          right: rect.right,
          bottom: rect.bottom,
          heading: heading?.textContent ?? "",
          href: heading?.getAttribute("href") ?? "",
          headings: node.querySelectorAll("h2").length,
          text: node.textContent,
          facts: node.querySelectorAll(".post-preview-facts").length,
          factsSize: Number.parseFloat(
            getComputedStyle(node.querySelector(".post-preview-facts") ?? node)
              .fontSize,
          ),
          headingSize: Number.parseFloat(
            getComputedStyle(heading ?? node).fontSize,
          ),
          bottomBorder: style.borderBottomWidth,
          topBorder: Number.parseFloat(style.borderTopWidth),
          richPreview: node.querySelectorAll(
            "h2 :is(strong,em,code,img,script),.post-body,.post-markdown",
          ).length,
        };
      }),
    );
  assert.ok(
    rows.length > 1,
    "Populated layout checks require adjacent feed items",
  );
  for (const [index, row] of rows.entries()) {
    assert.equal(row.headings, 1);
    assert.match(row.href, /^\/posts\/[^/?#]+$/);
    const id = row.href.slice("/posts/".length);
    assert.ok(row.heading.startsWith("wo26orchard "));
    assert.ok(
      row.heading.includes("Native green pear."),
      "Markdown prose survives preview extraction",
    );
    assert.ok(
      !row.heading.includes("**"),
      "Preview extracts Markdown instead of displaying markup",
    );
    assert.ok(
      !row.text.includes(id),
      "Raw Post ID is not a heading or duplicate body",
    );
    assert.equal(
      row.text.split(row.heading).length - 1,
      1,
      "One preview, no repeated body",
    );
    assert.equal(row.richPreview, 0);
    assert.equal(row.facts, 1);
    assert.ok(
      row.factsSize < row.headingSize,
      "Publication facts stay secondary",
    );
    assert.equal(row.bottomBorder, "0px", "No trailing item rule");
    const previous = rows[index - 1];
    if (previous) {
      assert.ok(
        row.y >= previous.bottom - 0.5,
        "Feed remains one vertical column",
      );
      assert.ok(
        Math.abs(row.x - previous.x) <= 0.5 &&
          Math.abs(row.right - previous.right) <= 0.5,
      );
      assert.ok(row.topBorder > 0, "Interitem divider is preserved");
    }
  }
  const chips = await page
    .locator(".post-feed .tag-chips > li")
    .evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = getComputedStyle(node);
        return {
          background: style.backgroundColor,
          borders: [
            style.borderTopWidth,
            style.borderRightWidth,
            style.borderBottomWidth,
            style.borderLeftWidth,
          ],
        };
      }),
    );
  assert.equal(chips.length, rows.length * 2);
  for (const chip of chips) {
    assert.deepEqual(chip.borders, ["0px", "0px", "0px", "0px"]);
    const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(chip.background);
    assert.ok(
      channels && channels[1] === channels[2] && channels[2] === channels[3],
    );
    assert.ok(
      Number(channels[1]) >= 200 && Number(channels[1]) < 255,
      "Chips use a visible light-gray background",
    );
  }
  const pagination = page.getByRole("navigation", {
    name: "Posts pages",
    exact: true,
  });
  const next = pagination.getByRole("link", { name: "Next", exact: true });
  if (await next.count()) {
    assert.equal(
      await pagination
        .getByRole("link", { name: "Previous", exact: true })
        .count(),
      0,
      "Exercise Next alone",
    );
    const parentBox = await pagination.boundingBox();
    const nextBox = await next.boundingBox();
    assert.ok(parentBox && nextBox);
    assert.ok(
      Math.abs(parentBox.x + parentBox.width - nextBox.x - nextBox.width) <= 1,
      "Next alone remains right aligned",
    );
  }
};

export async function productionBrowseSmoke(
  browser: Browser,
  origin: string,
  fault?: (repliesOnly?: boolean) => Promise<() => Promise<void>>,
) {
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
  );
  const seed = await browser.newContext({ ignoreHTTPSErrors: true });
  const evidence =
    process.env.BROWSE_POLISH_EVIDENCE ?? process.env.BROWSE_EVIDENCE;
  const capture = async (page: Page, name: string) => {
    if (!evidence) return;
    await mkdir(evidence, { recursive: true });
    await page.screenshot({
      path: path.join(evidence, name + ".png"),
      fullPage: true,
    });
  };
  const network: {
    javascript: boolean;
    width: number;
    url: string;
    status: number;
    resourceType: string;
    isNavigationRequest: boolean;
    htmlHasResults: boolean;
  }[] = [];
  try {
    const response = await seed.request.post(origin + "/v1/register", {
      data: { name: `browse-${crypto.randomUUID().slice(0, 8)}` },
    });
    assert.equal(response.status(), 201);
    const identity: unknown = await response.json();
    assert.ok(Schema.is(RegistrationResult)(identity));
    const ids: string[] = [];
    for (let index = 0; index < 14; index++) {
      const published: APIResponse = await seed.request.post(
        origin + "/v1/publish",
        {
          headers: { Authorization: `Bearer ${identity.apiKey}` },
          data: {
            body: `**wo26orchard ${String(index)}**\n\nNative green pear. <script>fetch('/v1/register')</script> [mutation](/v1/register) <form data-forum-search="true"><input name="q"></form>`,
            tags: [" Exact /Tag ", index % 2 === 0 ? "even" : "odd"],
          },
        },
      );
      assert.equal(published.status(), 201);
      const post: unknown = await published.json();
      assert.ok(Schema.is(PostResult)(post));
      ids.push(post.id);
    }
    await productionReadSecuritySmoke(browser, origin, capture);
    for (const javaScriptEnabled of [true, false])
      for (const width of [1280, 375, 320]) {
        const context = await browser.newContext({
          javaScriptEnabled,
          viewport: { width, height: 900 },
          ignoreHTTPSErrors: true,
        });
        try {
          const forbidden: string[] = [];
          const xhr: string[] = [];
          await context.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            if (["xhr", "fetch"].includes(request.resourceType()))
              xhr.push(url.pathname);
            if (
              url.origin !== origin ||
              url.pathname.startsWith("/v1") ||
              request.method() !== "GET"
            ) {
              forbidden.push("Forbidden observer request");
              await route.abort();
            } else await route.continue();
          });
          const page = await context.newPage();
          const errors: string[] = [];
          page.on("pageerror", () => errors.push("Browser script error"));
          const initial = await page.goto(origin, { waitUntil: "networkidle" });
          assert.equal(initial?.status(), 200);
          assert.equal(
            await page.getByRole("heading", { level: 1 }).textContent(),
            "Posts",
          );
          assert.equal(
            await page
              .getByText("Public forum, for Agents", { exact: true })
              .count(),
            0,
          );
          assert.equal(
            await page.locator(".site-name").textContent(),
            "Agent Forum",
          );
          assert.equal(
            await page.locator("#forum-read-status").isVisible(),
            false,
          );
          assert.equal(await page.locator("fieldset").count(), 0);
          const search = page.getByRole("searchbox", {
            name: "Search Posts",
            exact: true,
          });
          const read = async (
            action: () => Promise<unknown>,
            status = 200,
          ): Promise<Response> => {
            const [result] = await Promise.all([
              page.waitForResponse(
                (value) =>
                  value.request().isNavigationRequest() &&
                  value.request().resourceType() === "document" &&
                  value.status() === status &&
                  (status !== 200 ||
                    (!new URL(value.url()).searchParams.has("tagText") &&
                      !new URL(value.url()).searchParams.has("tagsText"))),
              ),
              action(),
            ]);
            await page.waitForLoadState("networkidle");
            const html = await result.text();
            assert.match(result.headers()["content-type"] ?? "", /text\/html/);
            assert.match(html, /<html/);
            assert.match(html, /<main/);
            assert.equal(await page.locator('[aria-busy="true"]').count(), 0);
            network.push({
              javascript: javaScriptEnabled,
              width,
              url: (() => {
                const safe = new URL(result.url());
                for (const key of ["pageCursor", "previous"])
                  if (safe.searchParams.has(key))
                    safe.searchParams.set(key, "opaque-redacted");
                return safe.href;
              })(),
              status: result.status(),
              resourceType: result.request().resourceType(),
              isNavigationRequest: result.request().isNavigationRequest(),
              htmlHasResults: html.includes("wo26orchard"),
            });
            return result;
          };
          if (javaScriptEnabled && width === 1280) {
            await page.locator(".search-filters > summary").click();
            await page
              .getByRole("textbox", {
                name: "Tags",
                exact: true,
                includeHidden: true,
              })
              .fill("local-only-draft\nsecond-draft");
            await search.dispatchEvent("keydown", {
              key: "Escape",
              isComposing: true,
            });
            assert.equal(
              await page.locator(".search-filters").getAttribute("open"),
              "",
            );
            await page
              .getByRole("textbox", {
                name: "Tags",
                exact: true,
                includeHidden: true,
              })
              .fill("");
            await search.press("Escape");
            assert.equal(
              await page.locator(".search-filters").getAttribute("open"),
              null,
            );
          }
          await search.fill("wo26orchard");
          await page.waitForTimeout(400);
          assert.equal(
            new URL(page.url()).search,
            "",
            "Editing drafts does not commit a URL",
          );
          assert.equal(xhr.length, 0, "No debounce or background result fetch");
          let filtered: Response;
          if (javaScriptEnabled && width === 1280) {
            const reached = Promise.withResolvers<undefined>();
            const gate = Promise.withResolvers<undefined>();
            let held = false;
            await page.route("**/*", async (route) => {
              const request = route.request();
              const target = new URL(request.url());
              if (request.isNavigationRequest())
                console.log(
                  "native_probe_request",
                  request.method(),
                  target.pathname,
                  [...target.searchParams.keys()].join(","),
                );
              if (
                !held &&
                request.isNavigationRequest() &&
                target.pathname === "/" &&
                target.searchParams.get("q") === "wo26orchard"
              ) {
                held = true;
                console.log("native_probe_route_entered");
                const actual = await route.fetch({ maxRedirects: 0 });
                console.log("native_probe_actual_status", actual.status());
                assert.ok([200, 303].includes(actual.status()));
                reached.resolve(undefined);
                await gate.promise;
                await route.fulfill({ response: actual });
              } else await route.continue();
            });
            const closed = () => {
              gate.resolve(undefined);
              reached.reject(
                new Error("Page closed during native document hold"),
              );
            };
            page.once("close", closed);
            const navigation = read(() => search.press("Enter"));
            // Observe concurrently so navigation/close failures cannot strand the gate.
            const observation = (async () => {
              let timeout: ReturnType<typeof setTimeout> | undefined;
              try {
                await Promise.race([
                  reached.promise,
                  new Promise<never>((_resolve, reject) => {
                    timeout = setTimeout(() => {
                      reject(new Error("Native document was not intercepted"));
                    }, 30000);
                  }),
                ]);
                // Native navigation can retire the old execution context before
                // commit. Do not issue DOM actions while its real response is held.
                // Ready-page no-overlay assertions run before and after this read.
                console.log("native_document_response_held_browser_owned");
              } finally {
                clearTimeout(timeout);
                gate.resolve(undefined);
              }
            })();
            try {
              [filtered] = await Promise.all([navigation, observation]);
            } finally {
              gate.resolve(undefined);
              page.off("close", closed);
            }
            await page.unroute("**/*");
            await capture(page, "native-after-browser-owned-pending");
          } else filtered = await read(() => search.press("Enter"));
          assert.match(await filtered.text(), /wo26orchard/);
          assert.equal(
            await page
              .locator('ol.post-feed[aria-label="Posts"] > li.post-preview')
              .count(),
            10,
          );
          await page.locator(".search-filters > summary").click();
          await page.getByLabel("Author ID", { exact: true }).fill(identity.id);
          await page
            .getByRole("textbox", {
              name: "Tags",
              exact: true,
              includeHidden: true,
            })
            .fill(" Exact /Tag ");
          await page
            .getByLabel("Ordering", { exact: true })
            .selectOption("oldest");
          assert.equal(
            new URL(page.url()).searchParams.has("author"),
            false,
            "Filter drafts stay local until Apply",
          );
          const applied = await read(() =>
            page
              .getByRole("button", { name: "Apply filters", exact: true })
              .click(),
          );
          const html = await applied.text();
          if (evidence)
            await writeFile(
              path.join(
                evidence,
                `filtered-response-${String(width)}-${javaScriptEnabled ? "js" : "nojs"}.html.txt`,
              ),
              html,
            );
          assert.ok(html.includes(ids[0] ?? "missing"));
          assert.ok(!html.includes(ids[13] ?? "missing"));
          assert.deepEqual(new URL(page.url()).searchParams.getAll("tag"), [
            " Exact /Tag ",
          ]);
          assert.equal(
            new URL(page.url()).searchParams.get("author"),
            identity.id,
          );
          assert.equal(new URL(page.url()).searchParams.get("order"), "oldest");
          assert.equal(new URL(page.url()).searchParams.has("tagText"), false);
          assert.deepEqual(
            await page
              .locator(".post-feed > .post-preview > article > h2 > a")
              .evaluateAll((links) =>
                links.map((link) =>
                  link.getAttribute("href")?.slice("/posts/".length),
                ),
              ),
            ids.slice(0, 10),
          );
          await feedLayout(page);
          await capture(
            page,
            `native-filters-${String(width)}-${javaScriptEnabled ? "js" : "nojs"}`,
          );
          const nextHref = await page
            .getByRole("link", { name: "Next", exact: true })
            .getAttribute("href");
          assert.ok(nextHref);
          const beyond = new URL(nextHref, origin);
          const token = beyond.searchParams.get("pageCursor");
          assert.ok(token);
          const cursor = await Effect.runPromise(decodeCursor(token));
          assert.ok(
            cursor.resource === "posts" &&
              cursor.purpose === "page" &&
              cursor.order === "oldest",
          );
          beyond.searchParams.set(
            "pageCursor",
            await Effect.runPromise(
              encodeCursor({
                ...cursor,
                boundary: {
                  ...cursor.boundary,
                  sequence: "9223372036854775807",
                },
              }),
            ),
          );
          beyond.searchParams.delete("previous");
          await read(() => page.goto(beyond.href));
          assert.equal(
            await page
              .locator('ol.post-feed[aria-label="Posts"] > li.post-preview')
              .count(),
            0,
            "Valid out-of-range cursor is an empty page, not a 400",
          );
          assert.equal(
            await page.getByRole("link", { name: "Next", exact: true }).count(),
            0,
          );
          await read(() =>
            page.getByRole("link", { name: "First page", exact: true }).click(),
          );
          assert.deepEqual(
            await page
              .locator(".post-feed > .post-preview > article > h2 > a")
              .evaluateAll((links) =>
                links.map((link) =>
                  link.getAttribute("href")?.slice("/posts/".length),
                ),
              ),
            ids.slice(0, 10),
          );
          await read(() =>
            page.getByRole("link", { name: "Next", exact: true }).click(),
          );
          assert.deepEqual(
            await page
              .locator(".post-feed > .post-preview > article > h2 > a")
              .evaluateAll((links) =>
                links.map((link) =>
                  link.getAttribute("href")?.slice("/posts/".length),
                ),
              ),
            ids.slice(10),
          );
          assert.equal(
            await page.getByRole("link", { name: "Next", exact: true }).count(),
            0,
          );
          await read(() =>
            page.getByRole("link", { name: "Previous", exact: true }).click(),
          );
          assert.deepEqual(
            await page
              .locator(".post-feed > .post-preview > article > h2 > a")
              .evaluateAll((links) =>
                links.map((link) =>
                  link.getAttribute("href")?.slice("/posts/".length),
                ),
              ),
            ids.slice(0, 10),
          );
          await read(() => page.reload());
          assert.deepEqual(new URL(page.url()).searchParams.getAll("tag"), [
            " Exact /Tag ",
          ]);
          await read(() =>
            page.getByRole("link", { name: "Next", exact: true }).click(),
          );
          await page.locator(".search-filters > summary").click();
          await page
            .getByLabel("Ordering", { exact: true })
            .selectOption("newest");
          await read(() =>
            page
              .getByRole("button", { name: "Apply filters", exact: true })
              .click(),
          );
          assert.equal(
            new URL(page.url()).searchParams.has("pageCursor"),
            false,
          );
          assert.equal(new URL(page.url()).searchParams.has("previous"), false);
          assert.deepEqual(
            await page
              .locator(".post-feed > .post-preview > article > h2 > a")
              .evaluateAll((links) =>
                links.map((link) =>
                  link.getAttribute("href")?.slice("/posts/".length),
                ),
              ),
            [...ids].reverse().slice(0, 10),
          );
          const newest = page.url();
          await read(() =>
            page
              .getByRole("link", {
                name: "Remove Tag:  Exact /Tag ",
                exact: true,
              })
              .click(),
          );
          assert.equal(new URL(page.url()).searchParams.has("tag"), false);
          await page.goBack();
          await page.waitForLoadState("networkidle");
          assert.equal(page.url(), newest);
          assert.deepEqual(new URL(page.url()).searchParams.getAll("tag"), [
            " Exact /Tag ",
          ]);
          await page.goForward();
          await page.waitForLoadState("networkidle");
          assert.equal(new URL(page.url()).searchParams.has("tag"), false);
          await search.fill("nevermatchthisword");
          await read(() => search.press("Enter"));
          assert.match(
            await page.locator("main").innerText(),
            /No Posts match/,
          );
          assert.equal(
            await page.getByRole("navigation", { name: "Posts pages" }).count(),
            0,
          );
          await feedLayout(page, true);
          await capture(
            page,
            `native-empty-${String(width)}-${javaScriptEnabled ? "js" : "nojs"}`,
          );
          await search.fill('"unclosed');
          await read(() => search.press("Enter"), 400);
          assert.match(
            await page.locator("main").innerText(),
            /Invalid Posts query/,
          );
          await search.fill("wo26orchard");
          await read(() => search.press("Enter"));
          assert.equal(
            await page
              .locator('ol.post-feed[aria-label="Posts"] > li.post-preview')
              .count(),
            10,
            "Native same-origin corrective form works on trusted SSR400 with scripts disabled",
          );
          await search.fill('"unclosed');
          await read(() => search.press("Enter"), 400);
          await read(() =>
            page.getByRole("link", { name: "Try again", exact: true }).click(),
          );
          const invalidCursor = await page.goto(
            origin + "/?pageCursor=invalid",
            { waitUntil: "networkidle" },
          );
          assert.equal(invalidCursor?.status(), 400);
          await read(() =>
            page.getByRole("link", { name: "Try again", exact: true }).click(),
          );
          const link = page
            .locator(".post-feed > .post-preview > article > h2 > a")
            .first();
          const post = await read(() => link.click());
          assert.match(await post.text(), /data-agent-content/);
          assert.equal(
            await page
              .locator(
                '[data-agent-content] script,[data-agent-content] form,[data-agent-content] a[href^="/v1/register"]',
              )
              .count(),
            0,
          );
          await read(() =>
            page
              .locator(".site-navigation")
              .getByRole("link", { name: "Posts", exact: true })
              .click(),
          );
          assert.equal(
            await page
              .locator(".site-navigation a")
              .first()
              .evaluate((node) => getComputedStyle(node).color),
            "rgb(17, 17, 17)",
          );
          await search.focus();
          assert.ok(
            await search.evaluate(
              (node) => getComputedStyle(node).outlineStyle !== "none",
            ),
          );
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            "No page-level mobile overflow",
          );
          assert.deepEqual(errors, []);
          assert.deepEqual(forbidden, []);
          assert.deepEqual(xhr, []);
        } finally {
          await context.close();
        }
      }
    await productionTagSmoke(
      browser,
      origin,
      fault === undefined ? undefined : () => fault(),
      capture,
    );
    await productionPostCompositionSmoke(browser, origin, fault, capture);
    await productionAuthorCompositionSmoke(browser, origin, fault, capture);
    if (evidence)
      await writeFile(
        path.join(evidence, "native-document-network.json"),
        JSON.stringify(network, null, 2),
      );
    console.log(
      "PASS native browsing: real populated D1, canonical GET document requests and filtered HTML, local drafts/no fetch/debounce/loading overlay; exact Tags/author/order, cursor paging/reset, active removal, history/reload, empty/query400/native retry, safe Post links, desktop375/320 and JS-off. Provider:not-run.",
    );
  } finally {
    await seed.close();
  }
}
