# Consumer compatibility policy

[Back to the README](../README.md)

QA Cortex v1.2.1 is the first official consumer compatibility baseline. This policy explains what a consumer project can rely on when it adopts or upgrades the framework. It separates what v1.2.1 has verified from commitments for future releases. Future versions are not tested here, and no compatibility with them is guaranteed.

## Ownership boundaries

Every file in a consumer project has one of four owners. Upgrades change framework-owned files, merge shared integration files, and leave consumer-owned files alone.

| Owner | Paths | Upgrade handling |
| --- | --- | --- |
| Framework | `framework/`, including [`framework/version.json`](../framework/version.json), dashboard assets and framework validation tests | Replace as a whole with the candidate release. Do not edit locally. Local edits are lost at the next upgrade. |
| Consumer | `config/project.config.ts`, `automation/` (tests, page objects, components, flows, fixtures, test data, suite preflight and publication policy), `.env`, `artifacts/`, authentication state, and documentation the consumer created | Never replaced by an upgrade. Back up before upgrading. |
| Shared integration | `package.json`, `package-lock.json`, `playwright.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `.nvmrc`, `.gitignore`, `.env.example`, `.github/workflows/*.yml` | Merge. Adopt framework changes and keep consumer changes. See [manual upgrade](manual-upgrade.md#4-merge-shared-integration-files). |
| Upstream documentation | `README.md` and the `docs/` files shipped in a release | Compare and merge. Consumers may have edited these files, so do not replace them blindly. See [manual upgrade](manual-upgrade.md#5-update-documentation). |

Keep consumer documentation in files of its own, such as `docs/consumer/`, or in clearly marked sections. Upstream releases never add files there, so they stay out of every documentation comparison.

## Supported consumer interfaces in v1.2.1

These interfaces are the baseline. Patch and minor releases keep them working as described in [release expectations](#release-expectations).

**Configuration**

- `config/project.config.ts` exports settings that satisfy `ProjectConfig` from [`framework/configuration/project.types.ts`](../framework/configuration/project.types.ts).
- Configuration schema `1`, declared by `configurationSchemaVersion` or implied when omitted. See [version management](version-management.md#version-and-schema-rules).
- A suite preflight module named by `suitePreflight` exports a synchronous `validate(suite, env)`. See [Playwright configuration](playwright-configuration.md).
- A publication policy module named by `publication.policy`. See [reporting](reporting.md).

**Modules consumer automation can import**

| Module | Exports |
| --- | --- |
| `framework/configuration/project.cjs` | The resolved project settings, for example in [multiple applications](multi-application.md) |
| `framework/utilities/data-export.mjs` | `stageRuntimeData` and `readStagedRuntimeData`. See [runtime exports](runtime-data-export.md). |
| `framework/utilities/test-data` | `uniqueId`, `uniqueEmail`, `randomString`, `randomNumber`, `randomBoolean`, `formatDate` and `timestamp`. See [test data](test-data.md). |
| `framework/utilities/auth-state` | `getAuthState` and `cleanAuthRun`. See [authentication state](authentication.md). |

Consumers import these modules by their path inside `framework/`. No package entry point limits what can be imported yet. Other framework modules are internal and can change in any release, even when a consumer happens to import them.

**Commands**

| Area | Commands |
| --- | --- |
| Setup and readiness | `npm run setup`, `npm run doctor`, `npm run framework:version`, `npm run framework:upgrade:preview` |
| Execution | `npm test`, `npm run test:suite -- <suite>`, `npm run test:smoke`, `test:sanity`, `test:regression`, `test:all`, `test:failed`, `test:fresh` |
| Quality gates | `npm run gate -- <strategy>`, `npm run gate:quick`, `npm run gate:release` |
| Reporting | `npm run dashboard`, `report:html`, `report:allure`, `report:allure:generate`, `report:allure:open`, `reports:clean`, and `node framework/dashboard/build-dashboard.mjs --run=<run-id>` or `--gate=<gate-id>` |
| Validation | `npm run check`, `lint`, `typecheck`, `test:validation`, `test:validation:browser` |

Command names, documented options and exit codes, such as the [quality gate exit codes](quality-gates.md#exit-codes), are part of the contract. Console message wording is not. Scripts that automate these commands should rely on exit codes and saved records rather than parsing messages.

## Configuration and historical records

The framework supports one configuration schema at a time and rejects an incompatible declaration. Adding optional settings keeps the schema number.

Executions are saved under `artifacts/`. Each record declares a `schemaVersion`.

| Record | Location | Schema in v1.2.1 |
| --- | --- | --- |
| Independent run | `artifacts/runs/<run-id>/summary.json` | `1` |
| Quality gate | `artifacts/quality-gates/<gate-id>/summary.json`, `terminal.json` and `complete.json` | `2` |

Dashboards are derived from these records and can be regenerated at any time. Regenerating a dashboard never rewrites the record or reruns tests. It keeps the framework version the execution recorded.

**Verified for v1.2.0 to v1.2.1:** v1.2.1 selected v1.2.0 runs and gates and regenerated their dashboards without changing any record. History, Gate History and Flaky Insights combined executions from both versions correctly. Consumer configuration, automation, environment files and execution history were preserved byte for byte.

**Not verified:** reading v1.2.1 records with v1.2.0 after a rollback, and records from releases before v1.2.0. Older reports without version metadata show the framework version as **Unavailable**.

## Release expectations

These are commitments for future releases. They apply from the v1.2.1 baseline onwards.

| Release | Consumer expectation |
| --- | --- |
| **Patch** (`1.2.x`) | Fixes only. The configuration schema, supported interfaces, command names, documented options, exit codes and record schemas stay the same. A patch can reject invalid input that was previously accepted silently. The release notes list every such change. No consumer automation changes are required. |
| **Minor** (`1.x.0`) | Compatible additions, such as optional settings, new commands, new record fields or new interfaces. Existing configuration, automation and supported records keep working. Deprecations are announced here first. |
| **Major** (`x.0.0`) | Can remove or change supported interfaces, commands, configuration or record schemas. Each break comes with a migration guide. A breaking configuration change increases the schema number. Supported historical records stay readable, or the release documents the exact limitation. |

## Migration and deprecation principles

- Announce a deprecation in release notes at least one minor release before removing it. Keep the deprecated behaviour working during that period wherever possible.
- Publish a migration guide for each schema change and for each breaking change to a supported interface. Consumers update their settings before declaring a new schema number.
- Never rewrite historical execution records to make them compatible. If a release cannot read an older record, it reports the record as unavailable and documents the limitation.
- Keep framework code inside `framework/`, so that consumer-owned paths stay outside every upgrade.

## Current upgrade and rollback support

Upgrades and rollbacks are manual. The framework has no automated upgrade, migration, backup or rollback command.

| Capability | Status in v1.2.1 |
| --- | --- |
| [Upgrade preview](upgrade-preview.md) | Read-only comparison of framework files and shared integration files. It changes nothing. |
| [Manual upgrade](manual-upgrade.md) | Documented procedure, verified from v1.2.0 to v1.2.1 in an independent consumer project. |
| Manual rollback | Restore a verified pre-upgrade backup. Verified from v1.2.1 to v1.2.0. Executions created after the upgrade are discarded unless preserved separately. See [roll back](manual-upgrade.md#roll-back). |
| Automated upgrade, migration, backup or rollback | Not implemented |

## Upgrade preview limitations

- The preview compares `framework/` and the shared integration files only. It treats `automation/`, `config/`, local environment files, `artifacts/`, `README.md` and `docs/` as protected. It does not list upstream documentation changes. Compare documentation manually as described in [update documentation](manual-upgrade.md#5-update-documentation).
- Conflict detection compares whole files and package entries. It cannot tell whether two edits merge cleanly or behave correctly together.
- A two-way comparison cannot tell a local customisation from an upstream change. Use a pristine baseline release for a three-way comparison.
- The preview does not verify release authenticity. A matching manifest version does not prove that a release is genuine or unmodified.
- The preview does not resolve dependencies. It reports a lockfile difference but does not check that a merged lockfile matches the merged manifest.

## Deferred enhancements

These capabilities are planned but not part of v1.2.1. No release date is committed.

- A declared public framework API boundary, so that consumers import from a supported entry point rather than internal paths.
- A documentation ownership manifest that separates upstream documentation from consumer documentation.
- Automated upgrade and migration tooling.
- Automated backup and rollback.
- Archived consumer compatibility regression fixtures. These are consumer projects and execution records from earlier releases, tested against each new release.
