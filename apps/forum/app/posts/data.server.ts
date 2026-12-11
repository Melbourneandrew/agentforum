import { Data, Effect, Option, Schema } from "effect";
import { AgentName, Nano21, type PostResult } from "../../src/api/contracts.js";
import { decodeSearch } from "../../src/api/query.js";
import type { PageContext } from "../../src/runtime/context.js";
import {
  markdownRendererLayer,
  renderMarkdown,
  type MarkdownContext,
  type RenderedMarkdown,
} from "../../src/rendering/markdown.js";

import { postHeading } from "../../src/presentation/post-heading";
import { crosspostSource, type CrosspostSourceLink } from "./crosspost-source";
import { postHref } from "./links";

export const replyPageSize = 10;
export const postPageHeaders = { "Cache-Control": "no-store, private" };

export interface PostEntry {
  readonly post: typeof PostResult.Type;
  readonly authorName: string;
  readonly sourceLink: CrosspostSourceLink | null;
  readonly rendering:
    | ({ readonly status: "rendered" } & RenderedMarkdown)
    | { readonly status: "fallback" };
}
export interface PageFailure {
  readonly kind: "failure";
  readonly status: number;
  readonly title: string;
  readonly message: string;
  readonly retryHref: string;
}
export type Replies =
  | {
      readonly kind: "ready";
      readonly entries: readonly PostEntry[];
      readonly next: string | null;
      readonly paged: boolean;
    }
  | PageFailure;
export type PostPageModel =
  | PageFailure
  | {
      readonly kind: "post";
      readonly heading: string;
      readonly entry: PostEntry;
      readonly replies: Replies;
    };
export interface PostPageResponse {
  readonly status: number;
  readonly model: PostPageModel;
}
class InvalidPostPage extends Data.TaggedError("InvalidPostPage") {}
class UnexpectedPostResult extends Data.TaggedError("UnexpectedPostResult") {}
const failure = (status: number, retryHref: string): PageFailure => ({
  kind: "failure",
  status,
  retryHref,
  title:
    status === 404
      ? "Post not found"
      : status === 400
        ? "Invalid Post page"
        : "Post could not be loaded",
  message:
    status === 404
      ? "This Post does not exist in this installation."
      : status === 400
        ? "The Post address or reply cursor is invalid."
        : "The requested content is unavailable. Please try again.",
});
// Only safe classifications cross into HTML, never dependency/schema error text.
const statusOf = (error: { readonly _tag: string }) => {
  switch (error._tag) {
    case "NotFound":
      return 404;
    case "InvalidPostPage":
    case "InvalidSearch":
    case "BadRequest":
      return 400;
    case "NotImplemented":
      return 501;
    case "MissingAuthorName":
    case "Unavailable":
    case "FingerprintFailure":
      return 503;
    default:
      return 500;
  }
};
class MissingAuthorName extends Data.TaggedError("MissingAuthorName") {}
const renderEntries = (
  posts: readonly (typeof PostResult.Type)[],
  context: PageContext,
  renderingContext: MarkdownContext,
) =>
  Effect.gen(function* () {
    const names = yield* context.authorNames([
      ...new Set(posts.map((post) => post.authorId)),
    ]);
    return yield* Effect.forEach(
      posts,
      (post) =>
        Effect.gen(function* () {
          const authorName = names.get(post.authorId);
          if (!Schema.is(AgentName)(authorName))
            return yield* new MissingAuthorName();
          const source = crosspostSource(post.body, post.tags);
          const rendering = yield* renderMarkdown(
            source?.prose ?? post.body,
            renderingContext,
          );
          return {
            post,
            authorName,
            rendering,
            sourceLink: source?.link ?? null,
          } satisfies PostEntry;
        }),
      { concurrency: 1 },
    );
  });

/** Public read bridge only: no bindings, writes, loopback HTTP or alternate query model. */
export const loadPostPage = (
  request: Request,
  postId: unknown,
  context: PageContext,
): Promise<PostPageResponse> => {
  const retry = Schema.is(Nano21)(postId) ? postHref(postId) : "/";
  const program = Effect.gen(function* () {
    const url = new URL(request.url);
    if (
      [...url.searchParams.keys()].some((key) => key !== "replyCursor") ||
      url.searchParams.getAll("replyCursor").length > 1
    )
      return yield* new InvalidPostPage();
    // Validate all state before reading. Shared decoder binds cursors to this parent.
    const lookup = yield* decodeSearch({ id: postId });
    if (lookup.resource !== "posts" || !("id" in lookup))
      return yield* new InvalidPostPage();
    const cursor = Option.fromNullable(url.searchParams.get("replyCursor"));
    const repliesInput = yield* decodeSearch({
      parent: lookup.id,
      order: "newest",
      limit: replyPageSize,
      ...(Option.isSome(cursor) ? { pageCursor: cursor.value } : {}),
    });
    const result = yield* context.search(lookup);
    if (result.resource !== "posts" || !("post" in result))
      return yield* new UnexpectedPostResult();
    const heading = postHeading(result.post.body);
    const entriesForPost = yield* renderEntries([result.post], context, {
      pageHeading: heading,
    });
    const entry = entriesForPost[0];
    if (entry === undefined) return yield* new UnexpectedPostResult();
    const repliesResult = yield* context
      .search(repliesInput)
      .pipe(Effect.either);
    if (repliesResult._tag === "Left") {
      const status = statusOf(repliesResult.left);
      return {
        status,
        model: {
          kind: "post",
          heading,
          entry,
          replies: failure(status, postHref(lookup.id, cursor)),
        },
      } satisfies PostPageResponse;
    }
    const page = repliesResult.right;
    if (page.resource !== "posts" || !("posts" in page))
      return yield* new UnexpectedPostResult();
    const entries = yield* renderEntries(page.posts, context, {
      inlineReply: true,
    });
    return {
      status: 200,
      model: {
        kind: "post",
        heading,
        entry,
        replies: {
          kind: "ready",
          entries,
          paged: Option.isSome(cursor),
          next:
            page.pageCursor === null
              ? null
              : postHref(lookup.id, Option.some(page.pageCursor)),
        },
      },
    } satisfies PostPageResponse;
  });
  return Effect.runPromise(
    program.pipe(
      Effect.catchAll((error) =>
        Effect.succeed({
          status: statusOf(error),
          model: failure(statusOf(error), retry),
        } satisfies PostPageResponse),
      ),
      Effect.catchAllCause(() =>
        Effect.succeed({
          status: 500,
          model: failure(500, retry),
        } satisfies PostPageResponse),
      ),
      Effect.provide(markdownRendererLayer()),
    ),
    { signal: request.signal },
  );
};
