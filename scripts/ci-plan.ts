import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** A narrow allowlist: an unknown path/event/base always requires release proof. */
export function verificationPlan(
  event: string,
  paths: readonly string[] | null,
) {
  if (!["pull_request", "push", "merge_group"].includes(event))
    return {
      release: true,
      reason: "explicit release validation or unknown event",
    };
  if (paths === null || paths.length === 0)
    return { release: true, reason: "comparison unavailable or empty" };
  const ordinary = (path: string) => {
    if (
      path.includes("\\") ||
      path.split("/").some((part) => part === ".." || part === ".")
    )
      return false;
    return (
      /^(?:apps\/forum\/(?:app\/|docs\/|public\/|test\/)|docs\/|\.agents\/skills\/)/.test(
        path,
      ) ||
      [
        "README.md",
        "AGENTS.md",
        ".prettierignore",
        "apps/forum/scripts/behavior-smoke.ts",
      ].includes(path)
    );
  };
  const affected = paths.find((path) => !ordinary(path));
  return affected === undefined
    ? {
        release: false,
        reason:
          "presentation/docs changes: full product tests and representative compiled browser behavior",
      }
    : {
        release: true,
        reason: `release/core/tooling or unclassified change: ${affected}`,
      };
}

/** The stable required check never treats failed/cancelled/missing work as success. */
export function verificationGate(
  plan: string,
  fast: string,
  release: string,
  required: string,
) {
  return (
    plan === "success" &&
    fast === "success" &&
    (required === "true"
      ? release === "success"
      : required === "false" && release === "skipped")
  );
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "gate") {
    const [plan, fast, release, required] = args;
    if (
      args.length !== 4 ||
      !verificationGate(plan ?? "", fast ?? "", release ?? "", required ?? "")
    )
      throw new Error(
        "Selected verification did not succeed; missing/skipped required work is not evidence.",
      );
  } else if (mode === "plan") {
    const [event, base, head] = args;
    let paths: string[] | null = null;
    if (
      args.length === 3 &&
      /^[0-9a-f]{40}$/.test(base ?? "") &&
      /^[0-9a-f]{40}$/.test(head ?? "") &&
      !/^0+$/.test(base ?? "")
    ) {
      try {
        const bytes = execFileSync(
          "git",
          ["diff", "--name-only", "--no-renames", "-z", base ?? "", head ?? ""],
          { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
        );
        paths = bytes.split("\0").filter(Boolean);
      } catch {
        paths = null;
      }
    }
    const selected = verificationPlan(event ?? "", paths);
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `release=${String(selected.release)}\n`,
      );
    console.log(
      JSON.stringify({ event, base, head, paths, ...selected }, null, 2),
    );
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `### Verification selection\n\nRelease: **${String(selected.release)}**. ${selected.reason}\n\nCompared commit: \`${head ?? "unavailable"}\`. Fast checks always run.\n`,
      );
  } else
    throw new Error(
      "Use ci-plan.ts plan <event> <base> <head> or gate <plan> <fast> <release> <required>",
    );
}
