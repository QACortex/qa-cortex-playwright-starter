# GitHub Actions workflow

[Back to the README](../README.md)

[QA Cortex Automation](../.github/workflows/automation.yml) runs the Playwright suite on demand. It uses one GitHub-hosted `ubuntu-24.04` job with a 30-minute timeout, Node.js 26.13.1, Temurin 21, and an npm download cache keyed to `package-lock.json`. The workflow uses SHA-pinned official actions, a read-only repository token, and checkout without persisted Git credentials.

## Run the workflow manually

1. Confirm that [the workflow file](../.github/workflows/automation.yml) exists on the repository's default branch. GitHub requires this before the manual trigger is available. You also need write access to the repository. [GitHub manual workflow documentation](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)
2. In **Settings → Secrets and variables → Actions**, configure `QA_USERNAME` and `QA_PASSWORD` for the QA Cortex simulated shop. For the `multi-user` suite, also configure `QA_REGISTRATION_EMAIL` and `QA_REGISTRATION_PASSWORD` with a separate synthetic identity. Use credentials unique to this practice application.
3. Go to **Actions**, select **QA Cortex Automation**, choose **Run workflow**, and select the branch and inputs.
4. Open the run's **Summary** for the test outcome, counts, duration, and artifact links.

| Input | Choices | Default |
| --- | --- | --- |
| Environment | `qa` | `qa` |
| Browser | `all`, `chromium`, `firefox`, `webkit` | `all` |
| Test suite | `all`, `multi-user` | `all` |
| Private diagnostics | Boolean opt-in for raw logs and diagnostic uploads in a private repository | `false` |

The default suite excludes the registration-tagged scenario. Select `multi-user` to run both shopping journeys with two workers across the selected browser projects. That mode requires both registration secrets and fails preflight if either is missing. Local general runs retain the optional registration skip. Each test uses its own browser context, where the practice application stores registrations and orders. To add another environment, update the environment mapping, allowed workflow choices, credential handling, and target checks together. Production execution is disabled in this workflow.

## Execution and failure handling

The workflow checks out the selected ref, sets up Node.js and Java, runs `npm ci` and TypeScript validation, then installs Playwright browsers with Linux system dependencies. With an individual browser selected, it installs only that browser and passes its project to `npm run test:fresh`. The QA secrets are scoped to the validation and test steps. The workflow validates their presence and passes the selected environment through `ENV` without creating a local environment file.

Playwright's exit status determines whether the test step fails. On failure, report generation still runs where inputs exist. Raw artifact upload is available only when a private repository explicitly enables private diagnostics. A setup failure can leave all report paths empty. The summary distinguishes the job result from the test step outcome, uses Playwright JSON statistics when valid, and reports unavailable counts without substituting zero. If JSON duration is unavailable, it uses the test step duration when recorded. Outside private diagnostics, the test step suppresses raw terminal output and detailed annotations. It reports failure with a fixed message. The summary shows aggregate counts and allowlisted per-attempt details for E2E-001 and E2E-002, including browser, retry number, status, duration, failure category, and runtime persistence status. A passing test can still fail the job if runtime persistence fails. Categories describe observable symptoms and narrow the next investigation.

## Download and open reports

For a private run with diagnostics enabled, download the relevant ZIP under **Artifacts** or use the summary links. Public runs expose aggregate results and, for eligible demo runs of either suite, the validated interactive reports on Pages. Each artifact name ends in the workflow attempt number. GitHub retains these uploads for 14 days.

| Artifact name prefix | Contents |
| --- | --- |
| `playwright-html` | Playwright HTML report with test steps and attachments |
| `allure-html` | Generated Allure report |
| `allure-raw-results` | Raw Allure results and attachment files for regeneration |
| `junit-and-json` | Playwright JUnit XML and JSON results |
| `playwright-test-artifacts` | Per-test invoices and retained failure screenshots, videos, and traces |

Extract the full report ZIP, including its data and attachment files. For Playwright HTML, run `npx playwright show-report <extracted-report-folder>` from a checkout with dependencies installed. For Allure HTML, run `npx allure open <extracted-report-folder>` with Java available. Use the [reporting guide](reporting.md) for local generation and cleanup.

Raw reports can contain credentials, signed-in screenshots, DOM or network details, and invoice content. The public diagnostic summary never copies raw messages, assertion values, URLs, stacks, attachment paths, or report contents. Review historical artifacts before changing repository visibility. Runtime JSON and its staging files remain outside report and site upload paths. See the [public report policy](reporting.md#public-report-policy).

## Troubleshooting

- **Run workflow is missing.** Check that the workflow exists on the default branch, Actions is enabled, and your account has write access.
- **Credential validation fails.** Check the existing-user secrets and, for the multi-user selection, both registration secrets in GitHub settings. The workflow prints the required names without displaying values.
- **Browser installation or tests fail.** Start with the corresponding step log. If private diagnostics are unavailable, reproduce the selected Chromium run locally to inspect the first failed step and trace.
- **Allure or summary data is missing.** Check whether the test step ran and produced raw results and Playwright JSON. Failed setup can leave no reports to upload. Allure generation also requires a working Java installation.

The earlier single-user workflow passed on Chromium, Firefox, and WebKit. A separate intentional GitHub Actions failure kept the workflow failed and uploaded the available reports, screenshots, videos, and traces. Push, pull request, and scheduled triggers remain out of scope. The [Pages publishing flow](github-pages.md) adds a separate deployment job for eligible manual runs on `main`. It publishes the dashboard and includes interactive reports only after demo-account and report validation. Hosted validation of the updated multi-user suite and upload restrictions is pending.
