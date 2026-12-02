# QA Cortex Playwright Starter

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![QA Cortex Test Automation](https://github.com/QACortex/qa-cortex-playwright-starter/actions/workflows/test-automation.yml/badge.svg?branch=main)](https://github.com/QACortex/qa-cortex-playwright-starter/actions/workflows/test-automation.yml)

A reusable Playwright and TypeScript starter for browser automation. Its working example exercises a complete purchase in [QA Cortex Shop](https://qacortex.com/shop/), a public automation practice application with demo accounts, sample orders, and simulated payments. The scenario runs from sign-in through invoice download, order history, and logout.

## Live Automation Dashboard

[![View Live Dashboard](https://img.shields.io/badge/View_Live_Dashboard-QA_Cortex-2e651d?style=for-the-badge)](https://qacortex.github.io/qa-cortex-playwright-starter/)

[![Live QA Cortex dashboard showing the execution summary, cross-browser results, and interactive report links](docs/assets/live-automation-dashboard.png)](https://qacortex.github.io/qa-cortex-playwright-starter/)

- Review the latest automation execution summary and individual results for Chromium, Firefox, and WebKit.
- Explore the interactive [Playwright HTML report](https://qacortex.github.io/qa-cortex-playwright-starter/playwright/) and [Allure report](https://qacortex.github.io/qa-cortex-playwright-starter/allure/) when available.
- GitHub Actions publishes the dashboard to GitHub Pages after eligible runs. Reports are included only after [public report security validation](docs/github-pages.md#interactive-report-safety).

## What is included

- Two TypeScript shopping scenarios for existing and newly registered users.
- Page objects, shared UI components, and nine named Playwright steps.
- QA and UAT targets, local credential loading, and shared JSON fixtures.
- HTML, JUnit, JSON, and Allure reports, plus terminal output and conditional GitHub Actions annotations.
- Per-test invoice PDFs and retained failure screenshots, videos, and traces.

## Framework feature catalogue

| Feature | Description | Guide |
| --- | --- | --- |
| Environment management | Select environment settings and supply credentials locally. | [Configuration](docs/playwright-configuration.md) |
| Page Object Model | Reuse typed page objects and UI components with direct construction or Playwright fixtures. | [Page objects](docs/page-object-model.md) · [Custom fixtures](docs/fixtures.md) |
| Test data management | Keep static JSON inputs and environment settings separate. | [Test data](docs/test-data-management.md) |
| Runtime Data Export & Reuse | Save approved business data from passing tests and read it in a later execution. | [Runtime data guide](docs/runtime-data-export.md) · [Synthetic JSON](docs/examples/runtime-data.sample.json) |
| Parallel execution | Run isolated scenarios with Playwright workers. | [Configuration](docs/playwright-configuration.md) |
| Assertions | Use native hard and soft assertions for different checkpoints. | [Coding standards](docs/coding-standards.md) |
| Reporting and artifacts | Review Playwright HTML, Allure, machine-readable reports, and per-test artifacts. | [Reporting](docs/reporting.md) |
| CI and public dashboard | Run automation through GitHub Actions and view eligible reports on GitHub Pages. | [GitHub Actions](docs/github-actions.md) · [GitHub Pages](docs/github-pages.md) |

In a spec under `automation/tests/shop/`, stage a validated business reference using Playwright's `testInfo`. The runtime reporter saves eligible passing attempts under a separate local directory for each execution. The same utility works with other applications.

```ts
import { stageRuntimeData } from '../../../framework/utilities/data-export.mjs';

await stageRuntimeData(testInfo, { reference: validatedReference }, 'DEMO-001');
```

## Prerequisites and verified versions

| Tool | Verified version |
| --- | --- |
| Node.js | 26.13.1 |
| npm | 11.20.0 |
| Playwright Test | 1.65.1 |
| TypeScript | 6.0.3 |
| Node.js type definitions | 26.6.11 |
| Allure Playwright | 3.15.0 |
| Allure Commandline | 2.46.2 |
| Java | Temurin OpenJDK 21.0.8 |

Install Git, Node.js with npm, and the Playwright browser binaries. The supported Node.js range is `>=26.13.1 <27`. Use the version in [`.nvmrc`](.nvmrc) to match CI. With nvm on macOS or Linux, run `nvm install` and `nvm use` from the repository root. On Windows, select that version explicitly in your Node version manager or installer. Java is required for the Allure CLI, with Java 8 or later supported by the installed CLI. VS Code is optional.

## Quick start

Open a terminal in the project root, where `package.json` and the lockfile are located.

```powershell
npm ci
npx playwright install
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

On Linux, use `npx playwright install --with-deps` if the browser system packages are missing. To create the local file in a POSIX shell, use `test -f .env || cp .env.example .env`.

Leave `ENV=qa` in the local `.env` and fill in `QA_USERNAME` and `QA_PASSWORD` with the demo sign-in values displayed by the shop. Keep `.env` local. Each environment profile maps both the Shop and Lab base URLs. The Shop scenarios read the QA credential keys explicitly. See [test data and environment setup](docs/test-data-management.md) for details.

## Run the tests

| Command | Batch 3 cases | Browser | Workers |
| --- | --- | --- | ---: |
| `npm run test:smoke` | TC-01 | Chromium | 1 |
| `npm run test:sanity` | TC-02 | Chromium | 1 |
| `npm run test:regression` | TC-01 through TC-09 | Chromium, Firefox, WebKit | 2 |
| `npm run test:all` | TC-01 through TC-09 | Chromium, Firefox, WebKit | 2 |

Smoke and individually selected Lab cases need no Shop credentials. Sanity needs the existing-account secrets. Regression and All also need the separate registration secrets.

```powershell
npm run typecheck
npm run test:regression -- --list --reporter=list
npx playwright test --project=chromium --workers=1 --grep TC-05
```

Each Lab test opens the configured Lab home page and uses the sidebar to select its scenario. TC-09 checks the shipment status in order from Pending through Delivered. TC-02 and TC-03 share the [shopping workflow](docs/e2e-scenario.md) and run in separate browser contexts.

Run `npm run lint` to check JavaScript and TypeScript, including Playwright specs. Run `npm run lint:fix` to apply available fixes and review the resulting diff.

### Developer commands

Pass Playwright options and test filters after `--`.

| Command | Example |
| --- | --- |
| Rerun failed tests from your last Chromium run | `npm run test:failed -- --project=chromium` |
| Open UI mode with the Chromium tests available to inspect and run | `npm run test:ui -- --project=chromium` |
| Step through the Lab form test in Playwright Inspector | `npm run test:debug -- automation/tests/lab/user-information.spec.ts --project=chromium` |
| Record interactions against a local app using this repo's test ID attribute | `npm run codegen -- --test-id-attribute=data-test http://localhost:3000` |

For a failed-test rerun, use the same project selection and output directory as the preceding run. The default state file is `artifacts/test-results/.last-run.json`. Rerun before `npm run reports:clean`, `npm run test:fresh`, or another test run. Explicit cleanup removes this file, and Playwright can run the full selection when the file is missing. If the earlier run used `--output` or `--last-failed-file`, pass the same option and path again.

Selecting a Lab test directly requires no Shop credentials. If you select a Shop scenario in UI or Inspector, supply the credentials for that scenario. Codegen runs independently of the test configuration.

## Generate and open reports

```powershell
npm run test:fresh
npm run report:html
npm run report:allure:generate
npm run report:allure:open
```

Run `npm run reports:clean` to delete generated reports without running tests. Normal runs append Allure raw results. Fresh runs replace per-execution reports, dashboards, and failure artifacts. Historical runtime exports and legacy output are preserved. See [reporting and artifact handling](docs/reporting.md) before sharing outputs.

Generate and preview the local dashboard after a fresh run.

```powershell
npm run test:fresh
npm run report:allure:generate
node framework/dashboard/build-dashboard.mjs
node framework/dashboard/preview-dashboard.mjs
```

The loopback preview opens the native reports and gives access to matching runtime JSON and execution artifacts. Generate Allure after a failing run if raw results exist. See the [reporting guide](docs/reporting.md#dashboard-modes) for mode selection and access requirements.

## Run in GitHub Actions

Pull requests targeting `main` run ESLint, TypeScript checking, framework validation tests, and Playwright discovery. Run the same checks locally with `npm run check` and `npx --no-install playwright test --list --reporter=list`. These checks require no Shop credentials, browser binaries, or hosted application access. See the [PR validation workflow guide](docs/github-actions.md#pull-request-validation).

The manual workflow runs on Ubuntu 24.04 and uses Node.js 26.13.1 and Temurin 21. It installs Chromium for Smoke and Sanity, and Chromium, Firefox, and WebKit for Regression and All. The workflow must be on the repository's default branch before normal manual dispatch is available.

1. In **Settings → Secrets and variables → Actions**, confirm that the repository has `QA_USERNAME` and `QA_PASSWORD` secrets for the simulated shop.
2. Open **Actions → QA Cortex Test Automation → Run workflow**, select the branch and inputs, then start the run.
3. Open the run's **Summary** to see the outcome, counts, duration, and links to available artifacts. Raw diagnostic downloads are available for 14 days when a private repository explicitly enables them.

Select `qa` or `uat` and one of the four suites. Regression and All include registration. Only eligible QA runs can publish to Pages. See the [CI workflow guide](docs/github-actions.md) for credential and publication rules.

## Repository structure

```text
qa-cortex-playwright-starter/
├── automation/
│   ├── tests/                # Lab and Shop specs
│   ├── pages/                # App page objects
│   ├── components/           # Shared UI within each app
│   ├── fixtures/             # Test-scoped Lab and Shop page objects
│   ├── test-data/            # Static fixtures
│   ├── business-flows/       # Shared Shop journey
│   └── publication-policy.mjs
├── config/                   # Environment and project settings
├── framework/
│   ├── configuration/
│   ├── dashboard/
│   ├── reporting/
│   ├── security/
│   └── utilities/
├── artifacts/                # Generated reports, evidence, exports, and dashboards
├── docs/
└── .github/workflows/test-automation.yml
```

Develop tests in `automation/`, edit project identity and environment targets in [`config/project.config.ts`](config/project.config.ts), and open outputs from `artifacts/`. Keep secrets and runtime overrides in `.env` or the shell. The reusable implementation lives in `framework/`. Local dependencies, `.env`, and generated `artifacts/` are ignored. The npm manifest is named `qa-cortex-playwright-starter` and is marked private.

## Documentation

| Guide | What it covers |
| --- | --- |
| [Playwright configuration](docs/playwright-configuration.md) | Runner settings, browser projects, and optional reference configurations |
| [Coding standards](docs/coding-standards.md) | Naming, locators, assertions, and test tags |
| [Page Object Model](docs/page-object-model.md) | Page and component responsibilities with source examples |
| [Custom fixtures](docs/fixtures.md) | Native fixtures and traditional versus fixture-based POM |
| [Test data management](docs/test-data-management.md) | Environment values, fixtures, and runtime data |
| [End-to-end scenario](docs/e2e-scenario.md) | Nine stages and their assertions |
| [Reporting](docs/reporting.md) | Commands, outputs, retention, and validation |
| [Troubleshooting](docs/troubleshooting.md) | Common setup, test, and reporting failures |
| [GitHub Actions](docs/github-actions.md) | PR validation, manual dispatch, secrets, and CI artifacts |
| [GitHub Pages](docs/github-pages.md) | Public dashboard, local preview, and deployment safeguards |
| [Development roadmap](docs/development-roadmap.md) | Implemented phases and future work |

## Development status

Phases 1–7 are implemented. The checkout journey and report generation passed across all three browser projects. A separate intentional failure verified screenshot, video, and trace retention. Phase 7 completed hosted validation. The manual GitHub Actions workflow passed on Chromium, Firefox, and WebKit. A separate intentional hosted failure verified that the job stayed failed and retained diagnostic artifacts. The live dashboard and interactive reports are published through GitHub Actions and GitHub Pages. See the [development roadmap](docs/development-roadmap.md).

## License

The source and documentation are available under the [MIT License](LICENSE).
