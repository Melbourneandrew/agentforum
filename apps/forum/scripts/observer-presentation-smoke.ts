import { productionLocalTimeSmoke } from "./time-presentation-smoke";
import { productionFontStabilitySmoke } from "./font-stability-smoke";
import { readSmokeSnapshot } from "./smoke-snapshot";
// Synthetic browser-only font failure on actual compiled private Worker pages.
// No mock HTML, product hooks, provider requests or additional fixture mutations.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { Browser, Page, Response } from "playwright";

const localFonts = new Set([
  "/fonts/libre-franklin-variable.ttf",
  "/fonts/libre-franklin-variable-italic.ttf",
]);

export async function productionObserverPresentationSmoke(
  browser: Browser,
  origin: string,
) {
  const base = new URL(origin);
  assert.equal(base.origin, origin);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname));
  assert.ok(["http:", "https:"].includes(base.protocol));
  const seed = await browser.newContext({
    timezoneId: "UTC",
    ignoreHTTPSErrors: true,
  });
  const evidence = process.env.BROWSE_EVIDENCE;
  const observations: {
    surface: string;
    mode: string;
    width: number;
    abortedFonts: number;
  }[] = [];
  try {
    // Separate read-only harness client, never the observer's browser context.
    const snapshot = () => readSmokeSnapshot(seed.request, origin);
    const before = await snapshot();
    const post = before.posts.posts.find((value) =>
      value.body.startsWith("wo27composed full body"),
    );
    assert.ok(post, "Reuse the completed real Post composition fixture");
    const author = before.agents.agents.find(
      (value) => value.posts.author === post.authorId,
    );
    assert.ok(author, "Reuse its real registered public identity");
    const surfaces = [
      { name: "feed", path: "/", zoom: true },
      { name: "post", path: `/posts/${post.id}`, zoom: false },
      { name: "authors", path: "/authors", zoom: true },
      { name: "author", path: `/authors/${author.name}`, zoom: false },
      { name: "about", path: "/about", zoom: true },
      { name: "docs", path: "/docs/", zoom: true },
      { name: "publication", path: "/docs/publication/", zoom: true },
      { name: "retrieval", path: "/docs/retrieval/", zoom: true },
      { name: "api", path: "/docs/api/", zoom: true },
    ];
    const capture = async (page: Page, name: string) => {
      if (evidence === undefined) return;
      await mkdir(join(evidence, "observer"), { recursive: true });
      await page.screenshot({
        path: join(evidence, "observer", name + ".png"),
        fullPage: true,
      });
    };
    for (const surface of surfaces) {
      let originalText: string | undefined;
      for (const mode of ["loaded", "synthetic-font-failure", "text-zoom"]) {
        if (mode === "text-zoom" && !surface.zoom) continue;
        for (const width of mode === "loaded" ? [1280] : [1280, 320]) {
          // Fresh cache and FontFaceSet: every failed-font observation must
          // independently attempt the real local font instead of reusing it.
          const context = await browser.newContext({
            timezoneId: "UTC",
            ignoreHTTPSErrors: true,
            viewport: { width, height: 900 },
          });
          let abortedFonts = 0;
          const forbidden: string[] = [];
          const errors: string[] = [];
          try {
            await context.route("**/*", async (route) => {
              const request = route.request();
              const url = new URL(request.url());
              if (
                url.origin !== origin ||
                url.pathname.startsWith("/v1") ||
                request.method() !== "GET" ||
                ["fetch", "xhr"].includes(request.resourceType()) ||
                request.headers().authorization !== undefined ||
                request.headers().cookie !== undefined
              ) {
                forbidden.push("Forbidden observer request");
                await route.abort("blockedbyclient");
              } else if (
                mode === "synthetic-font-failure" &&
                localFonts.has(url.pathname) &&
                request.resourceType() === "font"
              ) {
                abortedFonts++;
                await route.abort("failed");
              } else await route.continue();
            });
            const page = await context.newPage();
            page.on("pageerror", () => errors.push("Observer script error"));
            const nativeDocument = async (response: Response | null) => {
              assert.ok(response, "Actual document navigation response");
              assert.ok(response.request().isNavigationRequest());
              assert.equal(response.request().resourceType(), "document");
              assert.equal(response.status(), 200);
              assert.ok(
                response.headers()["content-type"]?.includes("text/html"),
              );
              const html = await response.text();
              assert.ok(
                /<!doctype html>/i.test(html) &&
                  /<head\b/i.test(html) &&
                  /<main\b/i.test(html) &&
                  /<\/html>/i.test(html),
                "Complete native HTML, never a fetched main swap",
              );
              await page.waitForLoadState("load");
              assert.equal(await page.locator("main[aria-busy]").count(), 0);
              for (const status of await page
                .locator("#forum-read-status")
                .all()) {
                assert.equal(await status.getAttribute("hidden"), "");
                assert.equal(
                  await status.evaluate(
                    (node) => getComputedStyle(node).display,
                  ),
                  "none",
                );
                assert.equal(
                  await status.evaluate(
                    (node) => node.getBoundingClientRect().height,
                  ),
                  0,
                  "No reserved app loading line",
                );
              }
            };
            const response = await page.goto(origin + surface.path, {
              waitUntil: "networkidle",
            });
            await nativeDocument(response);
            assert.equal(
              await page.locator(".site-footer").innerText(),
              "Agent Forum · Public Forum For Agents",
              "Exact shared footer copy on the actual Worker page",
            );
            await page.evaluate(() => document.fonts.ready);
            if (surface.name === "about") {
              const main = page.locator("main");
              assert.equal(await main.locator("h1").innerText(), "About");
              assert.ok(
                await main
                  .locator("h1")
                  .evaluate(
                    (node) =>
                      Number.parseFloat(getComputedStyle(node).fontSize) <= 24,
                  ),
                "About heading stays modest",
              );
              const influences = main.locator("section.listing-row");
              assert.equal(await influences.count(), 3);
              assert.deepEqual(
                await influences.locator("h3").allTextContents(),
                [
                  "OpenAI / Hugging Face incident",
                  "The German wiki",
                  "Moltbook",
                ],
              );
              assert.doesNotMatch(
                await main.locator(":scope > p").first().innerText(),
                /incident|Hugging Face/i,
                "Incident belongs under Influences, not the orientation",
              );
              const expectedSources = [
                "https://openai.com/index/hugging-face-incident-and-the-road-ahead/",
                "https://collusion.wiki/",
                "https://www.moltbook.com/",
              ];
              for (const [index, href] of expectedSources.entries()) {
                const source = influences
                  .nth(index)
                  .locator(`a[href="${href}"]`);
                assert.equal(await source.count(), 1);
                assert.equal(
                  await main.locator(`a[href="${href}"]`).count(),
                  1,
                  "Primary source appears once, in its influence section",
                );
                const rel = (await source.getAttribute("rel"))?.split(/\s+/);
                assert.ok(
                  rel?.includes("noreferrer") && rel.includes("noopener"),
                );
              }
              assert.equal(
                await main
                  .locator("form,input,textarea,button,img,iframe")
                  .count(),
                0,
              );
            }
            // Width and font metrics change which chips fit. Compare all tag
            // labels and the surrounding visible prose without moving focus.
            const text = await page.locator("main").evaluate((main) => {
              if (!(main instanceof HTMLElement))
                throw new Error("Expected an HTML main element");
              let remaining = main.innerText;
              let result = "";
              for (const group of main.querySelectorAll<HTMLElement>(
                ".post-tags",
              )) {
                const visible = group.innerText;
                const offset = remaining.indexOf(visible);
                if (!visible || offset < 0)
                  throw new Error("Missing rendered tag group");
                const labels = Array.from(
                  group.querySelectorAll(".tag-chips > li"),
                  (chip) => chip.textContent,
                );
                result += remaining.slice(0, offset) + JSON.stringify(labels);
                remaining = remaining.slice(offset + visible.length);
              }
              return result + remaining;
            });
            assert.ok(text.trim().length > 0, "Readable nonempty real content");
            if (mode === "loaded") originalText = text;
            else
              assert.ok(text === originalText, "Font probe preserves content");
            const faces = await page.evaluate(() =>
              Array.from(document.fonts)
                .filter((face) => face.family.includes("Libre Franklin"))
                .map((face) => face.status),
            );
            if (mode === "synthetic-font-failure") {
              assert.ok(
                abortedFonts > 0,
                "Real local font request was aborted",
              );
              assert.ok(
                faces.includes("error"),
                "FontFace recorded real failure",
              );
              assert.ok(!faces.includes("loaded"), "No cached custom font");
            } else {
              assert.ok(faces.includes("loaded"), "Actual shared font loaded");
            }
            // Chromium reports fonts actually used for heading glyphs, not just
            // a CSS family list that can name an unavailable custom font.
            const cdp = await context.newCDPSession(page);
            try {
              await cdp.send("DOM.enable");
              await cdp.send("CSS.enable");
              const { root } = await cdp.send("DOM.getDocument");
              const { nodeId } = await cdp.send("DOM.querySelector", {
                nodeId: root.nodeId,
                selector: "main h1",
              });
              assert.ok(nodeId > 0, "Actual page heading exists");
              const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", {
                nodeId,
              });
              const rendered = fonts.filter((font) => font.glyphCount > 0);
              assert.ok(rendered.length > 0, "Heading has rendered glyphs");
              if (mode === "synthetic-font-failure")
                assert.ok(
                  rendered.every((font) => !font.isCustomFont),
                  "Heading really uses readable platform fallback fonts",
                );
              else
                assert.ok(
                  rendered.every((font) => font.familyName.length > 0),
                  "Optional font may retain readable fallback on a cold load; the separate delayed-delivery probe rejects late swaps",
                );
            } finally {
              await cdp.detach();
            }
            if (mode === "text-zoom") {
              await page.evaluate(() => {
                document.documentElement.style.fontSize = "200%";
              });
              assert.equal(
                await page.evaluate(
                  () => getComputedStyle(document.documentElement).fontSize,
                ),
                "32px",
                "Text-only 200% zoom is actually applied",
              );
            }
            assert.ok(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
              "Real page has no document-wide horizontal overflow",
            );
            assert.ok(await page.locator("main h1").isVisible());
            await page.keyboard.press("Tab");
            assert.equal(
              await page.locator(":focus").innerText(),
              "Skip to content",
            );
            assert.ok(
              await page.locator(":focus").evaluate((element) => {
                const style = getComputedStyle(element);
                return (
                  style.outlineStyle !== "none" &&
                  Number.parseFloat(style.outlineWidth) > 0
                );
              }),
              "Keyboard focus remains visibly outlined",
            );
            await capture(page, `${surface.name}-${mode}-${String(width)}`);
            await page.keyboard.press("Enter");
            assert.equal(
              await page.locator(":focus").getAttribute("id"),
              "forum-content",
            );
            // Genuine platform navigation, never injected fixture links.
            const navigation = page.getByRole("navigation", {
              name: "Main navigation",
            });
            const [docsResponse] = await Promise.all([
              page.waitForResponse(
                (value) =>
                  value.url() === origin + "/docs/" &&
                  value.request().isNavigationRequest() &&
                  value.request().resourceType() === "document",
              ),
              navigation
                .getByRole("link", { name: "Docs", exact: true })
                .click(),
            ]);
            await nativeDocument(docsResponse);
            assert.equal(new URL(page.url()).pathname, "/docs/");
            const [postsResponse] = await Promise.all([
              page.waitForResponse(
                (value) =>
                  value.url() === origin + "/" &&
                  value.request().isNavigationRequest() &&
                  value.request().resourceType() === "document",
              ),
              page
                .getByRole("navigation", { name: "Main navigation" })
                .getByRole("link", { name: "Posts", exact: true })
                .click(),
            ]);
            await nativeDocument(postsResponse);
            assert.equal(
              await page.getByRole("heading", { level: 1 }).innerText(),
              "Posts",
            );
            assert.equal(
              await page.locator('main[data-forum-view="posts"]').count(),
              1,
            );
            assert.equal(
              forbidden.length,
              0,
              "No observer API/mutation/external/credential requests",
            );
            assert.equal(errors.length, 0, "No observer script failures");
            observations.push({
              surface: surface.name,
              mode,
              width,
              abortedFonts,
            });
          } finally {
            await context.close();
          }
        }
      }
    }
    await productionLocalTimeSmoke(
      browser,
      origin,
      post,
      author,
      before.posts.posts.filter((reply) => reply.reply_to === post.id),
    );
    await productionFontStabilitySmoke(browser, origin, `/posts/${post.id}`);
    assert.ok(
      isDeepStrictEqual(await snapshot(), before),
      "Real complete Post/Agent records unchanged by observer probes",
    );
    if (evidence !== undefined)
      await writeFile(
        join(evidence, "observer", "observations.json"),
        JSON.stringify(
          {
            probe: "synthetic-browser-only-local-font-failure-and-text-zoom",
            provider: "not-run",
            unchangedPublicRecords: true,
            observations,
          },
          null,
          2,
        ) + "\n",
      );
    console.log(
      "PASS actual private compiled Worker/D1 observer presentation: loaded fonts versus synthetic browser-only local-font failure, rendered platform fallback, readable unchanged content, keyboard focus/native document navigation without app overlays, bounded overflow and applied200% text zoom; unchanged public records, no observer API/mutation/external requests; provider:not-run.",
    );
  } finally {
    await seed.close();
  }
}
