// Browser-only font delivery faults on actual local Worker documents. No product
// hooks, script/font hiding, request payload logging or provider interactions.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, Page, CDPSession } from "playwright";
import { readClient } from "../app/browsing/client-manifest";

// Agent Markdown may contain additional H1s; heading probes below exclude its
// renderer-owned data-agent-content wrapper rather than changing those fixtures.
const fontPaths = [
  "/fonts/libre-franklin-variable.ttf",
  "/fonts/libre-franklin-variable-italic.ttf",
];

export async function assertOptionalFontDelivery(page: Page) {
  const preloads = await page
    .locator('head link[rel="preload"][as="font"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        href: node.getAttribute("href"),
        type: node.getAttribute("type"),
        crossorigin: node.getAttribute("crossorigin"),
        early: (() => {
          const stylesheet = document.querySelector(
            'head link[rel="stylesheet"]',
          );
          return (
            stylesheet !== null &&
            Boolean(
              node.compareDocumentPosition(stylesheet) &
              Node.DOCUMENT_POSITION_FOLLOWING,
            )
          );
        })(),
      })),
    );
  assert.ok(
    preloads.some((link) => link.href === fontPaths[0]),
    "Normal reading font is preloaded early",
  );
  assert.equal(
    new Set(preloads.map((link) => link.href)).size,
    preloads.length,
  );
  assert.ok(
    preloads.every(
      (link) => link.href !== null && fontPaths.includes(link.href),
    ),
    "Only actual local shared font preloads",
  );
  for (const preload of preloads) {
    assert.equal(preload.type, "font/ttf");
    assert.ok(
      preload.crossorigin === "" || preload.crossorigin === "anonymous",
    );
    assert.ok(preload.early, "Font preload precedes render stylesheet");
  }
  const faces = await page.evaluate(() =>
    Array.from(document.styleSheets)
      .flatMap((sheet) =>
        Array.from(sheet.cssRules)
          .filter((rule) => rule instanceof CSSFontFaceRule)
          .map((rule) => ({
            family: rule.style.getPropertyValue("font-family"),
            style: rule.style.getPropertyValue("font-style"),
            display: rule.style.getPropertyValue("font-display"),
            src: rule.style.getPropertyValue("src"),
          })),
      )
      .filter((face) => face.family.includes("Libre Franklin")),
  );
  assert.equal(faces.length, 2, "Exactly normal/italic shared font faces");
  assert.deepEqual(faces.map((face) => face.style).sort(), [
    "italic",
    "normal",
  ]);
  for (const face of faces) {
    assert.equal(face.display, "optional", "No late font swap is permitted");
    assert.ok(fontPaths.some((path) => face.src.includes(path)));
  }
  assert.equal(
    await page.locator("script:not([src])").count(),
    0,
    "No inline font-loader script",
  );
}

const geometry = (page: Page) =>
  page.evaluate(() => {
    const selectors = [
      ".site-header",
      "main",
      "main h1:not([data-agent-content] *)",
      ".posts-toolbar",
      "main .post-preview",
      "main > p",
      "main em",
      ".site-footer",
    ];
    return {
      width: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      content: document.querySelector("main")?.textContent,
      boxes: selectors.flatMap((selector) =>
        Array.from(document.querySelectorAll(selector))
          .slice(0, 3)
          .map((node, index) => {
            const rect = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            return {
              selector,
              index,
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
              visibility: style.visibility,
              display: style.display,
              opacity: style.opacity,
              contentVisibility: style.contentVisibility,
            };
          }),
      ),
    };
  });

const renderedFonts = async (cdp: CDPSession, selector: string) => {
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeId } = await cdp.send("DOM.querySelector", {
    nodeId: root.nodeId,
    selector,
  });
  assert.ok(nodeId > 0, "A real rendered text node exists");
  const { fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId });
  const rendered = fonts.filter((font) => font.glyphCount > 0);
  assert.ok(
    rendered.length > 0,
    "Content has painted glyphs, not hidden font-loading text",
  );
  return rendered.map((font) => ({
    family: font.familyName,
    custom: font.isCustomFont,
    glyphs: font.glyphCount,
  }));
};

export async function productionFontStabilitySmoke(
  browser: Browser,
  origin: string,
  postPath: string,
) {
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(origin).hostname),
  );
  const evidence =
    process.env.FONT_STABILITY_EVIDENCE ??
    (process.env.BROWSE_EVIDENCE
      ? join(process.env.BROWSE_EVIDENCE, "font-stability")
      : undefined);
  if (evidence) await mkdir(evidence, { recursive: true });
  const metrics = [];
  const policies = new Map<string, string>();
  // Eight explicit risk cases, not a surface × viewport × JS × delivery product.
  // Paired cold/delayed reads cover normal desktop JS, real italic mobile no-JS,
  // and script-free Docs mobile no-JS. Authors covers mobile JS delayed delivery;
  // the publication guide covers desktop static Docs. Every context is cold-cache.
  // We deliberately sacrifice every-surface/every-mode and 375px exhaustiveness,
  // not assertions or skipped tests; 320px is the narrow-screen overflow boundary.
  for (const { surface, width, javaScriptEnabled, delayed } of [
    {
      surface: { name: "posts", path: "/" },
      width: 1280,
      javaScriptEnabled: true,
      delayed: false,
    },
    {
      surface: { name: "posts", path: "/" },
      width: 1280,
      javaScriptEnabled: true,
      delayed: true,
    },
    {
      surface: { name: "post-italic", path: postPath },
      width: 320,
      javaScriptEnabled: false,
      delayed: false,
    },
    {
      surface: { name: "post-italic", path: postPath },
      width: 320,
      javaScriptEnabled: false,
      delayed: true,
    },
    {
      surface: { name: "docs", path: "/docs/" },
      width: 320,
      javaScriptEnabled: false,
      delayed: false,
    },
    {
      surface: { name: "docs", path: "/docs/" },
      width: 320,
      javaScriptEnabled: false,
      delayed: true,
    },
    {
      surface: { name: "authors", path: "/authors" },
      width: 320,
      javaScriptEnabled: true,
      delayed: true,
    },
    {
      surface: { name: "guide", path: "/docs/publication/" },
      width: 1280,
      javaScriptEnabled: true,
      delayed: false,
    },
  ]) {
    // Each context has an independent empty cache; no warmed-font substitution.
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      timezoneId: "UTC",
      javaScriptEnabled,
      viewport: { width, height: 900 },
    });
    const gate = Promise.withResolvers<undefined>();
    const held = new Set<string>();
    const completed = new Set<string>();
    const forbidden: string[] = [];
    const errors: string[] = [];
    const mode = `${surface.name}-${String(width)}-${javaScriptEnabled ? "js" : "nojs"}-${delayed ? "delayed" : "cold"}`;
    try {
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
          forbidden.push("Forbidden font-probe observer request");
      });
      context.on("requestfinished", (request) => {
        const path = new URL(request.url()).pathname;
        if (fontPaths.includes(path)) completed.add(path);
      });
      await context.route("**/*", async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (delayed && fontPaths.includes(path)) {
          held.add(path);
          await gate.promise;
        }
        await route.continue();
      });
      const page = await context.newPage();
      page.on("pageerror", () => errors.push("Font probe page error"));
      const response = await page.goto(origin + surface.path, {
        waitUntil: "domcontentloaded",
      });
      assert.ok(response);
      assert.equal(response.status(), 200);
      assert.ok(response.request().isNavigationRequest());
      assert.equal(response.request().resourceType(), "document");
      assert.match(
        await response.text(),
        /<!doctype html>[\s\S]*<main\b[\s\S]*<\/html>/i,
      );
      const policy = response.headers()["content-security-policy"];
      assert.ok(policy, "Worker supplies its existing CSP");
      assert.ok(policy.includes("font-src 'self'"));
      const previousPolicy = policies.get(surface.name);
      if (previousPolicy !== undefined)
        assert.equal(
          policy,
          previousPolicy,
          "Cold/delayed font delivery does not change CSP",
        );
      else policies.set(surface.name, policy);
      if (surface.path.startsWith("/docs/")) {
        assert.ok(policy.includes("script-src 'none'"));
        assert.equal(await page.locator("script").count(), 0);
      } else {
        assert.ok(policy.includes(`script-src '${readClient.integrity}'`));
        assert.equal(await page.locator("script").count(), 1);
        assert.equal(
          await page.locator("script").getAttribute("src"),
          readClient.path,
        );
        assert.equal(
          await page.locator("script").getAttribute("integrity"),
          readClient.integrity,
        );
      }
      await assertOptionalFontDelivery(page);
      // Deliberately exceed the browser's brief optional-font block period while
      // all requested font responses are still held. This is fault timing, not a
      // relaxed readiness timeout or an application font-loader workaround.
      await page.waitForTimeout(350);
      await page
        .locator("main h1:not([data-agent-content] *)")
        .waitFor({ state: "visible" });
      assert.ok((await page.locator("main").innerText()).trim().length > 0);
      if (delayed) {
        assert.ok(held.has(fontPaths[0] ?? ""));
        if (surface.name === "post-italic")
          assert.deepEqual([...held].sort(), [...fontPaths].sort());
        assert.deepEqual(
          [...completed],
          [],
          "Readable content precedes every font response",
        );
      }
      const cdp = await context.newCDPSession(page);
      try {
        await cdp.send("DOM.enable");
        await cdp.send("CSS.enable");
        const beforeFonts = await renderedFonts(
          cdp,
          "main h1:not([data-agent-content] *)",
        );
        if (delayed)
          assert.ok(
            beforeFonts.every((font) => !font.custom),
            "Delayed page really paints fallback text",
          );
        const beforeItalic =
          surface.name === "post-italic"
            ? await renderedFonts(cdp, "main em")
            : null;
        if (delayed && beforeItalic !== null)
          assert.ok(
            beforeItalic.every((font) => !font.custom),
            "Italic content also paints before font delivery",
          );
        const before = await geometry(page);
        assert.ok(before.scrollWidth <= width);
        for (const box of before.boxes) {
          assert.notEqual(box.display, "none");
          assert.equal(box.visibility, "visible");
          assert.equal(box.opacity, "1");
          assert.equal(
            box.contentVisibility,
            "visible",
            "No content hiding during font loading",
          );
          assert.ok(box.width > 0 && box.height > 0);
        }
        // CDP captures the actual pending-font paint without Playwright's normal
        // screenshot wait on document.fonts.ready (which the fault holds open).
        const capture = async (phase: string) => {
          if (!evidence) return;
          const { data } = await cdp.send("Page.captureScreenshot", {
            format: "png",
          });
          await writeFile(
            join(evidence, `${mode}-${phase}.png`),
            Buffer.from(data, "base64"),
          );
        };
        await capture("before-release");
        const layout = await page.evaluateHandle(() => {
          const shifts: number[] = [];
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries())
              if ("value" in entry && typeof entry.value === "number")
                shifts.push(entry.value);
          });
          observer.observe({ type: "layout-shift" });
          return { shifts, observer };
        });
        try {
          gate.resolve(undefined);
          await page.waitForLoadState("networkidle");
          await page.evaluate(() => document.fonts.ready);
          await page.waitForTimeout(350);
          // Do not wait on page script callbacks in JS-disabled contexts.
          // Browser-owned timing plus the geometry read below forces paint/layout.
          await page.waitForTimeout(50);
          assert.ok(
            completed.has(fontPaths[0] ?? ""),
            "Actual normal font delivery completes",
          );
          if (surface.name === "post-italic")
            assert.deepEqual(
              [...completed].sort(),
              [...fontPaths].sort(),
              "Actual normal and italic deliveries complete",
            );
          if (delayed)
            assert.deepEqual(
              [...completed].sort(),
              [...held].sort(),
              "Every held font response is released and completes",
            );
          const after = await geometry(page);
          assert.equal(after.boxes.length, before.boxes.length);
          assert.equal(
            after.content,
            before.content,
            "Actual reading content survives font delivery unchanged",
          );
          assert.ok(
            after.scrollWidth <= width,
            "No reading overflow after delivery",
          );
          // These are temporal font-metric checks, not absolute layout
          // snapshots: a font response must not move or resize painted text.
          for (const [index, box] of before.boxes.entries()) {
            const finalBox = after.boxes[index];
            assert.ok(finalBox);
            assert.equal(finalBox.selector, box.selector);
            for (const key of ["x", "y", "width", "height"] as const)
              assert.ok(
                Math.abs(finalBox[key] - box[key]) <= 0.5,
                `${mode}: stable ${box.selector} ${key} after font response`,
              );
            assert.equal(finalBox.display, box.display);
            assert.equal(finalBox.visibility, box.visibility);
            assert.equal(finalBox.opacity, box.opacity);
            assert.equal(finalBox.contentVisibility, box.contentVisibility);
          }
          const afterFonts = await renderedFonts(
            cdp,
            "main h1:not([data-agent-content] *)",
          );
          assert.deepEqual(
            afterFonts,
            beforeFonts,
            "No late rendered-font swap after optional delivery",
          );
          const afterItalic =
            beforeItalic === null ? null : await renderedFonts(cdp, "main em");
          assert.deepEqual(
            afterItalic,
            beforeItalic,
            "No late italic-font swap",
          );
          const shifts = await layout.evaluate((state) => {
            state.observer.disconnect();
            return state.shifts;
          });
          assert.ok(
            shifts.every((shift) => shift === 0),
            "No font-release layout shifts",
          );
          await capture("after-release");
          metrics.push({
            surface: surface.name,
            width,
            javaScriptEnabled,
            delayed,
            before,
            after,
            beforeFonts,
            afterFonts,
            beforeItalic,
            afterItalic,
            shifts,
            heldFontCount: held.size,
            completedFontCount: completed.size,
          });
        } finally {
          await layout.dispose();
        }
      } finally {
        await cdp.detach();
      }
      assert.deepEqual(forbidden, []);
      assert.deepEqual(errors, []);
    } finally {
      gate.resolve(undefined);
      await context.close();
    }
  }
  // Two distinct accessibility risks supplement, not multiply, the paint cases:
  // a real aborted local-font request and applied 200% text zoom on mobile
  // runtime/static page families. Never compare font-dependent hidden-tag text.
  for (const { path, javaScriptEnabled } of [
    { path: "/", javaScriptEnabled: true },
    { path: "/docs/", javaScriptEnabled: false },
  ]) {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      javaScriptEnabled,
      viewport: { width: 320, height: 900 },
    });
    const forbidden: string[] = [];
    let aborted = 0;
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
          forbidden.push("Forbidden accessibility observer request");
          await route.abort();
        } else if (
          request.resourceType() === "font" &&
          fontPaths.includes(url.pathname)
        ) {
          aborted++;
          await route.abort("failed");
        } else await route.continue();
      });
      const page = await context.newPage();
      const response = await page.goto(origin + path, {
        waitUntil: "networkidle",
      });
      assert.ok(response);
      assert.equal(response.status(), 200);
      assert.equal(response.request().resourceType(), "document");
      await page.evaluate(() => document.fonts.ready);
      assert.ok(aborted > 0, "The real local font request actually fails");
      const cdp = await context.newCDPSession(page);
      try {
        await cdp.send("DOM.enable");
        await cdp.send("CSS.enable");
        const fonts = await renderedFonts(
          cdp,
          "main h1:not([data-agent-content] *)",
        );
        assert.ok(
          fonts.length > 0 && fonts.every((font) => !font.custom),
          "Failed-font heading really paints readable platform fallback",
        );
      } finally {
        await cdp.detach();
      }
      const before = await geometry(page);
      assert.ok(before.scrollWidth <= 320);
      assert.ok(
        await page.locator("main h1:not([data-agent-content] *)").isVisible(),
      );
      const initialSize = await page.evaluate(() =>
        Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      );
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = `${String(size * 2)}px`;
      }, initialSize);
      assert.ok(
        await page.evaluate(
          (size) =>
            Number.parseFloat(
              getComputedStyle(document.documentElement).fontSize,
            ) >=
            size * 2,
          initialSize,
        ),
        "Actual 200% text zoom is applied",
      );
      const after = await geometry(page);
      assert.equal(
        after.content,
        before.content,
        "Reading content is retained, independently of font-fitting visibility",
      );
      assert.ok(
        after.scrollWidth <= 320,
        "Text zoom has no document-wide horizontal loss",
      );
      assert.ok(
        await page.locator("main h1:not([data-agent-content] *)").isVisible(),
      );
      await page.keyboard.press("Tab");
      const skip = page.getByRole("link", {
        name: "Skip to content",
        exact: true,
      });
      assert.ok(await skip.evaluate((node) => node === document.activeElement));
      assert.ok(
        await skip.evaluate(
          (node) =>
            getComputedStyle(node).outlineStyle !== "none" &&
            Number.parseFloat(getComputedStyle(node).outlineWidth) > 0,
        ),
      );
      await page.keyboard.press("Enter");
      assert.equal(
        await page.locator(":focus").getAttribute("id"),
        "forum-content",
      );
      if (evidence)
        await page.screenshot({
          path: join(
            evidence,
            `accessibility-${javaScriptEnabled ? "runtime" : "static"}-failed-font-zoom.png`,
          ),
          fullPage: true,
        });
      assert.deepEqual(forbidden, []);
    } finally {
      await context.close();
    }
  }
  if (evidence)
    await writeFile(
      join(evidence, "metrics.json"),
      JSON.stringify(
        {
          provider: "not-run",
          probe: "actual-worker-cold-and-delayed-optional-font-delivery",
          metrics,
        },
        null,
        2,
      ) + "\n",
    );
  console.log(
    "PASS cold/delayed font delivery: actual Worker early preload and normal/italic optional CSS, visible fallback before release, unchanged rendered fonts/metrics/content/visibility, no overflow and zero release shifts; 8 representative Posts/Authors/italic Post/Docs/guide paint cases + 2 real font-failure/200%-zoom accessibility cases at 1280/320, JS/noJS, unchanged CSP/SRI, no inline loader or observer API/write/provider requests.",
  );
}
