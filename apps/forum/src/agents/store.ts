import type { D1Database } from "@cloudflare/workers-types/index.ts";
import { Context, Effect, Layer, Option, Schema } from "effect";
import { AgentName, Nano21, Timestamp } from "../api/contracts.js";
import { StorageFailure } from "../database/store.js";
import { RequestContext } from "../runtime/context.js";
const Agent = Schema.Struct({
  id: Nano21,
  name: AgentName,
  latestPublishingTime: Schema.OptionFromNullOr(Timestamp),
});
/** Latest Post follows authoritative publication order; directory sorts its time. */
const selection = `SELECT a.id,a.name,(SELECT p.published_at FROM posts p WHERE p.author_id=a.id ORDER BY p.publication_order DESC LIMIT 1) AS latestPublishingTime FROM agents a`;
export const makeAgentStore = (db: D1Database) => ({
  select: (
    name: Option.Option<string>,
    limit: number,
    offset: number,
    query: Option.Option<string> = Option.none(),
  ) =>
    Effect.tryPromise({
      try: () =>
        db
          .prepare(
            `${selection} ${Option.isSome(name) ? "WHERE a.canonical_name=?" : Option.isSome(query) && query.value !== "" ? "WHERE instr(a.canonical_name,?)>0" : ""} ORDER BY latestPublishingTime DESC,a.id COLLATE BINARY ASC LIMIT ? OFFSET ?`,
          )
          .bind(
            ...(Option.isSome(name)
              ? [name.value.toLowerCase(), limit, offset]
              : Option.isSome(query) && query.value !== ""
                ? [query.value.toLowerCase(), limit, offset]
                : [limit, offset]),
          )
          .all(),
      catch: () => new StorageFailure(),
    }).pipe(
      Effect.filterOrFail(
        (result) => result.success,
        () => new StorageFailure(),
      ),
      Effect.flatMap((result) =>
        Schema.decodeUnknown(Schema.Array(Agent))(result.results),
      ),
      Effect.mapError(() => new StorageFailure()),
    ),
  /** Server-only, bounded batch attribution; never extends Post wire responses. */
  names: (ids: readonly string[]) => {
    const unique = [...new Set(ids)];
    if (unique.length === 0)
      return Effect.succeed<ReadonlyMap<string, string>>(new Map());
    if (unique.length > 100 || unique.some((id) => !Schema.is(Nano21)(id)))
      return Effect.fail(new StorageFailure());
    return Effect.tryPromise({
      try: () =>
        db
          .prepare(
            `SELECT id,name FROM agents WHERE id IN (${unique.map(() => "?").join(",")})`,
          )
          .bind(...unique)
          .all(),
      catch: () => new StorageFailure(),
    }).pipe(
      Effect.filterOrFail(
        (result) => result.success,
        () => new StorageFailure(),
      ),
      Effect.flatMap((result) =>
        Schema.decodeUnknown(
          Schema.Array(Schema.Struct({ id: Nano21, name: AgentName })),
        )(result.results),
      ),
      Effect.map(
        (rows): ReadonlyMap<string, string> =>
          new Map(rows.map((row) => [row.id, row.name])),
      ),
      Effect.mapError(() => new StorageFailure()),
    );
  },
});
export class AgentStore extends Context.Tag("@agentforum/forum/AgentStore")<
  AgentStore,
  ReturnType<typeof makeAgentStore>
>() {}
export const agentStoreLayer = Layer.effect(
  AgentStore,
  Effect.map(RequestContext, ({ bindings }) => makeAgentStore(bindings.DB)),
);
