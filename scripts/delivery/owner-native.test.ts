// Local admission/data fixtures only; no provider, credential or button proof.
// Real supported-source IPC and native-D1 lifecycle are in recovery-native.test.
import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Effect, Either, Schema } from "effect";
import { expect, it } from "vitest";
import { Identity, failure } from "./model.js";
import {
  ParentExecution,
  deniedParentExecution,
  ownerReleaseCommand,
  type NativeOwnerScope,
  type OwnerScope,
} from "./owner-executor.js";
import { readNativeInput } from "./owner-handoff.js";
const exec = promisify(execFile);
const identity = Schema.decodeUnknownSync(Identity)({
  version: 1,
  accountId: "a".repeat(32),
  workerName: "native-unit-forum",
  databaseName: "native-unit-db",
  databaseId: "11111111-1111-1111-1111-111111111111",
  defaultOrigin: "https://native-unit-forum.owner.workers.dev",
});
const resolved = (migrations: string) => ({
  name: identity.workerName,
  account_id: identity.accountId,
  d1_databases: [
    {
      binding: "DB",
      database_name: identity.databaseName,
      database_id: identity.databaseId,
      migrations_dir: migrations,
    },
  ],
});
it.each(["missing", "denied", "json-claims-authority"])(
  "%s parent never opens native input/credential",
  async (problem) => {
    let credentials = 0,
      authorizations = 0;
    const program = ownerReleaseCommand([
      "native",
      "--resolved-config",
      '{"authorized":true,"grants":["worker:deploy"]}',
    ]);
    const supplied =
      problem === "missing"
        ? program.pipe(
            Effect.provideService(ParentExecution, deniedParentExecution),
          )
        : program.pipe(
            Effect.provideService(ParentExecution, {
              ...deniedParentExecution,
              authorize: () => {
                authorizations++;
                return Effect.fail(failure("authorization", "denied"));
              },
              credential: Effect.sync(() => {
                credentials++;
                return "must-not-open";
              }),
            }),
          );
    // Standalone entry explicitly supplies this denied service when no parent exists.
    const exit = await Effect.runPromiseExit(supplied);
    expect(exit._tag).toBe("Failure");
    expect(credentials).toBe(0);
    expect(authorizations).toBe(problem === "missing" ? 0 : 1);
  },
);
it.each([
  "operation",
  "cli-scope",
  "cli-journal-data",
  "missing-grants",
  "missing-d1-read",
  "missing-d1-write",
  "missing-worker-read",
  "missing-worker-deploy",
  "source",
  "dirty",
  "repository-symlink",
  "file-symlink",
  "parent-symlink",
  "directory",
  "missing-file",
  "empty-path",
  "bad-json",
  "json-null",
  "untrusted-scope-json",
  "foreign-account",
  "foreign-uuid",
  "foreign-name",
  "foreign-worker",
  "foreign-origin",
  "unresolved",
  "extra-db",
  "unsupported-source",
])("native %s denies before credential/provider", async (problem) => {
  const state = await mkdtemp(join(tmpdir(), "wo34-native-admission-"));
  const root = join(state, "application"),
    path = join(state, "resolved.json");
  const env = {
    PATH: process.env.PATH ?? "",
    HOME: state,
    XDG_CONFIG_HOME: state,
  };
  try {
    await mkdir(root);
    await exec("git", ["init", "-q"], { cwd: root, env });
    await writeFile(
      join(root, "source.txt"),
      "approved fixture (not a supported build)",
    );
    await exec("git", ["add", "."], { cwd: root, env });
    await exec(
      "git",
      [
        "-c",
        "user.name=NativeFixture",
        "-c",
        "user.email=fixture@example.invalid",
        "commit",
        "-qm",
        "fixture",
      ],
      { cwd: root, env },
    );
    const revision = (
      await exec("git", ["rev-parse", "HEAD"], { cwd: root, env })
    ).stdout.trim();
    const raw = resolved(join(root, "apps/forum/migrations"));
    const binding = raw.d1_databases[0];
    if (!binding) throw new Error("missing fixture binding");
    if (problem === "foreign-account") raw.account_id = "b".repeat(32);
    if (problem === "foreign-uuid")
      binding.database_id = "22222222-2222-2222-2222-222222222222";
    if (problem === "foreign-name") binding.database_name = "foreign-db";
    if (problem === "foreign-worker") raw.name = "foreign-worker";
    if (problem === "unresolved") binding.database_id = "";
    if (problem === "extra-db") raw.d1_databases.push({ ...binding });
    await writeFile(
      path,
      problem === "bad-json"
        ? "{"
        : problem === "json-null"
          ? "null"
          : problem === "cli-journal-data"
            ? JSON.stringify({ state: "resolved", identity })
            : problem === "untrusted-scope-json"
              ? JSON.stringify({
                  identity,
                  grants: ["worker:deploy"],
                  authorized: true,
                })
              : JSON.stringify(raw),
    );
    let input = path,
      repository = root;
    if (problem === "dirty")
      await writeFile(join(root, "source.txt"), "unapproved change");
    if (problem === "repository-symlink") {
      repository = join(state, "linked-repo");
      await symlink(root, repository);
    }
    if (problem === "file-symlink") {
      input = join(state, "linked.json");
      await symlink(path, input);
    }
    if (problem === "parent-symlink") {
      await symlink(state, join(state, "linked-parent"));
      input = join(state, "linked-parent/resolved.json");
    }
    if (problem === "directory") input = state;
    if (problem === "missing-file") input = join(state, "absent.json");
    if (problem === "empty-path") input = "";
    const native: NativeOwnerScope = {
      repository,
      identity:
        problem === "foreign-origin"
          ? { ...identity, defaultOrigin: "https://foreign.owner.workers.dev" }
          : identity,
      sourceRevision: problem === "source" ? "f".repeat(40) : revision,
      executorRef: "trusted-parent:native-unit",
      operation: problem === "operation" ? "recover" : "update",
      grants:
        problem === "missing-grants"
          ? []
          : (
              ["d1:read", "d1:write", "worker:read", "worker:deploy"] as const
            ).filter(
              (grant) => `missing-${grant.replace(":", "-")}` !== problem,
            ),
    };
    const context: NativeOwnerScope | OwnerScope =
      problem === "cli-scope" ? { ...native, journalPath: path } : native;
    let credentials = 0,
      authorizations = 0;
    const result = await Effect.runPromise(
      Effect.either(
        ownerReleaseCommand(["native", "--resolved-config", input]).pipe(
          Effect.provideService(ParentExecution, {
            authorize: (entry) => {
              authorizations++;
              expect(entry.mode).toBe("native");
              return Effect.succeed(context);
            },
            credential: Effect.suspend(() => {
              credentials++;
              return Effect.fail(failure("authorization", "must-not-open"));
            }),
          }),
        ),
      ),
    );
    expect(Either.isLeft(result)).toBe(true);
    if (Either.isLeft(result))
      expect(result.left.code).not.toBe("must-not-open");
    expect(authorizations).toBe(1);
    expect(credentials).toBe(0);
    expect(await readFile(path, "utf8")).toBe(
      problem === "bad-json"
        ? "{"
        : problem === "json-null"
          ? "null"
          : problem === "cli-journal-data"
            ? JSON.stringify({ state: "resolved", identity })
            : problem === "untrusted-scope-json"
              ? JSON.stringify({
                  identity,
                  grants: ["worker:deploy"],
                  authorized: true,
                })
              : JSON.stringify(raw),
    );
  } finally {
    await rm(state, { recursive: true, force: true });
  }
});
it("native DATA preserves UUID, rejects explicit capture/canonical/migration drift and repeats byte/path checks", async () => {
  const state = await mkdtemp(join(tmpdir(), "wo34-native-data-"));
  try {
    const path = join(state, "resolved.json"),
      migrations = join(state, "migrations");
    const raw = resolved(migrations);
    const target = {
      name: identity.workerName,
      account_id: identity.accountId,
      main: "/never-read-worker.js",
      workers_dev: true,
      vars: { CANONICAL_ORIGIN: identity.defaultOrigin },
      assets: { directory: "/never-read-assets" },
      d1_databases: raw.d1_databases,
      observability: {
        enabled: false,
        logs: { enabled: false, invocation_logs: false },
      },
    };
    await writeFile(path, JSON.stringify(raw));
    const admitted = await Effect.runPromise(readNativeInput(path, identity));
    expect(admitted.identity).toEqual(identity);
    await Effect.runPromise(admitted.verifyPrepared(target));
    await Effect.runPromise(admitted.verify);
    await writeFile(path, `${JSON.stringify(raw)}\n`);
    const drift = await Effect.runPromise(Effect.either(admitted.verify));
    expect(Either.isLeft(drift) && drift.left.code).toBe(
      "native-input-changed",
    );
    for (const change of [
      { observability: { enabled: true } },
      { observability: { ...target.observability, unknownCapture: true } },
      { vars: { CANONICAL_ORIGIN: "https://foreign.example" } },
      {
        d1_databases: [
          { ...raw.d1_databases[0], migrations_dir: "/foreign/migrations" },
        ],
      },
    ]) {
      await writeFile(path, JSON.stringify({ ...raw, ...change }));
      const data = await Effect.runPromise(readNativeInput(path, identity));
      const denied = await Effect.runPromise(
        Effect.either(data.verifyPrepared(target)),
      );
      expect(Either.isLeft(denied) && denied.left.code).toBe(
        "native-config-policy-conflict",
      );
    }
    await rm(path);
    await symlink(join(state, "absent.json"), path);
    expect(
      Either.isLeft(await Effect.runPromise(Effect.either(admitted.verify))),
    ).toBe(true);
  } finally {
    await rm(state, { recursive: true, force: true });
  }
});

it("CLI cannot use a journal-free native scope as retained-journal authority", async () => {
  let credentials = 0;
  const native: NativeOwnerScope = {
    repository: "/not-opened/source",
    identity,
    sourceRevision: "a".repeat(40),
    executorRef: "trusted-parent:native-only",
    operation: "update",
    grants: ["d1:read", "d1:write", "worker:read", "worker:deploy"],
  };
  const result = await Effect.runPromise(
    Effect.either(
      ownerReleaseCommand([
        "cli",
        "--identity",
        "/not-opened/native-config.json",
      ]).pipe(
        Effect.provideService(ParentExecution, {
          authorize: () => Effect.succeed(native),
          credential: Effect.suspend(() => {
            credentials++;
            return Effect.fail(failure("authorization", "must-not-open"));
          }),
        }),
      ),
    ),
  );
  expect(Either.isLeft(result) && result.left.code).toBe(
    "parent-execution-scope-mismatch",
  );
  expect(credentials).toBe(0);
});

it("retains literal native bytes rather than UTF-8 replacement equivalence", async () => {
  const state = await mkdtemp(join(tmpdir(), "wo34-native-utf8-"));
  try {
    const path = join(state, "resolved.json");
    const raw = JSON.stringify({
      ...resolved(join(state, "migrations")),
      unused: "\ufffd",
    });
    await writeFile(path, raw);
    const admitted = await Effect.runPromise(readNativeInput(path, identity));
    // These bytes decode to the SAME replacement text in Node's forgiving
    // decoder, but are not valid UTF-8 and are not the admitted file bytes.
    const invalid = Buffer.concat([
      Buffer.from(raw.slice(0, raw.indexOf("\ufffd"))),
      Buffer.from([0xff]),
      Buffer.from(raw.slice(raw.indexOf("\ufffd") + 1)),
    ]);
    expect(invalid.toString("utf8")).toBe(raw);
    await writeFile(path, invalid);
    const changed = await Effect.runPromise(Effect.either(admitted.verify));
    expect(Either.isLeft(changed) && changed.left.code).toBe(
      "native-input-changed",
    );
    const rejected = await Effect.runPromise(
      Effect.either(readNativeInput(path, identity)),
    );
    expect(Either.isLeft(rejected) && rejected.left.code).toBe(
      "native-config-invalid",
    );
  } finally {
    await rm(state, { recursive: true, force: true });
  }
});
