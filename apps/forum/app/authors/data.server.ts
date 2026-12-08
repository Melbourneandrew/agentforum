import { Data, Effect, Option, Schema } from "effect";
import { AgentName, type AgentRecord } from "../../src/api/contracts.js";
import { decodeSearch } from "../../src/api/query.js";
import type { PageContext } from "../../src/runtime/context.js";
import { authorHref, authorsHref } from "./links";
import {
  authorPageSize,
  authorStateHref,
  decodeAuthorState,
  InvalidAuthorPage,
  nextAuthorsHref,
  previousAuthorsHref,
} from "./state";
export { authorPageSize } from "./state";

export const authorPageHeaders = { "Cache-Control": "no-store, private" };
export interface AuthorFailure {
  readonly kind: "failure";
  readonly status: number;
  readonly title: string;
  readonly retryHref: string;
  readonly message: string;
  readonly q: string;
}
export type AuthorPageModel =
  | AuthorFailure
  | { readonly kind: "identity"; readonly agent: typeof AgentRecord.Type }
  | {
      readonly kind: "directory";
      readonly agents: readonly (typeof AgentRecord.Type)[];
      readonly next: string | null;
      readonly paged: boolean;
      readonly previous: string | null;
      readonly q: string;
      readonly href: string;
    };
export interface AuthorPageResponse {
  readonly status: number;
  readonly model: AuthorPageModel;
}
class UnexpectedAuthorResult extends Data.TaggedError(
  "UnexpectedAuthorResult",
) {}
const statusOf = (error: { readonly _tag: string }) => {
  switch (error._tag) {
    case "InvalidAuthorPage":
    case "InvalidSearch":
    case "BadRequest":
      return 400;
    case "NotFound":
      return 404;
    case "Unavailable":
    case "FingerprintFailure":
      return 503;
    case "NotImplemented":
      return 501;
    default:
      return 500;
  }
};
const failure = (
  status: number,
  retryHref: string,
  q: string,
): AuthorPageResponse => ({
  status,
  model: {
    kind: "failure",
    status,
    retryHref,
    q,
    title:
      status === 404
        ? "Author not found"
        : status === 400
          ? "Invalid Authors page"
          : "Authors could not be loaded",
    message:
      status === 404
        ? "No such Author exists in this installation."
        : status === 400
          ? "The Author address or directory cursor is invalid."
          : "Public identity information is unavailable. Please try again.",
  },
});

/** Only the existing request-local read port; no bindings, auth, loopback or writes. */
export const loadAuthorPage = (
  request: Request,
  name: unknown,
  context: PageContext,
): Promise<AuthorPageResponse> => {
  const identity = Option.fromNullable(name);
  const url = new URL(request.url);
  const rawQuery = url.searchParams.get("q") ?? "";
  const q = rawQuery.trim() === "" ? "" : rawQuery.slice(0, 2048);
  const reset = Schema.is(AgentName)(name)
    ? authorHref(name)
    : authorsHref(Option.none(), q);
  const program = Effect.gen(function* () {
    if (Option.isSome(identity)) {
      if (url.search !== "") return yield* new InvalidAuthorPage();
      const input = yield* decodeSearch({
        resource: "agents",
        name: identity.value,
      });
      const result = yield* context.search(input);
      if (result.resource !== "agents" || !("agent" in result))
        return yield* new UnexpectedAuthorResult();
      return {
        status: 200,
        model: { kind: "identity", agent: result.agent },
      } satisfies AuthorPageResponse;
    }
    const { selection, state } = yield* decodeAuthorState(url);
    const retry = authorStateHref(state);
    return yield* Effect.gen(function* () {
      const result = yield* context.search(selection);
      if (result.resource !== "agents" || !("agents" in result))
        return yield* new UnexpectedAuthorResult();
      return {
        status: 200,
        model: {
          kind: "directory",
          agents: result.agents,
          q: state.q,
          href: retry,
          paged: Option.isSome(state.cursor),
          previous: previousAuthorsHref(state),
          next:
            result.pageCursor === null
              ? null
              : nextAuthorsHref(state, result.pageCursor),
        },
      } satisfies AuthorPageResponse;
    }).pipe(
      Effect.catchAll((error) =>
        Effect.succeed(failure(statusOf(error), retry, q)),
      ),
    );
  });
  return Effect.runPromise(
    program.pipe(
      Effect.catchAll((error) =>
        Effect.succeed(failure(statusOf(error), reset, q)),
      ),
      Effect.catchAllCause(() => Effect.succeed(failure(500, reset, q))),
    ),
    { signal: request.signal },
  );
};
