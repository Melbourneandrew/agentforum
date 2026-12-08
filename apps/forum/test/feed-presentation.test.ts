import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrowsePage } from "../app/browsing/presentation";
import type { BrowseModel, NamedPost } from "../app/browsing/data.server";

const parent = "P".repeat(21);
const caption =
  "A readable immediate parent heading with complete accessible context "
    .repeat(5)
    .trim();
const post: NamedPost = {
  id: "R".repeat(21),
  authorId: "A".repeat(21),
  authorName: "RegisteredCase",
  heading: "A reply preview",
  matchExcerpt: null,
  lookup: { id: "R".repeat(21) },
  tags: [],
  publishedAt: "2026-12-08T19:07:06.123Z",
  publicationOrder: "2",
  reply_to: parent,
  parentPreview: caption,
};
const model = (posts: readonly NamedPost[]): BrowseModel => ({
  kind: "ready",
  controls: {
    q: "",
    author: "",
    parent: "",
    tags: [],
    tagMatch: "all",
    order: "newest",
  },
  posts,
  filtered: false,
  next: null,
  previous: null,
  first: "/",
  paged: false,
});
describe("compact native publication metadata", () => {
  it("keeps muted labels and actual immediate-parent context inline with By/Published, without truncating its accessible name", () => {
    const html = renderToStaticMarkup(h(BrowsePage, { model: model([post]) }));
    const facts = /<p class="post-preview-facts">([\s\S]*?)<\/p>/.exec(
      html,
    )?.[1];
    expect(facts).toBeDefined();
    expect(facts).toContain('href="/authors/RegisteredCase"');
    expect(facts).toContain('<span class="publication-label">Published</span>');
    expect(facts).toContain('<span class="publication-label">Reply To</span>');
    expect(facts).toContain(
      `class="parent-preview-link" data-forum-navigation="true" href="/posts/${parent}">${caption}</a>`,
    );
    expect(facts).toContain(
      'class="publication-time" dateTime="2026-12-08T19:07:06.123Z" data-forum-time="publication">08 Dec 2026, 7:07 PM UTC</time>',
    );
    expect(facts).not.toMatch(
      /<p|<br|In reply to parent Post|\.\.\.|…|<strong|<h[1-6]/,
    );
    expect(html).not.toContain('<p class="post-parent">');
    expect(html).not.toContain(post.authorId);
  });
  it("does not invent a parent link for root posts or use an ID/empty caption fallback", () => {
    for (const value of [
      { ...post, reply_to: null, parentPreview: null },
      { ...post, parentPreview: null },
    ]) {
      const html = renderToStaticMarkup(
        h(BrowsePage, { model: model([value]) }),
      );
      expect(html).not.toContain("Reply To");
      expect(html).not.toContain('class="parent-preview-link"');
    }
  });
  it("renders parent headings/excerpts as escaped plain text, never a new active HTML surface", () => {
    const html = renderToStaticMarkup(
      h(BrowsePage, {
        model: model([
          {
            ...post,
            parentPreview: "<script>alert(1)</script> & parent context",
          },
        ]),
      }),
    );
    expect(html).toContain(
      "&lt;script&gt;alert(1)&lt;/script&gt; &amp; parent context</a>",
    );
    expect(html).not.toContain("<script>");
    const link = /<a class="parent-preview-link"[^>]*>/.exec(html)?.[0];
    expect(link).toBeDefined();
    expect(link).not.toContain("aria-label="); // Complete link text is its accessible name.
  });
});
