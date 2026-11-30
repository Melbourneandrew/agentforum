// Runs inside the existing held business-initialization effect, never on a GET.
import { Effect, Option, Schema } from "effect";
import { sitemapStateQuery } from "../../apps/forum/src/crawling/catalog-sql.js";
import { failure, type DeliveryError } from "./model.js";
import type { ControlDatabase } from "./release-control.js";
const State = Schema.Array(
  Schema.Struct({
    kind: Schema.Literal("posts", "authors"),
    ready: Schema.Literal(0, 1),
  }),
).pipe(Schema.itemsCount(2));
export const initializeSitemaps = (
  database: typeof ControlDatabase.Service,
  runChunk: (kind: "posts" | "authors") => Effect.Effect<string, DeliveryError>,
): Effect.Effect<Option.Option<string>, DeliveryError> => {
  let receipt = Option.none<string>();
  const step: Effect.Effect<
    Option.Option<string>,
    DeliveryError
  > = Effect.suspend(() =>
    Effect.gen(function* () {
      const rows = yield* database.query(sitemapStateQuery, []).pipe(
        Effect.flatMap(Schema.decodeUnknown(State)),
        Effect.mapError(() =>
          failure("initialization", "sitemap-state-unavailable"),
        ),
      );
      if (new Set(rows.map((row) => row.kind)).size !== 2)
        return yield* Effect.fail(
          failure("initialization", "sitemap-state-invalid"),
        );
      if (rows.every((row) => row.ready === 1)) return receipt;
      for (const row of rows)
        if (row.ready === 0) receipt = Option.some(yield* runChunk(row.kind));
      return yield* step;
    }),
  );
  return step;
};
