// Runs inside the existing held business-initialization effect, never on a GET.
import { Effect, Schema } from "effect";
import {
  sitemapBackfill,
  sitemapStateQuery,
} from "../../apps/forum/src/crawling/catalog-sql.js";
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
): Effect.Effect<void, DeliveryError> => {
  const step: Effect.Effect<void, DeliveryError> = Effect.suspend(() =>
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
      if (rows.every((row) => row.ready === 1)) return;
      for (const row of rows)
        if (row.ready === 0)
          yield* database.query(sitemapBackfill[row.kind], []);
      return yield* step;
    }),
  );
  return step;
};
