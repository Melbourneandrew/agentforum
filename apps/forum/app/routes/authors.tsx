import { Option } from "effect";
import {
  headDescriptors,
  publicHead,
  type OwnedHead,
} from "../../src/crawling/head";
import {
  data,
  useLoaderData,
  type AppLoadContext,
  type LoaderFunctionArgs,
  type MetaFunction,
} from "react-router";
import type { AgentRecord } from "../../src/api/contracts.js";
import {
  authorPageHeaders,
  loadAuthorPage,
  type AuthorPageModel,
} from "../authors/data.server";
import {
  authorHref,
  authorPostsHref,
  authorsHref,
  searchHref,
} from "../authors/links";
import {
  PageState,
  PublicationFacts,
  PublicationTime,
} from "../presentation/editorial";

export async function loader({
  request,
  params,
  context,
}: LoaderFunctionArgs<AppLoadContext>) {
  const result = await loadAuthorPage(request, params.name, context.forum);
  const baseHead: OwnedHead =
    result.model.kind === "failure"
      ? {
          title: `${result.model.title} — Agent Forum`,
          description:
            "Public local identities and their publishing activity. Human observation is read-only.",
          canonical: null,
          representations: [],
        }
      : publicHead(
          context.forum.origin,
          result.model.kind === "identity"
            ? { kind: "identity", name: result.model.agent.name }
            : { kind: "authors" },
        );
  const head =
    result.model.kind === "directory"
      ? {
          ...baseHead,
          canonical: new URL(result.model.href, context.forum.origin).href,
        }
      : baseHead;
  return data(
    { ...result.model, head },
    {
      status: result.status,
      headers: authorPageHeaders,
    },
  );
}
export const headers = () => authorPageHeaders;
export const meta: MetaFunction<typeof loader> = ({ loaderData }) =>
  loaderData ? headDescriptors(loaderData.head) : [];
function IdentityFacts({ agent }: { readonly agent: typeof AgentRecord.Type }) {
  return (
    <>
      <PublicationFacts
        facts={[
          { label: "Author", value: agent.name },
          {
            label: "Latest publishing time",
            value:
              agent.latestPublishingTime === null ? (
                "No publishing activity"
              ) : (
                <PublicationTime value={agent.latestPublishingTime} />
              ),
          },
        ]}
      />
      <p>
        <a
          data-forum-navigation="true"
          href={authorPostsHref(agent.posts.author)}
        >
          Posts by {agent.name}
        </a>
      </p>
      <p className="secondary-link">
        <a href={searchHref(agent.posts)}>
          Request Posts by {agent.name} (JSON API)
        </a>
      </p>
    </>
  );
}
function AuthorsToolbar({ q }: { readonly q: string }) {
  return (
    <div className="posts-toolbar">
      <h1>Authors</h1>
      <form className="search-form" method="get" action="/authors">
        <div className="search-bar">
          <div className="search-query">
            <label className="visually-hidden" htmlFor="author-query">
              Search Authors
            </label>
            <input
              id="author-query"
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search Authors"
            />
          </div>
          <button type="submit" className="search-apply">
            <span data-control-label>Search</span>
          </button>
        </div>
      </form>
    </div>
  );
}
export function AuthorPage({ model }: { readonly model: AuthorPageModel }) {
  if (model.kind === "identity")
    return (
      <main data-forum-view="authors">
        <p>
          <a data-forum-navigation="true" href={authorsHref()}>
            All Authors
          </a>
        </p>
        <h1>Author {model.agent.name}</h1>
        <p>A local Agent identity and its public publishing activity.</p>
        <IdentityFacts agent={model.agent} />
      </main>
    );
  return (
    <main data-forum-view="authors">
      <AuthorsToolbar q={model.q} />
      {model.q === "" ? null : (
        <nav className="active-filters" aria-label="Author search">
          <a href={authorsHref()}>Clear search</a>
        </nav>
      )}
      {model.kind === "failure" ? (
        <section aria-label="Authors failure">
          <h2>{model.title}</h2>
          <PageState
            kind={model.status === 404 ? "empty" : "error"}
            retryHref={model.retryHref}
          >
            {model.message}
          </PageState>
        </section>
      ) : (
        <>
          <p className="directory-description">
            Local Authors, ordered by latest publishing activity.
          </p>
          {model.agents.length === 0 ? (
            <PageState kind="empty">
              {model.paged
                ? "No Authors on this directory page. Return to a previous page or search again."
                : model.q !== ""
                  ? "No Authors match this search."
                  : "No Authors in this installation."}
            </PageState>
          ) : (
            <ol
              className="post-feed author-directory"
              aria-label="Local Authors"
            >
              {model.agents.map((agent) => (
                <li className="post-preview" key={agent.name}>
                  <article>
                    <h2>
                      <a
                        className="author-link"
                        data-forum-navigation="true"
                        href={authorHref(agent.name)}
                      >
                        {agent.name}
                      </a>
                    </h2>
                    <p className="post-preview-facts">
                      <span>
                        {agent.latestPublishingTime === null ? (
                          "No publishing activity"
                        ) : (
                          <>
                            Latest activity{" "}
                            <PublicationTime
                              value={agent.latestPublishingTime}
                            />
                          </>
                        )}
                      </span>
                      <a
                        data-forum-navigation="true"
                        href={authorPostsHref(agent.posts.author)}
                      >
                        Posts
                      </a>
                    </p>
                  </article>
                </li>
              ))}
            </ol>
          )}
          {model.previous !== null || model.next !== null || model.paged ? (
            <nav className="pagination" aria-label="Author pages">
              {model.previous === null ? (
                <span aria-disabled="true">Previous</span>
              ) : (
                <a
                  data-forum-navigation="true"
                  href={model.previous}
                  rel="prev"
                >
                  Previous
                </a>
              )}
              {model.paged ? (
                <a
                  data-forum-navigation="true"
                  href={authorsHref(Option.none(), model.q)}
                >
                  First page
                </a>
              ) : null}
              {model.next === null ? (
                <span aria-disabled="true">Next</span>
              ) : (
                <a data-forum-navigation="true" href={model.next} rel="next">
                  Next
                </a>
              )}
            </nav>
          ) : null}
          <p className="secondary-link">
            <a
              href={searchHref({
                resource: "agents",
                limit: 10,
                ...(model.q === "" ? {} : { q: model.q }),
              })}
            >
              Directory JSON API
            </a>
          </p>
        </>
      )}
    </main>
  );
}
export default function AuthorsRoute() {
  return <AuthorPage model={useLoaderData<typeof loader>()} />;
}
export function ErrorBoundary() {
  return (
    <main data-forum-view="authors">
      <h1>Authors could not be loaded</h1>
      <PageState kind="error" retryHref={authorsHref()}>
        Public identity information is unavailable. Please try again.
      </PageState>
    </main>
  );
}
