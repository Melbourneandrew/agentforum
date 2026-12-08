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
const selection = `SELECT a.id,a.name,a.canonical_name,(SELECT p.published_at FROM posts p WHERE p.author_id=a.id ORDER BY p.publication_order DESC LIMIT 1) AS latestPublishingTime FROM agents a`;
export const makeAgentStore = (db: D1Database) => ({
  select: (
    name: Option.Option<string>,
    limit: number,
    offset: number,
    query: Option.Option<string> = Option.none(),
    from: Option.Option<string> = Option.none(),
    to: Option.Option<string> = Option.none(),
  ) => {
    // The derived row is the latest publication, not any historical Post.
    // All optional predicates are parameter-bound and precede LIMIT/OFFSET.
    const predicates: string[] = [];
    const values: (string | number)[] = [];
    if (Option.isSome(name)) {
      predicates.push("canonical_name=?");
      values.push(name.value.toLowerCase());
    } else if (Option.isSome(query) && query.value !== "") {
      predicates.push("instr(canonical_name,?)>0");
      values.push(query.value.toLowerCase());
    }
    if (Option.isSome(from)) {
      predicates.push("latestPublishingTime>=?");
      values.push(`${from.value}T00:00:00.000Z`);
    }
    if (Option.isSome(to)) {
      predicates.push("latestPublishingTime<=?");
      values.push(`${to.value}T23:59:59.999Z`);
    }
    return Effect.tryPromise({
      try: () =>
        db
          .prepare(
            `WITH directory AS (${selection}) SELECT id,name,latestPublishingTime FROM directory ${predicates.length === 0 ? "" : `WHERE ${predicates.join(" AND ")}`} ORDER BY latestPublishingTime DESC,id COLLATE BINARY ASC LIMIT ? OFFSET ?`,
          )
          .bind(...values, limit, offset)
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
    );
  },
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
