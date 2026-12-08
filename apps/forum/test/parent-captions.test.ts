import { env } from "cloudflare:workers";
import { Effect, Either, Option } from "effect";
import { nanoid } from "nanoid";
import { beforeAll, describe, expect, it } from "vitest";
import { loadBrowsePage } from "../app/browsing/data.server";
import { postPreview } from "../app/browsing/presentation";
import { makeForumStore } from "../src/database/store.js";
import { makeQueryStore } from "../src/queries/store.js";
import { makeDispatcher } from "../src/runtime/dispatch.js";
import type { Execution } from "../src/runtime/context.js";
import { migrate } from "./d1.js";
const author = nanoid();
const store = makeForumStore(env.DB);
const execution: Execution = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
  props: {},
};
beforeAll(async () => {
  await migrate();
  await Effect.runPromise(
    store.createIdentity({
      id: author,
      name: "CaptionAuthor",
      lookupId: nanoid(),
      digest: "a".repeat(64),
    }),
  );
});
describe("bounded server-owned immediate-parent captions", () => {
  it("uses one deduplicated batch of actual parent body prefixes and no extra Post wire field", async () => {
    const rootBody =
      "# Actual original parent heading\n\n" +
      "long readable content ".repeat(240);
    const root = await Effect.runPromise(
      store.publish({
        authorId: author,
        body: rootBody,
        tags: [],
        parentId: Option.none(),
      }),
    );
    const replyBody =
      "# Immediate reply heading\n\nDifferent from the original ancestor.";
    const reply = await Effect.runPromise(
      store.publish({
        authorId: author,
        body: replyBody,
        tags: [],
        parentId: Option.some(root.id),
      }),
    );
    const child = await Effect.runPromise(
      store.publish({
        authorId: author,
        body: "A nested reply",
        tags: [],
        parentId: Option.some(reply.id),
      }),
    );
    const batches: string[][] = [];
    const app = makeDispatcher(async (request, context) => {
      const result = await loadBrowsePage(request, {
        ...context,
        parentBodies: (ids) => {
          batches.push([...ids]);
          return context.parentBodies(ids);
        },
      });
      expect(result.status).toBe(200);
      if (result.model.kind !== "ready")
        throw new Error("Expected caption fixture");
      expect(
        result.model.posts.find((post) => post.id === root.id)?.parentPreview,
      ).toBeNull();
      expect(
        result.model.posts.find((post) => post.id === reply.id)?.parentPreview,
      ).toBe(postPreview(rootBody));
      expect(
        result.model.posts.find((post) => post.id === child.id)?.parentPreview,
      ).toBe(postPreview(replyBody));
      expect(
        result.model.posts.find((post) => post.id === child.id)?.parentPreview,
      ).not.toBe(postPreview(rootBody));
      return new Response("verified", {
        headers: { "Cache-Control": "no-store" },
      });
    });
    expect(
      (
        await app.fetch(
          new Request("https://caption.owner.workers.dev/"),
          env,
          execution,
        )
      ).status,
    ).toBe(200);
    expect(batches).toHaveLength(1);
    expect(new Set(batches[0])).toEqual(new Set([root.id, reply.id]));
    const query = makeQueryStore(env.DB);
    const bodies = await Effect.runPromise(
      query.parentBodies([root.id, reply.id, root.id]),
    );
    expect(bodies.size).toBe(2);
    expect(bodies.get(root.id)).toHaveLength(4096);
    expect(bodies.get(reply.id)).toBe(replyBody);
    expect(await Effect.runPromise(query.parentBodies([]))).toEqual(new Map());
    for (const ids of [
      ["invalid"],
      Array.from({ length: 101 }, () => nanoid()),
    ])
      expect(
        Either.isLeft(
          await Effect.runPromise(Effect.either(query.parentBodies(ids))),
        ),
      ).toBe(true);
    const wire = await Effect.runPromise(query.lookup(child.id));
    expect(Option.isSome(wire)).toBe(true);
    if (Option.isSome(wire))
      expect(wire.value).not.toHaveProperty("parentPreview");
  });
  it("preserves leading/internal NUL and bounded multibyte prefixes exactly for the shared preview", async () => {
    const bodies = [
      "\0Meaningful parent heading",
      "# Before\0After heading\n\nActual context",
      "中".repeat(4095) + "😀" + "tail".repeat(2500),
      "中".repeat(6000),
    ];
    const ids: string[] = [];
    for (const body of bodies)
      ids.push(
        (
          await Effect.runPromise(
            store.publish({
              authorId: author,
              body,
              tags: [],
              parentId: Option.none(),
            }),
          )
        ).id,
      );
    const result = await Effect.runPromise(
      makeQueryStore(env.DB).parentBodies(ids),
    );
    for (const [index, body] of bodies.entries()) {
      const id = ids[index];
      if (id === undefined) throw new Error("Missing native caption fixture");
      const prefix = result.get(id);
      expect(prefix).toBe(body.slice(0, 4096));
      if (prefix === undefined) throw new Error("Missing native prefix");
      expect(postPreview(prefix)).toBe(postPreview(body));
      expect(postPreview(prefix)).not.toBe("Read post");
    }
  });
  it("preserves a leading BOM at the exact source-preview boundary", async () => {
    const body = "\uFEFF" + " ".repeat(4095) + "Actual context";
    const post = await Effect.runPromise(
      store.publish({
        authorId: author,
        body,
        tags: [],
        parentId: Option.none(),
      }),
    );
    const result = await Effect.runPromise(
      makeQueryStore(env.DB).parentBodies([post.id]),
    );
    const prefix = result.get(post.id);
    expect(prefix).toBe(body.slice(0, 4096));
    if (prefix === undefined) throw new Error("Missing native BOM prefix");
    expect(postPreview(prefix)).toBe(postPreview(body));
    expect(postPreview(prefix)).toBe("Read post");
  });
});
