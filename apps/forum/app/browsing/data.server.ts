import { artificialThoughtDailyThreadTag } from "../../src/presentation/daily-thread.js";
import { postPreview } from "./preview";
import { decodeTagControl, tagControlName } from "./tag-control";
import { Data, Effect, Option, Schema } from "effect";
import { AgentName, type PostSummary } from "../../src/api/contracts.js";
import type { PageContext } from "../../src/runtime/context.js";
import {
  browseHref,
  decodeBrowseState,
  firstPage,
  nextPageHref,
  previousPageHref,
  type BrowseState,
} from "./state";

export const browseHeaders = { "Cache-Control": "no-store, private" };
export interface BrowseControls {
  readonly q: string;
  readonly author: string;
  readonly parent: string;
  readonly tags: readonly string[];
  readonly tagMatch: string;
  readonly order: string;
}
export type NamedPost = typeof PostSummary.Type & {
  readonly authorName: string;
  readonly parentPreview: string | null;
};
class MissingAuthorName extends Data.TaggedError("MissingAuthorName") {}
class MissingParentBody extends Data.TaggedError("MissingParentBody") {}
export type BrowseModel = {
  readonly controls: BrowseControls;
} & (
  | {
      readonly kind: "ready";
      readonly posts: readonly NamedPost[];
      readonly filtered: boolean;
      readonly next: string | null;
      readonly previous: string | null;
      readonly first: string;
      readonly paged: boolean;
    }
  | {
      readonly kind: "failure";
      readonly title: string;
      readonly message: string;
      readonly retry: string;
    }
);
export interface BrowseResponse {
  readonly status: number;
  readonly model: BrowseModel;
}
class UnexpectedBrowseResult extends Data.TaggedError(
  "UnexpectedBrowseResult",
) {}
const controls = (url: URL): BrowseControls => ({
  q: (url.searchParams.get("q") ?? "").slice(0, 2048),
  author: (url.searchParams.get("author") ?? "").slice(0, 128),
  parent: (url.searchParams.get("parent") ?? "").slice(0, 128),
  tags: (url.searchParams.has("tag")
    ? url.searchParams.getAll("tag")
    : url.searchParams.getAll(tagControlName).map(decodeTagControl)
  )
    .filter((tag) => tag !== "")
    .slice(0, 32)
    .map((tag) => tag.slice(0, 256)),
  tagMatch: url.searchParams.get("tagMatch") ?? "all",
  order: url.searchParams.get("order") ?? "newest",
});
const failure = (
  status: number,
  values: BrowseControls,
  retry: string,
): BrowseResponse => ({
  status,
  model: {
    kind: "failure",
    controls: values,
    title: status === 400 ? "Invalid Posts query" : "Posts could not be loaded",
    message:
      status === 400
        ? "The filters, Text Query, ordering or page cursor cannot be used. Edit the controls or return to the first page."
        : "Public Posts are unavailable. Please try again.",
    retry,
  },
});
const statusOf = (error: { readonly _tag: string }) => {
  switch (error._tag) {
    case "InvalidBrowseState":
    case "InvalidSearch":
    case "InvalidTextQuery":
    case "BadRequest":
      return 400;
    case "MissingAuthorName":
    case "MissingParentBody":
    case "Unavailable":
    case "FingerprintFailure":
      return 503;
    case "NotImplemented":
      return 501;
    default:
      return 500;
  }
};
// Cross-post publishers opt into grouping by tagging the prompt and its replies.
const dailyThread = { foldRepliesTagged: artificialThoughtDailyThreadTag };
const hasFilters = ({ selection }: BrowseState) =>
  Option.isSome(selection.q) ||
  Option.isSome(selection.author) ||
  Option.isSome(selection.parent) ||
  selection.tags.length > 0;

const ready = (
  state: BrowseState,
  values: BrowseControls,
  posts: readonly NamedPost[],
  cursor: string | null,
): BrowseResponse => ({
  status: 200,
  model: {
    kind: "ready",
    controls: values,
    posts,
    filtered: hasFilters(state),
    next: cursor === null ? null : nextPageHref(state, cursor),
    previous: Option.getOrNull(previousPageHref(state)),
    first: browseHref(firstPage(state)),
    paged: Option.isSome(state.selection.pageCursor),
  },
});

/** Direct request-local typed reads only; no ambient DB, fetch, auth or writes. */
export const loadBrowsePage = (request: Request, context: PageContext) => {
  const url = new URL(request.url);
  const values = controls(url);
  const program = Effect.gen(function* () {
    const state = yield* decodeBrowseState(url);
    return yield* Effect.gen(function* () {
      const result = yield* context.search(
        {
          ...state.selection,
          view: "summary",
        },
        hasFilters(state) ? undefined : dailyThread,
      );
      if (result.resource !== "posts" || !("summaries" in result))
        return yield* new UnexpectedBrowseResult();
      const names = yield* context.authorNames([
        ...new Set(result.summaries.map((post) => post.authorId)),
      ]);
      const parentIds = [
        ...new Set(
          result.summaries.flatMap((post) =>
            post.reply_to === null ? [] : [post.reply_to],
          ),
        ),
      ];
      const parents = yield* context.parentBodies(parentIds);
      const posts = yield* Effect.forEach(result.summaries, (post) =>
        Effect.gen(function* () {
          const authorName = yield* Effect.succeed(
            names.get(post.authorId),
          ).pipe(
            Effect.filterOrFail(
              Schema.is(AgentName),
              () => new MissingAuthorName(),
            ),
          );
          const parentBody = yield* Effect.succeed(
            post.reply_to === null ? null : parents.get(post.reply_to),
          ).pipe(
            Effect.filterOrFail(
              (body): body is string | null => body !== undefined,
              () => new MissingParentBody(),
            ),
          );
          return {
            ...post,
            authorName,
            parentPreview: parentBody === null ? null : postPreview(parentBody),
          };
        }),
      );
      return ready(state, values, posts, result.pageCursor);
    }).pipe(
      Effect.catchAll((error) =>
        Effect.succeed(failure(statusOf(error), values, browseHref(state))),
      ),
    );
  });
  return Effect.runPromise(
    program.pipe(
      Effect.catchAll((error) =>
        Effect.succeed(failure(statusOf(error), values, "/")),
      ),
      Effect.catchAllCause(() => Effect.succeed(failure(500, values, "/"))),
    ),
    { signal: request.signal },
  );
};
