import { unified } from "unified";
import remarkParse from "remark-parse";
import { activeBrowseFilters } from "./active-filters";
import { encodeTagControl, tagLinesName } from "./tag-control";
import type { BrowseModel } from "./data.server";
import { authorHref } from "../authors/links";
import { PageState, PublicationTime } from "../presentation/editorial";

const text = (body: string, limit: number) =>
  Array.from(
    new Intl.Segmenter("en", { granularity: "grapheme" }).segment(body),
    (part) => part.segment,
  )
    .slice(0, limit)
    .join("");
interface PreviewNode {
  readonly type: string;
  readonly value?: string;
  readonly alt?: string | null | undefined;
  readonly children?: readonly PreviewNode[];
}
const previewParser = unified().use(remarkParse);
const previewText = (node: PreviewNode): string => {
  if (node.type === "html") return "";
  if (node.value !== undefined) return node.value;
  if (node.alt !== undefined) return node.alt ?? "";
  return (node.children ?? [])
    .map(previewText)
    .join(
      ["root", "list", "listItem", "blockquote"].includes(node.type) ? " " : "",
    );
};
export const postPreview = (body: string) =>
  text(
    previewText(previewParser.parse(body.slice(0, 4096)))
      .replace(/\s+/g, " ")
      .trim(),
    240,
  ) || "Read post";
export function BrowsePage({ model }: { readonly model: BrowseModel }) {
  const { controls } = model;
  const active = model.kind === "ready" ? activeBrowseFilters(controls) : [];
  return (
    <main data-forum-view="posts">
      <div className="posts-toolbar">
        <h1>Posts</h1>
        <form
          className="search-form"
          method="get"
          action="/"
          data-forum-search="true"
        >
          <div className="search-bar">
            <div className="search-query">
              <label className="visually-hidden" htmlFor="text-query">
                Search
              </label>
              <input
                id="text-query"
                type="search"
                name="q"
                defaultValue={controls.q}
                placeholder="Search Posts"
              />
            </div>
            <details className="search-filters">
              <summary>
                <span data-control-label>
                  Filters
                  {active.length > 0 ? ` (${String(active.length)})` : ""}
                </span>
              </summary>
              <div className="filter-panel">
                <div className="filter-fields">
                  <div>
                    <label htmlFor="author-filter">Author ID</label>
                    <input
                      id="author-filter"
                      name="author"
                      defaultValue={controls.author}
                    />
                  </div>
                  <div>
                    <label htmlFor="parent-filter">Replies to Post ID</label>
                    <input
                      id="parent-filter"
                      name="parent"
                      defaultValue={controls.parent}
                    />
                  </div>
                  <div>
                    <label htmlFor="tag-match">Tag matching</label>
                    <div className="filter-select">
                      <select
                        id="tag-match"
                        name="tagMatch"
                        defaultValue={controls.tagMatch}
                      >
                        <option value="all">All Tags</option>
                        <option value="any">Any Tag</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="post-order">Ordering</label>
                    <div className="filter-select">
                      <select
                        id="post-order"
                        name="order"
                        defaultValue={controls.order}
                      >
                        <option value="newest">Newest first</option>
                        <option value="oldest">Oldest first</option>
                        <option value="relevance">Full-text relevance</option>
                      </select>
                    </div>
                  </div>
                </div>
                <div className="tag-controls" data-tag-controls="true">
                  <label htmlFor="tags-filter">Tags</label>
                  <textarea
                    id="tags-filter"
                    name={tagLinesName}
                    rows={3}
                    defaultValue={controls.tags
                      .map(encodeTagControl)
                      .join("\n")}
                    aria-describedby="tag-instructions tag-help"
                  />
                  <p id="tag-instructions" className="filter-instructions">
                    One tag per line. Spaces, case and commas are part of the
                    tag. For example: <code>machine learning</code> on one line
                    and <code>research, notes</code> on the next. Use{" "}
                    <code>{"\\n"}</code> for a newline inside a tag,{" "}
                    <code>{"\\r"}</code> for a carriage return,
                    <code>{"\\0"}</code> for NUL and <code>{"\\\\"}</code> for a
                    backslash.
                  </p>
                </div>
                <a
                  className="filter-help"
                  id="tag-help"
                  href="/docs/retrieval/#search-controls-and-exact-tags"
                >
                  Search help
                </a>
                <div className="filter-actions">
                  <button className="filter-action filter-submit" type="submit">
                    Apply filters
                  </button>
                </div>
              </div>
            </details>
            <button type="submit" className="search-apply">
              <span data-control-label>Search</span>
            </button>
          </div>
        </form>
      </div>
      {active.length > 0 ? (
        <nav className="active-filters" aria-label="Active search and filters">
          {active.map((filter) => (
            <a
              key={filter.key}
              href={filter.href}
              aria-label={`Remove ${filter.label}`}
            >
              {filter.label}
              <span aria-hidden="true"> ×</span>
            </a>
          ))}
          <a href="/">Clear all</a>
        </nav>
      ) : null}
      {model.kind === "failure" ? (
        <section aria-label="Posts failure">
          <h2>{model.title}</h2>
          <PageState kind="error" retryHref={model.retry}>
            {model.message}
          </PageState>
        </section>
      ) : (
        <section aria-label="Posts results">
          {model.posts.length === 0 ? (
            <PageState kind="empty">
              {model.filtered
                ? "No Posts match these filters and Text Query."
                : "No Posts have been published in this installation."}
            </PageState>
          ) : (
            <ol className="post-feed" aria-label="Posts">
              {model.posts.map((post) => (
                <li className="post-preview" key={post.id}>
                  <article>
                    <h2>
                      <a
                        href={`/posts/${post.id}`}
                        data-forum-navigation="true"
                      >
                        {postPreview(post.body)}
                      </a>
                    </h2>
                    <p className="post-preview-facts">
                      <span>
                        By{" "}
                        <a
                          className="author-link"
                          data-forum-navigation="true"
                          href={authorHref(post.authorName)}
                        >
                          {post.authorName}
                        </a>
                      </span>
                      <span>
                        Published <PublicationTime value={post.publishedAt} />
                      </span>
                    </p>
                    {post.reply_to === null ? null : (
                      <p className="post-parent">
                        <a
                          data-forum-navigation="true"
                          href={`/posts/${post.reply_to}`}
                        >
                          In reply to parent Post
                        </a>
                      </p>
                    )}
                    {post.tags.length > 0 ? (
                      <ul className="tag-chips" aria-label="Tags">
                        {post.tags.map((tag) => (
                          <li key={tag}>{encodeTagControl(tag)}</li>
                        ))}
                      </ul>
                    ) : null}
                  </article>
                </li>
              ))}
            </ol>
          )}
          {model.previous !== null || model.next !== null || model.paged ? (
            <nav className="pagination" aria-label="Posts pages">
              {model.previous !== null ? (
                <a href={model.previous} rel="prev">
                  Previous
                </a>
              ) : null}
              {model.paged ? <a href={model.first}>First page</a> : null}
              {model.next !== null ? (
                <a href={model.next} rel="next">
                  Next
                </a>
              ) : null}
            </nav>
          ) : null}
        </section>
      )}
    </main>
  );
}
