// Actual served HTML; injected shadow DOM is a synthetic in-app-browser UI probe,
// not the proprietary Ask ChatGPT integration or Agent-authored content.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { readClient } from "../app/browsing/client-manifest";

const exception = "style-src-elem 'self' 'unsafe-inline'";
const probe = (page: Page) =>
  page.evaluate(() => {
    const host = document.createElement("aside");
    host.id = "shadow-stylesheet-probe";
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent =
      ":host { display: block; } p { font-size: 24px; color: rgb(10, 20, 30); background: rgb(240, 245, 250); padding: 16px; }";
    const text = document.createElement("p");
    text.textContent = "Synthetic in-app browser shadow stylesheet probe";
    root.append(style, text);
    document.body.append(host);
    const attribute = document.createElement("p");
    attribute.setAttribute("style", "font-size: 99px !important");
    attribute.textContent = "Inline style attribute must stay blocked";
    root.append(attribute);
    const script = document.createElement("script");
    script.textContent =
      'document.documentElement.dataset.styleProbeScriptExecuted="true"';
    document.body.append(script);
    return {
      attachedSheet: style.sheet !== null,
      fontSize: getComputedStyle(text).fontSize,
      color: getComputedStyle(text).color,
      background: getComputedStyle(text).backgroundColor,
      attributeFontSize: getComputedStyle(attribute).fontSize,
      scriptExecuted:
        document.documentElement.dataset.styleProbeScriptExecuted === "true",
    };
  });

export async function productionStyleCspSmoke(
  browser: Browser,
  origin: string,
) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const negative = await browser.newContext({ ignoreHTTPSErrors: true });
  const evidence = process.env.STYLE_CSP_EVIDENCE;
  const observations = [];
  try {
    const page = await context.newPage();
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        document.documentElement.dataset.styleProbeViolations =
          (document.documentElement.dataset.styleProbeViolations ?? "") +
          " " +
          event.effectiveDirective;
      });
    });
    for (const [path, status] of [
      ["/", 200],
      ["/authors", 200],
      ["/about", 200],
      ["/docs/", 200],
      ["/docs/api/", 200],
      ["/docs/publication/", 200],
      ["/docs/retrieval/", 200],
      ["/?order=invalid", 400],
    ] as const) {
      const response = await page.goto(origin + path, {
        waitUntil: "networkidle",
      });
      assert.ok(response);
      assert.equal(response.status(), status);
      const headers = response.headers();
      const policy = headers["content-security-policy"] ?? "";
      const directives = policy.split("; ");
      assert.deepEqual(
        directives.filter((item) => item.includes("unsafe-inline")),
        [exception],
      );
      assert.ok(directives.includes("style-src 'self'"));
      assert.ok(!directives.some((item) => item.startsWith("style-src-attr")));
      for (const directive of [
        "default-src 'none'",
        "img-src 'self'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "font-src 'self'",
      ])
        assert.ok(directives.includes(directive));
      assert.ok(
        directives.includes(
          path.startsWith("/docs/") || status !== 200
            ? "script-src 'none'"
            : `script-src '${readClient.integrity}'`,
        ),
      );
      const head = await context.request.head(origin + path);
      assert.equal(head.status(), status);
      assert.equal(head.headers()["content-security-policy"], policy);
      const observed = await probe(page);
      assert.equal(observed.attachedSheet, true);
      assert.equal(observed.fontSize, "24px");
      assert.equal(observed.color, "rgb(10, 20, 30)");
      assert.equal(observed.background, "rgb(240, 245, 250)");
      assert.equal(observed.attributeFontSize, "24px");
      assert.equal(observed.scriptExecuted, false);
      await page.waitForFunction(
        () =>
          document.documentElement.dataset.styleProbeViolations?.includes(
            "style-src-attr",
          ) &&
          document.documentElement.dataset.styleProbeViolations.includes(
            "script-src-elem",
          ),
      );
      const externalFailed = page.waitForEvent("requestfailed", {
        predicate: (request) =>
          request.url() === "https://stylesheet-probe.invalid/blocked.css",
      });
      await page.evaluate(() => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "https://stylesheet-probe.invalid/blocked.css";
        document.head.append(link);
      });
      assert.equal((await externalFailed).failure()?.errorText, "csp");
      if (evidence) {
        await mkdir(evidence, { recursive: true });
        await page
          .locator("#shadow-stylesheet-probe")
          .screenshot({
            path: join(evidence, `shadow-${String(observations.length)}.png`),
          });
      }
      observations.push({ path, status, policy, ...observed });
    }
    // Counterfactual control: only remove the new directive from the actual
    // document response. This is not a claimed provider/baseline deployment.
    await negative.route(origin + "/", async (route) => {
      const response = await route.fetch();
      const headers = response.headers();
      headers["content-security-policy"] = (
        headers["content-security-policy"] ?? ""
      ).replace("; " + exception, "");
      await route.fulfill({ response, headers });
    });
    const blocked = await negative.newPage();
    await blocked.goto(origin, { waitUntil: "networkidle" });
    const control = await probe(blocked);
    assert.equal(control.attachedSheet, false);
    assert.notEqual(control.fontSize, "24px");
    assert.equal(control.scriptExecuted, false);
    for (const path of ["/agents.txt", "/fonts/OFL.txt", "/v1/search"]) {
      const response = await context.request.get(origin + path);
      assert.ok(
        !(response.headers()["content-security-policy"] ?? "").includes(
          "unsafe-inline",
        ),
      );
    }
    if (evidence)
      await writeFile(
        join(evidence, "served-html-style-csp.json"),
        JSON.stringify(
          { observations, counterfactualControl: control },
          null,
          2,
        ) + "\n",
      );
    console.log(
      "PASS served HTML style CSP: " +
        JSON.stringify({ observations, counterfactualControl: control }),
    );
  } finally {
    await context.close();
    await negative.close();
  }
}
