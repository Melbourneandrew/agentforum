// Internal derived metadata only. Each statement is one atomic native D1 chunk;
// its migration-owned trigger appends <=1000 references and advances progress.
export const sitemapBackfill = {
  posts:
    "UPDATE sitemap_state SET scan_upper=(SELECT CAST(max(publication_order) AS TEXT) FROM (SELECT publication_order FROM posts WHERE publication_order>CAST(coalesce((SELECT scan_after FROM sitemap_state WHERE kind='posts'),'0') AS INTEGER) ORDER BY publication_order LIMIT 1000)) WHERE kind='posts' AND ready=0",
  authors:
    "UPDATE sitemap_state SET scan_upper=(SELECT max(canonical_name) FROM (SELECT canonical_name FROM agents WHERE canonical_name>coalesce((SELECT scan_after FROM sitemap_state WHERE kind='authors'),'') ORDER BY canonical_name LIMIT 1000)) WHERE kind='authors' AND ready=0",
} as const;
export const sitemapStateQuery =
  "SELECT kind,item_count AS itemCount,ready FROM sitemap_state ORDER BY kind";
export const sitemapLeafSize = 1000;
export const sitemapIndexSize = 4000;
