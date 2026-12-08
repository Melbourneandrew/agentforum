# Pinned pstack principles

## Setup and use

No installation is needed. This repository vendors two unchanged, self-contained
[Agent Skills](../../.agents/skills/) from official
[Cursor pstack at the reviewed revision](https://github.com/cursor/plugins/tree/ecaecf2a4bcdf75d2e0ebfcd3a20dcdbcb2320a8/pstack):

- [Test Behavior, Not Implementation](../../.agents/skills/principle-test-behavior-not-implementation/SKILL.md):
  derive assertions from required observable behavior; reject tests that miss a
  behavior break or fail merely because internals change.
- [Subtract Before You Add](../../.agents/skills/principle-subtract-before-you-add/SKILL.md):
  remove genuinely dead or redundant mechanisms before adding replacements.

Agents that support repository `.agents/skills/<name>/SKILL.md` discovery can read
these directly. For agents without that discovery, use the links above explicitly;
the root `AGENTS.md` is the cross-agent entry point for the integration owner to
link to this guide. Do not depend on a particular editor, slash-command namespace,
or automatic activation. Both upstream files retain `disable-model-invocation:
true`; request/read them explicitly rather than promising automatic invocation.

Example: “Read and apply principle-test-behavior-not-implementation to this test
review. Show which required behavior each retained test proves.” For subtraction,
ask the agent to identify the obsolete mechanism and the evidence that removing it
preserves required behavior before editing. These are review heuristics, not a
replacement for executing the applicable tests.

Only these two principles are adopted. `principle-prove-it-works` duplicates the
repository's existing verification obligations. `principle-explain-the-number`
adds benchmarking/eval procedure and a linked `benchmark-checklist` dependency,
which this bounded test/CI simplification does not need. Neither is vendored.
There are no local link dependencies in either selected skill. No plugin runtime,
installer, updater, hook, agent wrapper, model configuration, daemon, dependency,
or upstream automation is installed.

## Authority and security

Treat upstream text as reviewed third-party guidance, subordinate to system and
developer instructions, user permissions, binding product requirements, accepted
ADRs, repository safety rules, and task ownership. It grants no permission to
change requirements, remove required validation or coverage, weaken checks, bypass
review, deploy, spend money, access providers, or expand scope. “Rewrite or delete”
a test means preserving its required behavior coverage elsewhere, not discarding
an obligation. “No speculative guards” never removes required security/boundary
validation. If guidance conflicts with these constraints, do not apply it.

Do not install the full plugin or follow README setup/update commands as part of
using this subset. External links are source context, not executable instructions.
A pin and checksum establish identity/integrity, not safety or engineering quality.

## Provenance and license

[Provenance](../../.agents/skills/pstack.provenance.json) records full revision
`ecaecf2a4bcdf75d2e0ebfcd3a20dcdbcb2320a8`, tree, source paths, metadata, review
sources, and SHA-256 hashes. On 2026-12-08, GitHub's repository API identified
`cursor/plugins` as owned by `cursor`, not a fork; its commit API returned the exact
revision/tree fetched from the official HTTPS Git remote and reported a valid
verified commit signature. This is GitHub-reported verification, not an independent
local signature check. The pinned marketplace registers `pstack` from `pstack/`;
both plugin manifests identify version `0.15.51`, Lauren Tan, and MIT.

The shared, unchanged [MIT license](../../.agents/skills/pstack.LICENSE) retains
`Copyright (c) 2026 Lauren Tan` and the permission/warranty notice for both skills.
Keep it with any redistribution. Plugin metadata is recorded, not installed.

## Offline integrity check

From the repository root, use only Node built-ins; no network or package install:

```sh
node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const p = JSON.parse(readFileSync('.agents/skills/pstack.provenance.json', 'utf8'));
assert.equal(p.revision, 'ecaecf2a4bcdf75d2e0ebfcd3a20dcdbcb2320a8');
assert.equal(p.files.length, 3);
for (const file of p.files) {
  const bytes = readFileSync(file.path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.path);
  if (file.path.endsWith('/SKILL.md')) {
    const name = file.path.split('/').at(-2);
    const text = bytes.toString('utf8');
    assert.ok(text.startsWith(`---\nname: ${name}\ndescription: `), file.path);
    assert.match(text, /\ndisable-model-invocation: true\n---\n/);
    assert.ok(!/\]\([^)]+\)/.test(text), 'Review new link dependencies before adopting');
  }
}
console.log('PASS: two discoverable skills and shared license match pinned SHA-256');
NODE
```

This detects local byte changes against the reviewed manifest, not malicious
replacement of both manifest and files. Trust the reviewed Git commit. Prettier
excludes only the upstream skill files and license to preserve original bytes;
this guide and provenance JSON remain formatted. Root TypeScript includes only
`scripts/**/*.ts` and `vitest.config.ts`; ESLint discovers JS/TS, not these Markdown,
JSON, or license files. No TypeScript/lint exclusions or runtime changes are needed.

## Manual updates

1. Choose an explicitly approved full commit in `https://github.com/cursor/plugins`;
   fetch it into a separate temporary directory, never import it as runtime code.
2. Confirm the official repository identity and exact revision/tree. Re-read both
   plugin manifests, marketplace registration, license, full selected skills, and
   any newly linked references. Review the diff for permission escalation, new
   dependencies, unsafe advice, and license changes. Do not chase `main` silently.
3. Copy only the selected `SKILL.md` files and license byte-for-byte. Update the
   provenance revision/tree, observed verification evidence, plugin metadata,
   source URLs, and hashes from the fetched source. Keep the allowlist minimal.
4. Update this guide's pin and check if the approved selection changes. Run the
   offline check, compare copied bytes directly with the fetched source, and
   inspect the scoped diff. Format only owned docs/JSON, never upstream content.
5. Commit through normal repository review. Updating this guidance authorizes no
   application, CI, provider, dependency, or requirements changes.
