import { env } from "cloudflare:workers";
import { Effect } from "effect";
import { beforeAll, describe, expect, inject, it } from "vitest";
import { makeSitemapCatalog } from "../src/crawling/catalog";
import { sitemapBackfill } from "../src/crawling/catalog-sql";
import { sitemapGroupPaths, serveCrawler } from "../src/crawling/serve";
import { migrate } from "./d1";
const db = env.ISOLATED_DB;
const origin = "https://catalog.owner.workers.dev";
beforeAll(async () => {
  await migrate();
  await db.prepare("CREATE TABLE d1_migrations(name TEXT PRIMARY KEY)").run();
  for (const migration of inject("migrations").slice(0, 2))
    await db.batch([
      ...migration.queries.map((sql) => db.prepare(sql)),
      db
        .prepare("INSERT INTO d1_migrations(name) VALUES (?)")
        .bind(migration.name),
    ]);
  await db
    .prepare(
      "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<1005) INSERT INTO agents(id,name) SELECT printf('%021d',i),printf('Agent%04d',i) FROM n",
    )
    .run();
  await db
    .prepare(
      "WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<50001) INSERT INTO posts(publication_order,id,author_id,body,published_at) SELECT i*1000000000,printf('%021d',i),printf('%021d',1),'derived-metadata native fixture','2026-11-30T00:00:00.000Z' FROM n",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO posts(publication_order,id,author_id,body,published_at) VALUES(9223372036854775807,?,?,?,'2026-11-30T00:00:00.000Z')",
    )
    .bind("Z".repeat(21), "0".repeat(20) + "1", "maximum signed64 fixture")
    .run();
  await migrate(db);
}, 120_000);
describe("native installation-local sitemap reference index", () => {
  it("starts empty installations ready without backfill or an import", async () => {
    const states = await Effect.runPromise(makeSitemapCatalog(env.DB).state());
    expect(states.every((row) => row.ready === 1 && row.itemCount === 0)).toBe(
      true,
    );
  });
  it("rebuilds 50,002 sparse Posts in atomic <=1000-key chunks, preserves concurrent identities and hides partial enumeration", async () => {
    const incomplete = await Effect.runPromise(
      serveCrawler(new URL(origin + "/robots.txt"), origin, db),
    );
    expect(incomplete.status).toBe(503);
    expect(await incomplete.text()).not.toContain("Sitemap:");
    await db.prepare(sitemapBackfill.authors).run();
    for (const [id, name] of [
      ["a".repeat(21), "AAInserted"],
      ["z".repeat(21), "ZuluInserted"],
    ])
      await db
        .prepare("INSERT INTO agents(id,name) VALUES (?,?)")
        .bind(id, name)
        .run();
    await db.prepare(sitemapBackfill.authors).run();
    let before = 0;
    let chunks = 0;
    for (;;) {
      await db.prepare(sitemapBackfill.posts).run();
      const state = await db
        .prepare(
          "SELECT item_count,ready FROM sitemap_state WHERE kind='posts'",
        )
        .first<{ item_count: number; ready: number }>();
      if (!state) throw new Error("Missing native sitemap state");
      expect(state.item_count - before).toBeLessThanOrEqual(1000);
      before = state.item_count;
      chunks++;
      if (state.ready === 1) break;
      expect(chunks).toBeLessThan(52);
    }
    expect(chunks).toBe(51);
    expect(before).toBe(50002);
    const catalog = makeSitemapCatalog(db);
    const states = await Effect.runPromise(catalog.state());
    expect(states.find((row) => row.kind === "authors")?.itemCount).toBe(1007);
    const found = new Set<string>();
    for (let page = 1; page <= 51; page++) {
      const rows = await Effect.runPromise(catalog.posts(page));
      expect(rows.length).toBeLessThanOrEqual(1000);
      for (const row of rows) {
        expect(found.has(row.id)).toBe(false);
        found.add(row.id);
      }
    }
    expect(found.size).toBe(50002);
    expect(found.has("Z".repeat(21))).toBe(true);
    const identities = [
      ...(await Effect.runPromise(catalog.authors(1))),
      ...(await Effect.runPromise(catalog.authors(2))),
    ];
    expect(identities.filter((row) => row.name === "AAInserted")).toHaveLength(
      1,
    );
    expect(
      identities.filter((row) => row.name === "ZuluInserted"),
    ).toHaveLength(1);
    await db.prepare(sitemapBackfill.posts).run();
    await db.prepare(sitemapBackfill.authors).run();
    expect(await Effect.runPromise(catalog.state())).toEqual(states);
    const robot = await Effect.runPromise(
      serveCrawler(new URL(origin + "/robots.txt"), origin, db),
    );
    expect(robot.status).toBe(200);
    expect(await robot.text()).toContain(
      "Sitemap: " + origin + "/sitemap-posts-index-1.xml",
    );
    const index = await Effect.runPromise(
      serveCrawler(new URL(origin + "/sitemap-posts-index-1.xml"), origin, db),
    );
    const xml = await index.text();
    expect((xml.match(/<sitemap>/g) ?? []).length).toBe(51);
    expect(xml).not.toContain("/sitemaps/");
  }, 120_000);
  it("rolls references and counters back with a failed registration batch and rejects ordinal gaps", async () => {
    const prior = await db
      .prepare("SELECT item_count FROM sitemap_state WHERE kind='authors'")
      .first();
    await expect(
      db.batch([
        db
          .prepare("INSERT INTO agents(id,name) VALUES (?,?)")
          .bind("b".repeat(21), "RollbackCandidate"),
        db
          .prepare(
            "INSERT INTO credentials(lookup_id,agent_id,digest) VALUES (?,?,?)",
          )
          .bind("rollback", "b".repeat(21), "invalid-digest"),
      ]),
    ).rejects.toThrow();
    expect(
      await db
        .prepare("SELECT id FROM agents WHERE name='RollbackCandidate'")
        .first(),
    ).toBeNull();
    expect(
      await db
        .prepare("SELECT item_count FROM sitemap_state WHERE kind='authors'")
        .first(),
    ).toEqual(prior);
    await expect(
      db
        .prepare("INSERT INTO sitemap_entries VALUES ('authors',999999,?)")
        .bind("b".repeat(21))
        .run(),
    ).rejects.toThrow();
  });
  it("plans 13 independently discoverable flat indexes for 50,001 actual leaves (pure capacity proof)", () => {
    const paths = sitemapGroupPaths([
      { kind: "posts", itemCount: 50_001_000 },
      { kind: "authors", itemCount: 0 },
    ]);
    expect(paths).toHaveLength(14);
    expect(paths).toContain("/sitemap-posts-index-13.xml");
  });
});
