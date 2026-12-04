<div align="center">
  <h1>QA Cortex Playwright Starter</h1>
  <p>A reusable, configuration-driven test automation framework built on Playwright and TypeScript.</p>
  <p><strong>Framework v1.0.0</strong></p>
  <p>
    <a href="package.json"><img src="https://img.shields.io/badge/Playwright-45ba4b" alt="Built with Playwright"></a>
    <a href="tsconfig.json"><img src="https://img.shields.io/badge/TypeScript-3178c6" alt="Written in TypeScript"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT licence"></a>
    <a href="https://github.com/QACortex/qa-cortex-playwright-starter/actions/workflows/pr-validation.yml"><img src="https://github.com/QACortex/qa-cortex-playwright-starter/actions/workflows/pr-validation.yml/badge.svg?branch=main" alt="PR Validation workflow status on main"></a>
  </p>
</div>

## Overview

Build, run, manage, and report automated browser tests without designing a framework from scratch. Use native Playwright for test authoring and execution, and configure the framework to manage suites, quality gates, isolated evidence, reporting dashboards, and developer tooling.

QA Cortex Shop and Automation Lab are replaceable reference implementations. Use them to learn the framework, then bring your own application. Your team owns its configuration and application automation. QA Cortex maintains the reusable framework core.

**Contents**

- [Why QA Cortex?](#why-qa-cortex)
- [Quick start](#quick-start)
- [Framework architecture](#framework-architecture)
- [Project structure](#project-structure)
- [Configuration](#configuration)
- [Test execution](#test-execution)
- [Quality gates](#quality-gates)
- [Reporting and dashboards](#reporting-and-dashboards)
- [CI/CD integration](#cicd-integration)
- [Developer tools](#developer-tools)
- [Bring your own application](#bring-your-own-application)
- [Documentation](#documentation)
- [Version, roadmap and licence](#version-roadmap-and-licence)

## Why QA Cortex?

- **Use your own applications.** Define environments, browser projects, suites, and gates in typed configuration.
- **Keep native Playwright workflows.** Use its locators, assertions, browser isolation, retries, UI mode, and Inspector. Organize application code with specs, typed fixtures, page objects, components, and flows.
- **Make quality decisions with evidence.** Run independent suites or ordered gates. Review the reports and failure evidence from the exact execution.
- **Get started and iterate quickly.** Use one-command setup, readiness diagnostics, scaffolding, and upgrade previews. Run the same framework checks locally and in pull requests, and dispatch application runs through GitHub Actions.

## Quick start

Install Git and Node.js with npm. Use the Node.js version in [`.nvmrc`](.nvmrc). Java is required only for Allure operations. On Linux, install any required browser system libraries separately as described in the [setup guide](docs/setup.md).

```bash
git clone https://github.com/QACortex/qa-cortex-playwright-starter.git
cd qa-cortex-playwright-starter
npm run setup
npm test -- --list
npm run test:smoke
npm run report:html
```

1. Clone the repository and enter its root directory.
2. Run setup to install locked dependencies and configured browsers, validate the project, and create `.env` if it is absent.
3. List the configured default suite to check discovery without launching browsers.
4. Run Smoke to exercise one Lab scenario in Chromium without Shop credentials. The Lab application must be reachable for the test to run.
5. Open the Playwright HTML report for the latest completed managed run.

[Setup](docs/setup.md) · [Framework Doctor](docs/doctor.md) · [Troubleshooting](docs/troubleshooting.md)

## Framework architecture

![QA Cortex architecture diagram showing consumer configuration and automation, native Playwright execution, isolated evidence, and reporting](docs/assets/qa-cortex-architecture-v4.1.svg)

[PNG alternative](docs/assets/qa-cortex-architecture-v4.1.png) · [Download the standalone Architecture Explorer V4.1 HTML and open it locally](docs/assets/qa-cortex-architecture-explorer-v4.1.html)

The explorer simulates execution paths and lets you inspect individual architecture components. Download the HTML file and open it in a browser. The counters and gate outcomes in the explorer are illustrative.

## Project structure

```text
config/              Consumer-owned project settings and environment profiles
automation/          Consumer-owned application automation
  tests/             Scenario specifications
  fixtures/          Playwright fixtures
  pages/             Page objects
  components/        Reusable application UI sections
  business-flows/    Multi-page workflows
  test-data/         Scenario inputs
  utilities/         Application helpers
framework/           QA Cortex-maintained framework core
  configuration/     Configuration, suite and gate orchestration
  reporting/         Report, evidence and analytics processing
  dashboard/         Dashboard build and preview
  security/          Publication validation and content controls
  utilities/         Framework utilities and developer commands
artifacts/           Generated runs, gate stages, reports and evidence
docs/                Guides and architecture assets
.github/workflows/   Consumer-configurable CI/CD integration
```

## Configuration

[**`config/project.config.ts`**](config/project.config.ts) is the consumer configuration entry point.

| Configure | Settings |
| --- | --- |
| Project and targets | Identity, branding, QA and UAT profiles, custom non-production environments, and one or more applications |
| Execution | Browser selection, custom suites and gates, workers, retries, timeouts, and parallelism |
| Evidence and integrations | Evidence retention, reporting labels, optional application preflight and publication policies, and optional authentication-state reuse |

QA is the shipped default. Shell or CI environment variables take precedence over local `.env` values. Authentication-state reuse is disabled in the shipped starter. Production environments are intentionally unsupported.

[Playwright configuration](docs/playwright-configuration.md) · [Multiple applications](docs/multi-application.md) · [Authentication state](docs/authentication.md)

## Test execution

The bundled starter includes **nine unique example scenarios** across Shop and Lab. These are the default suite selections.

| Suite | Command | Browsers | Planned instances |
| --- | --- | --- | ---: |
| Smoke | `npm run test:smoke` | Chromium | 1 |
| Sanity | `npm run test:sanity` | Chromium | 1 |
| Regression | `npm run test:regression` | Chromium, Firefox, WebKit | 27 |
| All | `npm run test:all` | Chromium, Firefox, WebKit | 27 |

```bash
npm test
npm run test:suite -- regression
npm run test:regression -- --project=firefox
npm run test:all -- --app=lab
npm run test:smoke -- --headed
```

`npm test` and `npm run test:fresh` use the configured default suite, which ships as All. Add `--list` after npm’s `--` to preview a selection. Managed executions each receive a new run directory.

Shop Sanity needs an existing-user account for the selected environment. Starter Regression and All require existing-user and separate registration credentials when Shop is selected or included. Lab-only runs and discovery do not require Shop credentials. [Environment and credential setup](docs/test-data-management.md#environment-and-credentials)

## Quality gates

| Bundled gate | Ordered suites | Planned instances |
| --- | --- | ---: |
| Quick | Smoke → Sanity | 2 |
| Release | Smoke → Sanity → Regression | 29 |

```bash
npm run gate:quick
npm run gate:release
npm run gate -- release
```

Each gate stage writes isolated evidence. When a stage is blocked, subsequent stages remain **not executed**. Consumers can configure custom ordered gates. [Quality gate configuration and reports](docs/quality-gates.md)

## Reporting and dashboards

Managed runs preserve Playwright HTML, JSON and JUnit results, Allure raw results, and configured failure screenshots, videos, and traces. A dashboard can include matching runtime JSON and eligible PDF evidence. Generate Allure HTML from the raw results when needed. Allure operations require Java.

![Example QA Cortex execution dashboard showing results by browser and links to available reports](docs/assets/live-automation-dashboard.png)

*Example execution dashboard.* [View the live dashboard](https://qacortex.github.io/qa-cortex-playwright-starter/)

| Command | Purpose |
| --- | --- |
| `npm run report:html` | Open the selected Playwright HTML report |
| `npm run report:allure` | Generate and open the selected Allure report |
| `npm run report:allure:generate` | Generate Allure HTML for dashboard use |
| `npm run report:allure:open` | Open existing Allure HTML |

Replace every `<run-id>` with the **same managed execution ID** printed by the suite command. Use the loopback URL printed by the preview command.

```bash
npm run report:html -- --run=<run-id>
npm run report:allure:generate -- --run=<run-id>
node framework/dashboard/build-dashboard.mjs --run=<run-id>
node framework/dashboard/preview-dashboard.mjs --run=<run-id>
```

| Execution path | Artifact location |
| --- | --- |
| Managed independent run | `artifacts/runs/<run-id>/` |
| Quality Gate | `artifacts/quality-gates/<gate-id>/`, with a directory per reached stage |
| Direct Playwright, UI, or Inspector | Shared output paths under `artifacts/` |

- **Local:** Preview the selected run, its evidence, and available execution history and flaky analytics.
- **Internal:** Preview private evidence. Historical access is limited to explicitly authorized executions.
- **Public:** Publication requires authorized hosted execution, validated evidence, and applicable policy approval. Test outcome, native report approval, and deployment are separate decisions. Public output excludes execution history and flaky analytics.

[Reporting, artifact retention, and analytics](docs/reporting.md)

## CI/CD integration

| Workflow | What it runs |
| --- | --- |
| [PR Validation](.github/workflows/pr-validation.yml) | On pull requests targeting `main`, installs locked dependencies and runs ESLint, TypeScript checking, framework tests, and Playwright discovery. Application browser tests do not run. |
| [QA Cortex Test Automation](.github/workflows/test-automation.yml) | Manual hosted QA or UAT execution. Runs an independent suite, Quick Gate, or Release Gate. Installs browsers for the selected execution, retains run evidence, and supports conditional private Internal artifacts and eligible Public publication. |

[GitHub Actions setup and secrets](docs/github-actions.md) · [GitHub Pages publication](docs/github-pages.md)

## Developer tools

| Command | Purpose |
| --- | --- |
| `npm run setup` | Install dependencies and browsers, validate configuration, and prepare a missing `.env` |
| `npm run doctor` | Diagnose project readiness and common setup issues |
| `npm run generate -- --help` | List application scaffolds and dry-run options |
| `npm run framework:version` | Show the framework version and configuration schema compatibility |
| `npm run framework:upgrade:preview -- --help` | Show how to compare local directories without applying changes |
| `npm run test:failed` | Replay failures from a compatible completed execution with native failed-test state |
| `npm run test:ui` | Open native Playwright UI mode |
| `npm run test:debug` | Step through tests in Playwright Inspector |
| `npm run codegen` | Record browser interactions and generate starter code |
| `npm run check` | Run ESLint, TypeScript checking, and framework validation tests |

[Code generation](docs/code-generation.md) · [Upgrade preview](docs/upgrade-preview.md) · [Run selection and report commands](docs/reporting.md#select-an-isolated-run)

## Bring your own application

1. Clone or download the starter.
2. Complete setup from the project root.
3. Set your project identity and environment URLs in `config/project.config.ts`. A single application can use a primary `baseURL` within its environment profile.
4. Add your specs, fixtures, page objects, and data under `automation/`.
5. Remove the bundled examples after migrating their configuration references. Update or remove their credential keys, preflight hook, reporting settings, and publication policy as appropriate.
6. Discover a configured suite and run a representative test against your application.
7. Review the selected execution’s reports and evidence.
8. Update your workflow choices and environment secret mappings for hosted execution. Configure publication approval separately if needed.

**Banking example** — one possible consumer folder layout:

```text
automation/
  tests/banking/account-summary.spec.ts
  fixtures/banking/banking.fixture.ts
  pages/banking/account-summary.page.ts
  test-data/banking/accounts.json
```

Keep your application changes in consumer-owned configuration, automation, and workflow integration. The reusable implementation stays in `framework/`. [Configure one or more applications](docs/multi-application.md) · [Workflow customization](docs/github-actions.md#consumer-workflow-inputs)

## Documentation

| Topic | Guides |
| --- | --- |
| Getting started | [Setup](docs/setup.md) · [Doctor](docs/doctor.md) · [Troubleshooting](docs/troubleshooting.md) |
| Configuration | [Playwright configuration](docs/playwright-configuration.md) · [Multiple applications](docs/multi-application.md) · [Authentication state](docs/authentication.md) |
| Automation development | [Coding standards](docs/coding-standards.md) · [Page Object Model](docs/page-object-model.md) · [Fixtures](docs/fixtures.md) · [End-to-end example](docs/e2e-scenario.md) |
| Test data | [Environment and test data](docs/test-data-management.md) · [Static and dynamic data](docs/test-data.md) · [Runtime exports](docs/runtime-data-export.md) |
| Execution and reporting | [Quality gates](docs/quality-gates.md) · [Reporting and analytics](docs/reporting.md) |
| CI/CD and publication | [GitHub Actions](docs/github-actions.md) · [GitHub Pages](docs/github-pages.md) |
| Developer tools and maintenance | [Code scaffolding](docs/code-generation.md) · [Version management](docs/version-management.md) · [Upgrade preview](docs/upgrade-preview.md) · [Development roadmap](docs/development-roadmap.md) |

## Version, roadmap and licence

**v1.0.0** is the version recorded in the [framework manifest](framework/version.json). Run `npm run framework:version` to check the installed version and configuration schema compatibility.

[Development roadmap](docs/development-roadmap.md) · [MIT licence](LICENSE)
