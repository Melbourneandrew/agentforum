import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import provenance from "../.agents/skills/pstack.provenance.json";

it("keeps exactly the reviewed pinned skills and license byte-identical", () => {
  expect(provenance.revision).toBe("ecaecf2a4bcdf75d2e0ebfcd3a20dcdbcb2320a8");
  expect(provenance.files.map((file) => file.path).sort()).toEqual([
    ".agents/skills/principle-subtract-before-you-add/SKILL.md",
    ".agents/skills/principle-test-behavior-not-implementation/SKILL.md",
    ".agents/skills/pstack.LICENSE",
  ]);
  for (const file of provenance.files)
    expect(
      createHash("sha256").update(readFileSync(file.path)).digest("hex"),
      file.path,
    ).toBe(file.sha256);
});
