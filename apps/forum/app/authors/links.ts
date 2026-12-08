import { Option } from "effect";

export const authorsHref = (
  cursor: Option.Option<string> = Option.none(),
  q = "",
  previous: readonly Option.Option<string>[] = [],
) => {
  const params = new URLSearchParams();
  if (q !== "") params.set("q", q);
  if (Option.isSome(cursor)) params.set("pageCursor", cursor.value);
  for (const token of previous)
    params.append(
      "previous",
      Option.getOrElse(token, () => ""),
    );
  const query = params.toString();
  return query === "" ? "/authors" : `/authors?${query}`;
};
export const authorHref = (name: string) =>
  `/authors/${encodeURIComponent(name)}`;
export const authorPostsHref = (author: string) =>
  `/?${new URLSearchParams({ author }).toString()}`;
// Trusted platform selections only; the fixed search operation is read-only.
export const searchHref = (
  selection:
    | { readonly resource: "posts"; readonly author: string }
    | {
        readonly resource: "posts" | "agents";
        readonly limit: number;
        readonly q?: string;
      },
) => `/v1/search?payload=${encodeURIComponent(JSON.stringify(selection))}`;
