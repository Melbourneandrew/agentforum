// Real compiled Worker UI: no fixture HTML, provider calls or business writes.
import assert from "node:assert/strict";
import type { Browser, Page } from "playwright";

const metric = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const label = element.querySelector("[data-control-label]") ?? element;
    const probe = document.createElement("span");
    probe.style.cssText =
      "display:inline-block;width:0;height:0;border:0;margin:0;padding:0;vertical-align:baseline";
    label.append(probe);
    const baseline = probe.getBoundingClientRect().y;
    probe.remove();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Missing text measurement context");
    context.font = style.font;
    const ink = context.measureText(label.textContent.trim());
    return {
      height: rect.height,
      baseline,
      inkCenter:
        baseline +
        (ink.actualBoundingBoxDescent - ink.actualBoundingBoxAscent) / 2,
      font: style.font,
      padding: style.padding,
    };
  });

export async function productionSearchControlsSmoke(
  browser: Browser,
  origin: string,
) {
  for (const javaScriptEnabled of [false, true])
    for (const width of [1280, 375, 320]) {
      const context = await browser.newContext({
        javaScriptEnabled,
        ignoreHTTPSErrors: true,
        viewport: { width, height: 900 },
      });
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
            forbidden.push("Non-native observer request");
        });
        const response = await page.goto(origin, { waitUntil: "networkidle" });
        assert.equal(response?.status(), 200);
        await page.evaluate(() => document.fonts.ready);
        const disclosure = page.locator(".search-filters > summary");
        for (const open of [false, true]) {
          if (open) {
            await disclosure.focus();
            await page.keyboard.press("Enter");
          }
          const filters = await metric(page, ".search-filters > summary");
          const search = await metric(page, ".search-apply");
          for (const key of ["height", "baseline", "inkCenter"] as const)
            assert.ok(
              Math.abs(filters[key] - search[key]) <= 0.25,
              `Toolbar ${key} alignment`,
            );
          assert.equal(filters.font, search.font);
          assert.equal(filters.padding, search.padding);
          assert.equal(
            await page
              .locator(".search-filters")
              .evaluate((node) => node.hasAttribute("open")),
            open,
          );
        }
        assert.equal(await page.locator(".filter-panel details").count(), 0);
        const fields = page.locator(
          ".filter-fields input,.filter-fields select",
        );
        const boxes = await fields.evaluateAll((nodes) =>
          nodes.map((node) => ({
            height: node.getBoundingClientRect().height,
            font: getComputedStyle(node).font,
            border: getComputedStyle(node).border,
            padding: getComputedStyle(node).paddingBlock,
          })),
        );
        assert.equal(boxes.length, 4);
        const first = boxes[0];
        assert.ok(first);
        assert.ok(first.height >= 44);
        for (const box of boxes)
          assert.deepEqual(
            box,
            first,
            "Native single-line inputs and selects are coordinated",
          );
        await page.getByLabel("Author ID", { exact: true }).focus();
        assert.equal(
          await page
            .locator(":focus")
            .evaluate((node) => getComputedStyle(node).outlineStyle),
          "solid",
        );
        await page.getByLabel("Tag matching", { exact: true }).focus();
        await page.keyboard.press("End");
        assert.equal(
          await page.getByLabel("Tag matching", { exact: true }).inputValue(),
          "any",
        );
        await page.keyboard.press("Home");
        const tags = page.getByRole("textbox", {
          name: "Tags",
          exact: true,
          includeHidden: true,
        });
        assert.equal(
          await page.locator("textarea#tags-filter[name='tagsText']").count(),
          1,
        );
        assert.equal(
          await page.locator("input[name='tagText'],[data-add-tag]").count(),
          0,
        );
        assert.equal(
          await tags.getAttribute("aria-describedby"),
          "tag-instructions tag-help",
        );
        const instructions = await page
          .locator("#tag-instructions")
          .innerText();
        for (const text of [
          "One tag per line",
          "Spaces, case and commas",
          "machine learning",
          "research, notes",
          "\\n",
          "\\r",
          "\\0",
          "\\\\",
        ])
          assert.ok(
            instructions.includes(text),
            "Visible exact-tag instruction: " + text,
          );
        await tags.fill("machine learning");
        await tags.press("End");
        await tags.press("Enter");
        await tags.pressSequentially("research, notes");
        assert.equal(
          await tags.inputValue(),
          "machine learning\nresearch, notes",
        );
        assert.equal(
          new URL(page.url()).search,
          "",
          "Textarea Enter inserts a line without submitting",
        );
        await tags.dispatchEvent("compositionstart", { data: "日" });
        await tags.dispatchEvent("keydown", {
          key: "Escape",
          isComposing: true,
        });
        assert.equal(
          await page
            .locator(".search-filters")
            .evaluate((node) => node.hasAttribute("open")),
          true,
        );
        await tags.dispatchEvent("compositionend", { data: "日本" });
        assert.equal(
          new URL(page.url()).search,
          "",
          "IME completion remains a local draft",
        );
        if (javaScriptEnabled) {
          await tags.press("Escape");
          assert.equal(
            await disclosure.evaluate(
              (node) => node === document.activeElement,
            ),
            true,
          );
          await page.keyboard.press("Enter");
          assert.equal(
            await tags.inputValue(),
            "machine learning\nresearch, notes",
            "Escape preserves multiline draft",
          );
        }
        const help = page.getByRole("link", {
          name: "Search help",
          exact: true,
        });
        assert.equal(
          await help.getAttribute("href"),
          "/docs/retrieval/#search-controls-and-exact-tags",
        );
        await help.click();
        await page.waitForLoadState("networkidle");
        assert.equal(
          new URL(page.url()).hash,
          "#search-controls-and-exact-tags",
        );
        const section = page.locator("#search-controls-and-exact-tags");
        assert.equal(await section.count(), 1);
        assert.equal(
          await section.innerText(),
          "Search controls and exact Tags",
        );
        const guide = await page.locator("main").innerText();
        for (const text of [
          "double-quoted phrases",
          "requires search text",
          "preserve spaces, case and punctuation",
          "\\n",
          "\\r",
          "\\0",
          "\\\\",
          "One tag per line",
        ])
          assert.ok(
            guide.includes(text),
            "Equivalent local help guidance: " + text,
          );
        await page.goto(origin, { waitUntil: "networkidle" });
        await disclosure.click();
        await page
          .getByRole("searchbox", { name: "Search Posts", exact: true })
          .fill("polishproof");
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
        assert.equal(new URL(page.url()).search, "", "Drafts remain local");
        const [result] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().isNavigationRequest() &&
              r.request().resourceType() === "document" &&
              r.status() === 200 &&
              !new URL(r.url()).searchParams.has("tagText") &&
              !new URL(r.url()).searchParams.has("tagsText"),
          ),
          page
            .getByRole("button", { name: "Apply filters", exact: true })
            .click(),
        ]);
        assert.match(await result.text(), /<main/);
        assert.deepEqual(new URL(page.url()).searchParams.getAll("tag"), [
          " Exact /Tag ",
        ]);
        assert.equal(new URL(page.url()).searchParams.get("order"), "oldest");
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
        );
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
          "200% text zoom reflows controls without document overflow",
        );
        await disclosure.click();
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
          true,
          "Open panel also reflows at200% text zoom",
        );
        assert.deepEqual(forbidden, []);
      } finally {
        await context.close();
      }
    }
  console.log(
    "PASS coordinated search controls: measured equal heights/baselines/ink centers, single-line inputs/native selects, multiline Tags/instructions/keyboard/IME/focus, exact help anchor/guidance, JS/noJS mobile, native GET and local drafts; no observer API writes.",
  );
}
