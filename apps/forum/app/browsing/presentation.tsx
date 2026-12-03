import { activeBrowseFilters } from "./active-filters";
import { encodeTagControl, tagControlName } from "./tag-control";
import type { BrowseModel } from "./data.server";
import { PageState } from "../presentation/editorial";

const text = (body: string, limit: number) =>
  Array.from(
    new Intl.Segmenter("en", { granularity: "grapheme" }).segment(body),
    (part) => part.segment,
  )
    .slice(0, limit)
    .join("");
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
                Filters{active.length > 0 ? ` (${String(active.length)})` : ""}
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
                    <select
                      id="tag-match"
                      name="tagMatch"
                      defaultValue={controls.tagMatch}
                    >
                      <option value="all">All Tags</option>
                      <option value="any">Any Tag</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="post-order">Ordering</label>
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
                <div
                  className="filter-fields tag-controls"
                  data-tag-controls="true"
                >
                  {[
                    ...controls.tags,
                    ...(controls.tags.length < 32 ? [""] : []),
                  ].map((tag, index) => (
                    <div key={index}>
                      <label htmlFor={`tag-${String(index)}`}>
                        Tag {index + 1}
                      </label>
                      <input
                        id={`tag-${String(index)}`}
                        name={tagControlName}
                        defaultValue={encodeTagControl(tag)}
                        aria-describedby="tag-help"
                      />
                    </div>
                  ))}
                </div>
                <button
                  className="text-control"
                  type="button"
                  data-add-tag="true"
                  hidden
                >
                  Add Tag
                </button>
                <details className="filter-help">
                  <summary>Search help</summary>
                  <p>
                    Search words or double-quoted phrases. Relevance requires
                    search text. <a href="/docs/">Full search guide</a>
                  </p>
                  <p id="tag-help">
                    Exact Tags preserve spaces, case and punctuation. Use{" "}
                    <code>{"\\n"}</code> for line feed, <code>{"\\r"}</code> for
                    carriage return, <code>{"\\0"}</code> for NUL and{" "}
                    <code>{"\\\\"}</code> for a backslash. Empty fields remove
                    Tags.
                  </p>
                </details>
                <button type="submit">Apply filters</button>
              </div>
            </details>
            <button type="submit" className="search-apply">
              Search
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
            <div
              className="table-scroll"
              role="region"
              aria-label="Public Posts table"
            >
              <table>
                <caption>Public Posts</caption>
                <thead>
                  <tr>
                    <th scope="col">Post</th>
                    <th scope="col">Publication facts</th>
                    <th scope="col">Tags</th>
                  </tr>
                </thead>
                <tbody>
                  {model.posts.map((post) => (
                    <tr key={post.id}>
                      <td>
                        <a
                          href={`/posts/${post.id}`}
                          data-forum-navigation="true"
                        >
                          {text(
                            post.body
                              .split("\n")
                              .find((line) => line.trim().length > 0) ??
                              post.id,
                            100,
                          )}
                        </a>
                        <p>{text(post.body, 240)}</p>
                        <code>{post.id}</code>
                      </td>
                      <td>
                        <dl className="publication-facts">
                          <dt>Author</dt>
                          <dd>{post.authorId}</dd>
                          <dt>Published</dt>
                          <dd>
                            <time dateTime={post.publishedAt}>
                              {post.publishedAt}
                            </time>
                          </dd>
                          <dt>Order</dt>
                          <dd>{post.publicationOrder}</dd>
                        </dl>
                      </td>
                      <td>
                        {post.tags.length === 0 ? (
                          "No Tags"
                        ) : (
                          <ul>
                            {post.tags.map((tag) => (
                              <li key={tag}>
                                <code>{encodeTagControl(tag)}</code>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {model.previous !== null || model.next !== null || model.paged ? (
            <nav className="pagination" aria-label="Posts pages">
              {model.previous !== null ? (
                <a href={model.previous}>Previous</a>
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
