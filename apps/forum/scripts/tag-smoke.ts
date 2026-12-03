// Lossless form notation through genuine native document GETs, JS on and off.
import assert from "node:assert/strict";
import { Schema } from "effect";
import type { APIResponse, Browser, Page } from "playwright";
import { PostResult, RegistrationResult } from "../src/api/contracts.js";
import { encodeTagControl } from "../app/browsing/tag-control";
export async function productionTagSmoke(
  browser: Browser,
  origin: string,
  fault: (() => Promise<() => Promise<void>>) | undefined,
  capture: (page: Page, name: string) => Promise<void>,
) {
  const tags = [
    "a\nb",
    "a\rb",
    "a\r\nb",
    "a\0b",
    "\\n\\r\\0",
    "mixed\\\n\\r\0end",
    "%0A",
    "\\u0000",
    "\\unknown",
  ];
  const seed = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const registration = await seed.request.post(origin + "/v1/register", {
      data: { name: "tag-roundtrip-" + crypto.randomUUID().slice(0, 8) },
    });
    assert.equal(registration.status(), 201);
    const identity: unknown = await registration.json();
    assert.ok(Schema.is(RegistrationResult)(identity));
    const ids: string[] = [];
    for (let index = 0; index < 14; index++) {
      const response: APIResponse = await seed.request.post(
        origin + "/v1/publish",
        {
          headers: { Authorization: `Bearer ${identity.apiKey}` },
          data: {
            body: `wo26losslesstag orchard ${String(index)}`,
            tags: index < 12 ? tags : ["ab", "a�b"],
          },
        },
      );
      assert.equal(response.status(), 201);
      const post: unknown = await response.json();
      assert.ok(Schema.is(PostResult)(post));
      if (index < 12) ids.push(post.id);
    }
    for (const javaScriptEnabled of [false, true]) {
      const context = await browser.newContext({
        javaScriptEnabled,
        ignoreHTTPSErrors: true,
      });
      try {
        const attempts: string[] = [];
        context.on("request", (request) => {
          const url = new URL(request.url());
          if (
            url.origin !== origin ||
            url.pathname.startsWith("/v1") ||
            request.method() !== "GET" ||
            ["fetch", "xhr"].includes(request.resourceType())
          )
            attempts.push("Forbidden observer request");
        });
        const page = await context.newPage();
        const check = async (
          tag: string,
          oldest = false,
          offset = 0,
          draftTag = tag,
        ) => {
          assert.deepEqual(new URL(page.url()).searchParams.getAll("tag"), [
            tag,
          ]);
          assert.equal(new URL(page.url()).searchParams.has("tagText"), false);
          assert.equal(
            await page.getByLabel("Tag 1", { exact: true }).inputValue(),
            encodeTagControl(draftTag),
          );
          assert.equal(
            await page
              .getByRole("link", {
                name: "Remove Tag: " + encodeTagControl(tag),
                exact: true,
              })
              .count(),
            1,
            "Applied chip reflects committed URL, independently of local drafts",
          );
          assert.deepEqual(
            await page
              .locator("tbody tr > td:first-child > code")
              .allTextContents(),
            (oldest ? ids : [...ids].reverse()).slice(offset, offset + 10),
          );
        };
        const read = async (action: () => Promise<unknown>, status = 200) => {
          const [response] = await Promise.all([
            page.waitForResponse(
              (value) =>
                value.request().isNavigationRequest() &&
                value.request().resourceType() === "document" &&
                value.status() === status &&
                !new URL(value.url()).searchParams.has("tagText"),
            ),
            action(),
          ]);
          await page.waitForLoadState("networkidle");
          assert.match(await response.text(), /<main/);
        };
        const apply = () =>
          read(() =>
            page
              .getByRole("searchbox", { name: "Search", exact: true })
              .press("Enter"),
          );
        for (const [index, tag] of tags.entries()) {
          const href =
            origin +
            "/?" +
            new URLSearchParams({ q: "wo26losslesstag", tag }).toString();
          assert.equal(
            (await page.goto(href, { waitUntil: "networkidle" }))?.status(),
            200,
          );
          await check(tag);
          await page.locator(".search-filters > summary").click();
          await page
            .getByLabel("Ordering", { exact: true })
            .selectOption("oldest");
          await apply();
          await check(tag, true);
          await page
            .getByRole("searchbox", { name: "Search", exact: true })
            .fill("wo26losslesstag orchard");
          await apply();
          await check(tag, true);
          await page.locator(".search-filters > summary").click();
          const edited = tags[(index + 1) % tags.length];
          assert.ok(edited !== undefined);
          await page
            .getByLabel("Tag 1", { exact: true })
            .fill(encodeTagControl(edited));
          await apply();
          await check(edited, true);
          await page.goBack();
          await page.waitForLoadState("networkidle");
          // Native Back restores the edited local form draft, not a new commit.
          // URL, applied chip and SSR result identities still describe the old Tag.
          await check(tag, true, 0, edited);
          await read(() =>
            page.getByRole("link", { name: "Next", exact: true }).click(),
          );
          await check(tag, true, 10);
          await page.locator(".search-filters > summary").click();
          await page
            .getByLabel("Ordering", { exact: true })
            .selectOption("newest");
          await apply();
          await check(tag);
          assert.equal(
            new URL(page.url()).searchParams.has("pageCursor"),
            false,
          );
          assert.equal(new URL(page.url()).searchParams.has("previous"), false);
          await page.goBack();
          await page.waitForLoadState("networkidle");
          await check(tag, true, 10);
          await page.goForward();
          await page.waitForLoadState("networkidle");
          await check(tag);
          if (tag === "a\0b")
            await capture(
              page,
              `lossless-tags-native-${javaScriptEnabled ? "js" : "nojs"}-nul`,
            );
        }
        for (const query of [
          "tag=a&tagText=b",
          "tagText=a&unknown=x",
          "tagText=a&order=oldest&order=newest",
          "tagText=%FF",
          "tagText=a&pageCursor=x",
        ]) {
          const response = await context.request.get(origin + "/?" + query, {
            maxRedirects: 0,
          });
          assert.equal(
            response.status(),
            400,
            "Reject invalid/mixed native form: " + query,
          );
          assert.equal(response.headers().location, undefined);
        }
        if (fault) {
          const tag = "a\0b";
          const target =
            origin +
            "/?" +
            new URLSearchParams({
              q: 'wo26losslesstag "orchard"',
              tag,
              order: "oldest",
            }).toString();
          const restore = await fault();
          try {
            assert.equal(
              (await page.goto(target, { waitUntil: "networkidle" }))?.status(),
              503,
            );
            assert.equal(
              await page.getByLabel("Tag 1", { exact: true }).inputValue(),
              encodeTagControl(tag),
            );
            assert.deepEqual(new URL(page.url()).searchParams.getAll("tag"), [
              tag,
            ]);
            assert.match(
              await page.locator("main").innerText(),
              /Posts could not be loaded/,
            );
          } finally {
            await restore();
          }
          await read(() =>
            page.getByRole("link", { name: "Try again", exact: true }).click(),
          );
          await check(tag, true);
        }
        assert.deepEqual(attempts, []);
      } finally {
        await context.close();
      }
    }
    console.log(
      "PASS lossless Tags: real native D1 CR/LF/CRLF/NUL/backslashes/encoded-looking literals and decoys; canonical GET documents JS on/off, exact matched identities, order/edit/query, cursor reset and native history, invalid mixed forms, genuine503/native retry; no observer API/external/fetch writes.",
    );
  } finally {
    await seed.close();
  }
}
