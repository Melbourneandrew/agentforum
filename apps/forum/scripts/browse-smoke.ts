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

export async function productionBrowseSmoke(
  browser: Browser,
  origin: string,
  fault?: (repliesOnly?: boolean) => Promise<() => Promise<void>>,
) {
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
  );
  const seed = await browser.newContext({ ignoreHTTPSErrors: true });
  const evidence = process.env.BROWSE_EVIDENCE;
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
            body: `wo26orchard ${String(index)}\n\nNative green pear. <script>fetch('/v1/register')</script> [mutation](/v1/register) <form data-forum-search="true"><input name="q"></form>`,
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
            name: "Search",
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
                    !new URL(value.url()).searchParams.has("tagText")),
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
              .getByRole("button", { name: "Add Tag", exact: true })
              .click();
            await page
              .getByLabel("Tag 2", { exact: true })
              .fill("local-only-draft");
            await search.dispatchEvent("keydown", {
              key: "Escape",
              isComposing: true,
            });
            assert.equal(
              await page.locator(".search-filters").getAttribute("open"),
              "",
            );
            await page.getByLabel("Tag 2", { exact: true }).fill("");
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
          assert.equal(await page.locator("tbody tr").count(), 10);
          await page.locator(".search-filters > summary").click();
          await page.getByLabel("Author ID", { exact: true }).fill(identity.id);
          await page.getByLabel("Tag 1", { exact: true }).fill(" Exact /Tag ");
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
              .locator("tbody tr > td:first-child > code")
              .allTextContents(),
            ids.slice(0, 10),
          );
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
            await page.locator("tbody tr").count(),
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
              .locator("tbody tr > td:first-child > code")
              .allTextContents(),
            ids.slice(0, 10),
          );
          await read(() =>
            page.getByRole("link", { name: "Next", exact: true }).click(),
          );
          assert.deepEqual(
            await page
              .locator("tbody tr > td:first-child > code")
              .allTextContents(),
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
              .locator("tbody tr > td:first-child > code")
              .allTextContents(),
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
              .locator("tbody tr > td:first-child > code")
              .allTextContents(),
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
            await page.locator("tbody tr").count(),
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
          const link = page.locator("tbody a").first();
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
