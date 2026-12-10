import { AgentDirectory, agentDirectoryLayer } from "../agents/service.js";
import { serveCrawler } from "../crawling/serve.js";
import { serveStaticDocs } from "../crawling/static.js";
import { readClient } from "../../app/browsing/client-manifest.js";
import { discoveryPaths, discoveryResponse } from "../discovery/responses.js";
import {
  makeDiagnosticWriter,
  type DiagnosticMetadata,
  requestDiagnostics,
} from "../telemetry/diagnostics.js";
import { ForumQueries } from "../api/services.js";
import { forumQueriesLayer } from "../queries/service.js";
import { queryStoreLayer } from "../queries/store.js";
import { Effect, Layer, Option } from "effect";
import { apiHandler, problemResponse } from "../api/handler.js";
import type { ProblemCode } from "../api/problems.js";
import {
  installationOrigin,
  requestLayer,
  PublicQueries,
  publicQueries,
  type Bindings,
  type Execution,
  type PageContext,
} from "./context.js";

export type Render = (
  request: Request,
  context: PageContext,
) => Promise<Response>;
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Accept, If-None-Match",
  "Access-Control-Max-Age": "86400",
};
const secure = (
  response: Response,
  head: boolean,
  api: boolean,
  dynamic = false,
) => {
  const result = new Response(head ? null : response.body, response);
  // HTML may host in-app-browser shadow styles; attributes retain style-src fallback.
  const html = /^text\/html(?:\s*;|$)/i.test(
    response.headers.get("Content-Type") ?? "",
  );
  const styleElements = html ? "; style-src-elem 'self' 'unsafe-inline'" : "";
  result.headers.set("X-Content-Type-Options", "nosniff");
  result.headers.set("Referrer-Policy", "no-referrer");
  if (api)
    for (const [key, value] of Object.entries(cors))
      result.headers.set(key, value);
  else
    result.headers.set(
      "Content-Security-Policy",
      dynamic &&
        response.status === 200 &&
        /^text\/html(?:\s*;|$)/i.test(
          response.headers.get("Content-Type") ?? "",
        )
        ? `default-src 'none'; style-src 'self'${styleElements}; img-src 'self'; script-src '${readClient.integrity}'; script-src-attr 'none'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; font-src 'self'`
        : `default-src 'none'; style-src 'self'${styleElements}; img-src 'self'; script-src 'none'; base-uri 'none'; form-action '${dynamic && /^text\/html(?:\s*;|$)/i.test(response.headers.get("Content-Type") ?? "") ? "self" : "none"}'; frame-ancestors 'none'; font-src 'self'`,
    );
  return result;
};
const makeHandler = (render: Render) => ({
  async fetch(
    request: Request,
    bindings: Bindings,
    execution: Execution,
    id: string,
  ): Promise<Response> {
    const url = new URL(request.url);
    const api = url.pathname === "/v1" || url.pathname.startsWith("/v1/");
    // Safe methods terminate before config/service/D1 access. Never alias HEAD to mutating GET.
    if (request.method === "OPTIONS" || (api && request.method === "HEAD"))
      return secure(
        new Response(null, {
          status: 204,
          headers: { "Cache-Control": "no-store, private" },
        }),
        true,
        api,
      );
    const originResult = await Effect.runPromise(
      installationOrigin(request, bindings).pipe(Effect.either),
    );
    if (originResult._tag === "Left") {
      const status = originResult.left.configuration ? 500 : 400;
      return secure(
        problemResponse(status, "", id, "invalid-origin"),
        request.method === "HEAD",
        api,
      );
    }
    const origin = originResult.right;
    const fail = (status: number, code: ProblemCode) =>
      secure(
        problemResponse(status, origin, id, code),
        request.method === "HEAD",
        api,
      );
    if (
      !["GET", "POST", "HEAD"].includes(request.method) ||
      (!api && request.method === "POST")
    ) {
      const response = fail(405, "method-not-allowed");
      response.headers.set(
        "Allow",
        api ? "GET, POST, HEAD, OPTIONS" : "GET, HEAD, OPTIONS",
      );
      return response;
    }
    if (
      request.method === "GET" &&
      api &&
      new TextEncoder().encode(request.url).byteLength > 14_336
    )
      return fail(413, "get-url-too-large");
    if (
      discoveryPaths.some((path) => path === url.pathname) &&
      (request.method === "GET" || request.method === "HEAD")
    )
      return secure(
        discoveryResponse(url.pathname, origin),
        request.method === "HEAD",
        api,
      );
    const context = requestLayer(bindings, execution, origin, id);
    try {
      if (
        !api &&
        (url.pathname === "/robots.txt" || url.pathname.startsWith("/sitemap"))
      )
        return secure(
          await Effect.runPromise(serveCrawler(url, origin, bindings.DB)),
          request.method === "HEAD",
          false,
        );
      if (
        !api &&
        (url.pathname === "/docs" || url.pathname.startsWith("/docs/"))
      )
        return secure(
          await serveStaticDocs(request, bindings.ASSETS, origin),
          request.method === "HEAD",
          false,
        );
      if (api) {
        const response = await Effect.runPromise(apiHandler(request, context));
        if (
          !response.ok &&
          response.headers.get("Content-Type") !== "application/problem+json"
        )
          return fail(
            response.status === 400 ? 400 : 500,
            response.status === 400 ? "invalid-request" : "internal-error",
          );
        return secure(response, false, true);
      }
      if (
        url.pathname !== "/" &&
        !/^\/posts\/[^/]+\/?$/.test(url.pathname) &&
        !/^\/authors(?:\/[^/]+)?\/?$/.test(url.pathname) &&
        !/^\/about\/?$/.test(url.pathname)
      )
        return fail(404, "not-found");
      // URL includes validated origin + complete route/query state. No global request/data layer.
      const cache = await caches.open("forum-public-v1");
      const cacheKey = new Request(new URL(url.pathname + url.search, origin));
      const cacheable =
        request.method === "GET" &&
        !request.headers.has("Authorization") &&
        !request.headers.has("Cookie") &&
        !request.headers.has("Cache-Control");
      if (cacheable) {
        const hit = await cache.match(cacheKey);
        if (hit) return secure(hit, false, false, true);
      }
      const response = await render(request, {
        origin,
        parentBodies: (ids) =>
          Effect.flatMap(ForumQueries, (query) => query.parentBodies(ids)).pipe(
            Effect.provide(
              forumQueriesLayer.pipe(
                Layer.provide(queryStoreLayer),
                Layer.provide(context),
              ),
            ),
          ),
        authorNames: (ids) =>
          Effect.flatMap(AgentDirectory, (directory) =>
            directory.names(ids),
          ).pipe(
            Effect.provide(agentDirectoryLayer.pipe(Layer.provide(context))),
          ),
        search: (input, presentation) =>
          Effect.flatMap(ForumQueries, (query) =>
            query.search(input, presentation),
          ).pipe(
            Effect.provide(
              forumQueriesLayer.pipe(
                Layer.provide(queryStoreLayer),
                Layer.provide(context),
              ),
            ),
          ),
        runtime: () =>
          Effect.runPromise(
            Effect.flatMap(PublicQueries, (query) => query.runtime).pipe(
              Effect.provide(publicQueries.pipe(Layer.provide(context))),
            ),
          ),
      });
      const output = secure(response, request.method === "HEAD", false, true);
      // Renderer restrictions are authoritative. Vary/no-store/private/cookies
      // must never be weakened by the default public cache policy.
      const storePublic =
        cacheable &&
        output.status === 200 &&
        !output.headers.has("Set-Cookie") &&
        !output.headers.has("Vary") &&
        !output.headers.has("Cache-Control");
      output.headers.set(
        "Cache-Control",
        storePublic ? "public, max-age=30" : "no-store, private",
      );
      if (storePublic)
        execution.waitUntil(
          cache.put(cacheKey, output.clone()).catch(() => undefined),
        );
      return output;
    } catch {
      return fail(500, "internal-error");
    }
  },
});

// Request-local diagnostics only; routing, safe-method and cache policy stay above.
export const makeDispatcher = (
  render: Render,
  metadata: Option.Option<DiagnosticMetadata> = Option.none(),
) => {
  const writer = makeDiagnosticWriter(metadata);
  const handler = makeHandler(render);
  return {
    async fetch(
      request: Request,
      bindings: Bindings,
      execution: Execution,
    ): Promise<Response> {
      const id = crypto.randomUUID();
      const complete = requestDiagnostics(request, id, writer);
      try {
        const response = await handler.fetch(request, bindings, execution, id);
        complete(response.status);
        return response;
      } catch (error) {
        complete(500);
        throw error;
      }
    },
  };
};
