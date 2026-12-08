import { describe, expect, it } from "vitest";
import { verificationGate, verificationPlan } from "./ci-plan";

describe("risk-based verification selection", () => {
  it.each(["pull_request", "push", "merge_group"])(
    "retains fast product verification without release-only work for %s presentation changes",
    (event) => {
      expect(
        verificationPlan(event, [
          "apps/forum/app/style.css",
          "apps/forum/test/feed-presentation.test.ts",
          "AGENTS.md",
          "apps/forum/scripts/behavior-smoke.ts",
        ]).release,
      ).toBe(false);
    },
  );
  it.each([
    ".github/workflows/bootstrap.yml",
    "package.json",
    "pnpm-lock.yaml",
    "scripts/verify.ts",
    "scripts/delivery/release.ts",
    "apps/forum/src/api/query.ts",
    "apps/forum/migrations/0001.sql",
    "apps/forum/vitest.config.mts",
    "wrangler.jsonc",
    "unclassified.file",
    "apps/forum/app/../src/runtime.ts",
    "apps\\forum\\app\\style.css",
  ])("requires release checks for %s", (path) => {
    expect(
      verificationPlan("pull_request", ["apps/forum/app/style.css", path])
        .release,
    ).toBe(true);
  });
  it.each([null, []])("fails closed for absent comparison %j", (paths) => {
    expect(verificationPlan("pull_request", paths).release).toBe(true);
  });
  it.each(["workflow_dispatch", "release", "unknown"])(
    "requires the complete path for %s",
    (event) => {
      expect(
        verificationPlan(event, ["apps/forum/app/style.css"]).release,
      ).toBe(true);
    },
  );
  it("does not fast-path a rename out of a core boundary", () => {
    expect(
      verificationPlan("pull_request", [
        "apps/forum/src/runtime.ts",
        "apps/forum/app/runtime.ts",
      ]).release,
    ).toBe(true);
  });
});

describe("required aggregate behavior", () => {
  it("accepts only successful selected work", () => {
    expect(verificationGate("success", "success", "skipped", "false")).toBe(
      true,
    );
    expect(verificationGate("success", "success", "success", "true")).toBe(
      true,
    );
  });
  it.each(["failure", "cancelled", "skipped", "", "timed_out"])(
    "rejects %s selected work",
    (state) => {
      expect(verificationGate(state, "success", "success", "true")).toBe(false);
      expect(verificationGate("success", state, "success", "true")).toBe(false);
      expect(verificationGate("success", "success", state, "true")).toBe(false);
    },
  );
  it("rejects missing or malformed policy and unexpected release state", () => {
    for (const required of ["", "yes", "TRUE"])
      expect(verificationGate("success", "success", "success", required)).toBe(
        false,
      );
    expect(verificationGate("success", "success", "failure", "false")).toBe(
      false,
    );
  });
});
