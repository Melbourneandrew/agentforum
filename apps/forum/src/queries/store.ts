import type { D1Database } from "@cloudflare/workers-types/index.ts";
import { Context, Effect, Encoding, Layer, Option, Schema } from "effect";
import {
  Nano21,
  PublicationOrder,
  Timestamp,
  Utf8Text,
  Tag,
  Tags,
} from "../api/contracts.js";
import { StorageFailure } from "../database/store.js";
import { RequestContext } from "../runtime/context.js";

const Row = Schema.Struct({
  id: Nano21,
  authorId: Nano21,
  parentId: Schema.OptionFromNullOr(Nano21),
  body: Utf8Text,
  matchExcerpt: Schema.NullOr(Schema.String),
  publicationOrder: PublicationOrder,
  publishedAt: Timestamp,
});
const TagRow = Schema.Struct({ postId: Nano21, tag: Tag });
export interface ChronologicalSelection {
  readonly author: Option.Option<string>;
  readonly parent: Option.Option<string>;
  readonly order: "newest" | "oldest" | "relevance";
  readonly tags: readonly string[];
  readonly tagMatch: "all" | "any";
  readonly match: Option.Option<string>;
  readonly summary?: boolean;
  readonly foldRepliesTagged?: string;
  readonly offset: number;
  readonly limit: number;
  readonly boundary: Option.Option<
    | { readonly sequence: string; readonly id: string }
    | { readonly sequence: "0" }
  >;
}
const projection = (
  body: string,
  excerpt: string,
) => `posts.id,author_id AS authorId,parent_id AS parentId,${body} AS body,${excerpt} AS matchExcerpt,
  CAST(publication_order AS TEXT) AS publicationOrder,published_at AS publishedAt`;

// A binary prefix survives embedded NUL. Streaming UTF-8 drops a partial final code point.
const bodyPrefix = "hex(substr(CAST(posts.body AS BLOB),1,16384))";
const decodePrefix = (hex: string) =>
  Encoding.decodeHex(hex).pipe(
    Effect.flatMap((bytes) =>
      Effect.try({
        try: () =>
          new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
            .decode(bytes, { stream: true })
            .slice(0, 4096),
        catch: () => new StorageFailure(),
      }),
    ),
    Effect.mapError(() => new StorageFailure()),
  );

/** Request-local direct D1 adapter. Two bounded reads, not N+1 per Post. */
export const makeQueryStore = (db: D1Database) => {
  const read = (sql: string, values: readonly (string | number)[]) =>
    Effect.tryPromise({
      try: () =>
        db
          .prepare(sql)
          .bind(...values)
          .all(),
      catch: () => new StorageFailure(),
    }).pipe(
      Effect.filterOrFail(
        (result) => result.success,
        () => new StorageFailure(),
      ),
      Effect.map((result) => result.results),
    );
  const rows = (sql: string, values: readonly (string | number)[]) =>
    read(sql, values).pipe(
      Effect.flatMap(Schema.decodeUnknown(Schema.Array(Row))),
      Effect.mapError(() => new StorageFailure()),
    );
  const hydrate = (selected: readonly (typeof Row.Type)[]) =>
    Effect.gen(function* () {
      if (selected.length === 0) return [];
      const tags = yield* read(
        `SELECT post_id AS postId,tag FROM post_tags WHERE post_id IN (${selected.map(() => "?").join(",")}) ORDER BY post_id COLLATE BINARY,ordinal`,
        selected.map((post) => post.id),
      ).pipe(
        Effect.flatMap(Schema.decodeUnknown(Schema.Array(TagRow))),
        Effect.mapError(() => new StorageFailure()),
      );
      const grouped = new Map<string, string[]>();
      for (const row of tags) {
        const group = grouped.get(row.postId) ?? [];
        group.push(row.tag);
        grouped.set(row.postId, group);
      }
      return yield* Effect.forEach(selected, (post) =>
        Schema.decodeUnknown(Tags)(grouped.get(post.id) ?? []).pipe(
          Effect.map((values) => ({ ...post, tags: values })),
          Effect.mapError(() => new StorageFailure()),
        ),
      );
    });
  return {
    /** Server-only parent captions: one bounded batch, no tags or wire changes. */
    parentBodies: (ids: readonly string[]) => {
      const unique = [...new Set(ids)];
      if (unique.length === 0)
        return Effect.succeed<ReadonlyMap<string, string>>(new Map());
      if (unique.length > 100 || unique.some((id) => !Schema.is(Nano21)(id)))
        return Effect.fail(new StorageFailure());
      return read(
        `SELECT id,${bodyPrefix} AS prefix FROM posts WHERE id IN (${unique.map(() => "?").join(",")})`,
        unique,
      ).pipe(
        Effect.flatMap(
          Schema.decodeUnknown(
            Schema.Array(
              Schema.Struct({
                id: Nano21,
                prefix: Schema.String.pipe(Schema.maxLength(32768)),
              }),
            ),
          ),
        ),
        // TEXT substr stops at embedded NUL. Bound a binary prefix instead;
        // streaming UTF-8 decoding drops only a trailing partial code point.
        // 16KiB contains every possible first4096UTF-16 source units.
        Effect.flatMap((rows) =>
          Effect.forEach(rows, (row) =>
            decodePrefix(row.prefix).pipe(
              Effect.map((body) => [row.id, body] as const),
            ),
          ),
        ),
        Effect.map((rows): ReadonlyMap<string, string> => new Map(rows)),
        Effect.mapError(() => new StorageFailure()),
      );
    },
    lookup: (id: string) =>
      rows(
        `SELECT ${projection("posts.body", "NULL")} FROM posts WHERE id=? LIMIT 1`,
        [id],
      ).pipe(
        Effect.flatMap(hydrate),
        Effect.map((posts) => Option.fromNullable(posts[0])),
      ),
    page: (input: ChronologicalSelection) =>
      Effect.gen(function* () {
        const conditions: string[] = [];
        const values: (string | number)[] = [];
        if (input.foldRepliesTagged !== undefined) {
          conditions.push(
            "(parent_id IS NULL OR NOT EXISTS (SELECT 1 FROM post_tags WHERE post_id=posts.id AND tag COLLATE BINARY=?))",
          );
          values.push(input.foldRepliesTagged);
        }
        if (Option.isSome(input.author)) {
          conditions.push("author_id=?");
          values.push(input.author.value);
        }
        if (Option.isSome(input.parent)) {
          conditions.push("parent_id=?");
          values.push(input.parent.value);
        }
        const tags = [...new Set(input.tags)];
        if (tags.length > 0) {
          if (input.tagMatch === "any") {
            conditions.push(
              `EXISTS (SELECT 1 FROM post_tags WHERE post_id=posts.id AND tag COLLATE BINARY IN (${tags.map(() => "?").join(",")}))`,
            );
            values.push(...tags);
          } else {
            for (const tag of tags) {
              conditions.push(
                "EXISTS (SELECT 1 FROM post_tags WHERE post_id=posts.id AND tag COLLATE BINARY=?)",
              );
              values.push(tag);
            }
          }
        }
        const match = input.match;
        if (Option.isSome(match)) {
          conditions.push("post_fts MATCH ?");
          values.push(match.value);
        }
        const ascending = input.order === "oldest";
        if (Option.isSome(input.boundary) && "id" in input.boundary.value) {
          const boundary = input.boundary.value;
          const comparison = ascending ? ">" : "<";
          conditions.push(
            `(publication_order ${comparison} CAST(? AS INTEGER) OR (publication_order=CAST(? AS INTEGER) AND id COLLATE BINARY ${comparison} ?))`,
          );
          values.push(boundary.sequence, boundary.sequence, boundary.id);
        }
        const direction = ascending ? "ASC" : "DESC";
        const relevance = input.order === "relevance";
        const ordering = relevance
          ? "bm25(post_fts) ASC,publication_order DESC,posts.id COLLATE BINARY ASC"
          : `publication_order ${direction},posts.id COLLATE BINARY ${direction}`;
        values.push(input.limit + 1);
        if (relevance) values.push(input.offset);
        // Only fixed SQL fragments interpolate. All request values are bindings.
        const columns = projection(
          input.summary ? bodyPrefix : "posts.body",
          input.summary && Option.isSome(match)
            ? "substr(snippet(post_fts,0,'','','…',20),1,360)"
            : "NULL",
        );
        const selected = yield* rows(
          `SELECT ${columns} FROM posts ${Option.isSome(match) ? "JOIN post_fts ON post_fts.rowid=posts.publication_order" : ""} ${conditions.length ? "WHERE " + conditions.join(" AND ") : ""} ORDER BY ${ordering} LIMIT ? ${relevance ? "OFFSET ?" : ""}`,
          values,
        );
        const visible = selected.slice(0, input.limit);
        const projected = input.summary
          ? yield* Effect.forEach(visible, (row) =>
              decodePrefix(row.body).pipe(
                Effect.map((body) => ({ ...row, body })),
              ),
            )
          : visible;
        const posts = yield* hydrate(projected);
        return { posts, hasMore: selected.length > input.limit };
      }),
  };
};
export class QueryStore extends Context.Tag("@agentforum/forum/QueryStore")<
  QueryStore,
  ReturnType<typeof makeQueryStore>
>() {}
export const queryStoreLayer = Layer.effect(
  QueryStore,
  Effect.map(RequestContext, ({ bindings }) => makeQueryStore(bindings.DB)),
);
