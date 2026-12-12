// Representative native journeys on the caller's compiled Worker/private D1.
// API fixtures and complete snapshots belong to a separate, non-observer client.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Schema } from "effect";
import type { Browser, Locator, Page, Request } from "playwright";
import {
  AgentRecord,
  PostResult,
  RegistrationResult,
} from "../src/api/contracts.js";
import { readSmokeSnapshot } from "./smoke-snapshot";
export interface BehaviorFixture {
  readonly post: typeof PostResult.Type;
  readonly author: typeof AgentRecord.Type;
  readonly replies: readonly (typeof PostResult.Type)[];
}
const named = (
  scope: Page | Locator,
  role: Parameters<Page["getByRole"]>[0],
  name: string | RegExp,
) => scope.getByRole(role, { name, exact: true });
async function keyboardOutline(page: Page, link: Locator) {
  await link.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  assert.ok(await link.evaluate((node) => node === document.activeElement));
  assert.ok(
    await link.evaluate((node) => {
      const style = getComputedStyle(node);
      return (
        node.matches(":focus-visible") &&
        !["none", "hidden"].includes(style.outlineStyle) &&
        Number.parseFloat(style.outlineWidth) > 0 &&
        !["transparent", "rgba(0, 0, 0, 0)"].includes(style.outlineColor)
      );
    }),
    "Keyboard navigation exposes a visible focus outline",
  );
}

// Audit what Chromium actually paints, not the palette's token names or values.
const contrast = (a: string, b: string) => {
  const luminance = (rgb: string) => {
    const channels = rgb.match(/\d+/g)?.map(Number);
    assert.ok(channels?.length === 3, `Expected an opaque RGB color: ${rgb}`);
    const [r = 0, g = 0, b = 0] = channels.map((channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const paintedColors = (locator: Locator) =>
  locator.evaluate((node) => {
    const style = getComputedStyle(node);
    let surface = node;
    let background = style.backgroundColor;
    while (background === "rgba(0, 0, 0, 0)" && surface.parentElement) {
      surface = surface.parentElement;
      background = getComputedStyle(surface).backgroundColor;
    }
    return {
      ink: style.color,
      background,
      outline: style.outlineColor,
      border: style.borderLeftColor,
    };
  });
async function assertSystemColors(
  page: Page,
  examples: readonly Locator[],
  focusedLink: Locator,
  searchBar?: Locator,
) {
  const url = page.url();
  const navigations: string[] = [];
  const track = (request: Request) => {
    if (request.isNavigationRequest()) navigations.push(request.url());
  };
  page.on("request", track);
  try {
    for (const colorScheme of ["light", "dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      const paper = await paintedColors(page.locator("html"));
      assert.equal(
        contrast(paper.background, "rgb(255, 255, 255)") >
          contrast(paper.background, "rgb(0, 0, 0)"),
        colorScheme === "dark",
        `${url} uses a ${colorScheme} page surface`,
      );
      await keyboardOutline(page, focusedLink);
      const link = await paintedColors(focusedLink);
      assert.ok(contrast(link.outline, link.background) >= 3);
      for (const example of [focusedLink, ...examples]) {
        assert.ok(await example.isVisible());
        const { ink, background } = await paintedColors(example);
        assert.ok(
          contrast(ink, background) >= 4.5,
          `Text contrast: ${url} ${colorScheme}`,
        );
      }
      if (searchBar) {
        const { border, background } = await paintedColors(searchBar);
        assert.ok(
          contrast(border, background) >= 3,
          `Search boundary: ${colorScheme}`,
        );
      }
    }
    assert.equal(page.url(), url);
    assert.deepEqual(navigations, []);
  } finally {
    page.off("request", track);
  }
}

export async function productionBehaviorSmoke(
  browser: Browser,
  origin: string,
  fault?: () => Promise<() => Promise<void>>,
): Promise<BehaviorFixture> {
  assert.ok(
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname),
    "Only the caller's disposable local Worker is eligible",
  );
  const seed = await browser.newContext({ ignoreHTTPSErrors: true });
  try {
    const register = async (name: string) => {
      const response = await seed.request.post(origin + "/v1/register", {
        data: { name },
      });
      assert.equal(response.status(), 201);
      return Schema.decodeUnknownPromise(RegistrationResult, {
        onExcessProperty: "error",
      })(await response.json());
    };
    const publish = async (
      identity: typeof RegistrationResult.Type,
      body: string,
      tags: readonly string[] = [],
      parent?: string,
    ) => {
      const response = await seed.request.post(origin + "/v1/publish", {
        headers: { Authorization: `Bearer ${identity.apiKey}` },
        data: {
          body,
          tags,
          ...(parent === undefined ? {} : { reply_to: parent }),
        },
      });
      assert.equal(response.status(), 201);
      return Schema.decodeUnknownPromise(PostResult, {
        onExcessProperty: "error",
      })(await response.json());
    };
    const term = `Behavior${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`;
    const heading =
      `${term} actual parent ${"plain accessible parent words ".repeat(12)}`.trim();
    const parentCaption = heading.split(" ").slice(0, 15).join(" ") + "…";
    const tags = [
      "Case, space",
      "line\nbreak",
      "nul\0tag",
      "literal\\n",
      "<script>inert</script>",
      ...Array.from(
        { length: 19 },
        (_, i) => `representative-long-tag-${String(i)}`,
      ),
    ];
    const identities: (typeof RegistrationResult.Type)[] = [];
    for (let i = 0; i < 12; i++)
      identities.push(
        await register(`${term}Agent${String(i).padStart(2, "0")}`),
      );
    const [owner, firstReplier, secondReplier, nestedReplier] = identities;
    assert.ok(owner && firstReplier && secondReplier && nestedReplier);
    const post = await publish(
      owner,
      `# ${heading}\n\nReadable *italic* production font probe.\n\n` +
        "<script>globalThis.behaviorAgentExecuted=true</script>\n" +
        '<img src="https://invalid.example/agent-image" onerror="globalThis.behaviorAgentExecuted=true">\n' +
        '<form action="/v1/register" data-forum-search="true"><input name="name" value="AgentOwned"></form>\n' +
        '<span data-forum-time="publication" data-forum-navigation="true" data-control-label="true">Agent-owned marker stays inert</span>\n' +
        "[Unsafe link](javascript:globalThis.behaviorAgentExecuted=true)",
      tags,
    );
    for (const identity of identities.slice(1))
      await publish(
        identity,
        `${term} related publication by ${identity.name}`,
      );
    const replies = [
      await publish(
        firstReplier,
        `# ${term} immediate reply\n\n## Discussion\n\n${"A longer paragraph. ".repeat(90)}`,
        ["reply-tag"],
        post.id,
      ),
      await publish(secondReplier, `${term} second direct reply`, [], post.id),
    ];
    const firstReply = replies[0];
    assert.ok(firstReply);
    const nested = await publish(
      nestedReplier,
      `${term} nested reply`,
      [],
      firstReply.id,
    );
    const snapshot = () => readSmokeSnapshot(seed.request, origin);
    const before = await snapshot();
    const related = before.agents.agents.filter((agent) =>
      agent.name.startsWith(term),
    );
    assert.equal(related.length, 12);
    const relatedNames = related.map((agent) => agent.name);
    const author = related.find(
      (agent) => agent.posts.author === post.authorId,
    );
    assert.ok(author?.latestPublishingTime === post.publishedAt);
    const lateMatch = related[11];
    assert.ok(lateMatch);
    const days = related
      .flatMap((agent) =>
        agent.latestPublishingTime === null
          ? []
          : [agent.latestPublishingTime.slice(0, 10)],
      )
      .sort();
    const from = days[0];
    const to = days.at(-1);
    assert.ok(from && to);
    const evidence = process.env.BROWSE_EVIDENCE;
    if (evidence) await mkdir(evidence, { recursive: true });

    for (const [mode, javaScriptEnabled, width] of [
      ["desktop-js", true, 1280],
      ["mobile-nojs", false, 320],
    ] as const) {
      const observer = await browser.newContext({
        ignoreHTTPSErrors: true,
        javaScriptEnabled,
        timezoneId: "UTC",
        viewport: { width, height: 900 },
      });
      try {
        const requests: Request[] = [];
        const errors: string[] = [];
        observer.on("request", (request) => requests.push(request));
        const audit = async () => {
          for (const request of requests.splice(0)) {
            const url = new URL(request.url());
            const headers = await request.allHeaders();
            assert.ok(
              url.origin === new URL(origin).origin &&
                !url.pathname.startsWith("/v1") &&
                request.method() === "GET" &&
                !["fetch", "xhr", "websocket", "eventsource"].includes(
                  request.resourceType(),
                ) &&
                !url.username &&
                !url.password &&
                headers.authorization === undefined &&
                headers.cookie === undefined,
              "Only credential-free native same-origin GETs",
            );
          }
          assert.deepEqual(errors, []);
        };
        const page = await observer.newPage();
        page.on("pageerror", (error) => errors.push(error.name));
        // Every action must finish as a real complete Worker document, not a
        // client fetch/swap with a cosmetically updated URL or synthetic status.
        const read = async (action: () => Promise<unknown>, status = 200) => {
          const pending = page.waitForResponse(
            (response) =>
              response.request().isNavigationRequest() &&
              response.request().resourceType() === "document" &&
              response.frame() === page.mainFrame() &&
              ((response.status() >= 200 && response.status() < 300) ||
                response.status() >= 400),
          );
          const [response] = await Promise.all([pending, action()]);
          await page.waitForLoadState("networkidle");
          assert.equal(response.status(), status);
          assert.equal(response.url(), page.url());
          assert.match(response.headers()["content-type"] ?? "", /text\/html/i);
          assert.match(
            await response.text(),
            /<!doctype html>[\s\S]*<main\b[\s\S]*<\/html>/i,
          );
          assert.ok(await page.locator("main").isVisible());
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            "Native reading remains within the viewport",
          );
          await audit();
        };
        const capture = async (name: string) => {
          if (evidence)
            await page.screenshot({
              path: join(evidence, `behavior-${mode}-${name}.png`),
              fullPage: true,
            });
        };
        const nav = (name: string) =>
          named(named(page, "navigation", "Main navigation"), "link", name);
        const article = (id: string) => named(page, "article", `Post ${id}`);
        const parent = (id: string, parentId: string) =>
          article(id).locator(`a[href="/posts/${parentId}"]`, {
            hasText: parentId.slice(0, 8) + "…",
          });
        const names = () =>
          named(page, "list", "Local Authors")
            .locator("h2 a")
            .allTextContents();
        const assertNames = async (expected: readonly string[]) => {
          assert.deepEqual(await names(), expected);
        };
        const filters = page.locator("details.search-filters");
        const apply = async (q: string, start = "", end = "") => {
          await named(page, "searchbox", "Search Authors").fill(q);
          if ((await filters.getAttribute("open")) === null)
            await filters.locator("summary").click();
          await page
            .getByLabel("Latest activity from (UTC)", { exact: true })
            .fill(start);
          await page
            .getByLabel("Latest activity to (UTC)", { exact: true })
            .fill(end);
          await read(() => named(page, "button", "Apply Filters").click());
          assert.equal(
            new URL(page.url()).searchParams.has("pageCursor"),
            false,
          );
          assert.equal(new URL(page.url()).searchParams.has("previous"), false);
        };
        await read(() => page.goto(`${origin}/?author=${post.authorId}`));
        const preview = named(page, "list", "Posts").locator(":scope > li");
        assert.equal(await preview.count(), 1);
        assert.equal(await preview.locator("h2 a").innerText(), parentCaption);
        assert.equal(
          await named(preview, "link", author.name).getAttribute("href"),
          `/authors/${author.name}`,
        );
        const chips = named(preview, "list", "Tags").getByRole("listitem");
        const shown = await chips.count();
        assert.ok(shown >= 1 && shown < tags.length);
        if (!javaScriptEnabled)
          assert.equal(shown, 1, "No-JS preview exposes one chip");
        const count = named(
          preview,
          "link",
          `View all ${String(tags.length)} tags on this post`,
        );
        assert.equal(
          await count.innerText(),
          `+${String(tags.length - shown)}`,
        );
        // A positive first-party draft case pairs the forged-Agent negative
        // security probe. IME Escape is not ordinary Escape; neither commits a read.
        const draftUrl = page.url();
        if ((await filters.getAttribute("open")) === null)
          await filters.locator("summary").click();
        const tagDraft = page.getByRole("textbox", {
          name: "Tags",
          exact: true,
        });
        if (!javaScriptEnabled)
          await assertSystemColors(
            page,
            [page.getByRole("searchbox"), tagDraft, chips.first()],
            preview.locator("h2 a"),
            page.locator(".search-bar"),
          );
        await tagDraft.fill("line\\nbreak");
        await tagDraft.press("End");
        await tagDraft.pressSequentially(",");
        await tagDraft.press("Enter");
        await tagDraft.pressSequentially("literal\\\\n");
        const draftValue = "line\\nbreak,\nliteral\\\\n";
        assert.equal(await tagDraft.inputValue(), draftValue);
        await tagDraft.dispatchEvent("compositionstart", { data: "日" });
        await tagDraft.dispatchEvent("keydown", {
          key: "Escape",
          isComposing: true,
        });
        assert.equal(await filters.getAttribute("open"), "");
        await tagDraft.dispatchEvent("compositionend", { data: "日本" });
        if (javaScriptEnabled) {
          await tagDraft.press("Escape");
          assert.equal(await filters.getAttribute("open"), null);
          assert.ok(
            await filters
              .locator("summary")
              .evaluate((node) => node === document.activeElement),
          );
          await page.keyboard.press("Enter");
          assert.equal(await tagDraft.inputValue(), draftValue);
        }
        assert.equal(
          page.url(),
          draftUrl,
          "Draft/IME/Enter/Escape never navigate",
        );
        await audit();
        await read(() => named(page, "button", "Apply Filters").click());
        assert.deepEqual(
          new URL(page.url()).searchParams.getAll("tag"),
          [tags[1], tags[3]],
          "Native tag controls preserve real newline and literal backslash tags",
        );
        assert.equal(new URL(page.url()).searchParams.has("tagsText"), false);
        assert.equal(new URL(page.url()).searchParams.has("tagText"), false);
        assert.equal(await preview.count(), 1);
        await keyboardOutline(page, preview.locator("h2 a"));
        await capture("feed");
        await read(() => count.click());
        const root = article(post.id);
        assert.equal(
          await root.locator(":scope > h1").innerText(),
          parentCaption,
        );
        assert.equal(await named(root, "heading", heading).count(), 1);
        assert.equal(await root.locator("em").innerText(), "italic");

        const body = named(root, "region", `Body of Post ${post.id}`);
        const unsafe = body.locator(
          "script,img,form,input,[data-forum-time],[data-forum-navigation],[data-control-label],[onerror],a[href^='javascript:']",
        );
        assert.equal(await unsafe.count(), 0, "Agent hooks stay inert");
        const allTags = named(root, "list", "Tags");
        assert.deepEqual(await allTags.locator("li").allTextContents(), [
          "Case, space",
          "line\\nbreak",
          "nul\\0tag",
          "literal\\\\n",
          "<script>inert</script>",
          ...tags.slice(5),
        ]);
        assert.equal(
          await page.evaluate(() =>
            Object.hasOwn(globalThis, "behaviorAgentExecuted"),
          ),
          false,
        );
        if (javaScriptEnabled) {
          const more = root.getByRole("button", {
            name: /^Show \d+ more tags$/,
          });
          await more.waitFor({ state: "visible" });

          assert.ok(
            await allTags
              .getByRole("listitem")
              .evaluateAll(
                (nodes) =>
                  new Set(nodes.map((node) => node.getBoundingClientRect().top))
                    .size === 1,
              ),
            "Collapsed tags occupy one row",
          );
          await more.click();
          assert.equal(
            await allTags.getByRole("listitem").count(),
            tags.length,
          );
          await named(root, "button", "Show fewer tags").click();
          await more.waitFor({ state: "visible" });
        } else {
          assert.equal(
            await allTags.getByRole("listitem").count(),
            tags.length,
            "No-JS detail exposes every tag",
          );
          assert.equal(await root.getByRole("button").count(), 0);
        }
        const direct = named(page, "region", "Direct replies");
        assert.equal(await direct.getByRole("article").count(), replies.length);
        await capture("detail-tags");
        const reply = named(direct, "article", `Reply ${firstReply.id}`);
        assert.equal(await reply.locator("h3").count(), 2);
        assert.equal(await reply.locator("h1,h2").count(), 0);
        assert.equal(
          await named(reply, "link", post.id.slice(0, 8) + "…").count(),
          1,
        );
        if (javaScriptEnabled) {
          const content = reply.locator(".post-content");
          const height = () => content.evaluate((node) => node.clientHeight);
          const before = await height();
          await named(reply, "button", "Show more").click();
          assert.ok((await height()) > before);
          await named(reply, "button", "Show less").click();
          assert.equal(await height(), before);
        }
        const openReply = (id: string) =>
          read(() => direct.locator(`a[href="/posts/${id}"]`).click());
        await openReply(firstReply.id);
        assert.equal(await article(firstReply.id).locator("h2").count(), 1);
        await openReply(nested.id);
        assert.equal(await parent(nested.id, post.id).count(), 0);
        await read(() => parent(nested.id, firstReply.id).click());
        await read(() => parent(firstReply.id, post.id).click());
        await read(() => named(root, "link", author.name).click());
        await named(page, "heading", `Author ${author.name}`).waitFor({
          state: "visible",
        });
        await read(() =>
          named(page, "link", `Posts by ${author.name}`).click(),
        );
        await read(() => page.goto(`${origin}/?author=${firstReplier.id}`));
        const replyPreview = page.locator(".post-preview").filter({
          has: page.locator(`h2 a[href="/posts/${firstReply.id}"]`),
        });
        const caption = named(replyPreview, "link", parentCaption);
        assert.equal(await caption.getAttribute("href"), `/posts/${post.id}`);
        assert.equal(
          await caption.locator("em,strong,code,img,script").count(),
          0,
        );
        assert.ok((await replyPreview.innerText()).includes("Reply To"));
        await read(() => caption.click());
        await read(() => nav("Authors").click());
        await apply(term.toLowerCase(), from, to);
        await assertNames(relatedNames.slice(0, 10));
        const firstUrl = page.url();
        const pages = named(page, "navigation", "Author pages");
        await read(() => named(pages, "link", "Next").click());
        await assertNames(relatedNames.slice(10));
        assert.equal(
          await named(pages, "link", "First page").count(),
          0,
          "First never duplicates Previous on page two",
        );
        assert.equal(await named(pages, "link", "Next").count(), 0);
        await capture("authors-page-two");
        await read(() => named(pages, "link", "Previous").click());
        assert.equal(page.url(), firstUrl);
        await read(() => named(pages, "link", "Next").click());
        await apply(lateMatch.name.toLowerCase(), from, to);
        // This identity was outside the first ten matching rows.
        await assertNames([lateMatch.name]);
        await apply("%");
        assert.equal(
          await named(page, "list", "Local Authors").count(),
          0,
          "Percent is literal, not a wildcard",
        );
        await read(() => page.goto(origin + "/authors?q=bad&q=duplicate"), 400);
        assert.equal(await filters.getAttribute("open"), "");
        assert.doesNotMatch(
          await page.locator("main").innerText(),
          /D1_ERROR|no such table|stack trace/i,
        );
        await apply(term.toLowerCase(), from, to);
        if (fault) {
          const stableUrl = page.url();
          const restore = await fault();
          try {
            await read(() => page.reload(), 503);
            assert.equal(page.url(), stableUrl);
            assert.doesNotMatch(
              await page.locator("main").innerText(),
              /D1_ERROR|no such table|stack trace/i,
            );
            await capture("authors-real-503");
          } finally {
            await restore();
          }
          await read(() => named(page, "link", "Try again").click());
          assert.equal(page.url(), stableUrl);
          await assertNames(relatedNames.slice(0, 10));
          assert.deepEqual(
            await snapshot(),
            before,
            "Restored fault/retry leaves all Posts and Agents unchanged",
          );
        }
        await read(() => named(page, "link", "Clear all").click());
        assert.equal(new URL(page.url()).search, "");
        await read(() => nav("About").click());
        await named(page, "heading", "About").waitFor({ state: "visible" });
        await read(() => nav("Docs").click());
        assert.equal(new URL(page.url()).pathname, "/docs/");
        if (!javaScriptEnabled) {
          await page.emulateMedia({ colorScheme: "dark" });
          await read(() => page.goto(origin + "/docs/publication/"));
          const paper = (await paintedColors(page.locator("html"))).background;
          assert.ok(
            contrast(paper, "rgb(255, 255, 255)") >= 4.5,
            "Docs opens with a dark preference",
          );
          await assertSystemColors(
            page,
            [page.locator("main pre code").first()],
            nav("Posts"),
          );
          await read(() => page.goto(origin + "/docs/problems/not-found.html"));
          await assertSystemColors(
            page,
            [page.locator("main p")],
            page.locator("main a"),
          );
          await read(() => page.goto(origin + "/docs/"));
        }
        await read(() => nav("Posts").click());
        assert.equal(new URL(page.url()).pathname, "/");
        await capture("returned-posts");
        await audit();
        assert.deepEqual(
          await observer.cookies(),
          [],
          "Observer stores no cookies",
        );
        assert.deepEqual(
          await page.evaluate(() => ({
            local: Object.keys(localStorage),
            session: Object.keys(sessionStorage),
          })),
          { local: [], session: [] },
          "Observer stores no local/session data",
        );
      } finally {
        await observer.close();
      }
    }
    assert.deepEqual(
      await snapshot(),
      before,
      "Native journeys preserve complete Posts and Agents",
    );
    return { post, author, replies };
  } finally {
    await seed.close();
  }
}
