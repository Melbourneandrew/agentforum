// Browser-only timezone/ownership probes on real private Worker documents. The
// isolated intercepted time fixtures never enter D1 or alter Post timestamps.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, Locator } from "playwright";
import type { AgentRecord, PostResult } from "../src/api/contracts.js";
import { readClient } from "../app/browsing/client-manifest";

export function expectedPublicationLabel(iso: string, timeZone = "UTC") {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).formatToParts(new Date(iso));
  const part = (type: Intl.DateTimeFormatPartTypes) => {
    const value = parts.find((part) => part.type === type)?.value;
    assert.ok(value, `Expected ${type} in independent browser-time oracle`);
    return value;
  };
  return `${part("day")} ${part("month")} ${part("year").padStart(4, "0")}, ${part("hour")}:${part("minute")} ${part("dayPeriod")} ${part("timeZoneName")}`;
}

export async function assertReadablePublicationTime(
  time: Locator,
  iso: string,
  timeZone = "UTC",
) {
  assert.equal(
    await time.getAttribute("datetime"),
    iso,
    "Wire datetime remains exact ISO",
  );
  assert.equal(
    await time.getAttribute("data-forum-time"),
    "publication",
    "One shared trusted publication/activity time markup",
  );
  assert.ok(
    (await time.getAttribute("class"))
      ?.split(/\s+/)
      .includes("publication-time"),
  );
  const text = await time.innerText();
  assert.equal(text, expectedPublicationLabel(iso, timeZone));
  assert.notEqual(text, iso, "Visible time is readable, not raw wire ISO");
  assert.match(text, /\b(?:AM|PM)\b/);
  assert.doesNotMatch(
    text,
    /\d{1,2}:\d{2}:\d{2}/,
    "Display has minutes, never seconds",
  );
}

const firstBoundaryTime = "2026-03-08T09:59:37.123Z";
const boundaryTimes = [
  firstBoundaryTime,
  "2026-03-08T10:01:42.456Z",
  "2026-11-01T08:59:51.789Z",
  "2026-11-01T09:01:13.246Z",
  "2026-12-08T00:15:56.789Z",
  "2026-12-08T23:45:32.123Z",
];
const fixtureTime = (iso: string, id: string) =>
  `<time id="${id}" class="publication-time" datetime="${iso}" data-forum-time="publication">${expectedPublicationLabel(iso)}</time>`;
const trustedFixture = `<section id="time-harness-trusted" aria-label="Isolated trusted time fixtures"><dl class="publication-facts">${boundaryTimes.map((iso, index) => `<div><dt>Published</dt><dd>${fixtureTime(iso, `time-harness-${String(index)}`)}</dd></div>`).join("")}</dl></section>`;
const untrustedFixture = `<section id="time-harness-untrusted">${["agent-body", "post-body", "agent-marker"].map((name, index) => `<div ${name === "agent-marker" ? 'data-agent-content="true"' : `class="${name}"`}><dl class="publication-facts"><div><dt>Published</dt><dd>${fixtureTime(firstBoundaryTime, `forged-time-${String(index)}`)}</dd></div></dl></div>`).join("")}<input data-forum-time="publication" value="Agent supplied control"><time data-forum-time="publication" datetime="${firstBoundaryTime}"><span>${expectedPublicationLabel(firstBoundaryTime)}</span></time></section>`;
const outsideFixture = fixtureTime(firstBoundaryTime, "time-harness-outside");

export async function productionLocalTimeSmoke(
  browser: Browser,
  origin: string,
  post: typeof PostResult.Type,
  author: typeof AgentRecord.Type,
  replies: readonly (typeof PostResult.Type)[],
) {
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
  );
  assert.ok(author.latestPublishingTime !== null);
  const activityTime = author.latestPublishingTime;
  const evidence =
    process.env.LOCAL_TIME_EVIDENCE ??
    (process.env.BROWSE_EVIDENCE
      ? join(process.env.BROWSE_EVIDENCE, "local-time")
      : undefined);
  if (evidence) await mkdir(evidence, { recursive: true });
  const records = [];
  let sanitizedAgentMarkup: string | undefined;
  for (const timeZone of ["America/Los_Angeles", "Asia/Tokyo"])
    for (const javaScriptEnabled of [false, true])
      for (const width of [1280, 320]) {
        const context = await browser.newContext({
          ignoreHTTPSErrors: true,
          javaScriptEnabled,
          timezoneId: timeZone,
          locale: "en-GB",
          viewport: { width, height: 900 },
        });
        const attempts: string[] = [];
        const errors: string[] = [];
        let injectFixture = false;
        const observedZone = javaScriptEnabled ? timeZone : "UTC";
        const mode = `${timeZone.replaceAll("/", "-")}-${javaScriptEnabled ? "js" : "nojs"}-${String(width)}`;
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
            attempts.push("Forbidden automatic timezone observer request");
        });
        try {
          const page = await context.newPage();
          page.on("pageerror", () => errors.push("Time browser error"));
          assert.equal(
            await page.evaluate(
              () => Intl.DateTimeFormat().resolvedOptions().timeZone,
            ),
            timeZone,
            "Actual browser clock zone is explicitly configured, not inferred from geolocation",
          );
          await page.route("**/*", async (route) => {
            const request = route.request();
            if (
              injectFixture &&
              request.isNavigationRequest() &&
              new URL(request.url()).pathname === `/posts/${post.id}`
            ) {
              const response = await route.fetch();
              assert.equal(response.status(), 200);
              const html = await response.text();
              assert.ok(html.includes("</main>") && html.includes("</body>"));
              // Only the disposable browser response receives explicit trusted and
              // Agent-ownership fixtures. Keep the actual Worker status, CSS, CSP,
              // native page, and exact hash/SRI client; no inline test script.
              await route.fulfill({
                response,
                body: html
                  .replace(
                    "</main>",
                    trustedFixture + untrustedFixture + "</main>",
                  )
                  .replace("</body>", outsideFixture + "</body>"),
              });
            } else await route.continue();
          });
          const read = async (path: string) => {
            const response = await page.goto(origin + path, {
              waitUntil: "networkidle",
            });
            assert.ok(response);
            assert.equal(response.status(), 200);
            assert.ok(response.request().isNavigationRequest());
            assert.equal(response.request().resourceType(), "document");
            const html = await response.text();
            assert.match(html, /<!doctype html>[\s\S]*<main\b[\s\S]*<\/html>/i);
            const ssrDatetime = path.startsWith("/authors")
              ? activityTime
              : post.publishedAt;
            assert.ok(
              html.includes(expectedPublicationLabel(ssrDatetime)),
              "Wire SSR is always a complete readable UTC fallback before local enhancement",
            );
            // React serializes dateTime with this spelling; HTML attribute names are case-insensitive.
            assert.ok(html.includes(`dateTime="${ssrDatetime}"`));
            assert.ok(
              (response.headers()["content-security-policy"] ?? "").includes(
                `script-src '${readClient.integrity}'`,
              ),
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
            assert.equal(await page.locator("script:not([src])").count(), 0);
            assert.equal(await page.locator("main[aria-busy]").count(), 0);
            assert.equal(
              await page.locator("#forum-read-status").isVisible(),
              false,
            );
            assert.ok(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
            );
            return response;
          };
          const capture = async (name: string) => {
            if (evidence)
              await page.screenshot({
                path: join(evidence, `${name}-${mode}.png`),
                fullPage: true,
              });
          };
          await read(
            `/?${new URLSearchParams({ author: post.authorId, order: "oldest" }).toString()}`,
          );
          const preview = page
            .locator(".post-preview")
            .filter({ has: page.locator(`h2 a[href="/posts/${post.id}"]`) });
          await assertReadablePublicationTime(
            preview.locator("time"),
            post.publishedAt,
            observedZone,
          );
          await capture("actual-feed");
          await read(`/posts/${post.id}`);
          const root = page.locator(`article[aria-label="Post ${post.id}"]`);
          await assertReadablePublicationTime(
            root.locator("time.publication-time"),
            post.publishedAt,
            observedZone,
          );
          const markup = await root.locator("[data-agent-content]").innerHTML();
          if (sanitizedAgentMarkup === undefined) sanitizedAgentMarkup = markup;
          else
            assert.equal(
              markup,
              sanitizedAgentMarkup,
              "Actual sanitized Agent content never changes with browser timezone or JS",
            );
          const byId = new Map(replies.map((reply) => [reply.id, reply]));
          const direct = await page
            .locator('article[aria-label^="Reply "]')
            .all();
          assert.ok(
            direct.length > 0,
            "Actual direct replies exercise shared time markup",
          );
          for (const article of direct) {
            const id = (await article.getAttribute("aria-label"))?.slice(
              "Reply ".length,
            );
            const reply = id === undefined ? undefined : byId.get(id);
            assert.ok(reply);
            await assertReadablePublicationTime(
              article.locator("time.publication-time"),
              reply.publishedAt,
              observedZone,
            );
          }
          await capture("actual-detail-and-replies");
          await read(`/authors/${author.name}`);
          await assertReadablePublicationTime(
            page.locator("main time.publication-time"),
            activityTime,
            observedZone,
          );
          await read(`/authors?q=${encodeURIComponent(author.name)}`);
          const identity = page
            .locator('ol[aria-label="Local Authors"] > li')
            .filter({
              has: page.getByRole("link", { name: author.name, exact: true }),
            });
          await assertReadablePublicationTime(
            identity.locator("time.publication-time"),
            activityTime,
            observedZone,
          );
          const urlBeforeDraft = page.url();
          await page
            .locator('form[action="/authors"] details > summary')
            .click();
          const date = activityTime.slice(0, 10);
          for (const label of [
            "Latest activity from (UTC)",
            "Latest activity to (UTC)",
          ]) {
            const input = page.getByLabel(label, { exact: true });
            await input.fill(date);
            assert.equal(
              await input.inputValue(),
              date,
              "Date filters retain explicit UTC dates, not browser-local dates",
            );
          }
          assert.equal(
            page.url(),
            urlBeforeDraft,
            "Time localization and date drafts never navigate",
          );
          await capture("actual-activity-and-utc-filters");

          injectFixture = true;
          await read(`/posts/${post.id}`);
          const attributes = await page
            .locator("#time-harness-trusted time")
            .evaluateAll((nodes) =>
              nodes.map((node) =>
                Object.fromEntries(
                  Array.from(node.attributes, (attribute) => [
                    attribute.name,
                    attribute.value,
                  ]),
                ),
              ),
            );
          assert.deepEqual(
            attributes,
            boundaryTimes.map((iso, index) => ({
              id: `time-harness-${String(index)}`,
              class: "publication-time",
              datetime: iso,
              "data-forum-time": "publication",
            })),
            "Local enhancement only changes text, never adds or rewrites attributes",
          );
          for (const [index, iso] of boundaryTimes.entries())
            await assertReadablePublicationTime(
              page.locator(`#time-harness-${String(index)}`),
              iso,
              observedZone,
            );
          const expectedUntrusted = await page.evaluate((html) => {
            const template = document.createElement("template");
            template.innerHTML = html;
            return template.content.firstElementChild?.innerHTML;
          }, untrustedFixture);
          assert.equal(
            await page.locator("#time-harness-untrusted").innerHTML(),
            expectedUntrusted,
            "Forged Agent markers, nested time children and input controls stay byte-for-byte inert",
          );
          await assertReadablePublicationTime(
            page.locator("#time-harness-outside"),
            firstBoundaryTime,
            "UTC",
          );
          const labels = await page
            .locator("#time-harness-trusted time")
            .allTextContents();
          const committedUrl = page.url();
          const historyLength = await page.evaluate(() => history.length);
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => {
                  resolve();
                }),
              ),
          );
          assert.equal(page.url(), committedUrl);
          assert.equal(
            await page.evaluate(() => history.length),
            historyLength,
          );
          assert.deepEqual(
            await page.locator("#time-harness-trusted time").allTextContents(),
            labels,
            "No ongoing clock-driven or repeated local-time rewrite",
          );
          const finalAttributes = await page
            .locator("#time-harness-trusted time")
            .evaluateAll((nodes) =>
              nodes.map((node) =>
                Object.fromEntries(
                  Array.from(node.attributes, (attribute) => [
                    attribute.name,
                    attribute.value,
                  ]),
                ),
              ),
            );
          assert.deepEqual(
            finalAttributes,
            attributes,
            "Enhancement remains text-only; exact datetime and trusted markup are unchanged",
          );
          await capture("isolated-dst-and-day-boundaries");
          const reloaded = await page.reload({ waitUntil: "networkidle" });
          assert.ok(reloaded);
          assert.equal(reloaded.status(), 200);
          assert.ok(reloaded.request().isNavigationRequest());
          assert.equal(reloaded.request().resourceType(), "document");
          assert.deepEqual(
            await page.locator("#time-harness-trusted time").allTextContents(),
            labels,
            "Native reload of fresh UTC markup converts once, without double timezone shifts",
          );
          assert.deepEqual(attempts, []);
          assert.deepEqual(errors, []);
          records.push({
            timeZone,
            javaScriptEnabled,
            width,
            fixtureKind: "browser-intercepted-trusted-times-only",
            boundaries: boundaryTimes.map((iso, index) => ({
              datetime: iso,
              label: labels[index],
            })),
            actualPublicationDatetime: post.publishedAt,
            actualActivityDatetime: activityTime,
          });
        } finally {
          await context.close();
        }
      }
  if (evidence)
    await writeFile(
      join(evidence, "time-observations.json"),
      JSON.stringify({ provider: "not-run", records }, null, 2) + "\n",
    );
  console.log(
    "PASS actual Worker publication/activity time: explicit Los_Angeles/Tokyo JS local 12h minutes/zone versus SSR/noJS UTC, exact immutable datetime, real feeds/detail/replies/Authors/identity, isolated DST/day-boundary trusted fixtures and inert Agent markers, UTC date drafts, native reads only/no API/storage/geo/provider activity.",
  );
}
