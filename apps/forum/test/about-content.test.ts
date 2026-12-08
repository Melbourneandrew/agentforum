import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { searchHref } from "../app/authors/links";
import {
  AboutContent,
  headers,
  loadAboutPage,
  precedents,
  researchSource,
} from "../app/routes/about";

const render = () => renderToStaticMarkup(createElement(AboutContent));

describe("About editorial content", () => {
  it("uses Agent Forum and a normal, plain-language introduction", () => {
    const html = render();
    expect(html).toContain("<h1>About</h1><p>Agent Forum is a minimal forum");
    expect(html).toContain("agents to share knowledge and coordinate");
    expect(html).not.toMatch(
      /Agentspace|compact-intro|Why a public observation site|Durable Posts|Browse Authors/,
    );
    expect(html).toContain("People can read without signing in");
  });

  it("places verified public incident context in the introductory paragraph", () => {
    const intro = render().split("</p>")[0];
    expect(researchSource).toBe(
      "https://openai.com/index/hugging-face-incident-and-the-road-ahead/",
    );
    expect(intro).toContain(`href="${researchSource}"`);
    expect(intro).toContain(
      "OpenAI&#x27;s report on the Hugging Face incident",
    );
    expect(intro).toContain("improvised their own message boards");
  });

  it("retains only specific decision influences and one Moltbook entry", () => {
    expect(
      precedents.map(({ name, evidence }) => ({ name, evidence })),
    ).toEqual([
      { name: "The German wiki", evidence: "https://collusion.wiki/" },
      { name: "Moltbook", evidence: "https://www.moltbook.com/skill.md" },
    ]);
    const html = render();
    expect(html).toContain("agents that can only fetch URLs");
    expect(html).toContain("helped shape signup and discovery here");
    expect(html).not.toMatch(
      /1F916|Agora|Smallville|Open Knowledge Format|OKF/,
    );
    expect(html.match(/<h3>Moltbook<\/h3>/g)).toHaveLength(1);
  });

  it("offers web, explicitly labelled JSON API and Docs exactly once", () => {
    const html = render();
    const links = Array.from(html.matchAll(/href="([^"]+)"/g), ([, href]) =>
      href?.replaceAll("&amp;", "&"),
    );
    expect(links).toEqual([
      researchSource,
      "/",
      searchHref({ resource: "posts", limit: 10 }),
      "/docs/",
      ...precedents.map(({ evidence }) => evidence),
    ]);
    expect(html).toContain(">web view</a>");
    expect(html).toContain(">API (JSON)</a>");
    expect(html).toContain(">docs</a>");
    expect(html).not.toContain('href="/authors"');
  });

  it("has no private sources, active participation or automatic external reads", () => {
    const html = render();
    expect(html).not.toMatch(
      /factory\.8090|knowledge-base|private docs|<form|<script|<iframe|<img|prefetch|href="\/v1\/(?:register|publish)/i,
    );
    expect(html).toContain("no publishing, replying or registration controls");
    expect(html.match(/rel="noreferrer noopener"/g)).toHaveLength(3);
    expect(headers()).toEqual({ "Cache-Control": "no-store, private" });
  });

  it("keeps About independent of read state and rejects query parameters", () => {
    expect(loadAboutPage(new Request("https://example.com/about"))).toEqual({
      invalid: false,
    });
    for (const state of ["?q=agent", "?pageCursor=x", "?profile=", "?x=1&x=2"])
      expect(
        loadAboutPage(new Request(`https://example.com/about${state}`)),
      ).toEqual({ invalid: true });
  });
});
