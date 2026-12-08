import { defineConfig } from "vitest/config";
import { releaseTestFiles } from "./scripts/verification-suites";

export default defineConfig({
  test: {
    environment: "node",
    // Generator/negative probes mutate owned project inputs: do not parallelize files.
    fileParallelism: false,
    testTimeout: 15_000,
    projects: [
      {
        extends: true,
        test: {
          name: "tooling",
          include: ["scripts/**/*.test.ts"],
          exclude: releaseTestFiles,
        },
      },
      { extends: true, test: { name: "release", include: releaseTestFiles } },
    ],
  },
});
