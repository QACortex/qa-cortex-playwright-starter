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

await stageRuntimeData(testInfo, { reference: validatedReference });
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

Install Git and Node.js with npm. The supported Node.js range is `>=26.13.1 <27`. Use the version in [`.nvmrc`](.nvmrc) to match CI. With nvm on macOS or Linux, run `nvm install` and `nvm use` from the repository root. On Windows, select that version in your Node version manager or installer. Java is required when generating Allure reports.

## Quick Start

Open a terminal in the project root, where `package.json` and the lockfile are located.

```sh
npm run setup
```

Setup installs locked dependencies and the configured browsers, validates the project config and creates `.env` from `.env.example` if needed. Review `.env` locally and run `npm run test:all -- --list` to see available tests. [Setup and troubleshooting](docs/setup.md)

Run `npm run doctor` to diagnose Node.js, dependencies, configuration, browser installations, suite discovery and reporting prerequisites. Doctor leaves installations and settings alone. [Doctor guide](docs/doctor.md)

Run `npm run framework:version` to see the installed framework version and check configuration schema compatibility. Your project's package version is independent. [Version management](docs/version-management.md)

Run `npm run framework:upgrade:preview -- --source=<local-release-directory>` to compare a candidate release before making manual changes. [Upgrade preview](docs/upgrade-preview.md)

Run `npm run generate -- --type=page --app=banking --name=login --dry-run` to preview an automation scaffold. [Code scaffolding](docs/code-generation.md)

For the bundled examples, use `ENV=qa` and the `QA_` keys, or use `ENV=uat` and the `UAT_` keys. The shell takes precedence over the file. [Environment and credential setup](docs/test-data-management.md)

## Test Execution

| Command | Batch 3 cases | Browser | Workers |
| --- | --- | --- | ---: |
| `npm run test:smoke` | TC-01 | Chromium | 1 |
| `npm run test:sanity` | TC-02 | Chromium | 1 |
| `npm run test:regression` | TC-01 through TC-09 | Chromium, Firefox, WebKit | 2 |
| `npm test` (starter default) or `npm run test:all` | TC-01 through TC-09 | Chromium, Firefox, WebKit | 2 |

Start with `npm run test:smoke` for a credential-free run. `npm test` runs `execution.defaultSuite`, which is All in the starter and requires the selected environment's Shop sign-in and registration credentials. Shop Sanity requires sign-in credentials. Combined and Shop-selected Regression and All runs require both accounts. Use `--app=lab` with a named suite to exclude Shop from its credential preflight. Discovery also runs without Shop credentials.

Use `npm run test:suite -- <suite-id> --list` to discover a configured suite, or omit `--list` to execute it. See [custom suite configuration](docs/playwright-configuration.md#configure-execution-suites).

```powershell
npm run test:smoke
npm test
npm run test:all -- --list
```

Each Lab test opens the configured Lab home page and uses the sidebar to select its scenario. TC-09 checks the shipment status in order from Pending through Delivered. TC-02 and TC-03 share the [shopping workflow](docs/e2e-scenario.md) and run in separate browser contexts.

### Quality gates

Use the independent commands above to run one suite. Gates run whole suites sequentially and stop when a stage is blocked.

```powershell
npm run gate:quick
npm run gate:release
```

Quick runs Smoke → Sanity and plans two browser test instances. Release runs Smoke → Sanity → Regression and plans 29 instances across nine unique cases. Regression intentionally repeats the Smoke and Sanity scenarios. Quick needs the selected environment’s existing Shop account. Release also needs its registration account unless eligible hosted QA synthetic registration applies. Gate commands reserve their full coverage and accept no execution overrides.

Every run writes a summary and stage reports under `artifacts/quality-gates/<run-id>/`. See the [quality gate guide](docs/quality-gates.md) for the policy, dashboard preview, and failure diagnosis.

Define your own gate sequences in `qualityGates.gates` and run one with `npm run gate -- <gate-id>`.

## Flexible Execution Overrides

Put native Playwright arguments after `--`. Explicit browser and worker choices take precedence over suite settings. Project defaults supply settings the suite leaves unspecified. File selection, `--grep` and `--grep-invert` narrow the selected suite.

```powershell
npm test -- --project=chromium
npm test -- --project=chromium --project=firefox
npm test -- --grep TC-01
npm run test:regression -- --project=chromium --headed --workers=2
npm run test:smoke -- automation/tests/lab/user-information.spec.ts --retries=1 --timeout=45000 --repeat-each=2 --max-failures=1
```

Use `--list` to preview the result before running tests. Use `--project` for browser selection. Suite commands use the checked-in config. To select a different config, run Playwright directly with `npx playwright test --config <file>`.

## Reporting

```powershell
npm run test:fresh
npm run report:html
npm run report:allure
```

`report:allure` generates the report and opens it after generation succeeds. The separate generation and open commands remain available for CI and troubleshooting.

Every npm suite execution writes to its own directory under `artifacts/runs/`. `test:fresh` runs All and preserves earlier runs. Report commands use the latest completed managed run by default. Pass `-- --run=<run-id>` to select an earlier run. `reports:clean` removes only that run's generated reports and evidence while retaining its summary and runtime exports. See [reporting and artifact handling](docs/reporting.md).

Generate and preview the local dashboard after a fresh run.

```powershell
npm run test:fresh
npm run report:allure:generate
node framework/dashboard/build-dashboard.mjs
node framework/dashboard/preview-dashboard.mjs
```

The loopback preview opens the native reports and gives access to matching runtime JSON and execution artifacts. Generate Allure after a failing run if raw results exist. See the [reporting guide](docs/reporting.md#dashboard-modes) for mode selection and access requirements.

## Developer Tools

Pass Playwright options and test filters after `--`.

| Command | Example |
| --- | --- |
| Rerun failures from a selected isolated execution | `npm run test:failed -- --run=<run-id>` |
| Open UI mode with the Chromium tests available to inspect and run | `npm run test:ui -- --project=chromium` |
| Step through the Lab form test in Playwright Inspector | `npm run test:debug -- automation/tests/lab/user-information.spec.ts --project=chromium` |
| Record interactions against a local app using this repo's test ID attribute | `npm run codegen -- --test-id-attribute=data-test http://localhost:3000` |

For a managed rerun, report selection supplies the original suite, environment, application, and browser selection. The rerun creates a new execution and leaves the source intact. Run it before cleaning the source's evidence. For custom native output or failure-state paths, use native Playwright.

Selecting a Lab test directly requires no Shop credentials. If you select a Shop scenario in UI or Inspector, supply the credentials for that scenario. Codegen runs independently of the test configuration.

## Framework Validation

Run the checks used by PR validation, then list the Playwright tests without running them.

```powershell
npm run check
npm run test:all -- --list
```

Use `npm run lint`, `npm run typecheck`, or `npm run test:validation` to run one check. Use `npm run lint:fix` to apply available lint fixes.

## Run in GitHub Actions

Pull requests targeting `main` run ESLint, TypeScript checking, framework validation tests, and Playwright discovery. Run the same checks locally with `npm run check` and `npx --no-install playwright test --list --reporter=list`. These checks require no Shop credentials, browser binaries, or hosted application access. See the [PR validation workflow guide](docs/github-actions.md#pull-request-validation).

The manual workflow runs on Ubuntu 24.04 and uses Node.js 26.13.1 and Temurin 21. It installs Chromium for Smoke and Sanity, and Chromium, Firefox, and WebKit for Regression and All. The workflow must be on the repository's default branch before normal manual dispatch is available.

1. In **Settings → Secrets and variables → Actions**, configure the [secrets for the selected environment and suite](docs/github-actions.md#workflow-secrets).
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

### Replace the bundled examples

1. In your copy, remove the Shop and Lab subfolders under `automation/` and remove the example publication policy and its test. Put your own specs under `automation/tests/`.
2. Edit `config/project.config.ts`. Set your project identity and replace the environment profiles with your own. One application needs only `baseURL`, for example `environments: { qa: { baseURL: 'http://localhost:3000/' } }`. Remove the example `applications`, `suitePreflight`, `publication` and `reporting` settings.
3. Update your copy of `.env.example` and replace the example secret mappings in the manual workflow with the credentials your application needs. Keep actual values in your local `.env`, shell, or GitHub secrets. Local and Internal reporting require no publication policy.
4. Tag your Smoke tests with `@smoke`, your Sanity tests with `@sanity`, and every test intended for Regression with `@regression`. The All suite discovers every spec. Start your application, then run `npm run check`, `npm run test:all -- --list`, and `npm run test:smoke`.

See the [configuration guide](docs/playwright-configuration.md) for optional preflight checks and publication approval.


## Documentation

| Guide | What it covers |
| --- | --- |
| [Playwright configuration](docs/playwright-configuration.md) | Runner settings, browser projects, and optional reference configurations |
| [Coding standards](docs/coding-standards.md) | Naming, locators, assertions, and test tags |
| [Page Object Model](docs/page-object-model.md) | Page and component responsibilities with source examples |
| [Custom fixtures](docs/fixtures.md) | Native fixtures and traditional versus fixture-based POM |
| [Multiple applications](docs/multi-application.md) | Application targets, suite selection and dashboard filters |
| [Test data management](docs/test-data-management.md) | Environment values, fixtures, and runtime data |
| [End-to-end scenario](docs/e2e-scenario.md) | Nine stages and their assertions |
| [Reporting](docs/reporting.md) | Commands, outputs, retention, and validation |
| [Troubleshooting](docs/troubleshooting.md) | Common setup, test, and reporting failures |
| [GitHub Actions](docs/github-actions.md) | PR validation, manual dispatch, secrets, and CI artifacts |
| [GitHub Pages](docs/github-pages.md) | Public dashboard, local preview, and deployment safeguards |
| [Development roadmap](docs/development-roadmap.md) | Implemented phases and future work |

## Development status

Phases 1–7 are implemented. The checkout journey and report generation passed across all three browser projects. A separate intentional failure verified screenshot, video, and trace retention. Phase 7 completed hosted validation. The manual GitHub Actions workflow passed on Chromium, Firefox, and WebKit. A separate intentional hosted failure verified that the job stayed failed and retained diagnostic artifacts. The live dashboard and interactive reports are published through GitHub Actions and GitHub Pages. See the [development roadmap](docs/development-roadmap.md).

Stage 5 progress includes completed **IMP-10 – Reporting configuration and run isolation** and deferred **NEW-16 – Failure categorisation**. IMP-10 passed **129 framework tests** and **58 QA application test instances**, preserved **85 artifact files**, and passed manual dashboard verification. Live GitHub Actions and GitHub Pages validation for isolated reporting remains pending Stage 5 integration. See the [Stage 5 roadmap](docs/development-roadmap.md#stage-5-reporting-and-analytics).

**IMP-09 – Runtime export simplification** is complete through verification of the existing two-argument API and updates to the [runtime export guide](docs/runtime-data-export.md).

**IMP-11 – Public reporting security modularisation** is complete. Shared scanning moved into `public-content-validation.mjs`, with publication rules, eligibility and artifact contracts unchanged. Validation recorded **130 passing framework tests**, **35 passing targeted security and reporting tests**, and **38 matching Public bundle entries**. Live hosted validation remains pending Stage 5 integration.

**IMP-17 – Generic Execution Configuration** is complete. Consumers can define suites, choose a default suite, and configure Quality Gates. Doctor discovers their suites, setup points to the configured default, and saved dashboards and history remain accessible after selectors change. Independent browser execution and configuration-independent validation fixtures were verified. The starter passed **150/150** tests, and the independent consumer passed **141/141** in both configurations. All **71/71 framework files** matched, and **700/700 retained historical artifact files** were unchanged.

**NEW-14 – Historical Execution Analytics** is complete. The [Execution History tab](docs/reporting.md#execution-history) separates independent runs from Quality Gates, supports dynamic filters and history ranges, and charts pass rates and duration for comparable runs. Local and authorized Internal previews link to previous dashboards and their run-specific Playwright HTML and Allure reports. Public reports exclude history. Three comparable Smoke runs passed with **100% latest and average pass rates** and an **11.097-second average wall-clock duration**. Validation passed **150/150 framework tests** and **23/23 targeted analytics and security tests**. All **2,794 existing execution and gate artifact files** remained unchanged, all **six native report links** worked, and final manual dashboard verification passed.

**NEW-15 – Flaky Test Analytics** is complete. The [Flaky Tests view](docs/reporting.md#flaky-tests) uses native Playwright outcomes to count unique logical tests, flaky occurrences, and eligible instances. It shows comparable trends, browser breakdowns, ranked tests, and previous dashboard links. It shares History filters, keeps independent and Quality Gate results separate, and shows missing or partial coverage. The generic consumer passed controlled Chromium and Firefox retry validation, and all **13 manual dashboard acceptance checks** passed. History is available in Local and explicitly authorized Internal previews. Public output excludes flaky analytics.

Allure may count a recovered retry as passed. Native Playwright outcomes are authoritative for flaky analytics. The [known Public Allure identifier limitation](docs/reporting.md#public-allure-identifier-limitation) remains, with the deterministic fixture corrected and production scanning unchanged.

The backlog contains **45 improvements**. **31 are completed**, **2 are deferred**, and **12 are pending**, for **68.9% completion**. Stage 5 functional implementation is complete. Final integration testing, PR validation, merge, and hosted verification remain pending.

## License

The source and documentation are available under the [MIT License](LICENSE).
