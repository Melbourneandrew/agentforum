// Genuine compiled Worker CSP/SRI and native navigation; synthetic attacks are
// confined to disposable browser DOM/script bytes, never business acceptance.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { Browser, Page } from "playwright";
import { readClient } from "../app/browsing/client-manifest";

export async function productionReadSecuritySmoke(
  browser: Browser,
  origin: string,
  capture?: (page: Page, name: string) => Promise<void>,
) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const tampered = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const attempts: string[] = [];
    const transfers: string[] = [];
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      transfers.push(url.pathname);
      if (
        url.origin !== origin ||
        url.pathname.startsWith("/v1") ||
        request.method() !== "GET"
      ) {
        attempts.push("Forbidden observer request");
        await route.abort();
      } else await route.continue();
    });
    const page = await context.newPage();
    const response = await page.goto(origin + "/?q=wo26orchard", {
      waitUntil: "networkidle",
    });
    assert.ok(response);
    assert.equal(response.status(), 200);
    assert.ok(
      (response.headers()["content-security-policy"] ?? "").includes(
        `script-src '${readClient.integrity}'`,
      ),
    );
    assert.equal(
      await page
        .locator('ol.post-feed[aria-label="Posts"] > li.post-preview')
        .count(),
      10,
    );
    assert.equal(await page.locator("script").count(), 1);
    assert.equal(
      await page.locator("script").getAttribute("integrity"),
      readClient.integrity,
    );
    const asset = await context.request.get(origin + readClient.path);
    assert.equal(asset.status(), 200);
    const bytes = await asset.body();
    assert.equal(
      "sha256-" + createHash("sha256").update(bytes).digest("base64"),
      readClient.integrity,
    );
    assert.doesNotMatch(
      bytes.toString(),
      /\bfetch\s*\(|DOMParser|pushState|replaceState|innerHTML|localStorage|sessionStorage|Authorization|apiKey/,
    );
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        document.documentElement.dataset.cspViolations =
          (document.documentElement.dataset.cspViolations ?? "") +
          " " +
          event.effectiveDirective;
      });
    });
    await page.reload({ waitUntil: "networkidle" });
    const blockedScripts = Promise.all(
      ["/first-party/nonmanifest-probe.js", "/first-party/wrong-hash.js"].map(
        (pathname) =>
          page.waitForEvent("requestfailed", {
            predicate: (request) =>
              new URL(request.url()).pathname === pathname,
          }),
      ),
    );
    await page.evaluate(() => {
      const inline = document.createElement("script");
      inline.textContent =
        'document.documentElement.dataset.inlineExecuted="true"';
      document.body.append(inline);
      const handler = document.createElement("button");
      handler.setAttribute(
        "onclick",
        'document.documentElement.dataset.handlerExecuted="true"',
      );
      document.body.append(handler);
      handler.click();
      handler.remove();
      for (const [path, integrity] of [
        ["/first-party/nonmanifest-probe.js", ""],
        [
          "/first-party/wrong-hash.js",
          "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        ],
      ]) {
        const script = document.createElement("script");
        script.src = path ?? "";
        script.integrity = integrity ?? "";
        document.body.append(script);
      }
    });
    await page.waitForFunction(
      () =>
        document.documentElement.dataset.cspViolations?.includes(
          "script-src-attr",
        ) &&
        document.documentElement.dataset.cspViolations.includes(
          "script-src-elem",
        ),
    );
    assert.equal(
      await page
        .locator("[data-inline-executed],[data-handler-executed]")
        .count(),
      0,
    );
    for (const request of await blockedScripts)
      assert.equal(
        request.failure()?.errorText,
        "csp",
        "Each external probe is blocked by Chromium CSP",
      );
    for (const pathname of [
      "/first-party/nonmanifest-probe.js",
      "/first-party/wrong-hash.js",
    ])
      assert.ok(
        !transfers.includes(pathname),
        "External probe never reaches the network route",
      );
    // A forged Agent form never gains draft-control listeners; no input sends a read.
    await page.evaluate(() => {
      const container = document.createElement("section");
      container.setAttribute("data-agent-content", "");
      const form = document.createElement("form");
      form.dataset.forumSearch = "true";
      form.innerHTML =
        '<details class="search-filters" open><summary>Forged filters</summary><label for="forged-tags">Forged Tags</label><textarea id="forged-tags" name="tagsText">one\ntwo</textarea></details>';
      container.append(form);
      document.querySelector("main")?.append(container);
      form
        .querySelector("textarea")
        ?.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
      form
        .querySelector("textarea")
        ?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    assert.equal(
      await page
        .locator("[data-agent-content] details")
        .evaluate((node) => node.hasAttribute("open")),
      true,
      "Forged Agent disclosure never receives first-party Escape handling",
    );
    assert.equal(
      await page.getByLabel("Forged Tags", { exact: true }).inputValue(),
      "one\ntwo",
    );
    assert.deepEqual(attempts, []);
    await capture?.(page, "native-csp-safe-drafts");
    await tampered.route("**" + readClient.path, async (route) => {
      const native = await route.fetch();
      await route.fulfill({
        response: native,
        body:
          bytes.toString() +
          '\ndocument.documentElement.dataset.tamperedExecuted="true";',
      });
    });
    const fallback = await tampered.newPage();
    await fallback.goto(origin, { waitUntil: "networkidle" });
    assert.equal(await fallback.locator("[data-tampered-executed]").count(), 0);
    await fallback
      .getByRole("searchbox", { name: "Search Posts", exact: true })
      .fill("wo26orchard");
    const [result] = await Promise.all([
      fallback.waitForResponse(
        (value) =>
          value.request().isNavigationRequest() &&
          value.status() === 200 &&
          new URL(value.url()).pathname === "/",
      ),
      fallback
        .getByRole("searchbox", { name: "Search Posts", exact: true })
        .press("Enter"),
    ]);
    assert.equal(result.request().resourceType(), "document");
    assert.match(await result.text(), /wo26orchard/);
    assert.equal(
      await fallback
        .locator('ol.post-feed[aria-label="Posts"] > li.post-preview')
        .count(),
      10,
    );
    assert.equal(new URL(fallback.url()).searchParams.has("tagText"), false);
    await capture?.(fallback, "native-sri-fallback");
    console.log(
      "PASS native read security: actual Worker HTML/CSP/exact SRI; no shipped fetch/parser/history replacement; blocked inline/handler/nonmanifest/wrong-hash/tampered script; Agent draft-hook isolation; complete SSR/native GET fallback after SRI failure. Synthetic probes are not business data.",
    );
  } finally {
    await context.close();
    await tampered.close();
  }
}
