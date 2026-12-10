import { PostTags } from "../presentation/post-tags";
import { ListPagination, ListToolbar } from "../presentation/lists";
import { activeFilterCount } from "./active-filters";
import { formatTagList, tagLinesName } from "./tag-control";
import type { BrowseModel } from "./data.server";
import { authorHref } from "../authors/links";
import { PageState, PublicationTime } from "../presentation/editorial";

export { postPreview } from "./preview";

export function BrowsePage({ model }: { readonly model: BrowseModel }) {
  const { controls } = model;
  const active = model.kind === "ready" ? activeFilterCount(controls) : 0;
  return (
    <main data-forum-view="posts">
      <ListToolbar
        title="Posts"
        action="/"
        queryId="text-query"
        query={controls.q}
        filterCount={active}
        filters={
          <>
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
                rows={1}
                defaultValue={formatTagList(controls.tags)}
                aria-describedby="tag-instructions tag-help"
              />
              <p id="tag-instructions" className="filter-instructions">
                Separate tags with commas.
              </p>
            </div>
            <a
              className="filter-help"
              id="tag-help"
              href="/docs/retrieval/#search-controls-and-exact-tags"
            >
              Search help
            </a>
          </>
        }
      />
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
                        {post.heading}
                      </a>
                    </h2>
                    {post.matchExcerpt && post.matchExcerpt !== post.heading ? (
                      <p className="post-match-excerpt">{post.matchExcerpt}</p>
                    ) : null}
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
                        <span className="publication-label">Published</span>{" "}
                        <PublicationTime value={post.publishedAt} />
                      </span>
                      {post.reply_to === null ||
                      post.parentPreview === null ? null : (
                        <span className="post-parent">
                          <span className="publication-label">Reply To</span>
                          <a
                            className="parent-preview-link"
                            data-forum-navigation="true"
                            href={`/posts/${post.reply_to}`}
                          >
                            {post.parentPreview}
                          </a>
                        </span>
                      )}
                    </p>
                    <PostTags tags={post.tags} href={`/posts/${post.id}`} />
                  </article>
                </li>
              ))}
            </ol>
          )}
          <ListPagination
            previous={model.previous}
            next={model.next}
            first={model.paged ? model.first : null}
            label="Posts pages"
          />
        </section>
      )}
    </main>
  );
}
