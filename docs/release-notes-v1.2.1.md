# QA Cortex Playwright Starter v1.2.1

This patch release stabilises [v1.2.0](release-notes-v1.2.0.md). It fixes execution recovery, dashboard replacement on Windows and the dashboard command line, corrects defects found during final acceptance, and adds Windows and real-browser pull request validation. Configuration schema 1 is unchanged, no dependency was upgraded, and no consumer automation changes are required.

## Execution ownership and lock recovery

- Managed runs and quality gates record their owner process in `artifacts/.owners/`, outside execution evidence. An execution that never saved its final record is classified as active, orphaned or unverified. `npm run doctor` lists unfinalised executions under **Reporting and Storage** without changing them.
- Report, rebuild, cleanup and failed-test commands refuse unfinalised executions with a message naming the state and the next step. The framework never completes, repairs or deletes them, and never invents outcomes or gate decisions. See [Unfinalised executions](troubleshooting.md#unfinalised-executions).
- A stale `artifacts/runs/.latest-lock` whose recorded owner on the same host has exited is recovered automatically. Locks held by a running process, owned by another host or container, or left without an owner by v1.2.0 or earlier are never removed automatically, whatever their age.

## Dashboard replacement on Windows

- A private dashboard built for the first time, including the dashboard a quality gate builds when it finishes, is written directly to `dashboard/<mode>` with its `index.html` last. Until the index exists, readers report the dashboard as not generated. Previously the finished folder was renamed into place. On Windows, any program holding any of its files open, such as antivirus scanning, an indexer or an editor, blocks that rename, so a passed gate could end without a dashboard. If a first build fails, its partial folder is removed. If the builder is interrupted, the next build removes it.
- Rebuilding an existing private dashboard keeps it visible until the replacement is complete. The new dashboard is staged in a `.build-*` folder and then swapped in. Swap steps briefly blocked by an open file, an indexer or antivirus scanning are retried for up to about four seconds.
- If a replacement and its rollback both fail, the error names the folder holding the previous dashboard and the next build restores it. Staging folders are cleaned up only when their builder has exited and a valid dashboard is live.

## Dashboard command line

- `npm run dashboard` and `build-dashboard.mjs` share one argument parser. Both accept `--run=<run-id>`, `--gate=<gate-id>` and a gate ID on its own. `npm run dashboard -- --gate=<gate-id>` and `build-dashboard.mjs <gate-id>` are new aliases.
- A gate ID passed to the build is no longer treated as a report path, so it no longer produces a wrong shared legacy dashboard.
- Malformed IDs, missing values, duplicate or conflicting options, unsupported options and missing JSON report paths are rejected before anything is written.
- Unknown, active, orphaned and unverified executions, and finalised gates without a dashboard, each get a specific message. Rebuild commands are suggested only for finalised executions and always use the real execution ID.
- Expected refusals from the dashboard, report, suite, failed-test and gate commands print one line without a stack trace. Programming errors keep their full diagnostics.

## Final acceptance fixes

- **Authentication state on Windows:** cached authentication state written moments earlier is reused. Windows can report a new file's modification time a few milliseconds ahead of the system clock, and such a session was discarded, forcing an unnecessary sign-in. Sessions dated up to one second ahead are now accepted. Later dates and expired sessions are still regenerated. See [cache lifecycle and security](authentication.md#cache-lifecycle-and-security).
- **Commit attribution through Windows short paths:** runs and gates record their Git commit when the project folder is reached through a Windows 8.3 short path, such as `C:\Users\RUNNER~1\...` on GitHub-hosted Windows runners. Previously the commit was recorded as unavailable.
- **Gate History blocked outcomes:** a blocked gate with partial results shows its Blocked outcome and recorded reason. Previously the Outcome cell showed `[object HTMLDivElement] · Partial results`.
- **Execution numbering:** History charts number each execution once for the whole page, by its position in the displayed range, oldest first. Previously the same run could have different numbers in different charts. Saved records are unchanged.
- **Comparison guidance:** when a run is left out of comparisons because Playwright did not verify that focused tests were forbidden, History names the command for that run's suite and application, such as `npm run test:suite -- regression --forbid-only`. Previously it always suggested Regression. See [how execution comparisons work](reporting.md#how-execution-comparisons-work).
- **Saved attachment attribution:** a file a test saved and then attached by path, such as a downloaded invoice, takes its attempt from its recorded attachment copy only when that copy is in the same attempt folder and has identical content. Previously such files were shown with an unavailable attempt. Ambiguous matches remain unavailable. See [verified execution and failure artifacts](reporting.md#verified-execution-and-failure-artifacts).

## Documentation

- [Quality gate exit codes](quality-gates.md#exit-codes): a passed gate exits `1` when its dashboard cannot be generated. The saved decision remains authoritative, and the launcher prints the exact recovery commands.
- [Dashboard troubleshooting](troubleshooting.md#a-dashboard-is-missing-or-was-not-generated), [latest-run lock](troubleshooting.md#the-latest-run-pointer-is-locked) and [Firefox known risk](troubleshooting.md#firefox-context-teardown-timeout-on-windows).
- [Public content scanning limits](reporting.md#public-content-scanning-limits).
- A regenerated [architecture inventory](architecture-inventory.md) and a [release validation checklist](release-validation-checklist.md).
- A [consumer compatibility policy](compatibility-policy.md) that makes v1.2.1 the first consumer compatibility baseline, and a [manual upgrade guide](manual-upgrade.md) covering package merging, documentation comparison and rollback.

## Validation

- PR Validation runs on Ubuntu 24.04 and Windows 2025. Each job installs Chromium and runs real-browser dashboard validation.
- `npm run test:validation:browser` runs the real-browser dashboard tests on Windows or Linux. It fails, rather than skipping, when Chromium is unavailable.

## Compatibility changes

- Message wording for refusals and recovery has changed. Update any script that parses the previous text. Exit codes are unchanged.
- `build-dashboard.mjs` now rejects JSON report paths that do not exist, extra arguments and unknown options. Previously some of these silently built an "unavailable" legacy dashboard.
- PR Validation has a second required-check candidate, **Lint, typecheck, and validate (Windows)**. The Ubuntu check keeps its existing name. Add the Windows check to branch protection if it should be required.

## Known limitations

- **Firefox on Windows:** an intermittent Playwright context-teardown timeout remains unresolved. It is absorbed by retries under the Tolerant gate policy and blocks Strict gates. See [Firefox context teardown timeout](troubleshooting.md#firefox-context-teardown-timeout-on-windows).
- **Public content scanning** detects UK phone formats only and is not comprehensive personal-data detection. Publication policies and report approval remain the authoritative controls.
- **Public Allure identifiers** can still match the phone-pattern detector and cause the Public Allure report to be withheld.
- Gate dashboards are never regenerated automatically. Rebuild them with the printed command.
- Some validation tests use the default preview ports 8000 to 8010. Stop running previews before `npm run check`.

## Upgrade from v1.2.0

Upgrades are manual. Follow the [manual upgrade guide](manual-upgrade.md), which was verified for this upgrade, and see the [compatibility policy](compatibility-policy.md) for file ownership.

1. Run `npm run doctor`. Review any unfinalised executions it lists before removing anything, following [Unfinalised executions](troubleshooting.md#unfinalised-executions). Then commit your consumer changes and back up the whole project except `node_modules`, including `.env` and `artifacts/`.
2. Preview the change with `npm run framework:upgrade:preview -- --source=<extracted-v1.2.1-folder>`, adding `--baseline=<extracted-v1.2.0-folder>` if you have one. See [upgrade preview](upgrade-preview.md).
3. Replace `framework/` as a whole with the v1.2.1 folder.
4. Merge `package.json`. Keep your package name, version and other identity fields, your own scripts and your own dependencies. Adopt the version-1.2.1 framework scripts, including the new `test:validation:browser`, and the framework dependency ranges, which are unchanged in this release. Then make `package-lock.json` match the merged manifest. Copy the v1.2.1 lockfile only when your dependency declarations match it, and run `npm install --package-lock-only --ignore-scripts` when your package identity or dependencies differ. See [package integration](manual-upgrade.md#packagejson).
5. Merge `.github/workflows/pr-validation.yml`, keeping any workflow customisations. No other integration file changed in this release.
6. Update documentation by comparison, not by replacing `docs/` or `README.md`. This release changes `README.md` and 11 files in `docs/`, and adds `compatibility-policy.md`, `manual-upgrade.md`, `release-notes-v1.2.1.md` and `release-validation-checklist.md`. Copy files you have not edited, and merge files you have. See [update documentation](manual-upgrade.md#5-update-documentation).
7. Run `npm ci` and `npm run framework:version`, and confirm version `1.2.1` and a compatible configuration.
8. Run `npm run check`, then `npx playwright install chromium` and `npm run test:validation:browser`, then `npm run doctor`.

To roll back, restore the pre-upgrade backup as described in [roll back](manual-upgrade.md#roll-back). This discards executions created after the upgrade unless you preserve them separately.

Saved runs, gates, dashboards and history from v1.2.0 remain readable. Executions left running by v1.2.0 have no owner record and are reported as unverified.
