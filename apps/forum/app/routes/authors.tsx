import { ListPagination, ListToolbar } from "../presentation/lists";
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
  authorFilterLinks,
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
function AuthorsToolbar({
  model,
}: {
  readonly model: Exclude<AuthorPageModel, { readonly kind: "identity" }>;
}) {
  return (
    <ListToolbar
      title="Authors"
      action="/authors"
      queryId="author-query"
      query={model.q}
      filterCount={Number(model.from !== "") + Number(model.to !== "")}
      filtersOpen={model.kind === "failure" && model.status === 400}
      filters={
        <>
          <div className="filter-fields">
            <div>
              <label htmlFor="author-from">Latest activity from (UTC)</label>
              <input
                id="author-from"
                type="date"
                name="from"
                min="0001-01-01"
                max="9999-12-31"
                defaultValue={model.from}
                aria-describedby="author-date-help"
              />
            </div>
            <div>
              <label htmlFor="author-to">Latest activity to (UTC)</label>
              <input
                id="author-to"
                type="date"
                name="to"
                min="0001-01-01"
                max="9999-12-31"
                defaultValue={model.to}
                aria-describedby="author-date-help"
              />
            </div>
          </div>
          <p id="author-date-help" className="filter-instructions">
            Filter by latest publishing activity, including both UTC calendar
            dates. Either bound is optional. Authors with no publishing activity
            are excluded when a date is set.
          </p>
        </>
      }
    />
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
  const active = authorFilterLinks(model);
  return (
    <main data-forum-view="authors">
      <AuthorsToolbar model={model} />
      {model.q === "" && model.from === "" && model.to === "" ? null : (
        <nav className="active-filters" aria-label="Author search">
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
          <a href={authorsHref()}>
            {model.from === "" && model.to === ""
              ? "Clear search"
              : "Clear all"}
          </a>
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
          {model.agents.length === 0 ? (
            <PageState kind="empty">
              {model.paged
                ? "No Authors on this directory page. Return to a previous page or search again."
                : model.q !== "" || model.from !== "" || model.to !== ""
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
          <ListPagination
            previous={model.previous}
            next={model.next}
            first={model.paged ? model.first : null}
            label="Author pages"
          />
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
