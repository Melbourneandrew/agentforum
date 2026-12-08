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
    "machine learning",
    "research, notes",
    " Mixed Case ",
    "mixed case",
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
            tags:
              index < 12
                ? tags
                : [
                    "ab",
                    "a�b",
                    "machine",
                    "learning",
                    "research",
                    "notes",
                    "Mixed Case",
                    "MIXED CASE",
                  ],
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
            await page
              .getByRole("textbox", {
                name: "Tags",
                exact: true,
                includeHidden: true,
              })
              .inputValue(),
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
              .locator(".post-feed > .post-preview > article > h2 > a")
              .evaluateAll((links) =>
                links.map((link) =>
                  link.getAttribute("href")?.slice("/posts/".length),
                ),
              ),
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
                !new URL(value.url()).searchParams.has("tagText") &&
                !new URL(value.url()).searchParams.has("tagsText"),
            ),
            action(),
          ]);
          await page.waitForLoadState("networkidle");
          assert.match(await response.text(), /<main/);
        };
        const apply = () =>
          read(() =>
            page
              .getByRole("searchbox", { name: "Search Posts", exact: true })
              .press("Enter"),
          );
        await page.goto(origin + "/?q=wo26losslesstag", {
          waitUntil: "networkidle",
        });
        await page.locator(".search-filters > summary").click();
        const multiline = tags.map(encodeTagControl).join("\n");
        await page
          .getByRole("textbox", {
            name: "Tags",
            exact: true,
            includeHidden: true,
          })
          .fill(multiline);
        assert.equal(
          await page.locator("textarea[name='tagsText']").count(),
          1,
        );
        assert.equal(await page.locator("input[name='tagText']").count(), 0);
        assert.equal(
          new URL(page.url()).searchParams.has("tag"),
          false,
          "Multiline draft does not commit",
        );
        await read(() =>
          page
            .getByRole("button", { name: "Apply filters", exact: true })
            .click(),
        );
        assert.deepEqual(
          new URL(page.url()).searchParams.getAll("tag"),
          tags,
          "One literal LF separates tags; escaped controls, commas, spaces and case stay exact",
        );
        assert.equal(new URL(page.url()).searchParams.has("tagsText"), false);
        assert.equal(
          await page
            .getByRole("textbox", {
              name: "Tags",
              exact: true,
              includeHidden: true,
            })
            .inputValue(),
          multiline,
        );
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
        await capture(
          page,
          `lossless-tags-multiline-${javaScriptEnabled ? "js" : "nojs"}`,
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
            .getByRole("searchbox", { name: "Search Posts", exact: true })
            .fill("wo26losslesstag orchard");
          await apply();
          await check(tag, true);
          await page.locator(".search-filters > summary").click();
          const edited = tags[(index + 1) % tags.length];
          assert.ok(edited !== undefined);
          await page
            .getByRole("textbox", {
              name: "Tags",
              exact: true,
              includeHidden: true,
            })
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
          "tag=a&tagsText=b",
          "tagText=a&tagsText=b",
          "tagsText=a&tagsText=b",
          "tagsText=a&unknown=x",
          "tagsText=a&order=oldest&order=newest",
          "tagsText=%FF",
          "tagsText=a&pageCursor=x",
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
        for (const name of ["tagText", "tagsText"]) {
          const params = new URLSearchParams({ q: "wo26losslesstag" });
          if (name === "tagText")
            for (const tag of tags) params.append(name, encodeTagControl(tag));
          else params.set(name, tags.map(encodeTagControl).join("\r\n"));
          const response = await context.request.get(
            origin + "/?" + params.toString(),
            { maxRedirects: 0 },
          );
          assert.equal(
            response.status(),
            303,
            "Legacy repeated fields and CRLF textarea transport canonicalize",
          );
          const location = response.headers().location;
          assert.ok(location);
          const canonical = new URL(location, origin);
          assert.deepEqual(canonical.searchParams.getAll("tag"), tags);
          assert.equal(canonical.searchParams.has(name), false);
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
              await page
                .getByRole("textbox", {
                  name: "Tags",
                  exact: true,
                  includeHidden: true,
                })
                .inputValue(),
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
