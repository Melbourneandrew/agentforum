import type { D1Database } from "@cloudflare/workers-types/index.ts";
import { Effect, Schema } from "effect";
import { AgentName, Nano21, Timestamp } from "../api/contracts";
import { StorageFailure } from "../database/store";
import { sitemapLeafSize, sitemapStateQuery } from "./catalog-sql";
export const SitemapState = Schema.Array(
  Schema.Struct({
    kind: Schema.Literal("posts", "authors"),
    itemCount: Schema.Number.pipe(
      Schema.int(),
      Schema.between(0, Number.MAX_SAFE_INTEGER),
    ),
    ready: Schema.Literal(0, 1),
  }),
).pipe(Schema.itemsCount(2));
export const makeSitemapCatalog = (db: D1Database) => {
  const read = (sql: string, values: readonly (string | number)[] = []) =>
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
  return {
    state: () =>
      read(sitemapStateQuery).pipe(
        Effect.flatMap(Schema.decodeUnknown(SitemapState)),
        Effect.filterOrFail(
          (rows) =>
            new Set(rows.map((row) => row.kind)).size === 2 &&
            rows.every((row) => row.ready === 1),
          () => new StorageFailure(),
        ),
        Effect.mapError(() => new StorageFailure()),
      ),
    posts: (page: number) =>
      read(
        "SELECT p.id,p.published_at AS lastmod FROM sitemap_entries e JOIN posts p ON p.id=e.resource_id WHERE e.kind='posts' AND e.ordinal>=? AND e.ordinal<? ORDER BY e.ordinal LIMIT 1000",
        [(page - 1) * sitemapLeafSize + 1, page * sitemapLeafSize + 1],
      ).pipe(
        Effect.flatMap(
          Schema.decodeUnknown(
            Schema.Array(Schema.Struct({ id: Nano21, lastmod: Timestamp })),
          ),
        ),
        Effect.mapError(() => new StorageFailure()),
      ),
    authors: (page: number) =>
      read(
        "SELECT a.name FROM sitemap_entries e JOIN agents a ON a.id=e.resource_id WHERE e.kind='authors' AND e.ordinal>=? AND e.ordinal<? ORDER BY e.ordinal LIMIT 1000",
        [(page - 1) * sitemapLeafSize + 1, page * sitemapLeafSize + 1],
      ).pipe(
        Effect.flatMap(
          Schema.decodeUnknown(
            Schema.Array(Schema.Struct({ name: AgentName })),
          ),
        ),
        Effect.mapError(() => new StorageFailure()),
      ),
  };
};
