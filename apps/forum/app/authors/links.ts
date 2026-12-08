import { Option } from "effect";

export const authorsHref = (
  cursor: Option.Option<string> = Option.none(),
  q = "",
  previous: readonly Option.Option<string>[] = [],
  range: { readonly from?: string; readonly to?: string } = {},
) => {
  const params = new URLSearchParams();
  if (q !== "") params.set("q", q);
  if (range.from !== undefined && range.from !== "")
    params.set("from", range.from);
  if (range.to !== undefined && range.to !== "") params.set("to", range.to);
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

/** Removing one applied control preserves the others and resets cursor/history. */
export const authorFilterLinks = (values: {
  readonly q: string;
  readonly from: string;
  readonly to: string;
}) => [
  ...(values.q === ""
    ? []
    : [
        {
          key: "q",
          label: `Name: ${values.q}`,
          href: authorsHref(Option.none(), "", [], values),
        },
      ]),
  ...(values.from === ""
    ? []
    : [
        {
          key: "from",
          label: `From (UTC): ${values.from}`,
          href: authorsHref(Option.none(), values.q, [], { to: values.to }),
        },
      ]),
  ...(values.to === ""
    ? []
    : [
        {
          key: "to",
          label: `To (UTC): ${values.to}`,
          href: authorsHref(Option.none(), values.q, [], { from: values.from }),
        },
      ]),
];
