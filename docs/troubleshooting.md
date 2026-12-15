# Troubleshooting

[Back to the README](../README.md)

## Start with a small check

```powershell
node --version
npm --version
npx tsc --noEmit
npx playwright test --list --reporter=list
```

A successful discovery run means the configuration loaded. It does not test the shop's availability, credentials, or browser installation.

## Diagnose a timeout

Check whether the failure came from the test budget, an assertion, an action, or navigation. Use the HTML report to locate the last completed step. Open a retained trace to compare the action, DOM snapshots, and navigation or network events. Use the screenshot and video to check visible states such as a disabled submit button or a confirmation that never appeared. See [artifact handling](reporting.md#artifact-management) and [timeout settings](playwright-configuration.md#timeout-management).

For a Shop confirmation timeout, distinguish a click that never happened from a click that left checkout processing. Keep the order submission to one click. Record the first result separately from any deliberate rerun.

## Sign-in or configuration errors

Compare the selected environment, application, and suite against the [credential requirements](test-data-management.md#required-credentials-by-run).

| Symptom | What to check |
| --- | --- |
| `Missing Shop credentials` | Fill in each named key for the active profile. Empty and whitespace-only values fail validation. Check for stale shell values, including empty ones, which override `.env`. Remove those overrides or use a clean terminal. In Actions, check the [workflow secret setup](github-actions.md#workflow-secrets). |
| `Use distinct Shop accounts` | Use a different registration email from the existing username. Changing only case or adding spaces still fails the check. |
| Shop rejects sign-in or registration | Preflight checks presence and account distinctness. Verify that the sign-in email and password belong to an existing demo account and that the registration inputs meet the demo form's requirements. Review the failure evidence privately. |
| Unsupported `ENV` value | Check the [environment selector](#unsupported-environment) and any shell override. |

Run `npm run doctor` to check configuration, discovery, and suite preflight. Doctor reports credential issues as warnings without showing values. A successful listing confirms discovery only. See the [Doctor guide](doctor.md).

Keep the trailing slash in the Shop base URL. A failing checkout origin or demo-payment check means the test reached an unexpected target or the simulator has changed.

Inspect a failing run in headed mode, open the [report](reporting.md), or use `--debug` to step through the interaction. If a locator fails, inspect the current DOM and verify the URL before adjusting the selector. For invoices, use the attempt-specific path shown in the report; a subsequent test or cleanup can replace or remove local artifacts.

## Allure generation fails or results look stale

Check `java -version` and `npx allure --version`. Ensure Java is on `PATH` or set `JAVA_HOME` to its installation directory. Verify that the selected execution still has raw `allure-results`. If a completed report could not be published, regenerate for the same execution with `npm run report:allure:generate -- --run=<run-id>`, then open its dashboard. The filesystem diagnostic identifies the generation location. Earlier completed reports remain available if a regeneration attempt fails. [Reporting commands and retention](reporting.md)

## A dashboard is missing or was not generated

Dashboard commands select one execution. Each form below is supported:

```powershell
npm run dashboard
npm run dashboard -- --run=<run-id>
npm run dashboard -- <gate-id>
npm run dashboard -- --gate=<gate-id>
node framework/dashboard/build-dashboard.mjs --run=<run-id>
node framework/dashboard/build-dashboard.mjs --gate=<gate-id>
node framework/dashboard/build-dashboard.mjs <gate-id>
```

`npm run dashboard` without a gate rebuilds the selected independent run's local dashboard from its saved reports, then opens it in your browser. A gate dashboard is never regenerated automatically. Build it first with the printed command. A failed command exits with code `1` and prints one message that names the cause:

| Message begins with | Meaning and next step |
| --- | --- |
| `Unknown run` or `Unknown gate` | No saved execution has that ID. Check the ID printed by the launcher. |
| `Malformed run ID` or `Malformed gate ID` | The value is not a run or gate ID. Paths and other values are rejected. |
| `Missing value`, `Specify … only once`, `Select either`, `Select only one`, `Unsupported option` | The arguments conflict or are incomplete. Use one of the forms above. |
| `JSON report not found` | An explicit legacy report path does not exist. No dashboard was written. |
| `… is still running (PID …)` | The execution is active. Wait for it to finish, then retry. |
| `… did not finalize` | The execution is orphaned or its owner cannot be verified. It cannot be rebuilt. See [Unfinalised executions](#unfinalised-executions). |
| `The local dashboard for … has not been generated` | The execution is finalized. Run the two printed commands in order. |
| `Dashboard for … was not generated:` | Building or replacing the dashboard failed. Resolve the named cause, such as an open file or missing permission, then run the printed commands. |

If a replacement and its rollback both fail, the message also says where the previous dashboard is kept, in a `prior` folder inside a `.build-*` staging folder under the execution's `dashboard/` folder. That folder may be the only copy of the previous dashboard, so do not delete it. The next successful build restores and then replaces it. If you cannot rebuild, first move the `prior` folder back to `dashboard/<mode>`, and only then remove the empty staging folder. See [private dashboard recovery](reporting.md#private-dashboard-recovery).

## The latest-run pointer is locked

`artifacts/runs/.latest-lock` serializes updates to `artifacts/runs/latest.json`. A lock whose recorded owner on this host has exited is recovered automatically. A lock held by a running process, owned by another host or container, or left with no recorded owner by version 1.2.0 or earlier is never removed automatically, and the error says which applies. Do not remove an active or ambiguous lock. Remove it only after confirming that every suite process using the workspace, on every host, has stopped. Explicitly selected runs stay readable while the pointer is blocked. See [Select an isolated run](reporting.md#select-an-isolated-run).

## Firefox context teardown timeout on Windows

This is a known, unresolved risk in Playwright's Firefox build on Windows, outside the framework and consumer code. Occasionally, after all test steps have passed, closing the browser context does not return. The test then fails with:

```text
Tearing down "context" exceeded the test timeout of 30000ms.
browserContext.close: Test ended.
```

The trace shows `Fixture "context"` taking the whole test timeout with a `Close context` step that never finishes. The browser log repeats `NS_ERROR_FAILURE [nsIWebProgress.removeProgressListener]`, sometimes `cannot find session with id`, and ends with a forced browser kill. A video configured as `retain-on-failure` may be missing, because it is finalized during the close that hung.

- **Observed:** three times during v1.2.0 validation, in TC-05 once and TC-06 twice, in about 97 headed Firefox attempts with video enabled. Each retry passed on a new worker.
- **Diagnostic matrix:** 80 Firefox instances of TC-05 and TC-06 with no retries, covering headed and headless mode with and without video, all passed with no teardown timeout and no forced kill. At the observed rate of about 3%, a clean result of that size is plausible by chance, so it does not show the issue is fixed or which setting triggers it.
- **Status:** unresolved. Firefox support, timeouts, retries and gate policies are unchanged.

**Gate impact:** with retries enabled, an affected test that passes on retry is flaky. A Tolerant gate, the default, can still pass and reports the flaky test. A Strict gate (`failOnFlaky: true`) blocks on it. A run without retries reports a failure. Review the trace before treating such a failure as an application defect. Do not raise the test timeout to hide it, because a healthy context close takes milliseconds.

## A suite override selects no tests

Pass Playwright flags after `--` and add `--list` to inspect the selection. For example, `npm run test:smoke -- --grep TC-01 --project=webkit --list` selects the Smoke case in WebKit. A filter for a case outside Smoke selects nothing. Use a suite that contains the case, or run Playwright directly. If a browser name is rejected, use one of the available project names shown by Playwright.

## GitHub Actions run or artifacts are missing

Confirm the manual workflow exists on the default branch and that you have write access. Open the run summary to distinguish a setup failure from a failed test and check which artifacts were uploaded. See [GitHub Actions troubleshooting](github-actions.md#troubleshooting).

## GitHub Pages dashboard is missing or stale

Check the selected branch, run attempt, and Pages environment approval. A missing or unreadable Playwright result preserves the existing public dashboard. A report card shows unavailable when the export is missing, belongs to another run, or fails the safety checks. Read the Build public dashboard warning for the reason. See [Pages settings and troubleshooting](github-pages.md#settings-and-troubleshooting).

## VS Code shows errors for Node.js modules or globals

Typical affected symbols: `node:path`, `process`, `require`, `__dirname`, `NodeJS.ErrnoException`.

1. Run `npm ls @types/node` to check whether Node.js types are installed.
2. If missing in a checkout of this project, run `npm ci` from the repository root to restore the locked dependencies.
3. In VS Code, press Ctrl+Shift+P and select **TypeScript: Restart TS Server**.
4. Run `npx playwright test --list`.
5. If errors remain, inspect the Problems panel (Ctrl+Shift+M). Check the TypeScript configuration, including any restrictive `types` settings and module-system compatibility.

Playwright transpiles TypeScript. Run the installed TypeScript compiler with `npx tsc --noEmit -p tsconfig.json` for static checking.

## Unfinalised executions

A managed run or quality gate is unfinalised when it never saved its final record. Its summary still shows `running`, or a gate has no `complete.json`. Run `npm run doctor`. It lists them under **Reporting and Storage** and changes nothing.

- **Active executions:** the recorded owner process is still running on this host. Wait for it to finish.
- **Orphaned executions:** the recorded owner on this host has exited, for example after the process was killed or the machine shut down.
- **Unverified executions:** the owner cannot be verified. This covers executions from version 1.2.0 or earlier, which record no owner, executions started on another host or container that shares the workspace, and unreadable owner records.

The framework never completes, repairs or deletes these executions. It does not invent outcomes or gate decisions for them. Report, rebuild, cleanup and failed-test commands refuse them, and History omits them. Their evidence is left as saved.

To recover:

1. Confirm that no QA Cortex, Playwright or Allure process is still using the execution, on any host or container sharing the workspace. For unverified executions this check is essential.
2. Keep any evidence you need, such as `playwright/`, `json/`, `junit/` or `allure-results/` under the execution folder.
3. Move or delete the folder `artifacts/runs/<run-id>/` or `artifacts/quality-gates/<gate-id>/`, together with its owner folder `artifacts/.owners/runs/<run-id>/` or `artifacts/.owners/quality-gates/<gate-id>/`, if present.
4. Run the suite or gate again to produce a complete record.

Owner folders contain empty markers only. They live outside the execution folders, so dashboards, History and hosted packages never include them.

## Browser executable not found

```powershell
npx playwright install
```

`npm run test:validation:browser` needs Playwright's Chromium. Install it with `npx playwright install chromium`. On Linux, add `--with-deps` to install system libraries. To use another Chromium build, set `QA_DASHBOARD_TEST_BROWSER` to its executable.

## Unsupported environment

Check `ENV`, the environment keys in [`config/project.config.ts`](../config/project.config.ts), and any existing shell environment overrides. Reset the PowerShell override using `Remove-Item Env:ENV -ErrorAction SilentlyContinue`. QA is the default when neither the shell nor `.env` sets a value.
