# WO-33 local provisioning contract and owner handoff

## Authority and evidence boundary

Base: verified WO-47 main `c2978c67f014447cc6bdf7e57263e62f7344dcb6`, successful main Bootstrap run45084242358. This component was subsequently refreshed onto the combined WO-38/39 base `022ba1bce8d7d95f3f36ff0ed9843765f530359d`, independently verified with successful actual-main Bootstrap run45092224562 (310 tests). The combined base includes permanent compiled-Worker FTS/filter/NUL/checkpoint GET/POST smoke; final component-head local/CI receipts are recorded on PR #33 and WO-33, not inferred from the base run. See [foundation handoff](foundation-handoff.md). The current delivery/runtime/harness ADRs and Instance Deployment requirements govern; historical local Codex ownership is retained, not historical Neon/pepper/Hyperdrive instructions.

This change owns root README and new `scripts/delivery` modules/tests only. No provider API was invoked for implementation or testing. Explicit local transport fixtures exercise the Cloudflare v4 wire contracts used by pinned Wrangler; they are **not provider permission, provisioning, deployment or readiness evidence**. No account/credential coordination, secret handling/rotation, resource creation, migrations, deployment, workflow activation or public activation has been performed or authorized. WO-35 telemetry/privacy remains outside this lane.

## Module interfaces and stage boundary

- `model.ts`: strict Effect Schemas for request, retained identity and journal; stage-specific safe errors/recovery; structured release handoff. Account IDs and UUIDs are installation inputs, never repository defaults. Tests use visibly synthetic values.
- `provider.ts`: injected transport behind the Effect `Provider` service. Reads the authorized account's existing workers.dev subdomain, Worker settings and explicitly identified D1; creates D1 only for an explicit fresh create. Uses exact `/accounts/{account}/workers/subdomain`, `/workers/scripts/{name}/settings`, `/d1/database/{uuid}` and POST `/d1/database` contracts. No listing accounts/databases, name guessing, provider login, retry of a POST, remote SQL, Worker upload or domain write. Timeout/redirect/network/HTTP/schema failures are fail-closed and dependency payloads are never reported.
- `provision.ts`: checks retained identity before provider calls, checks origin/Worker binding before create, durably records intent before a side effect and resolved identity before returning. A Worker with conflicting/multiple D1 bindings is refused. Repeated create against a resolved identity uses its ID, never creates replacement storage. A pending intent requires owner reconciliation and explicit bind, even if the original response failed before returning an ID. No attempt to infer that a missing response meant no resource was created.
- `identity-file.ts`: exclusive local lock, private mode0600 JSON, strict schema, fsync+atomic rename, external non-symlinked directory. No credentials in state. Stale lock or pending file fails closed; the owner must inspect/reconcile before removal. The lock coordinates **one local journal**, not provider Builds or multiple hosts; per-installation release serialization is WO-34. Keep one authoritative journal per installation, never run separate create journals for the same Worker.
- `cli.ts`/`main.ts`: local `plan` versus explicitly gated `provision`, cancellation and missing authorization fail before input/credential/provider access. No ambient provider fallback in tests. CLI confirmation/source flags attest owner intent, not independently proven grants. Main reads the securely supplied deployment token only after all remote gates; no login or broadening.

`provision` returns `status: provisioned-not-ready`, retained `identity`, `binding` (`DB`, exact D1 ID/name, migration directory), and Worker name/default workers.dev/canonical origin configuration. The Worker identity is a **target name**, not an uploaded Worker/version; the default origin is resolved from provider account configuration, not evidence the URL is live. Build, initialization, deployment and readiness remain `not-run`. WO-34 must consume this result rather than duplicate provisioning or manufacture ready status.

## Narrow parent integration request (not edited in this lane)

Root files remain owned by the parent integration owner. Before qualifying the README button/Workers Builds path, integrate and verify these bounded changes:

1. Add root plan/provision aliases pointing to `pnpm exec tsx scripts/delivery/main.ts` if desired; retain the direct root CLI invocation documented below. Do not add a deployment-success alias until WO-34 exists.
2. Wire installation-specific resolved `DB` identity and `CANONICAL_ORIGIN` into the authoritative **complete** root Worker build/deploy target without committing resource IDs. Root currently has `workers_dev: false` and must remain disabled globally. Only an explicitly authorized lifecycle execution may derive an installation-specific complete built target with workers.dev enabled, preserving all asset/API routing, compatibility/security settings and migration paths. Do not deploy merely to test that patch.
3. Demonstrate the official button/Workers Builds native D1 create-or-bind/resolved-identity handoff into the ordered release lifecycle. The provider button does **not** call this CLI automatically. Do not wire a plain `wrangler deploy` that can activate ahead of migrations, or blindly add `--confirm` in an unattended build. Initial source/account/resource/paid-resource authorization and confirmation must be genuine.
4. WO-34 consumes the retained identity, serializes releases, records source revision/version, verifies complete build/contracts, applies native versioned migrations before activation and performs origin-correct complete-app readiness. No initial runtime secrets, registry or foreign seed data. Custom-domain changes must keep workers.dev usable. No telemetry-boundary change is needed.

These are **remaining local implementation and qualification prerequisites**, not merely missing provider access and not claims implemented here. The frozen component at `91b4f488c318f702fda4a8e3048f02b26c5e1a89` is a CLI provisioning component, not the complete native-button/root delivery entry. Neither a README badge nor a fixture success completes AC-INST-001.2/001.3 or the provider branch of AC-INST-002. Parent may merge the bounded component after independent review and exact-base gates while keeping WO-33 In review for this explicit local gap; component merge/main proof is not order completion or automatic WO-34 authorization.

## Post-review public-source feasibility (no adapter implementation)

The following evidence was fetched **directly from public documentation with `Accept: text/markdown`**, and compared with installed, lockfile-pinned Wrangler4.156.2 source. No authenticated provider endpoint, token, account lookup or remote command was used. Public docs establish a supported approach, not a demonstrated repository integration. Unsupported research-tool claims about Builds credentials, environment and concurrency are not an input to implementation.

### Native button and CLI are different entry paths

The [official deploy-button page](https://developers.cloudflare.com/workers/platform/deploy-buttons/) states that the button clones the source into the owner's Git account, configures the project and uses Workers Builds; it provisions required resources and updates Wrangler configuration with identifiers such as D1 database IDs. Its Best practices section explicitly supports a custom package deploy script that runs migrations before `wrangler deploy`, and says migrations must reference the **binding name**, not the owner-editable database name. Our binding is `DB`. The documented pattern is feasible; a claim that the button cannot support migration-before-deploy is contradicted by this source.

The same page says that absent a package deploy script, the button preconfigures `npx wrangler deploy`. Root currently has no deploy script, so this fallback is **not** our approved ordered lifecycle. The CLI's explicit create-or-bind journal does not supply native button wiring. Do not copy CLI confirmation flags into Builds, insert CLI provisioning as a second writer after provider provisioning, or label these paths equivalent. Native entry should consume the provider-resolved binding from configuration; CLI entry should consume its retained identity. Both must converge on one validated installation target before migration/activation.

The button page also warns that a subdirectory URL makes that directory the new repository root and requires its dependencies to be isolated. Retain the repository-root entry for this one-Worker pnpm workspace, rather than switching the badge to `apps/forum` and dropping root tooling/dependencies. Its public-repository/source-authorization requirements are separate owner gates, not permission to change source visibility.

### What public docs do and do not establish about Builds

- [Build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) documents configurable build/deploy/root-directory settings, a selectable/generated API token, and separate build-only variables/secrets versus runtime variables. The documented generated-token permission list includes account settings, Workers scripts/KV/R2, routes and user/membership permissions; **D1 is not listed in that default list**. Do not infer D1 migration/create grants from that list, the button's provisioning capability, or a prior token. The selected token's genuine scope still needs coordinated owner proof.
- Its Default variables table lists `CI`, `WORKERS_CI`, `WORKERS_CI_BUILD_UUID`, `WORKERS_CI_COMMIT_SHA` and `WORKERS_CI_BRANCH`. This table does not establish injection of an account's default hosted URL, nor establish the exact credential/account environment made available to an arbitrary custom child process. Pinned Wrangler reads `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID`; that source-level contract is **not proof** that a particular Builds invocation supplies them with our required grants. Verify the supported handoff before choosing a concrete adapter; never log/read existing secrets to investigate it in this task.
- [Build limits](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/) defines concurrent-build limits **across an account** (currently1 free,6 paid). That is not an established per-installation release lock spanning native Builds and owner CLI, and cannot prove migration/activation serialization. The present local journal lock coordinates only one local file. A future authorized release implementation needs a reviewed serialization mechanism and local contention/failure tests; no paid service or new infrastructure choice is selected here.
- [Build image](https://developers.cloudflare.com/workers/ci-cd/builds/build-image/) documents version overrides and package-manager detection. Keep the pinned Node/pnpm/Wrangler toolchain and frozen install; do not substitute a floating `npx` installation for the workspace version.

### Pinned Wrangler evidence and caveats

Read-only source: `apps/forum/node_modules/wrangler/wrangler-dist/cli.js`, Wrangler4.156.2; SHA-256 `93678872c825587f78e07a6c6cba782510a7b54b7500100569ce280c1dfb4f4a`. Search the named symbols below rather than assuming bundled line numbers survive an upgrade. None of these source functions was executed against a provider.

| Symbol / source area                                                   | Observed behavior                                                                                                                                                                                               | Required handoff implication                                                                                                                                                                                          |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provisionBindings`, `writeProvisionedIdsToConfig`                     | Deploy-time provisioning can write resolved IDs into user/generated configs, but its ordinary writeback branch is conditional on `!isNonInteractiveOrCI()`. Provider button writeback is separately documented. | Do not infer native button behavior from interactive CLI, or assume a CI deploy always persists IDs. Validate the actual button-resolved source/generated target handoff before migrations.                           |
| `D1Handler`, `getDatabaseInfoFromConfig`, `getDatabaseByNameOrBinding` | D1 handlers resolve/create resources, while configuration lookup accepts binding or name and uses the configured UUID when present. An unresolved binding may fall back to a name lookup.                       | Require exactly one `DB` and an exact resolved identity; use `DB` in migrations and fail closed on absent/conflicting identity rather than silently guessing names or provisioning again.                             |
| `collectPendingResources`, `warnSkippedProvisioning`                   | Some permission-denied resource checks can be warned/skipped and deploy may continue.                                                                                                                           | Native command exit/logs alone are not our fail-closed readiness or identity proof. Validate prerequisites explicitly; no success from a skipped provisioning check.                                                  |
| D1 `migrations/apply` handler and `resolveMigrationsConfig`            | The remote migration path requires the binding in the selected config and resolves migration paths relative to that config.                                                                                     | Migration and activation must consume the same installation-specific built config and the same exact retained D1. Never depend on a source config that differs from the deployed bundle.                              |
| `findRedirectedWranglerConfig`                                         | Generated deploy redirects are resolved from the command's working directory and checked against the user config's base directory.                                                                              | Do not assume a root invocation discovers an app-local redirect. Select and test the complete built config explicitly.                                                                                                |
| `getWorkersDevSubdomainInternal`                                       | Resolves the account subdomain through a provider read; absence can lead to a separate registration/confirmation path.                                                                                          | A commit/build UUID is not a hosted origin. Future authorized origin resolution must retain the verified account subdomain and Worker name, fail closed on missing access/subdomain, and never silently register one. |
| `getCloudflareAPITokenFromEnv`, `readCloudflareAccountIdFromEnv`       | Recognizes the named credential/account environment inputs.                                                                                                                                                     | This verifies Wrangler's consumer interface only, not Builds injection, actual token scope, or permission to read a credential.                                                                                       |

### Exact complete-built-config seam to close locally

The observed production build creates `apps/forum/dist/server/wrangler.json`: `main: index.js`, `no_bundle: true`, assets at `../client`, `DB.migrations_dir: ../../migrations`, pinned compatibility date/flags, asset-first/API routing, no required runtime secrets, and current security/observability settings. The app-local redirect is `apps/forum/.wrangler/deploy/config.json`, pointing to `../../dist/server/wrangler.json`. Root `wrangler.jsonc` is the build source, **not** an interchangeable hand-written runtime deployment manifest. Preserve the then-current parent-owned telemetry/security settings too; this note does not freeze or redesign WO-35's boundary.

The future parent-approved root lifecycle must provide executable local proof of all of these before the local WO-33 gap is closed:

1. Consume native provider-resolved configuration or the CLI's retained identity through distinct input adapters; reject missing, duplicate, conflicting, stale or mismatched `DB`/Worker/account identity. Demonstrate provider-renamed database handling by binding `DB`, not repository-default database name. No competing native create call or shared/committed identifier.
2. Build the complete app, then validate/materialize **one authoritative installation-specific built target** retaining Worker entry/modules, assets paths/binding/routing, migrations path, compatibility flags/date and current security/observability configuration. If a derived config moves, rebase its relative paths correctly. If provisioning changed source configuration, prove the generated target contains that resolved identity rather than a stale pre-provision build.
3. Only within the explicitly authorized lifecycle derive workers.dev enablement and trusted origin in that installation target; never flip unfinished root source public exposure globally. Do not infer origin from forwarded headers, arbitrary build variables, or an invented account subdomain. Keep default workers.dev usable through incomplete custom-domain setup.
4. Use the exact selected config for `wrangler d1 migrations apply DB --remote` and later activation; prove build/config/migration failure prevents activation with executable injected-adapter tests. The documented public script pattern is feasibility evidence, **not a new root command implemented or executed here**.
5. Prove retained identity on retry, stage-specific failure, initialization-before-activation, serialization across supported entry paths, and non-ready behavior when any readiness evidence is absent. A local subprocess fixture must test the actual root entry and built-config selection, not merely a fake success callback or the existing CLI's different path.

This section deliberately does **not** implement WO-34, select an unverified Builds credential/origin/serialization adapter, modify root package/config/Wrangler/CI, activate a workflow or make provider calls. Local root-entry code/proof and later genuine provider acceptance remain separately tracked blockers.

For reproducibility, fetched public Markdown snapshot hashes were: deploy buttons `6a87f859de449afce02cc803c38a7948d7bdbdab9d0ad7e74b71e3bbbcc0568a`; Builds configuration `e922c7b2161f1c1d4e828af089c2276b8cfd9c512d1ed4c49c302f580a09cd10`; Builds limits `105b804d2839d537320ca7cc5dd56c31bf594483991b51b6e85335955e208d31`. Public pages can change independently of this pinned source; revalidate at implementation time.

## Provider-only proof: existing owner and scoped D1 access required

The existing local Codex provider owner must accept a scoped handoff **before any provider call, even read-only probing**. This implementation task has no such grant. Do not obtain access by reading existing secrets or using an inspection integration. The old read-only Actions token is not D1 authorization.

| Evidence still required                                                                                                      | Explicit authorization / access needed                                                                                                                  | Acceptance concern                             |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Genuine official button, account/source authorization, explicit Deploy confirmation; denied/cancelled flow does not complete | Owner-controlled Cloudflare login, source-provider connection, selected account and exposure/resource terms                                             | AC-INST-001.1–001.6                            |
| Fresh D1 creation and exact returned binding; explicit bind; retry reuses same D1; no foreign records                        | Scoped D1 resource read/create/edit for the agreed account; retained identity storage; authorized disposable installation                               | AC-INST-003.1/003.5; AC-INST-004.2             |
| Account workers.dev resolution, Worker settings/bindings, default address and provider-managed identity persistence          | Scoped Workers/account metadata reads and later explicitly authorized Worker deployment/configuration rights                                            | AC-INST-002.1/002.2                            |
| Build → ordered remote migrations → activation → complete same-origin web/API/docs/discovery and persistence; failure stages | Separate WO-34 implementation prerequisite plus explicitly authorized remote D1 migrations and Worker/assets activation; disposable mutation-test scope | AC-INST-002.3–002.7; WO-37                     |
| Data-preserving update/retry and compatible application rollback after committed migrations                                  | Authorized prior-version disposable D1 and releases, mutation/retention/recovery test scope; no reset or automatic DB reversal                          | AC-INST-004; supported read checkpoints; WO-37 |
| Optional custom domain with workers.dev preserved and trusted canonical origin                                               | Separate bounded domain/DNS/route permission and activation approval, only if chosen                                                                    | AC-INST-005                                    |

No billing tier, broader token, public listing, provider-write permission or readiness approval is inferred from this table. Missing access blocks only these provider checks; independent local code/tests proceed. Parent owns independent review, coordinated merge, exact-main proof and final order disposition. WO-33 remains In review after code handoff, not Complete. WO-34 starts only on the parent's next explicit authorization; WO-35 is not taken over.

## Local verification

Run with pinned Node22.23.2/pnpm10.34.9:

```sh
pnpm exec vitest run scripts/delivery/delivery.test.ts
pnpm check
pnpm build
```

Tests use a throwing ambient `fetch`, explicitly injected HTTP fixtures and real disposable local identity files. They exercise request/schema rejection, missing confirmations, cancellation, source/account authorization gates, Cloudflare envelopes/statuses/paths/payloads, create versus bind, retained ID and origin, conflicting Worker bindings, uncertain-create recovery, locked/corrupt/symlinked state, durable-intent failure and non-ready results. They do not run provider CLI commands, execute remote SQL, probe a live workers.dev URL or count skipped checks as provider proof.

## Provision a Worker and D1

Prepare an **installation-specific request file outside the checkout**. Fill the account ID from the existing authorized provider owner; this script does not discover accounts or log in. For new storage use this shape (angle-bracket values must be replaced):

```json
{
  "accountId": "<owner-authorized-account-id>",
  "workerName": "my-forum",
  "databaseName": "my-forum-data",
  "storage": { "mode": "create" }
}
```

For an existing D1, use `"storage": { "mode": "bind", "databaseId": "<returned-d1-uuid>" }` instead. Bind requires the database's exact ID **and name** in that account. An existing Worker must already bind exactly that D1 as `DB`; conflicting names/bindings are refused rather than overwritten.

This command is **local-only**: it validates the request and prints the intended target; it never constructs a provider client, reads a credential, creates a journal or reports installation success:

```sh
pnpm exec tsx scripts/delivery/main.ts plan --request /absolute/owner-path/forum-request.json
```

The following command provisions remote resources. Only the installation owner should run it with explicit source/account/resource authorization and a securely supplied scoped `CLOUDFLARE_API_TOKEN`. Do not paste credentials into commands, request files, chat or the repository. No interactive login or automatic permission expansion is attempted.

```sh
# Reads Cloudflare resources and may create D1.
pnpm exec tsx scripts/delivery/main.ts provision \
  --request /absolute/owner-path/forum-request.json \
  --identity /absolute/owner-path/forum-identity.json \
  --allow-provider --source-authorized --confirm
```

The existing identity directory must be outside the repository, not symlinked. Keep the mode0600 identity journal durably backed up with installation configuration; it contains resource identities, not credentials. The CLI refuses concurrent use of the same journal. `--cancel`, missing confirmations, denied permissions, invalid inputs and provider failures exit unsuccessfully with stage-specific recovery; no installation-complete result is returned. Authorization flags are explicit owner attestations, **not proof that provider grants or source access work**.

A successful provisioning result hands the exact Worker name, `DB` identity, migrations directory, `workers_dev: true` and trusted `CANONICAL_ORIGIN` to the release layer. It does **not** write root Wrangler configuration, migrate, deploy or probe readiness. Do not replace the resolved ID with a shared value in source control. The authorized owner lifecycle consumes that identity and derives an installation-specific complete built target with workers.dev enabled; do not globally enable the root target. The official button and this provisioning CLI are distinct entry paths, not interchangeable implementations.
