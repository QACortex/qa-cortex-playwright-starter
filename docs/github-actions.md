# GitHub Actions workflow

[Back to the README](../README.md)

## Pull request validation

[PR Validation](../.github/workflows/pr-validation.yml) runs automatically for pull requests targeting `main`, in two parallel jobs: **Lint, typecheck, and validate** on Ubuntu 24.04 and **Lint, typecheck, and validate (Windows)** on Windows 2025. The Ubuntu check keeps its earlier name, so existing branch protection rules still match it. Add the Windows check to the required checks if it should also block merging. A newer run cancels an older run for the same PR. Each job uses the Node.js version in `.nvmrc`, installs locked dependencies, and uses a read-only checkout without persisted credentials.

Run the same commands locally from the project root.

```sh
npm ci
npm run check
npx playwright install chromium
npm run test:validation:browser
npx --no-install playwright test --list --reporter=list
```

`npm run check` runs ESLint, `npm run typecheck` (`tsc --noEmit`), and the framework validation tests. Discovery lists tests across the configured projects. Real-browser validation drives the dashboard in Chromium. On Linux, the workflow installs Chromium with `--with-deps`. The jobs require no Shop credentials, repository secrets or hosted application access, and do not run application tests in a browser.

## Run the workflow manually

[QA Cortex Test Automation](../.github/workflows/test-automation.yml) runs the Playwright suite on demand. It uses one GitHub-hosted `ubuntu-24.04` job with a 30-minute timeout, the Node.js version pinned in [`.nvmrc`](../.nvmrc), Temurin 21, and an npm download cache keyed to `package-lock.json`. Use the same Node.js version locally to reproduce CI. The workflow uses SHA-pinned official actions, a read-only repository token, and checkout without persisted Git credentials.

1. Confirm that [the workflow file](../.github/workflows/test-automation.yml) exists on the repository's default branch. GitHub requires this before the manual trigger is available. You also need write access to the repository. [GitHub manual workflow documentation](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
2. In **Settings → Secrets and variables → Actions**, configure the required [workflow secrets](#workflow-secrets) for the selected environment.
3. Go to **Actions**, select **QA Cortex Test Automation**, choose **Run workflow**, and select the branch and inputs.
4. Open the run's **Summary** for the test outcome, counts, duration, and artifact links.

| Input | Choices | Default |
| --- | --- | --- |
| Environment | `qa` or `uat` | `qa` |
| Execution strategy | Independent (`independent`), Quick Gate (`quick`), Release Gate (`release`) | `independent` |
| Test suite | `smoke`, `sanity`, `regression`, `all` | `all` |
| Application | Text input. Enter `all` or a configured ID such as `shop` or `lab` | `all` |
| Private diagnostics | Boolean opt-in for raw logs and diagnostic uploads in a private repository | `false` |

Smoke and Sanity use Chromium with one worker. Regression and All use Chromium, Firefox, and WebKit with two workers. Each scenario uses an independent browser context. Production execution is disabled in this workflow.

The suite picker applies to Independent. A gate uses the configured stage sequence, installs the union of its browser projects, and calls the same runner as the local npm command. Stage policy controls the job result. After a blocked stage, the job can still upload a validated QA Pages bundle or an opt-in private diagnostic bundle. UAT cannot publish to Pages. See the [quality gate guide](quality-gates.md).

### Consumer workflow inputs

Edit the manual workflow's static environment, suite and strategy choices to match `environments`, `execution.suites` and `qualityGates.gates` in your project configuration. Update the application input's description and default for your configured `applications`. Keep `independent` as the strategy value for a single suite and `all` as the application selector for all applications. For gate strategies, list only configured gate IDs distinct from the `independent` workflow selector, and select all applications. If you do not configure gates, keep only the independent strategy. Update the test step's secret mappings for your own preflight contract. The configuration loader validates all selections and retains non-production restrictions. PR discovery requires no suite, application or secret inputs. Pages publication still requires separate explicit authorization.

### Workflow secrets

1. In the repository, open **Settings → Secrets and variables → Actions → Secrets → New repository secret**.
2. Create a secret for each key required by the selected environment, application, and suite or gate. Use the exact names in the [credential tables](test-data-management.md#required-credentials-by-run).
3. Select the matching **Environment** when dispatching the workflow. The workflow passes that input as `ENV` and maps the matching Actions secrets into the test step. A local `.env` stays on your machine.

Independent Smoke and Lab-only runs need no Shop secrets. Quick Gate needs the existing-user pair for Sanity. Release Gate also reaches Regression if earlier stages pass. The bundled publication policy generates synthetic registration credentials for Regression or All on manual QA runs from `main` in the configured publication repository when **Application** is `all`, the approved public demo sign-in is supplied, and private diagnostics are disabled. Supply the registration secrets for other runs that execute those suites with Shop included. See the [public report policy](reporting.md#public-report-policy).

## Execution and failure handling

The workflow checks out the selected ref, sets up Node.js and Java, runs `npm ci` and TypeScript validation, then installs the browsers required for the selected suite or gate. Independent execution uses the same suite launcher as the npm commands. Credentials are scoped to the test step, and the selected environment is passed through `ENV`. Eligible runs share the same optional synthetic input hook as the Quality Gate. Synthetic values pass directly to the runner without shell output or GitHub step outputs. A fork needs its own explicitly approved publication configuration.

Playwright's exit status determines whether the test step fails. On failure, report generation still runs where inputs exist. Raw artifact upload is available only when a private repository explicitly enables private diagnostics. A setup failure can leave all report paths empty. The summary distinguishes the job result from the test step outcome, uses Playwright JSON statistics when valid, and reports unavailable counts without substituting zero. If JSON duration is unavailable, it uses the test step duration when recorded. Outside private diagnostics, the test step suppresses raw terminal output and detailed annotations. It reports failure with a fixed message. The summary shows aggregate counts and allowlisted per-attempt details for TC-01 through TC-09, including browser, retry number, status, duration, failure category, and runtime persistence status. A passing test can still fail the job if runtime persistence fails. Categories describe observable symptoms and narrow the next investigation.

An independent run writes to `artifacts/runs/<run-id>/` and emits its ID before Playwright starts. Report generation, diagnostics and uploads use that explicit ID and verify the GitHub run, attempt, repository, ref and commit. Hosted commands never select through `latest.json`. The Pages step takes only the validated Public dashboard from the selected run. Missing, interrupted or mismatched execution data leaves the existing deployment in place.

## Download and open reports

For a private run with diagnostics enabled, download the relevant ZIP under **Artifacts** or use the summary links. Public runs expose aggregate results and, for eligible demo executions, the validated interactive reports on Pages. The report artifact names end in the workflow attempt number. GitHub retains these uploads for 14 days. A downloaded Internal dashboard is a static bundle. Extract it together and serve it from trusted, authenticated internal storage to view the saved overview and included evidence. The archive alone does not supply execution history or flaky analytics. Those require an [explicitly selected Internal preview](reporting.md#execution-history) and the retained execution summary and native results restored to their expected paths. Public dashboards expose neither view. GitHub allows signed-in users with repository read access to download workflow artifacts. This repository is public, so the internal artifact and raw diagnostics stay disabled here. [GitHub artifact access documentation](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts)

| Artifact name prefix | Contents |
| --- | --- |
| `playwright-html` | Playwright HTML report with test steps and attachments |
| `allure-html` | Generated Allure report |
| `allure-raw-results` | Raw Allure results and attachment files for regeneration |
| `junit-and-json` | Playwright JUnit XML and JSON results and runtime persistence diagnostics |
| `internal-dashboard` | Dashboard, available native reports, permitted execution artifacts and matching runtime downloads |
| `playwright-test-artifacts` | Per-test invoices and retained failure screenshots, videos, and traces |

Extract the full report ZIP, including its data and attachment files. For Playwright HTML, run `npx playwright show-report <extracted-report-folder>` from a checkout with dependencies installed. For Allure HTML, run `npx allure open <extracted-report-folder>` with Java available. Use the [reporting guide](reporting.md) for local generation and cleanup.

Raw reports can contain credentials, signed-in screenshots, DOM or network details, and invoice content. The public diagnostic summary never copies raw messages, assertion values, URLs, stacks, attachment paths, or report contents. Review historical artifacts before changing repository visibility. Raw runtime JSON and staging remain outside the raw report uploads. The dashboard packages matched finalized exports. Public runtime copies must meet the stricter public schema. See the [public report policy](reporting.md#public-report-policy).

## Troubleshooting

- **Run workflow is missing.** Check that the workflow exists on the default branch, Actions is enabled, and your account has write access.
- **Credential validation fails or the run shows a generic failure.** Verify the selected environment, application, suite or gate, and exact repository secret names. Public runs suppress raw test output. Use the [credential troubleshooting guide](troubleshooting.md#sign-in-or-configuration-errors) to reproduce the selection locally and inspect the preflight message.
- **Browser installation or tests fail.** Start with the corresponding step log. If private diagnostics are unavailable, reproduce the selected suite locally to inspect the first failed step and trace.
- **Allure or summary data is missing.** Check whether the test step ran and produced raw results and Playwright JSON. Failed setup can leave no reports to upload. Allure generation also requires a working Java installation.

At the earlier single-user checkpoint, the workflow passed on Chromium, Firefox, and WebKit. A separate intentional GitHub Actions failure kept the workflow failed and uploaded the available reports, screenshots, videos, and traces. See the [Stage 5 roadmap](development-roadmap.md#stage-5-reporting-and-analytics) for the later independent QA All pass and the observed blocked Release Gate. The [Pages deployment job](github-pages.md#deployment-and-freshness) has a separate outcome from test execution. Native report approval is evaluated independently of both.
