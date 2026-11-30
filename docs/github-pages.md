# GitHub Pages publishing

[Back to the README](../README.md)

The public dashboard and validated interactive reports are generated from a fixed set of dashboard files in [dashboard/](../dashboard/) and an allowlisted summary built from the Playwright JSON report. It uses HTML, CSS, and vanilla JavaScript. The browser renders the summary as text, uses project-relative paths, and stores the selected light or dark theme locally.

## Public destinations

These links are **pending the first hosted deployment**.

| Destination | URL |
| --- | --- |
| Dashboard | [Automation dashboard](https://qacortex.github.io/qa-cortex-playwright-starter/) |
| Playwright | [Playwright report status](https://qacortex.github.io/qa-cortex-playwright-starter/playwright/) |
| Allure | [Allure report status](https://qacortex.github.io/qa-cortex-playwright-starter/allure/) |

The two report URLs serve the original interactive Playwright HTML viewer and the original Allure viewer with reviewed data. If a source report is unavailable or fails validation, its URL shows a notice and the dashboard link is disabled. Workflow archives remain separate from the Pages output.

## Local preview

Use files from one completed Playwright run with JSON and HTML reporting enabled. Generate Allure HTML from that same run before building the site:

```powershell
npm run report:allure:generate
node scripts/build-dashboard.mjs
node scripts/preview-dashboard.mjs
```

Open [the local dashboard](http://127.0.0.1:8000/qa-cortex-playwright-starter/). The Node.js preview serves the generated files under the GitHub Pages project path. Pass a JSON file path as the first argument to `build-dashboard.mjs` to preview another run. With an archived `<report-root>/json/results.json`, the builder validates companion reports from `<report-root>/html/` and `<report-root>/allure-report/`. A standalone JSON file outside that layout supplies statistics only. Keep the files from one fresh execution together. Reports on disk still have to pass the existing run and publication checks. For a single-browser report, set `SELECTED_BROWSER` to that browser before building. The local defaults are QA, all browsers, and all tests. Press Ctrl+C to stop the server.

## Data and safety

The generator creates the dashboard and an allowlisted summary in the ignored `site/` directory. It can also include validated interactive reports under `playwright/` and `allure/`. Raw Playwright JSON, JUnit, raw Allure results, and diagnostic directories are excluded. The generator removes stale recognized files from previous public exports, refuses unexpected output entries, and leaves local reports and workflow artifacts intact.

One Playwright test entry per browser project is one logical test, irrespective of retry count. Pass rate is `passed / (passed + failed + flaky)`. Skipped tests are excluded, and an empty denominator displays as unavailable. Browser time is the sum of that browser's reported attempt durations. Overall time is Playwright's elapsed duration. A selected browser with no usable result is unavailable. An unselected browser is **Not Run**. An unreconciled report with usable outcomes is marked partial, with counts reflecting only those outcomes. A failed test step is shown as failed even if it produced partial data. An unreadable or missing report renders an unavailable local preview and blocks hosted publication.

## Interactive report safety

Full reports require a complete passing default-suite run with the approved QA Cortex Shop demo account. The multi-user suite publishes aggregate results only, including on passing runs. Registration credentials, customer details, and invoice contents stay outside the public Pages payload. The workflow records whether the test used that account without printing its values. A local build verifies the recorded Playwright demo fill actions before trusting the corresponding local Allure run.

The Playwright HTML shell is checked against the reviewed reporter version. The exporter decompresses its embedded ZIP, checks that it matches the selected run, scans its recorded steps and attachments, and preserves the original HTML and approved invoice files. Allure retains its interactive client, browser results, steps, history, data, and approved invoices. Its public copy omits runner host/thread labels, replaces their names in Timeline with neutral labels, and omits the analytics bootstrap and auxiliary mail and metrics exports. The Playwright viewer retains its assertion details. The Allure viewer retains the detail produced by the existing Allure reporter configuration.

The validator rejects unknown reporter assets, non-demo fill values, unexpected email addresses or URL hosts, credential-like strings, unapproved absolute paths, and unknown attachments. Only the reviewed demo invoice PDF structure and text forms are permitted. Flaky or failed executions publish the summary and unavailable notices because screenshots, videos, traces, and failure payloads cannot be safely exported by this validator. A validator change is needed when reporter assets or the approved fixture format changes. Review a representative export before making that change.

## Deployment and freshness

The existing [manual workflow](../.github/workflows/automation.yml) generates reports for test execution. Raw diagnostic uploads require an explicit opt-in in a private repository. Runtime JSON and staging files stay outside both artifact and Pages upload paths. Only manual runs on `main` in `QACortex/qa-cortex-playwright-starter` can build and upload the public Pages artifact. A failed test can still produce a publishable summary, and the original test step preserves its failure outcome.

A separate deployment job uses the `github-pages` environment. It serializes deployments and checks GitHub's latest manual `main` run and attempt while holding the deployment lock. An older run or attempt skips deployment. A newer dispatch supersedes older pending work even if the newer run later fails setup, in which case the existing published dashboard stays in place. Rerun all jobs if a new deployment attempt needs a fresh Pages artifact.

The workflow defaults to `contents: read`. Only the deployment job gets `pages: write` and `id-token: write`, plus `actions: read` for the freshness check. QA secrets remain scoped to the automation job's existing steps. Deployment uses the official Pages actions with immutable commit pins. There is no publishing branch.

## Settings and troubleshooting

- Confirm **Settings → Pages → Source** is **GitHub Actions** and restrict the `github-pages` environment to `main` if it is not already restricted. Existing approval rules may require an authorized reviewer.
- If deployment is skipped, check that the run was manual, started from `main` in the canonical repository, produced a valid summary, and was still the latest run attempt when the freshness check ran.
- If artifact preparation reports an unexpected site entry, move that entry outside `site/` and rebuild. The generator preserves unknown files and fails closed.
- If deployment fails, inspect the artifact upload, freshness check, and deployment step logs. A freshness API error blocks deployment.
- If a card is unavailable, check the Build public dashboard warning for the reason. A hosted pass alone does not approve an export. Build from matching JSON, Playwright HTML, and Allure HTML output from a fresh passing demo execution.

Hosted deployment of the updated suite selection and publication policy is pending. [GitHub Pages workflow setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
