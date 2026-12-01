// Injected read/native ports prove ordering only; actual SQL is tested in workerd.
import { Effect, Either, Option, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { Identity, failure } from "./model.js";
import { initializeSitemaps } from "./sitemap-init.js";
import {
  inspectReadiness,
  ReadinessHttp,
  releaseVerifierUserAgent,
} from "./release-readiness.js";
import { Artifact } from "./release-model.js";
import type { ControlDatabase } from "./release-control.js";
const identity = Schema.decodeUnknownSync(Identity)({
  version: 1,
  accountId: "a".repeat(32),
  workerName: "sitemap-forum",
  databaseName: "sitemap-db",
  databaseId: "11111111-1111-1111-1111-111111111111",
  defaultOrigin: "https://sitemap-forum.owner.workers.dev",
});
const ready = [
  { kind: "authors", ready: 1 },
  { kind: "posts", ready: 1 },
];
describe("sitemap initialization uses existing native effect receipts", () => {
  it("performs no mutation for an empty ready installation", async () => {
    const db: typeof ControlDatabase.Service = {
      identity,
      query: (sql) => {
        expect(sql).toMatch(/^SELECT /);
        return Effect.succeed(ready);
      },
    };
    const result = await Effect.runPromise(
      initializeSitemaps(db, () => Effect.die("Unexpected native effect")),
    );
    expect(Option.isNone(result)).toBe(true);
  });
  it("uses only read queries and retains the last normally completed native operation receipt", async () => {
    let finished = false;
    const native: string[] = [];
    const db: typeof ControlDatabase.Service = {
      identity,
      query: (sql) => {
        expect(sql).toMatch(/^SELECT /);
        return Effect.succeed(
          finished ? ready : ready.map((row) => ({ ...row, ready: 0 })),
        );
      },
    };
    const result = await Effect.runPromise(
      initializeSitemaps(db, (kind) =>
        Effect.sync(() => {
          native.push(kind);
          if (kind === "posts") finished = true;
          return "native:" + kind;
        }),
      ),
    );
    expect(native).toEqual(["authors", "posts"]);
    expect(Option.getOrNull(result)).toBe("native:posts");
  });
  it("does not produce a terminal success receipt after an unknown native result", async () => {
    let reads = 0;
    const db: typeof ControlDatabase.Service = {
      identity,
      query: () => {
        reads++;
        return Effect.succeed(ready.map((row) => ({ ...row, ready: 0 })));
      },
    };
    const result = await Effect.runPromise(
      initializeSitemaps(db, () =>
        Effect.fail(failure("deployment", "remote-response-unknown")),
      ).pipe(Effect.either),
    );
    expect(Either.isLeft(result)).toBe(true);
    expect(reads).toBe(1);
  });
  it("rejects duplicate or missing state rows before starting any native mutation", async () => {
    for (const rows of [[], [ready[0], ready[0]]]) {
      const db: typeof ControlDatabase.Service = {
        identity,
        query: () => Effect.succeed(rows.filter((row) => row !== undefined)),
      };
      const result = await Effect.runPromise(
        initializeSitemaps(db, () =>
          Effect.die("Unexpected native effect"),
        ).pipe(Effect.either),
      );
      expect(Either.isLeft(result)).toBe(true);
    }
  });
  it("identifies the public verifier honestly and still rejects an HTTP403", async () => {
    const artifact = Schema.decodeUnknownSync(Artifact)({
      identity,
      sourceRevision: "a".repeat(40),
      configPath: "/parent/config.json",
      artifactDigest: "b".repeat(64),
      schemaDigest: "c".repeat(64),
      migrations: [],
      compatibleSchemas: [],
    });
    let observed = false;
    const result = await Effect.runPromise(
      inspectReadiness(artifact, {
        sourceRevision: artifact.sourceRevision,
        artifactDigest: artifact.artifactDigest,
        version: "injected-unit-version",
      }).pipe(
        Effect.provideService(ReadinessHttp, {
          request: (request) => {
            expect(request.headers.get("User-Agent")).toBe(
              releaseVerifierUserAgent,
            );
            expect(request.headers.has("Authorization")).toBe(false);
            expect(request.headers.has("Cookie")).toBe(false);
            observed = true;
            return Effect.succeed(new Response("Denied", { status: 403 }));
          },
        }),
        Effect.either,
      ),
    );
    expect(observed).toBe(true);
    expect(Either.isLeft(result)).toBe(true);
  });
});
