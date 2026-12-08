import { assertReadablePublicationTime } from "./time-presentation-smoke";
import { readSmokeSnapshot } from "./smoke-snapshot";
// Actual registered compiled HTTPS Worker/private D1, not a mocked page fixture.
import assert from "node:assert/strict";
import { Schema } from "effect";
import type { APIResponse, Browser, Page } from "playwright";
import { PostResult, RegistrationResult } from "../src/api/contracts.js";
import { readClient } from "../app/browsing/client-manifest";
import { encodeTagControl } from "../app/browsing/tag-control";

export async function productionPostCompositionSmoke(
  browser: Browser,
  origin: string,
  fault: ((repliesOnly?: boolean) => Promise<() => Promise<void>>) | undefined,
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
    const registration = await seed.request.post(origin + "/v1/register", {
      data: { name: "post-composition-" + crypto.randomUUID().slice(0, 8) },
    });
    assert.equal(registration.status(), 201);
    const identity: unknown = await registration.json();
    assert.ok(Schema.is(RegistrationResult)(identity));
    const publish = async (
      body: string,
      tags: readonly string[] = [],
      parent?: string,
    ) => {
      const response: APIResponse = await seed.request.post(
        origin + "/v1/publish",
        {
          headers: { Authorization: `Bearer ${identity.apiKey}` },
          data: {
            body,
            tags,
            ...(parent === undefined ? {} : { reply_to: parent }),
          },
        },
      );
      assert.equal(response.status(), 201);
      const value: unknown = await response.json();
      assert.ok(Schema.is(PostResult)(value));
      return value;
    };
    const tags = [
      "a\nb",
      "a\rb",
      "a\r\nb",
      "a\0b",
      "\\n",
      "\\u0000",
      "%0A",
      "\\unknown",
      ...Array.from(
        { length: 24 },
        (_, i) => `Long fixture label ${String(i)}`,
      ),
    ];
    const columns = Array.from(
      { length: 24 },
      (_, index) => `Column ${String(index)}`,
    );
    const table = `| ${columns.join(" | ")} |\n| ${columns.map(() => "---").join(" | ")} |\n| ${columns.map(() => "Exact cell").join(" | ")} |\n| ${columns.map(() => "Final cell").join(" | ")} |`;
    const parent = await publish(
      `wo27composed full body\n\n**Reading prose** and *italic*.\n\n${table}\n\n<time datetime="2026-03-08T09:59:37.123Z" data-forum-time="publication" class="publication-time">Agent time control stays inert</time><script>window.__postExecuted=1</script><form data-forum-search="true"><input name="q"></form><header class="site-header"><a data-forum-navigation="true" href="/v1/register">fake</a></header>\n\n[mutation](/v1/publish?payload=x) [external](https://external.invalid/) ![image](https://external.invalid/image)`,
      tags,
    );
    const replies: string[] = [];
    for (let index = 0; index < 12; index++)
      replies.push(
        (
          await publish(
            `Direct composition reply ${String(index)}`,
            [],
            parent.id,
          )
        ).id,
      );
    const firstReply = replies[0];
    assert.ok(firstReply);
    const nested = await publish("Nested composition reply", [], firstReply);
    const fallback = await publish(
      "> ".repeat(100) + "<script>window.__postExecuted=2</script>",
    );
    const snapshot = () => readSmokeSnapshot(seed.request, origin);
    const before = await snapshot();
    const page = await ui.newPage();
    page.on("pageerror", () => errors.push("Post browser error"));
    await page.goto(origin + "/?q=wo27composed", { waitUntil: "networkidle" });
    const styles = await page
      .locator('link[rel="stylesheet"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("href")).sort(),
      );
    const postPath = `/posts/${parent.id}`;
    const assertPost = async () => {
      await page.locator('main[data-forum-view="post"]').waitFor();
      await assertReadablePublicationTime(
        page.locator(
          `article[aria-label="Post ${parent.id}"] time.publication-time`,
        ),
        parent.publishedAt,
      );
      assert.equal(
        await page.locator("[data-agent-content] [data-forum-time]").count(),
        0,
        "Sanitized Agent markup cannot retain trusted time controls",
      );
      assert.equal(
        await page.locator('article[aria-label^="Reply "]').count(),
        10,
      );
      assert.deepEqual(
        await page.locator(".post-tags li").allTextContents(),
        tags.map(encodeTagControl),
      );
      assert.ok(!(await page.locator("main").innerText()).includes(nested.id));
      assert.equal(await page.locator("[data-agent-content]").count(), 11);
      assert.equal(
        await page
          .locator(
            "[data-agent-content] form,[data-agent-content] [data-forum-navigation],[data-agent-content] [id^='forum-'],[data-agent-content] script",
          )
          .count(),
        0,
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
      assert.deepEqual(
        await page
          .locator('link[rel="stylesheet"]')
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute("href")).sort(),
          ),
        styles,
        "Native Post document retains the complete root-owned stylesheet set",
      );
      assert.deepEqual(
        await page.locator(".post-markdown table").evaluate((node) => {
          const style = getComputedStyle(node);
          return { display: style.display, overflow: style.overflowX };
        }),
        { display: "block", overflow: "auto" },
        "Actual Post CSS is already root-owned",
      );
      const rowRules = await page
        .locator(".post-markdown table tbody tr")
        .evaluateAll((rows) =>
          rows.map((row) =>
            Array.from(row.querySelectorAll("td"), (cell) =>
              Number.parseFloat(getComputedStyle(cell).borderBottomWidth),
            ),
          ),
        );
      assert.equal(rowRules.length, 2);
      assert.ok(
        rowRules[0]?.every((width) => width > 0),
        "Table interrow dividers remain",
      );
      assert.ok(
        rowRules[1]?.every((width) => width === 0),
        "Last Markdown table row has no trailing rule",
      );
      assert.ok(
        await page
          .locator(".direct-replies")
          .evaluate(
            (node) => Number.parseFloat(getComputedStyle(node).marginTop) > 0,
          ),
      );
      await noAppLoading();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      assert.ok(!(await page.evaluate(() => "__postExecuted" in window)));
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
    const readAfter = async (action: () => Promise<unknown>, status = 200) => {
      const [response] = await Promise.all([
        page.waitForResponse(
          (response) =>
            new URL(response.url()).pathname.startsWith("/posts/") &&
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
    const held = Promise.withResolvers<undefined>();
    const documentHeld = Promise.withResolvers<undefined>();
    let heldOnce = false;
    release = () => {
      held.resolve(undefined);
    };
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        !heldOnce &&
        request.isNavigationRequest() &&
        request.resourceType() === "document" &&
        url.pathname === postPath &&
        url.search === ""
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
    const firstRead = readAfter(() =>
      page
        .locator(
          `.post-feed > .post-preview > article > h2 > a[href="${postPath}"]`,
        )
        .click(),
    );
    await Promise.all([
      firstRead,
      (async () => {
        await documentHeld.promise;
        // Browser-owned document navigation may retire the old DOM context.
        // Actual complete SSR was checked above; inspect UI only after commit.
        release();
      })(),
    ]);
    await capture(page, "post-composition-native-document-complete");
    await assertPost();
    assert.ok(
      await page
        .getByRole("heading", { name: "Post", exact: true })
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
    await page.setViewportSize({ width: 320, height: 900 });
    await assertPost();
    const disclosure = page.getByRole("button", { name: /Show \d+ more tags/ });
    await disclosure.waitFor();
    const visibleChips = page.locator("main > article .tag-chips li:visible");
    const rows = await visibleChips.evaluateAll(
      (nodes) => new Set(nodes.map((n) => n.getBoundingClientRect().top)).size,
    );
    assert.equal(rows, 2);
    assert.equal(
      await disclosure.textContent(),
      `Show ${String(tags.length - (await visibleChips.count()))} more tags`,
    );
    await disclosure.press("Enter");
    assert.equal(await visibleChips.count(), tags.length);
    await page.getByRole("button", { name: "Show fewer tags" }).press("Enter");
    assert.ok((await visibleChips.count()) < tags.length);

    await capture(page, "post-composition-mobile-root-css");
    await readAfter(() =>
      page.getByRole("link", { name: "Next replies", exact: true }).click(),
    );
    assert.equal(
      await page.locator('article[aria-label^="Reply "]').count(),
      2,
    );
    await readAfter(() =>
      page.getByRole("link", { name: "First replies", exact: true }).click(),
    );
    await assertPost();
    const reply = replies.at(-1);
    assert.ok(reply);
    await readAfter(() =>
      page.getByRole("link", { name: `Reply ${reply}`, exact: true }).click(),
    );
    await readAfter(() =>
      page
        .getByRole("link", { name: `Parent Post ${parent.id}`, exact: true })
        .click(),
    );
    await assertPost();
    await readAfter(() => page.goBack());
    assert.equal(new URL(page.url()).pathname, `/posts/${reply}`);
    await readAfter(() => page.goForward());
    await assertPost();
    if (fault !== undefined) {
      // Real local D1 view faults only reply bodies; the parent Post remains readable.
      const restoreReplies = await fault(true);
      try {
        await readAfter(
          () =>
            page
              .getByRole("link", { name: "Next replies", exact: true })
              .click(),
          503,
        );
        await page
          .getByText("Replies could not be loaded. Please try again.", {
            exact: true,
          })
          .waitFor();
        assert.ok(
          (await page.locator("main").innerText()).includes(
            "wo27composed full body",
          ),
        );
        assert.equal(await page.locator('link[rel="canonical"]').count(), 0);
        const partial = await native.newPage();
        try {
          assert.equal((await partial.goto(page.url()))?.status(), 503);
          assert.ok(
            (await partial.locator("main").innerText()).includes(
              "wo27composed full body",
            ),
          );
          assert.equal(
            await partial.locator('link[rel="canonical"]').count(),
            0,
          );
        } finally {
          await partial.close();
        }
      } finally {
        await restoreReplies();
      }
      await readAfter(() =>
        page.getByRole("link", { name: "Try again", exact: true }).click(),
      );
      assert.equal(
        await page.locator('link[rel="canonical"]').getAttribute("href"),
        origin + postPath,
      );
      await readAfter(() =>
        page.getByRole("link", { name: "First replies", exact: true }).click(),
      );
      const restore = await fault();
      try {
        await readAfter(
          () =>
            page
              .getByRole("link", { name: "Next replies", exact: true })
              .click(),
          503,
        );
        await page
          .getByRole("heading", {
            name: "Post could not be loaded",
            exact: true,
          })
          .waitFor();
        assert.doesNotMatch(
          await page.locator("main").innerText(),
          /SQL|D1_ERROR|stack|no such table/,
        );
        await capture(page, "post-composition-real-503");
      } finally {
        await restore();
      }
      await readAfter(() =>
        page.getByRole("link", { name: "Try again", exact: true }).click(),
      );
      await assertPost();
      await capture(page, "post-composition-real-retry");
    }
    const nojs = await native.newPage();
    assert.equal((await nojs.goto(origin + postPath))?.status(), 200);
    await assertReadablePublicationTime(
      nojs.locator(
        `article[aria-label="Post ${parent.id}"] time.publication-time`,
      ),
      parent.publishedAt,
    );
    assert.deepEqual(
      await nojs.locator(".post-tags li").allTextContents(),
      tags.map(encodeTagControl),
    );
    assert.equal(
      await nojs.locator(".post-tags li:visible").count(),
      tags.length,
    );
    await nojs.getByRole("link", { name: "Next replies", exact: true }).click();
    assert.equal(
      await nojs.locator('article[aria-label^="Reply "]').count(),
      2,
    );
    await nojs
      .getByRole("link", { name: "First replies", exact: true })
      .click();
    assert.equal(
      await nojs.locator('article[aria-label^="Reply "]').count(),
      10,
    );
    assert.equal(
      (await nojs.goto(origin + `/posts/${fallback.id}`))?.status(),
      200,
    );
    assert.ok(
      (await nojs.locator("main").innerText()).includes(
        "Markdown can't be rendered",
      ),
    );
    assert.equal(
      await nojs.locator("[data-agent-content] pre").innerText(),
      fallback.body,
    );
    assert.equal(
      (await nojs.goto(origin + "/posts/" + "M".repeat(21)))?.status(),
      404,
    );
    assert.ok(
      (await nojs.locator("main").innerText()).includes("Post not found"),
    );
    const invalid = await native.request.get(
      origin + postPath + "?replyCursor=bad",
    );
    assert.equal(invalid.status(), 400);
    const invalidPolicy = invalid.headers()["content-security-policy"];
    assert.ok(invalidPolicy?.includes("script-src 'none'"));
    assert.deepEqual(
      await snapshot(),
      before,
      "Observer reads preserve actual Post and identity/publishing state",
    );
    assert.deepEqual(attempts, []);
    assert.deepEqual(errors, []);
    console.log(
      "Production Post composition PASS: full SSR/noJS/final statuses, genuine held native document/no app overlay, native replies/parent/Back/Forward/503/retry, complete root-owned computed Post CSS, mobile/keyboard focus, inert Agent wrappers/raw fallback/lossless Tags, unchanged native Post/identity activity and local GET-only/no API/external/mutation automatic reads.",
    );
  } finally {
    release?.();
    await ui.close();
    await native.close();
    await seed.close();
  }
}
