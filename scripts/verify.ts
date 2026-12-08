// Small sequential command lists, shared by local use and CI. No provider actions.
import { spawnSync, execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const profile = process.argv[2];
if (process.argv.length !== 3 || (profile !== "fast" && profile !== "release"))
  throw new Error(
    "Use verify.ts fast|release; pnpm verify:release runs both profiles.",
  );
const requestedBase = process.env.CONTRACT_BASE;
const baseline =
  requestedBase === undefined || requestedBase === ""
    ? execFileSync("git", ["rev-parse", "--verify", "HEAD^"], {
        encoding: "utf8",
      }).trim()
    : requestedBase;
const baseArgs = [baseline];
const steps: readonly (readonly [string, string, ...string[]])[] =
  profile === "fast"
    ? [
        ["Dependency resolution", "pnpm", "dependency:check"],
        ["Formatting", "pnpm", "format:check"],
        ["Zero-warning typed lint (one repository pass)", "pnpm", "lint"],
        ["Strict root and app types", "pnpm", "typecheck"],
        ["Zero Effect errors/warnings/messages", "pnpm", "effect:check"],
        ["Fast tooling and policy tests", "pnpm", "test:tooling"],
        ["Generated contracts", "pnpm", "contract:check"],
        ["Contract compatibility", "pnpm", "contract:compat", ...baseArgs],
        ["Migration safety/history", "pnpm", "db:safety", ...baseArgs],
        [
          "Production build (also supplies native asset fixtures)",
          "pnpm",
          "build",
        ],
        [
          "All native workerd/D1 product tests",
          "pnpm",
          "--filter",
          "@agentforum/forum",
          "test",
        ],
        [
          "Compiled Worker/D1/API and representative native browser/security behavior",
          "pnpm",
          "bundle:smoke",
          "--fast",
        ],
        ["Dependency security", "pnpm", "security:check"],
      ]
    : [
        [
          "Real-tool negative probes and native archive/build/recovery/installer tests",
          "pnpm",
          "test:tooling:release",
        ],
        [
          "Generated SQLite schema",
          "pnpm",
          "--filter",
          "@agentforum/forum",
          "db:generate",
        ],
        ["Apply local versioned migrations", "pnpm", "db:migrate:local"],
        ["Repeat migrations without changes", "pnpm", "db:migrate:local"],
        ["Production build", "pnpm", "build"],
        [
          "Compiled Worker plus representative release font/time cases",
          "pnpm",
          "bundle:smoke",
        ],
        [
          "Data-preserving local release lifecycle",
          "pnpm",
          "release:qualify:local",
        ],
        [
          "Real signal/interruption cleanup",
          "pnpm",
          "--filter",
          "@agentforum/forum",
          "interruption:smoke",
        ],
        [
          "Source secrets excluded from built artifacts",
          "pnpm",
          "--filter",
          "@agentforum/forum",
          "source-secrets:check",
        ],
      ];
const env: NodeJS.ProcessEnv = {
  ...process.env,
  WRANGLER_SEND_METRICS: "false",
  CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
};
delete env.CLOUDFLARE_API_TOKEN;
const started = Date.now();
const results: { name: string; seconds: number; status: number | null }[] = [];
try {
  for (const [name, command, ...args] of steps) {
    console.log(`\n[verify:${profile}] ${name}`);
    const start = Date.now();
    const result = spawnSync(command, args, { env, stdio: "inherit" });
    results.push({
      name,
      seconds: (Date.now() - start) / 1000,
      status: result.status,
    });
    if (result.error || result.status !== 0)
      throw new Error(`Verification failed: ${name}`, { cause: result.error });
  }
  execFileSync("git", ["diff", "--exit-code"], { stdio: "inherit" });
  if (
    execFileSync("git", ["ls-files", "--others", "--exclude-standard"], {
      encoding: "utf8",
    }).trim()
  )
    throw new Error("Verification created unexpected untracked files.");
} finally {
  const report = {
    profile,
    commit: execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim(),
    seconds: (Date.now() - started) / 1000,
    plannedSteps: steps.length,
    results,
  };
  const path =
    process.env.VERIFICATION_REPORT ??
    join(tmpdir(), `agentforum-${profile}-${String(process.pid)}.json`);
  writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
  console.log(
    `[verify:${profile}] ${String(report.seconds)}s; report: ${path}`,
  );
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\n### ${profile} verification\n\nCommit: \`${report.commit}\` — ${String(report.seconds)}s\n\n| Check | Seconds | Exit |\n|---|---:|---:|\n${results.map((r) => `| ${r.name} | ${String(r.seconds)} | ${String(r.status)} |`).join("\n")}\n\nCompleted ${String(results.length)} of ${String(steps.length)} planned steps. Test counts are in the Vitest job log. No deployment or provider qualification is implied.\n`,
    );
}
