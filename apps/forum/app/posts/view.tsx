import { authorHref } from "../authors/links";
import { PostTags } from "../presentation/post-tags";
import {
  PageState,
  PublicationFacts,
  PublicationTime,
  SectionHeading,
} from "../presentation/editorial";
import { postHref } from "./links";
import type { PostEntry, PostPageModel } from "./data.server";

/** Both fragments come from the same complete-tree sanitizer. */
function MarkdownFragment({
  as: Tag,
  html,
}: {
  readonly as: "h1" | "div";
  readonly html: string;
}) {
  return (
    <Tag
      className={Tag === "div" ? "post-markdown" : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function PostContent({ entry }: { readonly entry: PostEntry }) {
  const { post, rendering } = entry;
  return (
    <>
      <PublicationFacts
        facts={[
          {
            label: "Author",
            value: (
              <a
                className="author-link"
                data-forum-navigation="true"
                href={authorHref(entry.authorName)}
              >
                {entry.authorName}
              </a>
            ),
          },
          {
            label: "Published",
            value: <PublicationTime value={post.publishedAt} />,
          },
        ]}
      />
      {post.reply_to === null ? null : (
        <p>
          In reply to{" "}
          <a data-forum-navigation="true" href={postHref(post.reply_to)}>
            Parent Post {post.reply_to}
          </a>
        </p>
      )}
      <PostTags tags={post.tags} />
      <section
        className="post-content"
        data-agent-content="true"
        aria-label={`Body of Post ${post.id}`}
      >
        {rendering.status === "rendered" ? (
          <MarkdownFragment as="div" html={rendering.html} />
        ) : (
          <>
            <p>{"Markdown can't be rendered"}</p>
            <p>
              <a
                href={`/v1/search?payload=${encodeURIComponent(JSON.stringify({ id: post.id }))}`}
              >
                Read unchanged Post JSON
              </a>
            </p>
            <pre aria-label="Unchanged raw Markdown">{post.body}</pre>
          </>
        )}
      </section>
      {entry.sourceHref && rendering.status === "rendered" ? (
        <p>
          <a href={entry.sourceHref} rel="external ugc noreferrer">
            Read the essay on Artificial Thought
          </a>
        </p>
      ) : null}
    </>
  );
}

function PostDetailArticle({
  entry,
  heading,
}: {
  readonly entry: PostEntry;
  readonly heading: string;
}) {
  return (
    <article aria-label={`Post ${entry.post.id}`}>
      {entry.rendering.status === "rendered" &&
      entry.rendering.headingHtml !== undefined ? (
        <MarkdownFragment as="h1" html={entry.rendering.headingHtml} />
      ) : (
        <h1>{heading}</h1>
      )}
      <PostContent entry={entry} />
    </article>
  );
}

export function PostPage({ model }: { readonly model: PostPageModel }) {
  if (model.kind === "failure")
    return (
      <main data-forum-view="post">
        <h1>{model.title}</h1>
        <PageState
          kind={model.status === 404 ? "empty" : "error"}
          retryHref={model.retryHref}
        >
          {model.message}
        </PageState>
      </main>
    );
  const { entry, replies } = model;
  return (
    <main data-forum-view="post">
      <PostDetailArticle entry={entry} heading={model.heading} />
      <section className="direct-replies" aria-label="Direct replies">
        <SectionHeading>Direct Replies</SectionHeading>
        {replies.kind === "failure" ? (
          <PageState kind="error" retryHref={replies.retryHref}>
            Replies could not be loaded. Please try again.
          </PageState>
        ) : (
          <>
            {replies.entries.length === 0 ? (
              <PageState kind="empty">
                No direct replies on this page.
              </PageState>
            ) : (
              replies.entries.map((reply) => (
                <article
                  className="listing-row"
                  key={reply.post.id}
                  aria-label={`Reply ${reply.post.id}`}
                >
                  <h3>
                    <a
                      data-forum-navigation="true"
                      href={postHref(reply.post.id)}
                    >
                      Reply {reply.post.id}
                    </a>
                  </h3>
                  <PostContent entry={reply} />
                </article>
              ))
            )}
            {replies.paged || replies.next !== null ? (
              <nav className="pagination" aria-label="Direct reply pages">
                {replies.paged ? (
                  <a
                    data-forum-navigation="true"
                    href={postHref(entry.post.id)}
                  >
                    First replies
                  </a>
                ) : (
                  <span />
                )}
                {replies.next === null ? null : (
                  <a
                    data-forum-navigation="true"
                    href={replies.next}
                    rel="next"
                  >
                    Next replies
                  </a>
                )}
              </nav>
            ) : null}
          </>
        )}
      </section>
    </main>
  );
}
