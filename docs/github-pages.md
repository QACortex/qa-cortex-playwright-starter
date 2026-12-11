# GitHub Pages publishing

[Back to the README](../README.md)

The public dashboard and validated interactive reports are generated from a fixed set of dashboard files in [framework/dashboard/](../framework/dashboard/) and an allowlisted summary built from the Playwright JSON report. It uses HTML, CSS, and vanilla JavaScript. The browser renders the summary as text, uses project-relative paths, and stores the selected light or dark theme locally.

## Public destinations

The live dashboard is available at these destinations. Interactive reports appear when the current execution qualifies for publication.

| Destination | URL |
| --- | --- |
| Dashboard | [Automation dashboard](https://qacortex.github.io/qa-cortex-playwright-starter/) |
| Playwright | [Playwright report status](https://qacortex.github.io/qa-cortex-playwright-starter/playwright/) |
| Allure | [Allure report status](https://qacortex.github.io/qa-cortex-playwright-starter/allure/) |

The report URLs shown above apply to independent runs. For a Quality Gate, follow the report links for the selected stage from the dashboard. Available reports use the native viewers with reviewed data. If a source report is unavailable or fails validation, the dashboard shows a notice and withholds its report link. Workflow archives remain separate from the Pages output.

## Local preview

Use Local mode to build and preview reports from one local execution. Set `$run` to its managed run ID and use the same selection throughout. Allure generation requires Java.

```powershell
npm run report:allure:generate -- "--run=$run"
$env:REPORT_MODE = 'local'
node framework/dashboard/build-dashboard.mjs "--run=$run"
node framework/dashboard/preview-dashboard.mjs "--run=$run"
```

Open the loopback URL printed by the preview. If port 8000 is occupied, it tries ports 8001 through 8010. To choose a specific port in PowerShell, set `$env:DASHBOARD_PORT = '8015'` before launching the preview. If that port is occupied, select a free port or run `Remove-Item Env:DASHBOARD_PORT` to restore automatic selection. Its history and flaky analytics query retained execution artifacts. A downloaded Internal dashboard can show its saved overview and included evidence. An [explicitly selected Internal preview](reporting.md#execution-history) with the underlying artifacts is required for Internal analytics. Public dashboards exclude execution history and flaky analytics. Previewing a dashboard does not publish it. Press Ctrl+C to stop the server.

Public navigation links must pass the publication policy's host and content checks. If a site origin also hosts a distinct configured private environment, links on that origin must match a URL in the approved publication environment. Local and Internal dashboards use valid configured links.

## Data and safety

Public publication is available to eligible manual GitHub Actions dispatches on `main` in the approved repository, using the approved environment and consumer policy. The starter permits QA with all applications selected and private diagnostics disabled. Selecting QA alone does not authorize publication.

An eligible independent run stages its allowlisted dashboard under `artifacts/runs/<run-id>/dashboard/public/`. The builder checks the explicit execution ID against the workflow run and attempt, repository, ref, event, and commit, and verifies the recorded report digest. An authorized hosted Quality Gate builds from its own isolated stage results. The managed run summary, latest pointer, raw reports, native failure state, and private diagnostics stay outside the Pages bundle.

One Playwright test entry per browser project is one logical test, irrespective of retry count. Pass rate is `passed / (passed + failed + flaky)`. Skipped tests are excluded, and an empty denominator displays as unavailable. Browser time is the sum of that browser's reported attempt durations. Overall time is Playwright's elapsed duration. A selected browser with no usable result is unavailable. An unselected browser is **Not Run**. An unreconciled report with usable outcomes is marked partial, with counts reflecting only those outcomes. A failed test step is shown as failed even if it produced partial data. An unreadable or missing report renders an unavailable local preview and blocks hosted publication.

## Interactive report safety

Interactive reports require reconcilable execution evidence, approval of the synthetic inputs, and independent content validation. The suite name is a display label. Successful, safely failed, and retrying executions can qualify. Both reports must match the title, project, attempt start, and outcome in the same Playwright JSON. One missing or unsafe report disables only its own link.

Eligible manual QA runs on main use the approved Shop sign-in pair from repository Actions secrets. For Regression and All, the test step generates a disposable registration password for the reviewed synthetic identity in memory. It checks the effective inputs before executing Playwright. The dashboard build receives only the result of that check. UAT, feature-branch, and private-diagnostics runs use configured registration secrets. `PUBLIC_DEMO_APPROVED` carries the hosted input-review result into report generation. It does not grant hosted authorization. Manually setting it or building from a local execution does not authorize Pages publication. Runtime JSON also requires a matching eligible passing attempt and separate consumer-policy and framework validation before a reviewed copy can be included.

The Playwright HTML shell is checked against the reviewed reporter version. The exporter checks the native viewer shell, scans the captured data, and repacks the reviewed data with the original interactive viewer and approved invoices. Allure retains its interactive client, browser results, steps, history, data, and approved invoices. Its public copy omits runner host/thread labels, replaces their names in Timeline with neutral labels, and omits the analytics bootstrap and auxiliary mail and metrics exports. The Playwright viewer retains its assertion details. The Allure viewer retains the detail produced by the existing Allure reporter configuration.

The validator rejects unknown reporter assets, non-demo fill values, unexpected email addresses or URL hosts, credential-like strings, unapproved absolute paths, and unknown attachments. Only the reviewed demo invoice PDF structure and text forms are permitted. Public copies omit source snippets, stack traces, and the runner's automatic error-context document. Reviewed numeric or boolean equality assertions retain expected and observed values. Screenshots, videos, traces, raw terminal output, unexpected failure diagnostics, and unapproved attachments still make the affected report ineligible. Use reviewed synthetic fixtures and avoid recording credentials or personal data in test titles, output, assertion messages, and attachments. Review representative artifacts before expanding any approved format. A validator change is needed when reporter assets or the approved fixture format changes. Review a representative export before making that change.

## Deployment and freshness

The existing [manual workflow](../.github/workflows/test-automation.yml) generates reports for test execution. Raw diagnostic uploads require an explicit opt-in in a private repository. Raw runtime files and staging stay outside upload paths. Validated, finalized copies can appear in the public dashboard. Only manual runs on `main` in the trusted repository configured in [`config/project.config.ts`](../config/project.config.ts) can build and upload the public Pages artifact. A failed test can still produce a publishable summary. The test result, approval of native reports and runtime exports, and the separate deployment outcome are independent.

A separate deployment job uses the `github-pages` environment. It serializes deployments and checks GitHub's latest manual `main` run and attempt while holding the deployment lock. An older run or attempt skips deployment. A newer dispatch supersedes older pending work even if the newer run later fails setup, in which case the existing published dashboard stays in place. Rerun all jobs if a new deployment attempt needs a fresh Pages artifact.

The workflow defaults to `contents: read`. Only the deployment job gets `pages: write` and `id-token: write`, plus `actions: read` for the freshness check. QA secrets remain scoped to the automation job's existing steps. Deployment uses the official Pages actions with immutable commit pins. There is no publishing branch.

## Settings and troubleshooting

- Confirm **Settings → Pages → Source** is **GitHub Actions** and restrict the `github-pages` environment to `main` if it is not already restricted. Existing approval rules may require an authorized reviewer.
- If deployment is skipped, check that the run was manual, started from `main` in the canonical repository, produced a valid summary, and was still the latest run attempt when the freshness check ran.
- If artifact preparation reports an unexpected site entry, inspect the selected run's `dashboard/public/` directory. The generator preserves unknown files and fails closed.
- If deployment fails, inspect the artifact upload, freshness check, and deployment step logs. A freshness API error blocks deployment.
- If a card is unavailable, check the workflow warning for that report. A hosted pass alone does not approve an export. Both native reports must match the selected hosted execution's Playwright JSON and pass their own review before inclusion.

Deployment of the expanded publication policy was pending at the earlier checkpoint. The [Stage 5 roadmap](development-roadmap.md#stage-5-reporting-and-analytics) records the later verified deployments for an independent QA All pass and a blocked QA Release Gate. [GitHub Pages workflow setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

Managed Local output is written under the selected run or gate's `dashboard/local/` directory. The shared legacy path is `artifacts/dashboard/local/`. Internal output is a separate restricted artifact. The public bundle can also contain approved synthetic Shop order and Lab invoice exports. Missing or rejected reports leave dashboard counts available and display a non-sensitive reason.
