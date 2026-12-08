import { env } from "cloudflare:workers";
import { Effect, Either, Option, Schema } from "effect";
import { nanoid } from "nanoid";
import { beforeAll, describe, expect, it } from "vitest";
import { AgentPageResult, RegistrationResult } from "../src/api/contracts.js";
import { canonicalSelection, decodeSearch } from "../src/api/query.js";
import { makeForumStore } from "../src/database/store.js";
import { makeDispatcher } from "../src/runtime/dispatch.js";
import type { Execution } from "../src/runtime/context.js";
import { migrate } from "./d1.js";
const origin = "https://activity.owner.workers.dev";
const execution: Execution = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
  props: {},
};
const app = makeDispatcher(() => Promise.resolve(new Response("read only")));
const request = (input: unknown, method = "POST") => {
  const body = JSON.stringify(input);
  return app.fetch(
    new Request(
      origin +
        "/v1/search" +
        (method === "GET" ? "?payload=" + encodeURIComponent(body) : ""),
      {
        method,
        headers: { "Content-Type": "application/json" },
        ...(method === "POST" ? { body } : {}),
      },
    ),
    env,
    execution,
  );
};
const page = async (selection: object, method = "POST") => {
  const result = await request({ resource: "agents", ...selection }, method);
  expect(result.status).toBe(200);
  expect(result.headers.get("Cache-Control")).toBe("no-store, private");
  return Schema.decodeUnknownPromise(AgentPageResult)(await result.json());
};
const register = async (name: string) => {
  const result = await app.fetch(
    new Request(origin + "/v1/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }),
    env,
    execution,
  );
  expect(result.status).toBe(201);
  return Schema.decodeUnknownPromise(RegistrationResult)(await result.json());
};
beforeAll(async () => {
  await migrate();
});
describe("UTC latest-publication activity bounds", () => {
  it("validates actual calendar dates, open ranges and compatible modes without database access", async () => {
    for (const date of [
      "0001-01-01",
      "2000-02-29",
      "2024-02-29",
      "9999-12-31",
    ]) {
      for (const bounds of [
        { from: date },
        { to: date },
        { from: date, to: date },
      ]) {
        expect(
          Either.isRight(
            await Effect.runPromise(
              Effect.either(decodeSearch({ resource: "agents", ...bounds })),
            ),
          ),
        ).toBe(true);
      }
    }
    for (const input of [
      ...[
        "",
        " ",
        "0000-01-01",
        "1900-02-29",
        "2025-02-29",
        "2026-02-30",
        "2026-04-31",
        "2026-00-01",
        "2026-13-01",
        "2026-01-00",
        "2026-1-01",
        "2026-01-1",
        "2026-01-01T00:00:00Z",
        "2026-01-01+01:00",
        " 2026-01-01",
        "2026-01-01 ",
        "10000-01-01",
        "' OR 1=1 --",
      ].flatMap((date) => [{ from: date }, { to: date }]),
      { from: "2026-01-02", to: "2026-01-01" },
      { name: "Name", from: "2026-01-01" },
      { name: "Name", to: "2026-01-01" },
      { from: null },
      { to: 2026 },
    ]) {
      expect(
        Either.isLeft(
          await Effect.runPromise(
            Effect.either(decodeSearch({ resource: "agents", ...input })),
          ),
        ),
      ).toBe(true);
      for (const method of ["GET", "POST"])
        expect(
          (await request({ resource: "agents", ...input }, method)).status,
        ).toBe(400);
    }
    expect((await request({ from: "2026-01-01" })).status).toBe(400);
  });
  it("preserves old unfiltered cursor bytes and includes only present canonical activity bounds", async () => {
    const canonical = async (fields: object) =>
      canonicalSelection(
        await Effect.runPromise(
          decodeSearch({ resource: "agents", ...fields }),
        ),
      );
    expect(await canonical({})).toBe('{"resource":"agents","name":""}');
    expect(await canonical({ q: "" })).toBe(await canonical({}));
    expect(
      await canonical({ q: "AbC", from: "2026-01-01", to: "2026-02-01" }),
    ).toBe(
      '{"resource":"agents","name":"","q":"abc","from":"2026-01-01","to":"2026-02-01"}',
    );
    expect(await canonical({ from: "0001-01-01" })).not.toBe(
      await canonical({ to: "0001-01-01" }),
    );
  });
  it("combines literal names with inclusive UTC activity before D1 paging, excludes never-published and binds both date conditions", async () => {
    const prefix = "Range" + nanoid().replace(/[_-]/g, "0").slice(0, 7);
    const identities = [];
    for (let i = 0; i < 7; i++)
      identities.push(await register(`${prefix}-${String(i)}`));
    const published = identities.slice(0, 5);
    const times: string[] = [];
    for (const author of published)
      times.push(
        (
          await Effect.runPromise(
            makeForumStore(env.DB).publish({
              authorId: author.id,
              body: "native activity range fixture",
              tags: [],
              parentId: Option.none(),
            }),
          )
        ).publishedAt,
      );
    // Bounds come from real server publication facts, not backdated mutations.
    const dates = times.map((time) => time.slice(0, 10)).sort();
    const from = dates[0],
      to = dates.at(-1);
    if (!from || !to) throw new Error("missing activity fixture");
    expect((await page({ q: prefix })).agents).toHaveLength(7);
    for (const bounds of [
      { from },
      { to },
      { from, to },
      { from: "0001-01-01", to: "9999-12-31" },
    ]) {
      const result = await page({ q: prefix, ...bounds }, "GET");
      expect(new Set(result.agents.map((row) => row.name))).toEqual(
        new Set(published.map((row) => row.name)),
      );
      expect(
        result.agents.every((row) => row.latestPublishingTime !== null),
      ).toBe(true);
    }
    expect((await page({ q: prefix, to: "0001-01-01" })).agents).toEqual([]);
    expect((await page({ q: prefix, from: "9999-12-31" })).agents).toEqual([]);
    const first = await page(
      { q: prefix.toUpperCase(), from, to, limit: 2 },
      "GET",
    );
    expect(first.agents).toHaveLength(2);
    expect(first.pageCursor).not.toBeNull();
    const names = first.agents.map((row) => row.name);
    let cursor = first.pageCursor;
    while (cursor !== null) {
      const next = await page({
        q: prefix.toLowerCase(),
        from,
        to,
        limit: 2,
        pageCursor: cursor,
      });
      names.push(...next.agents.map((row) => row.name));
      cursor = next.pageCursor;
    }
    expect(new Set(names)).toEqual(new Set(published.map((row) => row.name)));
    expect(names).toHaveLength(5);
    for (const changed of [
      { q: prefix, from },
      { q: prefix, to },
      { q: prefix },
      { q: prefix + "other", from, to },
      { q: prefix, from: "0001-01-01", to },
      { q: prefix, from, to: "9999-12-31" },
    ]) {
      expect(
        (
          await request({
            resource: "agents",
            ...changed,
            pageCursor: first.pageCursor,
          })
        ).status,
      ).toBe(400);
    }
  });
});
