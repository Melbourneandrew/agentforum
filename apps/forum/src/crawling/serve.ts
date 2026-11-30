import type { D1Database } from "@cloudflare/workers-types/index.ts";
import { Effect } from "effect";
import { makeSitemapCatalog } from "./catalog";
import { sitemapIndexSize, sitemapLeafSize } from "./catalog-sql";
import {
  crawlerResponse,
  fixedSitemap,
  robotsText,
  sitemapIndex,
  sitemapPage,
} from "./responses";
export const sitemapGroupPaths = (
  counts: readonly {
    readonly kind: "posts" | "authors";
    readonly itemCount: number;
  }[],
) => {
  // D1's <=10GiB and >=46-byte valid source resources imply <240M combined
  // resources. This is a corruption check, not a product resource quota.
  if (counts.reduce((sum, row) => sum + row.itemCount, 0) > 240_000_000)
    throw new Error("Invalid sitemap state");
  return [
    "/sitemap.xml",
    ...counts.flatMap((row) =>
      Array.from(
        {
          length: Math.ceil(
            row.itemCount / (sitemapLeafSize * sitemapIndexSize),
          ),
        },
        (_, i) => `/sitemap-${row.kind}-index-${String(i + 1)}.xml`,
      ),
    ),
  ];
};
const missing = (status = 404) =>
  new Response("Crawler resource unavailable", {
    status,
    headers: { "Cache-Control": "no-store, private" },
  });
export const serveCrawler = (url: URL, origin: string, db: D1Database) =>
  Effect.gen(function* () {
    if (url.search) return missing(400);
    const match =
      /^\/sitemap-(posts|authors)-(index-)?([1-9][0-9]{0,8})\.xml$/.exec(
        url.pathname,
      );
    if (
      !["/robots.txt", "/sitemap.xml", "/sitemap-fixed.xml"].includes(
        url.pathname,
      ) &&
      !match
    )
      return missing();
    const catalog = makeSitemapCatalog(db);
    const states = yield* catalog.state();
    const groups = sitemapGroupPaths(states);
    if (url.pathname === "/robots.txt")
      return crawlerResponse(robotsText(origin, groups), "robots");
    if (url.pathname === "/sitemap.xml")
      return crawlerResponse(
        sitemapIndex(origin, ["/sitemap-fixed.xml"]),
        "sitemap",
      );
    if (url.pathname === "/sitemap-fixed.xml")
      return crawlerResponse(fixedSitemap(origin), "sitemap");
    const kind = match?.[1];
    const page = Number(match?.[3]);
    const state = states.find((row) => row.kind === kind);
    if (!state || !Number.isSafeInteger(page)) return missing();
    const pages = Math.ceil(state.itemCount / sitemapLeafSize);
    if (match?.[2]) {
      const first = (page - 1) * sitemapIndexSize + 1;
      if (first > pages) return missing();
      return crawlerResponse(
        sitemapIndex(
          origin,
          Array.from(
            { length: Math.min(sitemapIndexSize, pages - first + 1) },
            (_, i) => `/sitemap-${state.kind}-${String(first + i)}.xml`,
          ),
        ),
        "sitemap",
      );
    }
    if (page > pages) return missing();
    const entries =
      state.kind === "posts"
        ? (yield* catalog.posts(page)).map((post) => ({
            path: `/posts/${post.id}`,
            lastmod: post.lastmod,
          }))
        : (yield* catalog.authors(page)).map((agent) => ({
            path: `/authors/${agent.name}`,
          }));
    return crawlerResponse(sitemapPage(origin, entries), "sitemap");
  }).pipe(Effect.catchAll(() => Effect.succeed(missing(503))));
