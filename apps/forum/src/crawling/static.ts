import type { Fetcher } from "@cloudflare/workers-types/index.ts";
import { publicHead, siteIcons, socialMetadata } from "./head";
import { documentation, type PublicResource } from "./resources";
const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export const canonicalHeaders = (
  response: Response,
  origin: string,
  resource: PublicResource,
) => {
  const output = new Response(response.body, response);
  const canonical = publicHead(origin, resource).canonical;
  if (response.status === 200 && canonical !== null)
    output.headers.append("Link", `<${canonical}>; rel="canonical"`);
  return output;
};
/** Static Docs body/assets remain generated and script-free. Only owned head nodes
 * are finalized from the SAME validated installation binding as SSR/discovery.
 * No request Host inference, D1, business fetch, hydration or new origin policy. */
export async function serveStaticDocs(
  request: Request,
  assets: Fetcher,
  origin: string,
) {
  const path = new URL(request.url).pathname;
  const doc = documentation.find(
    (item) => item.path === path || item.raw === path,
  );
  const headers = new Headers(request.headers);
  if (doc) {
    headers.delete("If-None-Match");
    headers.delete("If-Modified-Since");
  }
  const native = await assets.fetch(request.url, {
    method: doc ? "GET" : request.method,
    headers: [...headers],
  });
  const response = new Response(
    [204, 304].includes(native.status) ? null : await native.arrayBuffer(),
    {
      status: native.status,
      statusText: native.statusText,
      headers: [...native.headers],
    },
  );
  if (!doc || response.status !== 200) return response;
  const head = publicHead(origin, { kind: "document", path });
  const output = canonicalHeaders(response, origin, { kind: "document", path });
  if (doc.path !== path) return output;
  const html = await output.text();
  const start = html.indexOf("<head>");
  const end = html.indexOf("</head>", start);
  if (start < 0 || end < 0) throw new Error("Invalid generated Docs head");
  // Only repository-generated static Docs are accepted here, never Agent HTML.
  const preserved = html
    .slice(start + 6, end)
    .replace(
      /<title\b[^>]*>[\s\S]*?<\/title>|<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*>|<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/gi,
      "",
    );
  const owned = `<title>${escape(head.title)}</title><meta name="description" data-forum-head="description" content="${escape(head.description ?? "")}"><link rel="canonical" data-forum-head="canonical" href="${escape(head.canonical ?? "")}">${head.representations.map((item) => `<link rel="alternate" data-forum-head="representation" type="${item.type}" href="${escape(item.href)}">`).join("")}`;
  const icons = siteIcons
    .map(
      ({ rel, href, sizes }) =>
        `<link rel="${rel}" href="${href}" sizes="${sizes}">`,
    )
    .join("");
  const social = socialMetadata(head)
    .map(({ property, name, content }) =>
      property !== undefined
        ? `<meta property="${property}" content="${escape(content)}">`
        : `<meta name="${name}" content="${escape(content)}">`,
    )
    .join("");
  output.headers.delete("ETag");
  output.headers.delete("Last-Modified");
  output.headers.delete("Content-Length");
  output.headers.set("Cache-Control", "no-store, private");
  return new Response(
    html.slice(0, start + 6) +
      preserved +
      owned +
      icons +
      social +
      html.slice(end),
    output,
  );
}
