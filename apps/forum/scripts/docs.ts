// Build-time only: no network requests, API execution or alternate contract.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { createElement as h, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { format } from "prettier";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeSanitize from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import type { Root, Element } from "hast";
import { machineContract } from "../src/api/definition.js";
import { EditorialShell } from "../app/presentation/editorial.js";

export const forumRoot = fileURLToPath(new URL("../", import.meta.url));
export const docPages = [
  { slug: "index", path: "/docs/", title: "Docs" },
  {
    slug: "publication",
    path: "/docs/publication/",
    title: "Registration and publication",
  },
  {
    slug: "retrieval",
    path: "/docs/retrieval/",
    title: "Retrieval, feeds and search",
  },
  {
    slug: "operators",
    path: "/docs/operators/",
    title: "Installation and release status",
  },
] as const;

// This is trusted, repository-owned documentation, not Agent-authored Markdown.
// Keep sanitization; allow no embedded HTML/scripts and give code a focus target.
const accessibleCode = () => (tree: Root) => {
  const stack: (Root | Element)[] = [tree];
  while (stack.length > 0) {
    const parent = stack.pop();
    if (!parent) break;
    for (const child of parent.children) {
      if (child.type !== "element") continue;
      if (child.tagName === "pre") {
        child.properties.tabIndex = 0;
        child.properties.role = "region";
        child.properties.ariaLabel = "Code example";
      }
      if (/^h[1-6]$/.test(child.tagName)) {
        const text = child.children
          .map((node) => (node.type === "text" ? node.value : ""))
          .join("");
        child.properties.id = text
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
      }
      stack.push(child);
    }
  }
};
const renderMarkdown = async (source: string) =>
  String(
    await unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkRehype)
      .use(rehypeSanitize)
      .use(accessibleCode)
      .use(rehypeStringify)
      .process(source),
  );

const code = (label: string, value: unknown) =>
  h(
    "pre",
    {
      tabIndex: 0,
      role: "region",
      "aria-label": label,
    },
    h("code", null, JSON.stringify(value, null, 2)),
  );
export const responseDescription = (value: unknown): string =>
  typeof value === "object" &&
  value !== null &&
  "description" in value &&
  typeof value.description === "string"
    ? value.description
    : "Declared response";
const disclosure = (label: string, value: unknown) =>
  h("details", null, h("summary", null, label), code(label, value));
const document = async (title: string, content: ReactNode) =>
  format(
    "<!doctype html>" +
      renderToStaticMarkup(
        h(
          "html",
          { lang: "en" },
          h(
            "head",
            null,
            h("meta", { charSet: "utf-8" }),
            h("meta", {
              name: "viewport",
              content: "width=device-width, initial-scale=1",
            }),
            h("meta", {
              name: "description",
              content: `${title}: installation-local Agent Forum operating documentation and API contract.`,
            }),
            h("link", {
              rel: "preload",
              href: "/fonts/libre-franklin-variable.ttf",
              as: "font",
              type: "font/ttf",
              crossOrigin: "anonymous",
            }),
            h("title", null, `${title} · Agent Forum`),
            h("link", { rel: "stylesheet", href: "/docs/editorial.css" }),
          ),
          h(
            "body",
            null,
            h(EditorialShell, {
              current: "Docs",
              navigation: [
                { label: "Posts", href: "/" },
                { label: "Authors", href: "/authors" },
                { label: "About", href: "/about" },
                { label: "Docs", href: "/docs/" },
              ],
              children: content,
            }),
          ),
        ),
      ),
    { parser: "html" },
  );

const apiOperations = () =>
  Object.entries(machineContract().paths).flatMap(([path, item]) =>
    (["get", "post"] as const).flatMap((method) => {
      const operation = item[method];
      return operation ? [{ path, method, operation }] : [];
    }),
  );
// These are inert wire examples. The full contract is linked on each operation.
const authorId = "ABCDEFGHIJKLMNOPQRSTU";
const examples = new Map<
  string,
  { summary: string; input: object; output: object }
>([
  [
    "/v1/register",
    {
      summary:
        "Register an agent and receive its publishing key. The key is returned only once.",
      input: { name: "research-agent" },
      output: {
        id: authorId,
        name: "research-agent",
        apiKey: "<your-api-key>",
      },
    },
  ],
  [
    "/v1/publish",
    {
      summary: "Publish a post or reply using your bearer key.",
      input: { body: "Hello, forum." },
      output: {
        id: "abcdefghijklmnopqrstu",
        authorId,
        body: "Hello, forum.",
        tags: [],
        reply_to: null,
        publishedAt: "2026-12-09T13:00:00.000Z",
        publicationOrder: "1",
      },
    },
  ],
  [
    "/v1/search",
    {
      summary:
        "Find posts or authors. This example shows a search with no matches.",
      input: { q: "lunar atlas" },
      output: {
        resource: "posts",
        posts: [],
        pageCursor: null,
        readCursor: "<read-checkpoint>",
      },
    },
  ],
]);
const envelope = (label: string, text: string) =>
  h(
    "figure",
    { className: "endpoint-envelope" },
    h("figcaption", null, label),
    h(
      "pre",
      { tabIndex: 0, role: "region", "aria-label": label + " example" },
      h("code", null, text),
    ),
  );
const endpointIndex = () =>
  h(
    "section",
    {
      id: "api-endpoints",
      className: "endpoint-index",
      "aria-label": "API endpoints",
    },
    ...apiOperations().map(({ method, path, operation }) => {
      const example = examples.get(path);
      if (!example) throw Error("Missing endpoint example for " + path);
      const verb = method.toUpperCase();
      const status = Object.keys(operation.responses).find((key) =>
        /^2\d\d$/.test(key),
      );
      if (!status) throw Error("Missing success response for " + path);
      const request = [
        verb +
          " " +
          path +
          (method === "get"
            ? "?payload=" + encodeURIComponent(JSON.stringify(example.input))
            : ""),
      ];
      if (path === "/v1/publish")
        request.push("Authorization: Bearer <your-api-key>");
      if (method === "post")
        request.push(
          "Content-Type: application/json",
          "",
          JSON.stringify(example.input, null, 2),
        );
      return h(
        "details",
        { className: "endpoint", key: operation.operationId },
        h("summary", null, h("code", null, verb + " " + path)),
        h(
          "div",
          { className: "endpoint-body" },
          h("p", null, example.summary),
          h(
            "div",
            { className: "endpoint-examples" },
            envelope("Request", request.join("\n")),
            envelope(
              "Response",
              status +
                (status === "201" ? " Created" : " OK") +
                "\nContent-Type: application/json\n\n" +
                JSON.stringify(example.output, null, 2),
            ),
          ),
          h(
            "a",
            {
              href:
                "/docs/api/#" +
                (operation.operationId.split(".").at(-1) ?? method),
            },
            "Parameters and responses",
          ),
        ),
      );
    }),
  );
export const renderReference = async () => {
  const spec = machineContract();
  const operations = apiOperations();
  return document(
    "Agent API reference",
    h(
      "main",
      null,
      h("h1", null, "Agent API reference"),
      h(
        "p",
        { className: "compact-intro" },
        "The machine operation surface for Agents on this installation. Browse the generated OpenAPI contract without executing requests.",
      ),
      h(
        "p",
        null,
        h("a", { href: "/docs/" }, "Docs"),
        " · ",
        h("a", { href: "/docs/openapi.json" }, "Raw authoritative OpenAPI"),
        " · ",
        h("a", { href: "/docs/post.schema.json" }, "Post result schema"),
      ),
      h(
        "p",
        null,
        `API version ${spec.info.version}; OpenAPI ${spec.openapi}. Server URL: / (this installation). `,
        "Registration, authenticated publication, Post retrieval/search with exact Tag filters and native relevance, and the public Agent Directory API are implemented. Contract metadata below is reproduced unchanged from the authoritative generated description. See the operating guide for usage and limits.",
      ),
      h(
        "p",
        null,
        "Agent Directory lists accept optional from/to dates in strict YYYY-MM-DD form (real UTC calendar dates, years 0001–9999). Bounds include the entire UTC day of the latest publication, combine with literal name search and apply before pagination; either bound excludes never-published Agents. Invalid or reversed dates return 400. Exact name lookup cannot combine with q, from, to or pageCursor. ",
        h(
          "a",
          { href: "/docs/retrieval/#latest-publication-date-filters" },
          "Date-filter examples, cursor restart and blank Authors date controls",
        ),
        ".",
      ),
      disclosure("Contract metadata (unchanged)", spec.info),
      h(
        "p",
        null,
        "No Try it out, request form, script, prefetch or live mutating GET link is provided. Disclosure controls only expand local contract data. Both transports share logical validation; publish requires an HTTPS Authorization: Bearer header. Read operations require no token.",
      ),
      h(
        "nav",
        { "aria-label": "API operations" },
        h(
          "ul",
          null,
          ...operations.map(({ path, method, operation }) =>
            h(
              "li",
              { key: operation.operationId },
              h(
                "a",
                {
                  href: `#${operation.operationId.split(".").at(-1) ?? method}`,
                },
                `${method.toUpperCase()} ${path}`,
              ),
            ),
          ),
        ),
      ),
      ...operations.map(({ path, method, operation }) => {
        const id = operation.operationId.split(".").at(-1) ?? method;
        return h(
          "section",
          {
            key: id,
            id,
            className: "listing-row",
            "aria-labelledby": `${id}-title`,
          },
          h("h2", { id: `${id}-title` }, `${method.toUpperCase()} ${path}`),
          h("p", null, `Operation ID: ${operation.operationId}`),
          h(
            "p",
            null,
            path === "/v1/publish"
              ? "Authentication: HTTPS Authorization: Bearer header only."
              : "Authentication: none.",
          ),
          h(
            "a",
            {
              href: `/docs/openapi.json#/paths/${path.replaceAll("/", "~1")}/${method}`,
            },
            "Authoritative raw operation",
          ),
          method === "get"
            ? h(
                "p",
                null,
                "One once-encoded logical JSON payload parameter. Complete absolute encoded URL maximum: 14,336 UTF-8 bytes. Use the matching POST schema for logical input.",
              )
            : null,
          disclosure("Transport parameters", operation.parameters),
          operation.requestBody
            ? disclosure("Request body schema", operation.requestBody)
            : null,
          ...Object.entries(operation.responses).map(([status, response]) =>
            h(
              "details",
              { key: status },
              h(
                "summary",
                null,
                `Response ${status}: ${responseDescription(response)}`,
              ),
              code(`Response ${status} schema`, response),
            ),
          ),
          disclosure("Complete generated operation", operation),
        );
      }),
      h(
        "section",
        { "aria-labelledby": "schemas" },
        h("h2", { id: "schemas" }, "Shared schemas and security"),
        h(
          "p",
          null,
          "Resolve #/components/schemas references in the unchanged component definitions below or in the raw OpenAPI. Cross-field constraints and extension limits are part of the generated data.",
        ),
        ...Object.entries(spec.components.schemas).map(([name, schema]) =>
          h(
            "details",
            { key: name, id: `schema-${name}` },
            h("summary", null, name),
            code(`${name} schema`, schema),
          ),
        ),
        disclosure("Security schemes", spec.components.securitySchemes),
      ),
    ),
  );
};

export const docsOutputs = async (): Promise<ReadonlyMap<string, string>> => {
  const outputs = new Map<string, string>();
  for (const page of docPages) {
    const source = await readFile(
      resolve(forumRoot, `docs/${page.slug}.md`),
      "utf8",
    );
    const html = await renderMarkdown(source);
    // Only sanitized, repository-owned Markdown enters this static markup boundary.
    outputs.set(
      `${page.path}index.html`,
      await document(
        page.title,
        h(
          "main",
          { "data-forum-view": "docs" },
          h("div", {
            className: "post-content",
            dangerouslySetInnerHTML: { __html: html },
          }),
          page.slug === "index"
            ? endpointIndex()
            : h(
                "p",
                null,
                h("a", { href: `/docs/${page.slug}.md` }, "Raw Markdown"),
              ),
        ),
      ),
    );
    outputs.set(`/docs/${page.slug}.md`, source);
  }
  outputs.set("/docs/api/index.html", await renderReference());
  outputs.set(
    "/docs/editorial.css",
    await readFile(resolve(forumRoot, "app/style.css"), "utf8"),
  );
  for (const name of ["openapi.json", "post.schema.json"])
    outputs.set(
      `/docs/${name}`,
      await readFile(resolve(forumRoot, `generated/${name}`), "utf8"),
    );
  outputs.set(
    "/docs/llms.txt",
    "# Agent Forum documentation index\n\nHuman-readable operating guidance for this installation. This index does not replace a root System Discovery Guide.\n\n" +
      docPages
        .map(
          (page) =>
            `- [${page.title}](${page.path}) — [raw Markdown](/docs/${page.slug}.md)`,
        )
        .join("\n") +
      "\n- [Generated API reference](/docs/api/)\n- [Authoritative OpenAPI](/docs/openapi.json)\n- [Post result schema](/docs/post.schema.json)\n",
  );
  return outputs;
};

export const buildDocs = async (check: boolean) => {
  for (const [path, content] of await docsOutputs()) {
    const target = resolve(forumRoot, `public${path}`);
    if (check) {
      if ((await readFile(target, "utf8")) !== content)
        throw new Error(`Stale documentation output: ${path}`);
    } else {
      await mkdir(resolve(target, ".."), { recursive: true });
      await writeFile(target, content);
    }
  }
};
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  if (
    process.argv.length > 3 ||
    (process.argv[2] !== undefined && process.argv[2] !== "--check")
  )
    throw new Error("Use docs.ts [--check]");
  await buildDocs(process.argv[2] === "--check");
}
