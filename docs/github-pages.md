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

The two report URLs serve the original interactive Playwright HTML viewer and the original Allure viewer with reviewed data. If a source report is unavailable or fails validation, its URL shows a notice and the dashboard link is disabled. Workflow archives remain separate from the Pages output.

## Local preview

Use files from one Playwright execution with JSON and HTML reporting enabled. Generate Allure HTML from that same run before building the site:

```powershell
npm run report:allure:generate
$env:REPORT_MODE = 'public'
node framework/dashboard/build-dashboard.mjs
node framework/dashboard/preview-dashboard.mjs
```

Open [the local dashboard](http://127.0.0.1:8000/qa-cortex-playwright-starter/). The Node.js preview serves the generated files under the GitHub Pages project path. Pass a JSON file path as the first argument to `build-dashboard.mjs` to preview another run. With an archived `<report-root>/json/results.json`, the builder validates companion reports from `<report-root>/playwright/` and `<report-root>/allure/`. Legacy archives with `html/` and `allure-report/` also work. A standalone JSON file outside that layout supplies statistics only. Keep the files from one fresh execution together. Reports on disk still have to pass the existing run and publication checks. For a single-browser report, set `SELECTED_BROWSER` to that browser before building. Local builds infer the browser selection from Playwright JSON and use QA and All as fallbacks. Press Ctrl+C to stop the server.

## Data and safety

An independent hosted run stages its allowlisted dashboard under `artifacts/runs/<run-id>/dashboard/public/`. The builder verifies the explicit execution ID, GitHub workflow run and attempt, and the report recorded at completion. It can include validated interactive reports under `playwright/` and `allure/`. The execution summary, latest pointer, raw reports, native failure state and private diagnostics stay outside the Pages bundle. Quality Gates retain their own staging directories.

One Playwright test entry per browser project is one logical test, irrespective of retry count. Pass rate is `passed / (passed + failed + flaky)`. Skipped tests are excluded, and an empty denominator displays as unavailable. Browser time is the sum of that browser's reported attempt durations. Overall time is Playwright's elapsed duration. A selected browser with no usable result is unavailable. An unselected browser is **Not Run**. An unreconciled report with usable outcomes is marked partial, with counts reflecting only those outcomes. A failed test step is shown as failed even if it produced partial data. An unreadable or missing report renders an unavailable local preview and blocks hosted publication.

## Interactive report safety

Interactive reports require reconcilable execution evidence, approval of the synthetic inputs, and independent content validation. The suite name is a display label. Successful, safely failed, and retrying executions can qualify. Both reports must match the title, project, attempt start, and outcome in the same Playwright JSON. One missing or unsafe report disables only its own link.

Eligible manual QA runs on main use the approved Shop sign-in pair from repository Actions secrets. For Regression and All, the test step generates a disposable registration password for the reviewed synthetic identity in memory. It checks the effective inputs before executing Playwright. The dashboard build receives only the result of that check. UAT, feature-branch, and private-diagnostics runs use configured registration secrets. For a reviewed local demo preview, set `PUBLIC_DEMO_APPROVED=true` when building. Leave it unset for unknown inputs.

The Playwright HTML shell is checked against the reviewed reporter version. The exporter checks the native viewer shell, scans the captured data, and repacks the reviewed data with the original interactive viewer and approved invoices. Allure retains its interactive client, browser results, steps, history, data, and approved invoices. Its public copy omits runner host/thread labels, replaces their names in Timeline with neutral labels, and omits the analytics bootstrap and auxiliary mail and metrics exports. The Playwright viewer retains its assertion details. The Allure viewer retains the detail produced by the existing Allure reporter configuration.

The validator rejects unknown reporter assets, non-demo fill values, unexpected email addresses or URL hosts, credential-like strings, unapproved absolute paths, and unknown attachments. Only the reviewed demo invoice PDF structure and text forms are permitted. Public copies omit source snippets, stack traces, and the runner's automatic error-context document. Reviewed numeric or boolean equality assertions retain expected and observed values. Screenshots, videos, traces, raw terminal output, unexpected failure diagnostics, and unapproved attachments still make the affected report ineligible. Use reviewed synthetic fixtures and avoid recording credentials or personal data in test titles, output, assertion messages, and attachments. Review representative artifacts before expanding any approved format. A validator change is needed when reporter assets or the approved fixture format changes. Review a representative export before making that change.

## Deployment and freshness

The existing [manual workflow](../.github/workflows/test-automation.yml) generates reports for test execution. Raw diagnostic uploads require an explicit opt-in in a private repository. Raw runtime files and staging stay outside upload paths. Validated, finalized copies can appear in the public dashboard. Only manual runs on `main` in the trusted repository configured in [`config/project.config.ts`](../config/project.config.ts) can build and upload the public Pages artifact. A failed test can still produce a publishable summary, and the original test step preserves its failure outcome.

A separate deployment job uses the `github-pages` environment. It serializes deployments and checks GitHub's latest manual `main` run and attempt while holding the deployment lock. An older run or attempt skips deployment. A newer dispatch supersedes older pending work even if the newer run later fails setup, in which case the existing published dashboard stays in place. Rerun all jobs if a new deployment attempt needs a fresh Pages artifact.

The workflow defaults to `contents: read`. Only the deployment job gets `pages: write` and `id-token: write`, plus `actions: read` for the freshness check. QA secrets remain scoped to the automation job's existing steps. Deployment uses the official Pages actions with immutable commit pins. There is no publishing branch.

## Settings and troubleshooting

- Confirm **Settings → Pages → Source** is **GitHub Actions** and restrict the `github-pages` environment to `main` if it is not already restricted. Existing approval rules may require an authorized reviewer.
- If deployment is skipped, check that the run was manual, started from `main` in the canonical repository, produced a valid summary, and was still the latest run attempt when the freshness check ran.
- If artifact preparation reports an unexpected site entry, inspect the selected run's `dashboard/public/` directory. The generator preserves unknown files and fails closed.
- If deployment fails, inspect the artifact upload, freshness check, and deployment step logs. A freshness API error blocks deployment.
- If a card is unavailable, check the Build public dashboard warning for the reason. A hosted pass alone does not approve an export. Build from matching JSON, Playwright HTML, and Allure HTML output from a fresh passing demo execution.

Hosted deployment of the expanded publication policy is pending. [GitHub Pages workflow setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

The default local build writes to `artifacts/dashboard/local/`. Internal output is a separate restricted artifact. The public bundle can also contain approved synthetic Shop order and Lab invoice exports. Missing or rejected reports leave dashboard counts available and display a non-sensitive reason.
