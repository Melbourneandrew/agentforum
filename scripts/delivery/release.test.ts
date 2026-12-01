import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Deferred, Effect, Either, Fiber, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { discoveryResponse } from "../../apps/forum/src/discovery/responses.js";
import { Identity, failure } from "./model.js";
import {
  cliIdentity,
  decodeConfig,
  nativeIdentity,
  prepareTarget,
} from "./release-config.js";
import { Artifact, ReleaseCoordinator, ReleasePorts } from "./release-model.js";
import { release, unconfiguredCoordinator } from "./release.js";
import {
  inspectDiscovery,
  inspectReadiness,
  ReadinessHttp,
} from "./release-readiness.js";

const identity = Schema.decodeUnknownSync(Identity)({
  version: 1,
  accountId: "a".repeat(32),
  workerName: "fixture-forum",
  databaseName: "fixture-database",
  databaseId: "11111111-1111-1111-1111-111111111111",
  defaultOrigin: "https://fixture-forum.owner.workers.dev",
});
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});
const fixture = () => {
  const root = mkdtempSync(join(tmpdir(), "wo34-config-"));
  roots.push(root);
  const server = join(root, "app/dist/server"),
    assets = join(root, "app/dist/client"),
    migrations = join(root, "app/migrations"),
    output = join(root, "release.json");
  for (const path of [server, assets, migrations])
    mkdirSync(path, { recursive: true });
  writeFileSync(
    join(server, "index.js"),
    "export default {fetch(){return new Response('fixture')}}",
  );
  writeFileSync(join(assets, "llms.txt"), "not readiness proof");
  writeFileSync(join(migrations, "0000.sql"), "SELECT 1;");
  const raw = {
    name: "agent-forum",
    main: "index.js",
    no_bundle: true,
    workers_dev: false,
    preview_urls: false,
    compatibility_date: "2026-11-02",
    compatibility_flags: ["nodejs_compat"],
    vars: {},
    secrets: { required: [] },
    assets: {
      directory: "../client",
      binding: "ASSETS",
      run_worker_first: ["/v1", "/v1/*"],
      html_handling: "none",
    },
    observability: {
      enabled: true,
      logs: { enabled: true, invocation_logs: false },
    },
    d1_databases: [
      {
        binding: "DB",
        database_name: "agent-forum",
        migrations_dir: "../../migrations",
      },
    ],
    rules: [{ type: "ESModule", globs: ["**/*.js"] }],
    future_security_field: { enabled: true },
  };
  const builtConfig = join(server, "wrangler.json");
  writeFileSync(builtConfig, JSON.stringify(raw));
  const input = {
    raw,
    builtConfig,
    output,
    identity,
    sourceRevision: "b".repeat(40),
    authorizeTarget: true,
  };
  return { root, server, assets, migrations, raw, input };
};
const outcome = <A, E>(program: Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.either(program));
const code = <A>(result: Either.Either<A, { readonly code: string }>) =>
  Either.isLeft(result) ? result.left.code : "unexpected-success";

describe("WO-34 complete built target", () => {
  it("converges distinct native and WO-33 inputs without provider I/O", async () => {
    const f = fixture();
    const resolved = {
      ...f.raw,
      name: identity.workerName,
      d1_databases: [
        {
          ...f.raw.d1_databases[0],
          database_name: identity.databaseName,
          database_id: identity.databaseId,
        },
      ],
    };
    expect(
      await Effect.runPromise(
        nativeIdentity(resolved, {
          accountId: identity.accountId,
          defaultOrigin: identity.defaultOrigin,
        }),
      ),
    ).toEqual(identity);
    expect(
      await Effect.runPromise(cliIdentity({ state: "resolved", identity })),
    ).toEqual(identity);
    expect(
      Either.isLeft(
        await outcome(
          nativeIdentity(f.raw, {
            accountId: identity.accountId,
            defaultOrigin: identity.defaultOrigin,
          }),
        ),
      ),
    ).toBe(true);
    expect(Either.isLeft(await outcome(nativeIdentity(resolved, {})))).toBe(
      true,
    );
    expect(
      Either.isLeft(
        await outcome(cliIdentity({ state: "intent", target: identity })),
      ),
    ).toBe(true);
  });
  it("preserves security/telemetry and rebases the complete generated target", async () => {
    const f = fixture();
    const { target, artifact } = await Effect.runPromise(
      prepareTarget(f.input),
    );
    expect(
      Schema.decodeUnknownSync(
        Schema.Record({ key: Schema.String, value: Schema.Unknown }),
      )(target).observability,
    ).toEqual(f.raw.observability);
    expect(
      Schema.decodeUnknownSync(
        Schema.Record({ key: Schema.String, value: Schema.Unknown }),
      )(target).rules,
    ).toEqual(f.raw.rules);
    expect(
      Schema.decodeUnknownSync(
        Schema.Record({ key: Schema.String, value: Schema.Unknown }),
      )(target).future_security_field,
    ).toEqual({ enabled: true });
    expect(target.assets).toEqual({ ...f.raw.assets, directory: f.assets });
    expect(target.main).toBe(join(f.server, "index.js"));
    expect(target.d1_databases[0]).toMatchObject({
      database_id: identity.databaseId,
      database_name: identity.databaseName,
      migrations_dir: f.migrations,
    });
    expect(target.workers_dev).toBe(true);
    expect(f.raw.workers_dev).toBe(false);
    expect(artifact.sourceRevision).toBe(f.input.sourceRevision);
    expect(artifact.compatibleSchemas).toEqual([]);
    const before = artifact.artifactDigest;
    writeFileSync(join(f.assets, "llms.txt"), "changed");
    expect(
      (await Effect.runPromise(prepareTarget(f.input))).artifact.artifactDigest,
    ).not.toBe(before);
  });
  it("trusted custom canonical label retains provider identity, DB, unknown/off fields and default hosting", async () => {
    const f = fixture();
    const baseline = await Effect.runPromise(prepareTarget(f.input));
    const canonicalOrigin = "https://forum.example.com";
    const raw = {
      ...f.raw,
      vars: { CANONICAL_ORIGIN: canonicalOrigin, future_var: "unchanged" },
      observability: {
        enabled: false,
        logs: { enabled: false, persist: false, future_off: true },
        future_capture: { enabled: false },
      },
    };
    const custom = await Effect.runPromise(
      prepareTarget({ ...f.input, raw, canonicalOrigin }),
    );
    expect(custom.target.vars).toEqual(raw.vars);
    expect(
      Schema.decodeUnknownSync(
        Schema.Record({ key: Schema.String, value: Schema.Unknown }),
      )(custom.target).observability,
    ).toEqual(raw.observability);
    expect(
      Schema.decodeUnknownSync(
        Schema.Record({ key: Schema.String, value: Schema.Unknown }),
      )(custom.target).future_security_field,
    ).toEqual(f.raw.future_security_field);
    expect(custom.target.workers_dev).toBe(true);
    expect(custom.target.d1_databases).toEqual(baseline.target.d1_databases);
    expect(custom.artifact.identity).toEqual(identity);
    expect(custom.artifact.canonicalOrigin).toBe(canonicalOrigin);
    expect(baseline.artifact.canonicalOrigin).toBe(identity.defaultOrigin);
    expect(custom.artifact.artifactDigest).not.toBe(
      baseline.artifact.artifactDigest,
    );
    expect(f.raw.vars).toEqual({});
  });
  it.each([
    "http://forum.example.com",
    "https://user:pass@forum.example.com",
    "https://forum.example.com/",
    "https://forum.example.com/path",
    "https://forum.example.com?x=1",
    "https://forum.example.com#x",
    "https://forum.example.com?",
    "https://forum.example.com#",
    " https://forum.example.com",
    "https://forum.example.com\n",
    "https://FORUM.example.com",
    "https://forum.example.com:443",
    "https://forum.example.com/%2e",
    "//forum.example.com",
    "not-an-origin",
  ])(
    "rejects malformed canonical origin %j without normalization",
    async (canonicalOrigin) => {
      const f = fixture();
      expect(
        code(await outcome(prepareTarget({ ...f.input, canonicalOrigin }))),
      ).toBe("canonical-origin-invalid");
    },
  );
  it.each([{}, { canonicalOrigin: "https://approved.example.com" }])(
    "raw config cannot introduce an unapproved/conflicting canonical %j",
    async (approval) => {
      const f = fixture();
      expect(
        code(
          await outcome(
            prepareTarget({
              ...f.input,
              ...approval,
              raw: {
                ...f.raw,
                vars: { CANONICAL_ORIGIN: "https://hostile.example.com" },
              },
            }),
          ),
        ),
      ).toBe("canonical-origin-conflict");
    },
  );
  it("preserves every actual merged WO35 capture field without freezing the older root object", async () => {
    const f = fixture();
    const source = Schema.decodeUnknownSync(
      Schema.Record({ key: Schema.String, value: Schema.Unknown }),
    )(
      await Effect.runPromise(
        decodeConfig(readFileSync("wrangler.jsonc", "utf8")),
      ),
    );
    const raw = {
      ...f.raw,
      observability: source.observability,
      tail_consumers: source.tail_consumers,
      logpush: source.logpush,
    };
    const result = await Effect.runPromise(prepareTarget({ ...f.input, raw }));
    const target = Schema.decodeUnknownSync(
      Schema.Record({ key: Schema.String, value: Schema.Unknown }),
    )(result.target);
    expect(target.observability).toEqual(source.observability);
    expect(target.observability).toEqual({
      enabled: false,
      redact_query_string: true,
      issues: { enabled: false },
      logs: {
        enabled: false,
        invocation_logs: false,
        persist: false,
        destinations: [],
      },
      traces: { enabled: false, persist: false, destinations: [] },
    });
    expect(target.tail_consumers).toEqual(source.tail_consumers);
    expect(target.logpush).toEqual(source.logpush);
  });
  it("fingerprints non-JavaScript Worker modules as part of the complete artifact", async () => {
    const f = fixture();
    writeFileSync(join(f.server, "template.txt"), "before");
    const first = await Effect.runPromise(prepareTarget(f.input));
    writeFileSync(join(f.server, "template.txt"), "after");
    const second = await Effect.runPromise(prepareTarget(f.input));
    expect(second.artifact.artifactDigest).not.toBe(
      first.artifact.artifactDigest,
    );
  });
  it("fails closed for authorization, unresolved/conflicting targets and incomplete routing", async () => {
    const f = fixture();
    for (const input of [
      { ...f.input, authorizeTarget: false },
      { ...f.input, sourceRevision: "HEAD" },
      { ...f.input, raw: { ...f.raw, account_id: "c".repeat(32) } },
      {
        ...f.input,
        raw: {
          ...f.raw,
          assets: { ...f.raw.assets, run_worker_first: ["/v1/*"] },
        },
      },
      {
        ...f.input,
        raw: {
          ...f.raw,
          vars: { CANONICAL_ORIGIN: "https://foreign.example" },
        },
      },
      { ...f.input, raw: { ...f.raw, no_bundle: false } },
      { ...f.input, raw: { ...f.raw, secrets: { required: ["secret"] } } },
      {
        ...f.input,
        raw: {
          ...f.raw,
          d1_databases: [...f.raw.d1_databases, ...f.raw.d1_databases],
        },
      },
    ])
      expect(Either.isLeft(await outcome(prepareTarget(input)))).toBe(true);
  });
  it("rejects overwrites, ancestor symlinks, descendant symlinks and unsupported paths", async () => {
    const f = fixture();
    expect(
      Either.isLeft(
        await outcome(
          prepareTarget({ ...f.input, output: f.input.builtConfig }),
        ),
      ),
    ).toBe(true);
    symlinkSync(f.assets, join(f.root, "linked"));
    expect(
      Either.isLeft(
        await outcome(
          prepareTarget({
            ...f.input,
            output: join(f.root, "linked", "target.json"),
          }),
        ),
      ),
    ).toBe(true);
    symlinkSync(join(f.server, "index.js"), join(f.assets, "unsafe"));
    expect(code(await outcome(prepareTarget(f.input)))).toBe(
      "complete-artifact-unreadable",
    );
    expect(
      Either.isLeft(
        await outcome(
          prepareTarget({
            ...f.input,
            raw: { ...f.raw, build: { command: "foreign" } },
          }),
        ),
      ),
    ).toBe(true);
  });
  it("rejects dirty local source before building or opening the runtime", () => {
    const f = fixture();
    const env = {
      PATH: process.env.PATH ?? "",
      HOME: f.root,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
    };
    expect(
      spawnSync("git", ["init", "--quiet"], { cwd: f.root, env }).status,
    ).toBe(0);
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        fileURLToPath(new URL("./release-local.ts", import.meta.url)),
        "--qualify-local",
      ],
      { cwd: f.root, env, encoding: "utf8", timeout: 10000 },
    );
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr)).toEqual({
      status: "local-qualification-failed",
      step: "source-revision",
      provider: "not-run",
    });
  });
  it("parses actual JSONC without echoing invalid content", async () => {
    expect(
      await Effect.runPromise(decodeConfig('{/* source */ "name":"forum",}')),
    ).toEqual({ name: "forum" });
    expect(code(await outcome(decodeConfig("secret={broken")))).toBe(
      "invalid-wrangler-jsonc",
    );
    expect(readFileSync("wrangler.jsonc", "utf8")).toContain(
      '"workers_dev": false',
    );
  });
});

const artifact = Schema.decodeUnknownSync(Artifact)({
  identity,
  sourceRevision: "b".repeat(40),
  configPath: "/fixture/target.json",
  artifactDigest: "c".repeat(64),
  schemaDigest: "d".repeat(64),
  migrations: [],
  compatibleSchemas: [],
});
const fixtureToken = {
  ownerId: "33333333-3333-3333-3333-333333333333",
  generation: 1,
  sequence: 1,
};
const fixtureReceipt = (token: import("./release-control.js").EffectToken) => ({
  ...token,
  identity,
  sourceRevision: artifact.sourceRevision,
  artifactDigest: artifact.artifactDigest,
  operationRef: "local-fixture-only",
  outcome: "succeeded" as const,
});
const request = {
  identity,
  sourceRevision: artifact.sourceRevision,
  operation: "update",
};
const harness = (overrides: Partial<typeof ReleasePorts.Service> = {}) => {
  const events: string[] = [];
  const ports: typeof ReleasePorts.Service = {
    build: () =>
      Effect.sync(() => {
        events.push("build");
        return artifact;
      }),
    verify: () =>
      Effect.sync(() => {
        events.push("verify");
      }),
    installed: () =>
      Effect.sync(() => {
        events.push("installed");
        return {
          databaseId: identity.databaseId,
          schemaDigest: artifact.schemaDigest,
        };
      }),
    migrate: (_, token) =>
      Effect.sync(() => {
        events.push("migrate");
        return fixtureReceipt(token);
      }),
    activate: (_, token) =>
      Effect.sync(() => {
        events.push("activate");
        return {
          activation: { ...artifact, version: "fixture-version" },
          receipt: fixtureReceipt(token),
        };
      }),
    readiness: () =>
      Effect.fail(failure("readiness", "fixture-is-not-installation-proof")),
    ...overrides,
  };
  const coordinator: typeof ReleaseCoordinator.Service = {
    acquire: () =>
      Effect.succeed({
        assertHeld: Effect.void,
        arm: (kind) => Effect.succeed({ ...fixtureToken, kind }),
        terminal: () => Effect.void,
        close: (result) =>
          Effect.sync(() => {
            events.push(result);
          }),
      }),
  };
  const program = (value: unknown = request, guard = coordinator) =>
    release(value).pipe(
      Effect.provideService(ReleasePorts, ports),
      Effect.provideService(ReleaseCoordinator, guard),
    );
  const run = (value: unknown = request, guard = coordinator) =>
    outcome(program(value, guard));
  return { events, run, program };
};
describe("WO-34 fail-closed orchestration contracts (not provider proof)", () => {
  it("does nothing without approved cross-entry serialization", async () => {
    const h = harness();
    expect(code(await h.run(request, unconfiguredCoordinator))).toBe(
      "release-control-adapter-unconfigured",
    );
    expect(h.events).toEqual([]);
  });
  it("orders verification/migration/activation and never calls a fixture ready", async () => {
    const h = harness();
    expect(code(await h.run())).toBe("installation-not-ready");
    expect(h.events).toEqual([
      "build",
      "verify",
      "installed",
      "migrate",
      "installed",
      "verify",
      "activate",
      "acknowledged",
    ]);
  });
  it("never activates after migration failure and retains uncertain ownership", async () => {
    const h = harness({
      migrate: () =>
        Effect.fail(failure("initialization", "fixture-sql-error")),
    });
    expect(code(await h.run())).toBe("fixture-sql-error");
    expect(h.events).not.toContain("activate");
    expect(h.events.at(-1)).toBe("uncertain");
  });
  it("rejects wrong DB and build revision before any mutations", async () => {
    for (const overrides of [
      {
        installed: () =>
          Effect.succeed({
            databaseId: "22222222-2222-2222-2222-222222222222",
            schemaDigest: artifact.schemaDigest,
          }),
      },
      {
        build: () =>
          Effect.succeed({ ...artifact, sourceRevision: "e".repeat(40) }),
      },
    ]) {
      const h = harness(overrides);
      expect(Either.isLeft(await h.run())).toBe(true);
      expect(h.events).not.toContain("migrate");
      expect(h.events.at(-1)).toBe("acknowledged");
    }
  });
  it("does not activate after ownership is lost during final artifact verification", async () => {
    let held = true;
    let verificationCount = 0;
    const h = harness({
      verify: () =>
        Effect.sync(() => {
          verificationCount += 1;
          if (verificationCount === 2) held = false;
        }),
    });
    const coordinator: typeof ReleaseCoordinator.Service = {
      acquire: () =>
        Effect.succeed({
          arm: (kind) => Effect.succeed({ ...fixtureToken, kind }),
          terminal: () => Effect.void,
          assertHeld: Effect.suspend(() =>
            held
              ? Effect.void
              : Effect.fail(failure("deployment", "fixture-ownership-lost")),
          ),
          close: (result) =>
            Effect.sync(() => {
              h.events.push(result);
            }),
        }),
    };
    expect(code(await h.run(request, coordinator))).toBe(
      "fixture-ownership-lost",
    );
    expect(verificationCount).toBe(2);
    expect(h.events).not.toContain("activate");
    expect(h.events.at(-1)).toBe("acknowledged");
  });
  it("retains ownership when interrupted during a migration", async () => {
    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const entered = yield* Deferred.make<boolean>();
        const h = harness({
          migrate: () =>
            Deferred.succeed(entered, true).pipe(Effect.zipRight(Effect.never)),
        });
        const fiber = yield* Effect.fork(h.program());
        yield* Deferred.await(entered);
        yield* Fiber.interrupt(fiber);
        return h.events;
      }),
    );
    expect(events.at(-1)).toBe("uncertain");
    expect(events).not.toContain("activate");
  });
  it("refuses unqualified rollback without running SQL", async () => {
    const h = harness();
    expect(code(await h.run({ ...request, operation: "recover" }))).toBe(
      "rollback-schema-compatibility-unproven-roll-forward",
    );
    expect(h.events).not.toContain("migrate");
    expect(h.events).not.toContain("activate");
  });
  it("rejects an activation receipt for another artifact", async () => {
    const h = harness({
      activate: (_, token) =>
        Effect.succeed({
          activation: {
            sourceRevision: artifact.sourceRevision,
            artifactDigest: "e".repeat(64),
            version: "other",
          },
          receipt: fixtureReceipt(token),
        }),
    });
    expect(code(await h.run())).toBe("activated-artifact-mismatch");
    expect(h.events.at(-1)).toBe("uncertain");
  });
  it("surfaces typed closure failure instead of reporting ready", async () => {
    const h = harness({
      readiness: () =>
        Effect.succeed({
          sourceRevision: artifact.sourceRevision,
          artifactDigest: artifact.artifactDigest,
          defaultOrigin: identity.defaultOrigin,
          checks: {
            website: true,
            docs: true,
            discovery: true,
            contract: true,
            apiReads: true,
          },
        }),
    });
    const guard: typeof ReleaseCoordinator.Service = {
      acquire: () =>
        Effect.succeed({
          assertHeld: Effect.void,
          arm: (kind) => Effect.succeed({ ...fixtureToken, kind }),
          terminal: () => Effect.void,
          close: () =>
            Effect.fail(failure("initialization", "fixture-closure-unknown")),
        }),
    };
    expect(code(await h.run(request, guard))).toBe("fixture-closure-unknown");
  });
  it("readiness for the default origin cannot acknowledge a distinct approved canonical", async () => {
    const h = harness({
      build: () =>
        Effect.succeed({
          ...artifact,
          canonicalOrigin: "https://forum.example.com",
        }),
      readiness: () =>
        Effect.succeed({
          sourceRevision: artifact.sourceRevision,
          artifactDigest: artifact.artifactDigest,
          defaultOrigin: identity.defaultOrigin,
          checks: {
            website: true,
            docs: true,
            discovery: true,
            contract: true,
            apiReads: true,
          },
        }),
    });
    expect(code(await h.run())).toBe("readiness-artifact-or-origin-mismatch");
    expect(h.events.at(-1)).toBe("acknowledged");
  });
  it("rejects scaffold readiness through injected HTTP without ambient fetch", async () => {
    const seen: string[] = [];
    const program = inspectReadiness(
      artifact,
      { ...artifact, version: "fixture" },
      "/docs/openapi.json",
    ).pipe(
      Effect.provideService(ReadinessHttp, {
        request: (req) =>
          Effect.sync(() => {
            seen.push(new URL(req.url).pathname);
            return new Response("<main>Local D1 binding available</main>");
          }),
      }),
    );
    expect(code(await outcome(program))).toBe("incomplete-observation-or-docs");
    expect(seen).toEqual(["/", "/docs/"]);
  });
});

// These are contract-probe fixtures, not complete-product/provider acceptance.
describe("accepted Docs32 OpenAPI origin contract", () => {
  const actual = Schema.decodeUnknownSync(
    Schema.parseJson(
      Schema.Record({ key: Schema.String, value: Schema.Unknown }),
    ),
  )(readFileSync("apps/forum/public/docs/openapi.json", "utf8"));
  const probe = (
    servers: readonly { url: string }[],
    options: {
      canonicalOrigin?: string;
      renderedOrigin?: string;
      unavailableCanonical?: boolean;
      unavailableDefault?: boolean;
      response?: {
        path: string;
        method?: string;
        make: () => Response;
      };
    } = {},
  ) => {
    const origin = options.canonicalOrigin ?? identity.defaultOrigin;
    const selected = {
      ...artifact,
      ...(options.canonicalOrigin === undefined
        ? {}
        : { canonicalOrigin: options.canonicalOrigin }),
    };
    const origins: string[] = [];
    const calls: { path: string; method: string }[] = [];
    const program = inspectReadiness(selected, {
      ...selected,
      version: "local-contract-probe",
    }).pipe(
      Effect.provideService(ReadinessHttp, {
        request: (request) =>
          Effect.sync(() => {
            const path = new URL(request.url).pathname;
            calls.push({ path, method: request.method });
            const hosted = new URL(request.url).origin;
            origins.push(hosted);
            expect(request.redirect).toBe("manual");
            if (
              options.response?.path === path &&
              (options.response.method === undefined ||
                options.response.method === request.method)
            )
              return options.response.make();
            if (
              (options.unavailableCanonical &&
                hosted === options.canonicalOrigin) ||
              (options.unavailableDefault && hosted === identity.defaultOrigin)
            )
              return new Response("", { status: 503 });
            if (path === "/")
              return new Response("<main>contract probe fixture</main>");
            if (path === "/docs/")
              return new Response(
                readFileSync("apps/forum/public/docs/index.html", "utf8"),
              );
            if (path === "/llms.txt" || path === "/skill.md")
              return new Response(
                readFileSync("apps/forum/public/llms.txt", "utf8"),
              );
            if (path === "/docs/post.schema.json")
              return new Response(
                readFileSync(`apps/forum/public${path}`, "utf8"),
              );
            if (path === "/skills/agentforum/SKILL.md")
              return new Response(
                readFileSync(`apps/forum/public${path}`, "utf8"),
              );
            if (
              [
                "/v1",
                "/.well-known/api-catalog",
                "/agents.txt",
                "/agents.json",
              ].includes(path)
            )
              return discoveryResponse(path, options.renderedOrigin ?? origin);
            if (path === "/docs/openapi.json")
              return new Response(JSON.stringify({ ...actual, servers }));
            if (path === "/v1/search")
              return new Response(
                JSON.stringify({ posts: [], readCursor: "fixture-checkpoint" }),
              );
            return new Response("", { status: 404 });
          }),
      }),
    );
    return { program, calls, origins };
  };
  it("accepts genuine generated operating guidance without claiming provider or button qualification", async () => {
    const h = probe([{ url: "/" }]);
    const receipt = await Effect.runPromise(h.program);
    expect(receipt).toEqual({
      sourceRevision: artifact.sourceRevision,
      artifactDigest: artifact.artifactDigest,
      defaultOrigin: identity.defaultOrigin,
      canonicalOrigin: identity.defaultOrigin,
      checks: {
        website: true,
        docs: true,
        discovery: true,
        contract: true,
        apiReads: true,
      },
    });
    expect(h.calls.filter((call) => call.path.startsWith("/v1/"))).toEqual([
      { path: "/v1/search", method: "GET" },
      { path: "/v1/search", method: "POST" },
    ]);
  });
  it.each([
    {
      name: "explicitly incomplete Docs",
      path: "/docs/",
      make: () =>
        new Response("<main>This is not a complete installation.</main>"),
      error: "incomplete-observation-or-docs",
    },
    {
      name: "missing Docs main",
      path: "/docs/",
      make: () => new Response("Operating guide without its document main"),
      error: "incomplete-observation-or-docs",
    },
    {
      name: "provider 403 / Cloudflare 1010 on the website",
      path: "/",
      make: () => new Response("Cloudflare Error 1010", { status: 403 }),
      error: "required-surface-unavailable",
    },
    {
      name: "provider 403 on Docs",
      path: "/docs/",
      make: () => new Response("Cloudflare Error 1010", { status: 403 }),
      error: "required-surface-unavailable",
    },
    {
      name: "redirected Docs",
      path: "/docs/",
      make: () => Response.redirect(`${identity.defaultOrigin}/elsewhere`, 302),
      error: "required-surface-unavailable",
    },
    {
      name: "unavailable discovery",
      path: "/llms.txt",
      make: () => new Response("Unavailable", { status: 403 }),
      error: "discovery-unavailable",
    },
    {
      name: "malformed OpenAPI",
      path: "/docs/openapi.json",
      make: () => new Response("not JSON"),
      error: "contract-unavailable",
    },
    {
      name: "missing GET/POST contract operations",
      path: "/docs/openapi.json",
      make: () =>
        new Response(JSON.stringify({ servers: [{ url: "/" }], paths: {} })),
      error: "contract-operation-incomplete",
    },
    ...["GET", "POST"].flatMap((method) => [
      {
        name: `${method} search provider 403`,
        path: "/v1/search",
        method,
        make: () => new Response("Cloudflare Error 1010", { status: 403 }),
        error: "api-read-unavailable",
      },
      {
        name: `${method} search redirect`,
        path: "/v1/search",
        method,
        make: () =>
          Response.redirect(`${identity.defaultOrigin}/elsewhere`, 302),
        error: "api-read-unavailable",
      },
      {
        name: `${method} search malformed JSON`,
        path: "/v1/search",
        method,
        make: () => new Response("not JSON"),
        error: "api-read-invalid",
      },
      {
        name: `${method} search invalid result shape`,
        path: "/v1/search",
        method,
        make: () => new Response(JSON.stringify({ posts: [] })),
        error: "api-read-invalid",
      },
    ]),
  ])(
    "keeps $name fail-closed with current generated guidance",
    async (response) => {
      const h = probe([{ url: "/" }], { response });
      expect(code(await outcome(h.program))).toBe(response.error);
      expect(
        h.calls.every(
          (call) => !["/v1/register", "/v1/publish"].includes(call.path),
        ),
      ).toBe(true);
    },
  );
  for (const url of ["/", identity.defaultOrigin])
    it(`accepts the same-origin contract server ${url} with read-only probes`, async () => {
      const h = probe([{ url }]);
      const result = await Effect.runPromise(h.program);
      expect(result.checks.contract).toBe(true);
      expect(h.calls.filter((call) => call.path.startsWith("/v1/"))).toEqual([
        { path: "/v1/search", method: "GET" },
        { path: "/v1/search", method: "POST" },
      ]);
    });
  for (const url of [
    "//foreign.example",
    "https://foreign.example",
    `${identity.defaultOrigin}/foreign`,
    "",
    `${identity.defaultOrigin}?foreign=1`,
  ])
    it(`rejects noncanonical contract server ${url}`, async () => {
      const h = probe([{ url }]);
      expect(code(await outcome(h.program))).toBe("contract-origin-mismatch");
      expect(h.calls.some((call) => call.path.startsWith("/v1/"))).toBe(false);
    });
  it.each(["/", "https://forum.example.com"])(
    "custom canonical %s is checked at BOTH hosts with canonical descriptions",
    async (url) => {
      const canonicalOrigin = "https://forum.example.com";
      const h = probe([{ url }], { canonicalOrigin });
      const result = await Effect.runPromise(h.program);
      expect(result.defaultOrigin).toBe(identity.defaultOrigin);
      expect(result.canonicalOrigin).toBe(canonicalOrigin);
      expect([...new Set(h.origins)]).toEqual([
        identity.defaultOrigin,
        canonicalOrigin,
      ]);
      expect(h.calls.filter((call) => call.path === "/v1/search")).toHaveLength(
        4,
      );
    },
  );
  it("incomplete custom setup with NO approved canonical still qualifies default only", async () => {
    const h = probe([{ url: "/" }]);
    expect((await Effect.runPromise(h.program)).canonicalOrigin).toBe(
      identity.defaultOrigin,
    );
    expect(new Set(h.origins)).toEqual(new Set([identity.defaultOrigin]));
  });
  it("explicit custom unavailability denies ready AFTER verifying default; it does not disable hosting", async () => {
    const canonicalOrigin = "https://forum.example.com";
    const h = probe([{ url: "/" }], {
      canonicalOrigin,
      unavailableCanonical: true,
    });
    expect(code(await outcome(h.program))).toBe("required-surface-unavailable");
    expect(h.calls.filter((call) => call.path === "/v1/search")).toHaveLength(
      2,
    );
    expect(h.origins[0]).toBe(identity.defaultOrigin);
    expect(h.origins.at(-1)).toBe(canonicalOrigin);
  });
  it("custom availability cannot hide an unavailable default hosted address", async () => {
    const h = probe([{ url: "/" }], {
      canonicalOrigin: "https://forum.example.com",
      unavailableDefault: true,
    });
    expect(code(await outcome(h.program))).toBe("required-surface-unavailable");
    expect(h.origins).toEqual([identity.defaultOrigin]);
  });
  it("hostile reflected descriptions are not approved canonical metadata", async () => {
    const h = probe([{ url: "/" }], {
      canonicalOrigin: "https://forum.example.com",
      renderedOrigin: "https://hostile.example.com",
    });
    expect(code(await outcome(h.program))).toBe(
      "discovery-description-mismatch",
    );
  });
  it("default-host contract server is rejected when a different canonical was approved", async () => {
    const h = probe([{ url: identity.defaultOrigin }], {
      canonicalOrigin: "https://forum.example.com",
    });
    expect(code(await outcome(h.program))).toBe("contract-origin-mismatch");
  });
  it("malformed artifact canonical denies before readiness HTTP", async () => {
    const h = probe([{ url: "/" }], {
      canonicalOrigin: "https://forum.example.com/path",
    });
    expect(code(await outcome(h.program))).toBe("canonical-origin-invalid");
    expect(h.calls).toEqual([]);
  });
  it("rejects an invented contract path before HTTP", async () => {
    const h = probe([{ url: "/" }]);
    const result = await outcome(
      inspectReadiness(
        artifact,
        { ...artifact, version: "fixture" },
        "/invented.json",
      ).pipe(
        Effect.provideService(ReadinessHttp, {
          request: () => Effect.die("must not access HTTP"),
        }),
      ),
    );
    expect(code(result)).toBe("unsupported-contract-path");
    expect(h.calls).toEqual([]);
  });
});

// Genuine generated static representations and pure origin descriptions;
// transport injection here is a unit regression, never provider evidence.
describe("WO30 discovery readiness", () => {
  const probe = (alter?: (path: string, response: Response) => Response) => {
    const calls: string[] = [];
    const program = inspectDiscovery(identity.defaultOrigin).pipe(
      Effect.provideService(ReadinessHttp, {
        request: (request) =>
          Effect.sync(() => {
            const path = new URL(request.url).pathname;
            calls.push(`${request.method} ${path}`);
            const response =
              path === "/llms.txt" ||
              path === "/skill.md" ||
              path === "/skills/agentforum/SKILL.md" ||
              path === "/docs/post.schema.json"
                ? new Response(readFileSync(`apps/forum/public${path}`, "utf8"))
                : discoveryResponse(path, identity.defaultOrigin);
            return alter ? alter(path, response) : response;
          }),
      }),
    );
    return { program, calls };
  };
  it("accepts genuine relative guides/Skill and all four exact installation descriptions without business requests", async () => {
    const h = probe();
    await Effect.runPromise(h.program);
    expect(h.calls).toEqual([
      "GET /llms.txt",
      "GET /skill.md",
      "GET /skills/agentforum/SKILL.md",
      "GET /docs/post.schema.json",
      "GET /v1",
      "GET /.well-known/api-catalog",
      "GET /agents.txt",
      "GET /agents.json",
    ]);
  });
  it("rejects mismatched root guides", async () => {
    const h = probe((path, response) =>
      path === "/skill.md" ? new Response("foreign guide") : response,
    );
    expect(code(await outcome(h.program))).toBe(
      "discovery-guide-or-skill-mismatch",
    );
  });
  it("rejects missing portable Skill", async () => {
    const h = probe((path, response) =>
      path === "/skills/agentforum/SKILL.md"
        ? new Response(null, { status: 404 })
        : response,
    );
    expect(code(await outcome(h.program))).toBe("discovery-unavailable");
  });
  it("rejects foreign operating links even in matching guides and Skill", async () => {
    const h = probe((path, response) =>
      path === "/llms.txt" ||
      path === "/skill.md" ||
      path === "/skills/agentforum/SKILL.md"
        ? new Response(
            readFileSync(`apps/forum/public${path}`, "utf8").replaceAll(
              "](/docs/)",
              "](https://foreign.example/docs/)",
            ),
          )
        : response,
    );
    expect(code(await outcome(h.program))).toBe(
      "discovery-origin-or-inventory-failed",
    );
  });
  it("rejects missing or malformed protected Post Schema", async () => {
    for (const response of [
      new Response(null, { status: 404 }),
      new Response("{}"),
    ]) {
      const h = probe((path, original) =>
        path === "/docs/post.schema.json" ? response : original,
      );
      expect(code(await outcome(h.program))).toBe(
        response.status === 404
          ? "discovery-unavailable"
          : "discovery-post-schema-invalid",
      );
    }
  });
  it("rejects a foreign catalog description", async () => {
    const h = probe((path, response) =>
      path === "/.well-known/api-catalog"
        ? discoveryResponse(path, "https://foreign.example")
        : response,
    );
    expect(code(await outcome(h.program))).toBe(
      "discovery-description-mismatch",
    );
  });
  it("rejects wrong description media type or missing native catalog Link", async () => {
    for (const header of ["Content-Type", "Link"]) {
      const h = probe((path, response) => {
        if (path === "/agents.json") response.headers.delete(header);
        return response;
      });
      expect(code(await outcome(h.program))).toBe(
        "discovery-description-mismatch",
      );
    }
  });
});
