import { Data, Effect, Option } from "effect";
import { decodeSearch } from "../../src/api/query.js";
import { authorsHref } from "./links";

export const authorPageSize = 10;
export const authorPreviousLimit = 20;
export const authorUrlByteLimit = 65_536;
export class InvalidAuthorPage extends Data.TaggedError("InvalidAuthorPage") {}
export interface AuthorDirectoryState {
  readonly q: string;
  readonly from: Option.Option<string>;
  readonly to: Option.Option<string>;
  readonly cursor: Option.Option<string>;
  readonly previous: readonly Option.Option<string>[];
}
export const authorSelection = (
  q: string,
  cursor: Option.Option<string>,
  range: Pick<AuthorDirectoryState, "from" | "to">,
) => ({
  resource: "agents" as const,
  limit: authorPageSize,
  ...(q === "" ? {} : { q }),
  ...(Option.isSome(range.from) ? { from: range.from.value } : {}),
  ...(Option.isSome(range.to) ? { to: range.to.value } : {}),
  ...(Option.isSome(cursor) ? { pageCursor: cursor.value } : {}),
});
export const decodeAuthorState = (url: URL) =>
  Effect.gen(function* () {
    yield* Effect.try({
      try: () => decodeURIComponent(url.search),
      catch: () => new InvalidAuthorPage(),
    });
    const params = url.searchParams;
    if (
      new TextEncoder().encode(url.href).length > authorUrlByteLimit ||
      [...params.keys()].some(
        (key) => !["q", "from", "to", "pageCursor", "previous"].includes(key),
      ) ||
      ["q", "from", "to", "pageCursor"].some(
        (key) => params.getAll(key).length > 1,
      ) ||
      params.getAll("previous").length > authorPreviousLimit
    )
      return yield* new InvalidAuthorPage();
    // Only the empty string means all Authors; spaces remain literal data.
    const q = params.get("q") ?? "";
    const from = Option.fromNullable(params.get("from")).pipe(
      Option.filter((value) => value !== ""),
    );
    const to = Option.fromNullable(params.get("to")).pipe(
      Option.filter((value) => value !== ""),
    );
    const range = { from, to };
    const cursor = Option.fromNullable(params.get("pageCursor"));
    const selection = yield* decodeSearch(authorSelection(q, cursor, range));
    if (selection.resource !== "agents") return yield* new InvalidAuthorPage();
    const previous = params
      .getAll("previous")
      .map((token) =>
        token === "" ? Option.none<string>() : Option.some(token),
      );
    if (previous.length > 0 && Option.isNone(cursor))
      return yield* new InvalidAuthorPage();
    for (const token of previous) {
      if (Option.isSome(token))
        yield* decodeSearch(authorSelection(q, token, range));
    }
    return {
      selection,
      state: { q, from, to, cursor, previous } satisfies AuthorDirectoryState,
    };
  });
export const authorStateHref = (state: AuthorDirectoryState) =>
  authorsHref(state.cursor, state.q, state.previous, {
    from: Option.getOrElse(state.from, () => ""),
    to: Option.getOrElse(state.to, () => ""),
  });
export const nextAuthorsHref = (state: AuthorDirectoryState, token: string) => {
  let next: AuthorDirectoryState = {
    ...state,
    cursor: Option.some(token),
    previous: [...state.previous, state.cursor].slice(-authorPreviousLimit),
  };
  while (
    next.previous.length > 1 &&
    new TextEncoder().encode(authorStateHref(next)).length >
      authorUrlByteLimit - 2048
  )
    next = { ...next, previous: next.previous.slice(1) };
  return authorStateHref(next);
};
export const previousAuthorsHref = (state: AuthorDirectoryState) => {
  const cursor = state.previous.at(-1);
  return cursor === undefined
    ? null
    : authorStateHref({
        ...state,
        cursor,
        previous: state.previous.slice(0, -1),
      });
};
