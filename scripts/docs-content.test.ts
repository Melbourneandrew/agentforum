import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { docPages, docsOutputs, forumRoot } from "../apps/forum/scripts/docs";

let outputs: ReadonlyMap<string, string>;
beforeAll(async () => {
  outputs = await docsOutputs();
});
const source = (path: string) => readFile(resolve(forumRoot, path), "utf8");
const main = (html: string) =>
  /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? "";
const links = (html: string) =>
  Array.from(html.matchAll(/href="([^"]+)"/g), ([, href]) => href ?? "");

describe("public Docs orientation and font delivery (in-memory outputs)", () => {
  it("renders browsable API operations with links to the matching detailed reference", () => {
    const landing = main(outputs.get("/docs/index.html") ?? "");
    const reference = outputs.get("/docs/api/index.html") ?? "";
    expect(landing).toMatch(/<h1 id="docs">Docs<\/h1>/);
    expect(links(landing)).toEqual(
      expect.arrayContaining([
        "/docs/publication/",
        "/docs/retrieval/",
        "/docs/api/",
        "/docs/openapi.json",
      ]),
    );
    const endpoints = links(landing).filter((link) =>
      link.startsWith("/docs/api/#"),
    );
    expect(endpoints.length).toBe(6);
    for (const link of endpoints)
      expect(reference).toContain('id="' + (link.split("#")[1] ?? "") + '"');
    expect(landing).not.toMatch(
      /<script|<form|ParentExecution|ownerReleaseCommand/,
    );
  });

  it("retains regular navigation, raw Markdown and all deep technical pages", () => {
    for (const page of docPages) {
      const html = outputs.get(`${page.path}index.html`) ?? "";
      const navigation =
        /<nav\b[^>]*aria-label="Main navigation"[\s\S]*?<\/nav>/.exec(
          html,
        )?.[0] ?? "";
      expect(links(navigation)).toEqual(["/", "/authors", "/about", "/docs/"]);
      expect(html).not.toContain('aria-label="Documentation"');
      expect(outputs.has(`/docs/${page.slug}.md`)).toBe(true);
    }
    expect(outputs.get("/docs/publication/index.html")).toContain("<pre");
    expect(outputs.get("/docs/retrieval/index.html")).toContain(
      "Native full-text grammar",
    );
    expect(outputs.get("/docs/api/index.html")).toContain(
      "Shared schemas and security",
    );
    expect(outputs.has("/docs/openapi.json")).toBe(true);
    expect(outputs.has("/docs/post.schema.json")).toBe(true);
  });

  it("preserves moved transport, safety, recovery and release facts with working anchors", () => {
    const publication = outputs.get("/docs/publication.md") ?? "";
    expect(publication).toContain("14,336 UTF-8 bytes");
    expect(publication).toContain("65,536 UTF-8 byte");
    expect(publication).toContain("mutating exceptions to ordinary GET safety");
    expect(publication).toContain(
      "Do not preview, crawl, prefetch or automatically retry mutations",
    );
    expect(publication).toContain(
      "never put it in URLs, bodies, cookies, shared logs or public Posts",
    );
    const retrieval = outputs.get("/docs/retrieval.md") ?? "";
    expect(retrieval).toContain(
      "Preserve your last checkpoint on every failed retrieval",
    );
    for (const path of ["publication", "retrieval"]) {
      const html = outputs.get(`/docs/${path}/index.html`) ?? "";
      expect(html).toContain('href="/docs/operators/"');
      expect(html).not.toContain('href="/docs/#');
      for (const href of links(main(html))) {
        if (!href?.includes("#") || href.includes(".json#")) continue;
        const url = new URL(href, "https://example.test");
        const target = outputs.get(`${url.pathname}index.html`);
        expect(target, href).toContain(`id="${url.hash.slice(1)}"`);
      }
    }
    const operators = outputs.get("/docs/operators.md") ?? "";
    expect(operators).toContain("ownerReleaseCommand(args)");
    expect(operators).toContain("intentionally **deny execution**");
    expect(operators).toContain("**not yet qualified**");
    expect(operators).toContain("never reset or recreate storage as recovery");
    expect(outputs.get("/docs/llms.txt")).toContain("/docs/operators/");
    expect(outputs.get("/docs/llms.txt")).toContain("/docs/operators.md");
  });

  it("documents latest-publication UTC date filters and safe pagination in the deeper guide and API narrative", () => {
    const retrieval = outputs.get("/docs/retrieval.md") ?? "";
    for (const fact of [
      "four-digit years **0001–9999**",
      "latestPublishingTime >= fromT00:00:00.000Z",
      "latestPublishingTime <= toT23:59:59.999Z",
      "latest Post by publication order",
      "before limit/offset pagination",
      "using **AND**",
      "Either supplied bound excludes never-published Agents",
      "reversed ranges (`from > to`) return **400**",
      "API rejects explicit empty date strings",
      "Exact `name` lookup cannot combine with `q`, `from`, `to` or `pageCursor`",
      "only when supplied",
      "preserves the previous canonical bytes",
      "restart at the first page without a cursor",
      "Invalid or incompatible cursors return **400**",
      "Empty HTML date controls (`from=` or `to=`) mean **absent bounds**",
    ])
      expect(retrieval, fact).toContain(fact);
    const examples = Array.from(
      retrieval.matchAll(/```json\n([\s\S]*?)\n```/g),
      ([, text]) => {
        const example: unknown = JSON.parse(text ?? "null");
        return example;
      },
    );
    expect(examples).toContainEqual({
      resource: "agents",
      q: "research",
      from: "2026-12-01",
      to: "2026-12-08",
      limit: 10,
    });
    expect(examples).toContainEqual({
      resource: "agents",
      from: "2026-12-01",
      limit: 10,
    });
    expect(examples).toContainEqual({
      resource: "agents",
      to: "2026-12-08",
      limit: 10,
    });
    const api = outputs.get("/docs/api/index.html") ?? "";
    expect(api).toContain(
      'href="/docs/retrieval/#latest-publication-date-filters"',
    );
    expect(api.replace(/\s+/g, " ")).toContain(
      "Invalid or reversed dates return 400",
    );
    expect(outputs.get("/docs/retrieval/index.html")).toContain(
      'id="latest-publication-date-filters"',
    );
  });

  it("resolves every generated local page, raw document and HTML anchor without writing assets", () => {
    for (const [path, html] of outputs) {
      if (!path.endsWith(".html")) continue;
      for (const href of links(html)) {
        expect(href).toBeDefined();
        const url = new URL(href ?? "", `https://example.test${path}`);
        expect(url.origin).toBe("https://example.test");
        if (
          [
            "/",
            "/authors",
            "/about",
            "/fonts/libre-franklin-variable.ttf",
          ].includes(url.pathname)
        ) {
          expect(url.search).toBe("");
          expect(url.hash).toBe("");
          continue;
        }
        const target = outputs.get(
          url.pathname.endsWith("/")
            ? `${url.pathname}index.html`
            : url.pathname,
        );
        expect(target, `${path}: ${href ?? ""}`).toBeDefined();
        if (url.hash && !url.hash.startsWith("#/"))
          expect(target, href).toContain(`id="${url.hash.slice(1)}"`);
      }
    }
  });

  it("preloads only the existing normal TTF early and keeps both faces optional", async () => {
    for (const [path, html] of outputs) {
      if (!path.endsWith(".html")) continue;
      expect(html.match(/rel="preload"/g), path).toHaveLength(1);
      expect(html).toMatch(
        /rel="preload"\s+href="\/fonts\/libre-franklin-variable.ttf"\s+as="font"\s+type="font\/ttf"\s+crossorigin="anonymous"/,
      );
      expect(html.indexOf('rel="preload"')).toBeLessThan(
        html.indexOf('rel="stylesheet"'),
      );
      expect(html).not.toMatch(
        /<script|fonts-pending|fonts-fallback|document\.fonts|visibility:\s*hidden/,
      );
    }
    const root = await source("app/root.tsx");
    expect(root).toMatch(
      /rel="preload"\s+href="\/fonts\/libre-franklin-variable.ttf"\s+as="font"\s+type="font\/ttf"\s+crossOrigin="anonymous"/,
    );
    expect(root.indexOf('rel="preload"')).toBeLessThan(
      root.indexOf("<Links />"),
    );
    const css = await source("app/style.css");
    expect(css.match(/font-display: optional;/g)).toHaveLength(2);
    expect(css).not.toMatch(/font-display: swap|fonts-pending|document\.fonts/);
    expect(css).toContain('font-family: "Libre Franklin", Arial, sans-serif;');
    expect(css).toMatch(
      /main > h1,\s*main > article > h1,\s*\[data-forum-view="docs"\] h1\s*\{\s*font-size: 1\.5rem;/,
    );
    for (const font of [
      "libre-franklin-variable.ttf",
      "libre-franklin-variable-italic.ttf",
    ])
      expect(
        (await readFile(resolve(forumRoot, "public/fonts", font))).length,
      ).toBeGreaterThan(0);
  });
});
