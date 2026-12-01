// UNIT wiring only: the build and read-only transport are fixtures, and bootstrap
// fails before ANY control/native mutation. No native/terminal outcome is supplied
// or counted as provider qualification. Strict ACK behavior has its own tests and
// the complete workerd/native-D1 proof; actual provider execution stays parent-only.
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Effect, Either, Schema } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ownerBuild } from "../../apps/forum/scripts/owner-build.js";
import { bootstrapControl } from "./control-bootstrap.js";
import { Identity, failure } from "./model.js";
import {
  deniedParentExecution,
  ownerReleaseCommand,
  ParentExecution,
  type OwnerScope,
} from "./owner-executor.js";
import { remotePorts } from "./remote-release.js";
import { stopAfterAcknowledgedMigration } from "./release-qualification.js";

vi.mock("../../apps/forum/scripts/owner-build.js", async (original) => ({
  ...(await original<
    typeof import("../../apps/forum/scripts/owner-build.js")
  >()),
  ownerBuild: vi.fn(() => Effect.void),
}));
vi.mock("./control-bootstrap.js", async (original) => ({
  ...(await original<typeof import("./control-bootstrap.js")>()),
  bootstrapControl: vi.fn(() =>
    Effect.fail(failure("initialization", "unit-stop-before-control")),
  ),
}));
// Spies execute the actual factories, including the UNCHANGED strict ACK helper.
vi.mock("./remote-release.js", { spy: true });
vi.mock("./release-qualification.js", { spy: true });

const exec = promisify(execFile);
const identity = Schema.decodeUnknownSync(Identity)({
  version: 1,
  accountId: "a".repeat(32),
  workerName: "qualification-unit",
  databaseName: "qualification-unit-db",
  databaseId: "11111111-1111-1111-1111-111111111111",
  defaultOrigin: "https://qualification-unit.owner.workers.dev",
});
let state: string, scope: OwnerScope, nativePath: string, events: string[];
const nativeData = () => ({
  name: identity.workerName,
  account_id: identity.accountId,
  d1_databases: [
    {
      binding: "DB",
      database_name: identity.databaseName,
      database_id: identity.databaseId,
      migrations_dir: join(scope.repository, "apps/forum/migrations"),
    },
  ],
});
beforeEach(async () => {
  vi.clearAllMocks();
  events = [];
  state = await mkdtemp(join(tmpdir(), "wo34-owner-stop-unit-"));
  const root = join(state, "application"),
    server = join(root, "apps/forum/dist/server"),
    client = join(root, "apps/forum/dist/client"),
    migrations = join(root, "apps/forum/migrations");
  for (const path of [server, client, migrations])
    await mkdir(path, { recursive: true });
  await cp(
    join(process.cwd(), "scripts/delivery/control-migrations"),
    join(root, "scripts/delivery/control-migrations"),
    { recursive: true },
  );
  await writeFile(join(root, ".gitignore"), "apps/forum/dist/\n");
  await writeFile(
    join(migrations, "20261119101857_fixture.sql"),
    "CREATE TABLE fixture_records (id TEXT PRIMARY KEY NOT NULL);",
  );
  await writeFile(join(server, "index.js"), "export default {};\n");
  await writeFile(join(client, "unit.txt"), "NOT a complete Worker proof\n");
  await writeFile(
    join(server, "wrangler.json"),
    JSON.stringify({
      name: identity.workerName,
      main: "index.js",
      no_bundle: true,
      workers_dev: true,
      preview_urls: false,
      compatibility_date: "2026-11-02",
      compatibility_flags: ["nodejs_compat"],
      vars: {},
      secrets: { required: [] },
      assets: {
        directory: "../client",
        binding: "ASSETS",
        run_worker_first: ["/v1", "/v1/*"],
      },
      observability: {},
      d1_databases: [
        {
          binding: "DB",
          database_name: identity.databaseName,
          migrations_dir: "../../migrations",
        },
      ],
    }),
  );
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: state,
    XDG_CONFIG_HOME: state,
  };
  await exec("git", ["init", "-q"], { cwd: root, env });
  await exec("git", ["add", "."], { cwd: root, env });
  await exec(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-qm",
      "unit",
    ],
    { cwd: root, env },
  );
  scope = {
    repository: root,
    journalPath: join(state, "identity.json"),
    identity,
    sourceRevision: (
      await exec("git", ["rev-parse", "HEAD"], { cwd: root, env })
    ).stdout.trim(),
    executorRef: "trusted-parent:qualification-unit",
    operation: "update",
    grants: ["d1:read", "d1:write", "worker:read", "worker:deploy"],
  };
  await writeFile(
    scope.journalPath,
    JSON.stringify({ state: "resolved", identity }),
    { mode: 0o600 },
  );
  nativePath = join(state, "resolved.json");
  await writeFile(nativePath, JSON.stringify(nativeData()));
  // Synthetic READ responses only. All unexpected requests (especially writes)
  // fail. No call can reach the network or return a fabricated mutation result.
  vi.stubGlobal("fetch", (url: unknown, init?: RequestInit) => {
    if (typeof url !== "string" || init?.method !== "GET")
      return Promise.reject(new Error("unit forbids non-read transport"));
    events.push("read");
    const prefix = `https://api.cloudflare.com/client/v4/accounts/${identity.accountId}`;
    const result =
      url === `${prefix}/d1/database/${identity.databaseId}`
        ? { uuid: identity.databaseId, name: identity.databaseName }
        : url === `${prefix}/workers/subdomain`
          ? { subdomain: "owner" }
          : url === `${prefix}/workers/scripts/${identity.workerName}/settings`
            ? {
                bindings: [{ type: "d1", name: "DB", id: identity.databaseId }],
              }
            : undefined;
    return result === undefined
      ? Promise.reject(new Error("unexpected unit read"))
      : Promise.resolve(Response.json({ success: true, result }));
  });
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(state, { recursive: true, force: true });
});
const args = (mode: "cli" | "native", operation: "update" | "recover") => [
  mode,
  mode === "cli" ? "--identity" : "--resolved-config",
  mode === "cli" ? scope.journalPath : nativePath,
  "--operation",
  operation,
];
const parent = (
  mode: "cli" | "native",
  operation: "update" | "recover",
): typeof ParentExecution.Service => ({
  authorize: () => {
    events.push("authorize");
    const { journalPath, ...native } = scope;
    expect(journalPath).toBe(scope.journalPath);
    return Effect.succeed({ ...(mode === "cli" ? scope : native), operation });
  },
  credential: Effect.sync(() => {
    events.push("credential");
    return "synthetic-unit-only-not-a-secret";
  }),
});
const run = (
  mode: "cli" | "native",
  operation: "update" | "recover",
  access: typeof ParentExecution.Service,
) =>
  Effect.runPromise(
    Effect.either(
      ownerReleaseCommand(args(mode, operation)).pipe(
        Effect.provideService(ParentExecution, access),
      ),
    ),
  );

it.each(["cli", "native"] as const)(
  "%s denied parent cannot inspect or run the stop, build, or read credentials",
  async (mode) => {
    const result = await run(mode, "update", {
      ...deniedParentExecution,
      authorize: () => {
        events.push("authorize");
        return deniedParentExecution.authorize({
          mode,
          operation: "update",
          inputPath: "",
        });
      },
      get qualificationStopAfterMigration() {
        events.push("stop-read");
        return Effect.sync(() => {
          events.push("stop");
        });
      },
    });
    expect(Either.isLeft(result) && result.left.code).toBe(
      "owner-execution-authorization-unconfigured",
    );
    expect(events).toEqual(["authorize"]);
    expect(ownerBuild).not.toHaveBeenCalled();
    expect(stopAfterAcknowledgedMigration).not.toHaveBeenCalled();
  },
);
it.each(["cli", "native"] as const)(
  "%s actual owner update wires the strict helper lazily after admission",
  async (mode) => {
    const stopped = Effect.sync(() => {
      events.push("stop");
    });
    const result = await run(mode, "update", {
      ...parent(mode, "update"),
      get qualificationStopAfterMigration() {
        events.push("stop-read");
        return stopped;
      },
    });
    expect(Either.isLeft(result) && result.left.code).toBe(
      "unit-stop-before-control",
    );
    expect(events).toEqual([
      "authorize",
      "stop-read",
      "credential",
      "read",
      "read",
      "read",
    ]);
    expect(ownerBuild).toHaveBeenCalledTimes(1);
    expect(bootstrapControl).toHaveBeenCalledTimes(1);
    expect(remotePorts).toHaveBeenCalledTimes(1);
    expect(stopAfterAcknowledgedMigration).toHaveBeenCalledTimes(1);
    const input = vi.mocked(stopAfterAcknowledgedMigration).mock.calls[0]?.[0];
    const original = vi.mocked(remotePorts).mock.results[0];
    if (!input || original?.type !== "return")
      throw new Error("missing actual wrapper");
    expect(input.ports).toBe(original.value);
    expect(input.database.identity).toEqual(identity);
    expect(input.executorRef).toBe(scope.executorRef);
    expect(input.stopped).toBe(stopped);
    // No ACK exists: construction/preflight cannot execute the stop. Existing
    // helper tests and real local-D1 component proof exercise the post-ACK failure.
    expect(events).not.toContain("stop");
  },
);
it.each(["cli", "native"] as const)(
  "%s recover with stop is denied before build/credential/selection; never stops",
  async (mode) => {
    const result = await run(mode, "recover", {
      ...parent(mode, "recover"),
      recovery: Effect.die("must not select archive"),
      qualificationStopAfterMigration: Effect.sync(() => {
        events.push("stop");
      }),
    });
    expect(Either.isLeft(result) && result.left.code).toBe(
      "qualification-stop-update-only",
    );
    expect(events).toEqual(["authorize"]);
    expect(ownerBuild).not.toHaveBeenCalled();
    expect(stopAfterAcknowledgedMigration).not.toHaveBeenCalled();
  },
);
it.each(["update", "recover"] as const)(
  "absent seam leaves normal %s ports unwrapped",
  async (operation) => {
    const result = await run("native", operation, parent("native", operation));
    expect(Either.isLeft(result) && result.left.code).toBe(
      "unit-stop-before-control",
    );
    expect(stopAfterAcknowledgedMigration).not.toHaveBeenCalled();
    expect(remotePorts).toHaveBeenCalledTimes(1);
    const input = vi.mocked(remotePorts).mock.calls[0]?.[0];
    if (!input) throw new Error("missing actual remote ports");
    expect(input.artifact.compatibleSchemas).toEqual(
      operation === "recover" ? [input.artifact.schemaDigest] : [],
    );
  },
);
it("wrong authorized operation cannot inspect the stop or access credentials", async () => {
  const result = await run("native", "update", {
    ...parent("native", "recover"),
    get qualificationStopAfterMigration(): Effect.Effect<
      void,
      ReturnType<typeof failure>
    > {
      throw new Error("must not inspect stop before scope admission");
    },
  });
  expect(Either.isLeft(result) && result.left.code).toBe(
    "parent-execution-scope-mismatch",
  );
  expect(events).toEqual(["authorize"]);
});
it("resolved JSON cannot request the in-process stop", async () => {
  await writeFile(
    nativePath,
    JSON.stringify({ ...nativeData(), qualificationStopAfterMigration: true }),
  );
  const result = await run("native", "update", parent("native", "update"));
  expect(Either.isLeft(result) && result.left.code).toBe(
    "unit-stop-before-control",
  );
  expect(stopAfterAcknowledgedMigration).not.toHaveBeenCalled();
});
it("no new CLI stop flag or grant is accepted", async () => {
  const result = await Effect.runPromise(
    Effect.either(
      ownerReleaseCommand([
        ...args("cli", "update"),
        "--qualification-stop-after-migration",
      ]).pipe(Effect.provideService(ParentExecution, parent("cli", "update"))),
    ),
  );
  expect(Either.isLeft(result) && result.left.code).toBe(
    "release-entry-arguments-invalid",
  );
  expect(events).toEqual([]);
  expect(ownerBuild).not.toHaveBeenCalled();
});

it("wrong source cannot inspect the stop or access credentials", async () => {
  scope = { ...scope, sourceRevision: "f".repeat(40) };
  const result = await run("native", "update", {
    ...parent("native", "update"),
    get qualificationStopAfterMigration(): Effect.Effect<
      void,
      ReturnType<typeof failure>
    > {
      throw new Error("must not inspect stop before source admission");
    },
  });
  expect(Either.isLeft(result) && result.left.code).toBe(
    "parent-source-context-mismatch",
  );
  expect(events).toEqual(["authorize"]);
});
it.each(["cli", "native"] as const)(
  "actual standalone %s remains denied, even with resolved identity DATA",
  async (mode) => {
    const output = await exec(
      process.execPath,
      [
        "--import=tsx",
        "scripts/delivery/release-entry.ts",
        ...args(mode, "update"),
      ],
      {
        cwd: process.cwd(),
        env: {
          PATH: process.env.PATH ?? "",
          HOME: state,
          XDG_CONFIG_HOME: state,
        },
        timeout: 10000,
      },
    ).catch((error: unknown) =>
      Schema.decodeUnknownPromise(
        Schema.Struct({
          code: Schema.Literal(1),
          stderr: Schema.String,
        }),
      )(error),
    );
    expect("code" in output && output.code).toBe(1);
    const result = Schema.decodeUnknownSync(
      Schema.parseJson(
        Schema.Struct({
          status: Schema.Literal("installation-not-completed"),
          stage: Schema.Literal("authorization"),
          code: Schema.Literal("owner-execution-authorization-unconfigured"),
          provider: Schema.Literal("not-run"),
        }),
      ),
    )(output.stderr.trim());
    expect(result.provider).toBe("not-run");
    expect(events).toEqual([]);
    expect(stopAfterAcknowledgedMigration).not.toHaveBeenCalled();
  },
);

// Exercise the EXACT production closure captured from actual ownerReleaseCommand
// construction, not a reimplemented/exported test transport. The existing fixture
// admission still stops before bootstrap: these HTTP fixtures are NOT provider
// evidence, activation proof or complete-install qualification.
const productionReadiness = async () => {
  const result = await run("native", "update", parent("native", "update"));
  expect(Either.isLeft(result) && result.left.code).toBe(
    "unit-stop-before-control",
  );
  const input = vi.mocked(remotePorts).mock.calls[0]?.[0];
  const ports = vi.mocked(remotePorts).mock.results[0];
  if (!input || ports?.type !== "return")
    throw new Error("missing production readiness adapter");
  return { input, ports: ports.value };
};
it.each(["GET", "POST"] as const)(
  "production readiness %s names its application and preserves the request and timeout",
  async (method) => {
    const { input } = await productionReadiness();
    const payload = '{"limit":1,"q":"unit α"}';
    const request = new Request(
      `${identity.defaultOrigin}/v1/search?payload=%7B%22limit%22%3A1%7D`,
      {
        method,
        redirect: "manual",
        credentials: "omit",
        cache: "no-store",
        headers: {
          "User-Agent": "AgentForum-ReleaseVerifier/1.0",
          Accept: "application/json",
          "Content-Type": "application/json; charset=utf-8",
          "X-Unit-Preserved": "unchanged",
        },
        ...(method === "POST" ? { body: payload } : {}),
      },
    );
    const response = Response.json({ unit: "transport-only" });
    let outgoing: Request | undefined;
    const fetcher = vi.fn<typeof fetch>((incoming, init) => {
      outgoing = new Request(incoming, init);
      return Promise.resolve(response);
    });
    vi.stubGlobal("fetch", fetcher);
    const timeout = vi.spyOn(AbortSignal, "timeout");
    try {
      expect(await Effect.runPromise(input.readiness.request(request))).toBe(
        response,
      );
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(fetcher.mock.calls[0]?.[0]).toBe(request);
      expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000);
      const signal = fetcher.mock.calls[0]?.[1]?.signal;
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal?.aborted).toBe(false);
      expect(outgoing?.url).toBe(request.url);
      expect(outgoing?.method).toBe(method);
      expect(outgoing?.redirect).toBe("manual");
      expect(outgoing?.credentials).toBe("omit");
      expect(outgoing?.cache).toBe("no-store");
      expect(outgoing?.headers.get("User-Agent")).toBe(
        "AgentForum-Readiness/1.0",
      );
      expect(outgoing?.headers.get("Accept")).toBe("application/json");
      expect(outgoing?.headers.get("Content-Type")).toBe(
        "application/json; charset=utf-8",
      );
      expect(outgoing?.headers.get("X-Unit-Preserved")).toBe("unchanged");
      expect(await outgoing?.text()).toBe(method === "POST" ? payload : "");
      expect(request.headers.get("User-Agent")).toBe(
        "AgentForum-ReleaseVerifier/1.0",
      );
    } finally {
      timeout.mockRestore();
    }
  },
);
it("production readiness transport failures retain their redacted typed error", async () => {
  const { input } = await productionReadiness();
  const requests: Request[] = [];
  vi.stubGlobal("fetch", (incoming: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(incoming, init));
    return Promise.reject(new Error("UNIT-detail-must-not-escape"));
  });
  const result = await Effect.runPromise(
    Effect.either(
      input.readiness.request(
        new Request(identity.defaultOrigin, { redirect: "manual" }),
      ),
    ),
  );
  expect(Either.isLeft(result) && result.left.stage).toBe("readiness");
  expect(Either.isLeft(result) && result.left.code).toBe(
    "owner-readiness-unavailable",
  );
  expect(JSON.stringify(result)).not.toContain("UNIT-detail-must-not-escape");
  expect(requests[0]?.headers.get("User-Agent")).toBe(
    "AgentForum-Readiness/1.0",
  );
});
it.each([
  { problem: "403", expected: "required-surface-unavailable" },
  { problem: "redirect", expected: "required-surface-unavailable" },
  { problem: "incomplete-docs", expected: "incomplete-observation-or-docs" },
  {
    problem: "invalid-discovery",
    expected: "discovery-guide-or-skill-mismatch",
  },
] as const)(
  "actual production readiness remains fail-closed for $problem with its named UA",
  async ({ problem, expected }) => {
    const { input, ports } = await productionReadiness();
    const requests: Request[] = [];
    vi.stubGlobal(
      "fetch",
      (incoming: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(incoming, init);
        requests.push(request);
        if (problem === "403")
          return Promise.resolve(
            new Response("error code: 1010", { status: 403 }),
          );
        if (problem === "redirect")
          return Promise.resolve(
            Response.redirect(`${identity.defaultOrigin}/elsewhere`, 302),
          );
        const path = new URL(request.url).pathname;
        return Promise.resolve(
          new Response(
            path === "/docs/" && problem === "incomplete-docs"
              ? "<main>not a complete installation</main>"
              : path === "/" || path === "/docs/"
                ? "<main>unit surface, NOT installation proof</main>"
                : "invalid guide fixture",
          ),
        );
      },
    );
    // UNIT correlation DATA only, never a claimed provider activation receipt.
    const result = await Effect.runPromise(
      Effect.either(
        ports.readiness(input.artifact, {
          sourceRevision: input.artifact.sourceRevision,
          artifactDigest: input.artifact.artifactDigest,
          version: "unit-not-provider-evidence",
        }),
      ),
    );
    expect(Either.isLeft(result) && result.left.stage).toBe("readiness");
    expect(Either.isLeft(result) && result.left.code).toBe(expected);
    expect(requests.length).toBeGreaterThan(0);
    expect(
      requests.every(
        (request) =>
          request.headers.get("User-Agent") === "AgentForum-Readiness/1.0",
      ),
    ).toBe(true);
    expect(requests.every((request) => request.redirect === "manual")).toBe(
      true,
    );
  },
);
