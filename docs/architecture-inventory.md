# QA Cortex Playwright Starter — Architecture inventory

## 1. Repository status and baseline

| Item | Verified state |
|---|---|
| Repository | `QACortex/qa-cortex-playwright-starter` |
| Branch | `main` |
| Exact commit | `3fc5cdcd7fa63e2ac08e732c2d71b7b2a74bebfe` |
| Local `origin/main` | Same commit |
| Working tree | Clean, with no untracked files reported by Git |
| Tracked inventory | 154 files |
| Framework / configuration schema | `1.0.0` / `1` |
| Node | Package range `>=26.13.1 <27`, `.nvmrc` pins `26.13.1` |
| Inspection scope | Tracked source, configuration, workflows, validation code, and roadmap status. No files changed, dependencies installed, or tests executed. |

The core architecture is a **native Playwright runner with framework-owned execution, evidence, reporting, and developer tooling**. The bundled Shop and Lab are **consumer-layer examples**. The interactive explorer should show that ownership boundary explicitly.

## 2. Complete tracked folder and file structure

Brace groups enumerate individual filenames in the indicated directory. The inventory excludes generated artifacts, dependencies, Git internals, and the untracked local `.env`.

```text
/
├── .env.example
├── .github/workflows/
│   ├── pr-validation.yml
│   └── test-automation.yml
├── .gitignore
├── .nvmrc
├── LICENSE
├── README.md
├── eslint.config.mjs
├── package.json
├── package-lock.json
├── playwright.config.ts
├── tsconfig.json
├── config/
│   └── project.config.ts
├── automation/
│   ├── business-flows/shop/
│   │   ├── order-runtime-data.ts
│   │   └── shopping.flow.ts
│   ├── components/
│   │   ├── lab/side-navigation.component.ts
│   │   └── shop/{header,order-details}.component.ts
│   ├── fixtures/
│   │   ├── lab/lab.fixture.ts
│   │   └── shop/
│   │       ├── shop-credentials.cjs
│   │       ├── shop-credentials.d.cts
│   │       ├── shop-credentials.test.mjs
│   │       └── shop.fixture.ts
│   ├── pages/
│   │   ├── lab/{browser-windows,dynamic-element-states,dynamic-text-attributes,
│   │   │        dynamic-web-tables,frames-iframes,invoice,javascript-alerts,
│   │   │        lab-home,user-information}.page.ts
│   │   └── shop/
│   │       ├── {auth,checkout,order-confirmation,order-history,product-catalogue,
│   │       │    registration,shopping-cart}.page.ts
│   │       └── shop-url.ts
│   ├── publication-policy.mjs
│   ├── publication-policy.test.mjs
│   ├── test-data/
│   │   ├── lab/{appointment,customer-feedback,javascript-alerts,user-information}.json
│   │   └── shop/{registration,shopping}.json
│   ├── tests/
│   │   ├── lab/{browser-windows,dynamic-element-states,dynamic-text-attributes,
│   │   │        dynamic-web-tables,frames-iframes,javascript-alerts,user-information}.spec.ts
│   │   └── shop/shopping-e2e.spec.ts
│   └── utilities/shop/shop-price.ts
├── docs/
│   ├── assets/live-automation-dashboard.png
│   ├── examples/runtime-data.sample.json
│   └── {authentication,code-generation,coding-standards,development-roadmap,
│        doctor,e2e-scenario,fixtures,github-actions,github-pages,
│        multi-application,page-object-model,playwright-configuration,
│        quality-gates,reporting,runtime-data-export,setup,test-data-management,
│        test-data,troubleshooting,upgrade-preview,version-management}.md
└── framework/
    ├── version.json
    ├── configuration/
    │   ├── {applications,environment,generic-suites,hosted-suite,independent-run,
    │   │    project,quality-gate,suite-preflight,test-suite}.test.mjs
    │   ├── {credentials,independent-run,project,run-selection,suite-preflight,
    │   │    test-suite}.cjs
    │   ├── {independent-run,project,suite-preflight}.d.cts
    │   ├── {gate-results,hosted-suite,quality-gate}.mjs
    │   ├── defaults.ts
    │   ├── playwright-settings.ts
    │   └── project.types.ts
    ├── dashboard/
    │   ├── assets/{dashboard.js,history.css,history.js,styles.css}
    │   ├── {build-dashboard,history-preview,preview-dashboard}.mjs
    │   └── {history,index,report-unavailable}.html
    ├── reporting/
    │   ├── {ci-diagnostics,dashboard-artifacts,execution-history,flaky-analytics,
    │   │    flaky-dashboard,history-preview}.test.mjs
    │   ├── {ci-diagnostics,dashboard-artifacts,execution-history,flaky-analytics,
    │   │    hosted-report}.mjs
    │   ├── local-reports.cjs
    │   └── {runtime-data.reporter,runtime-data.setup}.ts
    ├── security/
    │   ├── credential-input.ts
    │   ├── {public-content-validation,public-reports,publication-policy,
    │   │    validation-fixture}.mjs
    │   └── public-reports.test.mjs
    └── utilities/
        ├── {auth-state,runtime-data.lifecycle,runtime-data,test-data}.test.cjs
        ├── {doctor,generate,setup,upgrade-preview,version}.test.mjs
        ├── {doctor-configuration-probe,version-metadata}.cjs
        ├── {doctor,generate,setup,upgrade-preview,version}.mjs
        ├── {auth-state,test-data}.ts
        └── data-export.mts
```

## 3. Implemented capability inventory

| Capability | Ownership and activation | Supporting source |
|---|---|---|
| Typed consumer configuration, runtime validation, environment and application resolution | Framework-owned. Consumer supplies identity, profiles, selectors, and execution settings. | `config/project.config.ts`, `framework/configuration/{project.cjs,project.types.ts,defaults.ts}` |
| Named and default suites, application selection, browser and worker overrides, native test filtering | Framework-owned. Custom suite names and default suite are implemented. | `package.json`, `framework/configuration/{project.cjs,test-suite.cjs,playwright-settings.ts}` |
| Direct Playwright, UI mode, Inspector, Codegen | Native Playwright entry points exposed by the starter. UI and Inspector use the root config. Codegen is a separate native CLI. | `package.json`, `playwright.config.ts` |
| Managed runs, fresh execution, failed-test replay, report selection and cleanup | Framework-owned. Each managed invocation has isolated artifacts. | `framework/configuration/{test-suite.cjs,independent-run.cjs,run-selection.cjs}`, `framework/reporting/local-reports.cjs` |
| Configurable Quality Gates | Optional consumer configuration. Starter ships Quick and Release. | `config/project.config.ts`, `framework/configuration/{quality-gate,gate-results}.mjs` |
| Credential resolution and suite preflight | Generic resolver and optional integration in core. Credential meanings and requirements belong to the consumer. | `framework/configuration/{credentials,suite-preflight}.cjs`, `automation/fixtures/shop/shop-credentials.cjs` |
| Playwright HTML, JSON, JUnit, Allure, and failure evidence | Framework-built native reporter configuration. Allure HTML generation is a separate report step. | `playwright.config.ts`, `framework/configuration/{defaults,playwright-settings}.ts`, `framework/reporting/local-reports.cjs` |
| Runtime business-data export, native report links, JSON/PDF downloads, JSON ZIP | Framework-owned and artifact-dependent. Consumer supplies business data, optional labels, and any Public approval rules. | `framework/utilities/data-export.mts`, `framework/reporting/{runtime-data.setup.ts,runtime-data.reporter.ts,dashboard-artifacts.mjs}`, `framework/dashboard/build-dashboard.mjs` |
| Execution History and Flaky Tests | Framework-owned. Available in Local and authorized Internal previews. | `framework/reporting/{execution-history,flaky-analytics}.mjs`, `framework/dashboard/{history-preview.mjs,history.html,assets/history.js}` |
| Hosted execution, private diagnostics, Public dashboard, Pages delivery | Implemented, with separate gates for execution, artifact upload, and publication. | `.github/workflows/test-automation.yml`, `framework/configuration/hosted-suite.mjs`, `framework/reporting/{hosted-report,ci-diagnostics}.mjs`, `framework/security/public-reports.mjs` |
| Authentication state reuse | Optional framework helper. Disabled in starter configuration. Consumer fixtures must explicitly integrate it. | `framework/utilities/auth-state.ts`, `config/project.config.ts` |
| Dynamic data generation | Optional application-independent library: `uniqueId`, `uniqueEmail`, `randomString`, `randomNumber`, `randomBoolean`, `formatDate`, `timestamp`. | `framework/utilities/{test-data.ts,test-data.test.cjs}` |
| One-command setup | Validates Node, runs `npm ci`, loads config, installs configured browsers, creates `.env` only when absent. | `framework/utilities/{setup.mjs,setup.test.mjs}`, `.nvmrc`, `package.json` |
| Framework Doctor | Readiness diagnostics for the configured project. Uses a static configuration probe subprocess. | `framework/utilities/{doctor.mjs,doctor-configuration-probe.cjs,doctor.test.mjs}` |
| Version and compatibility metadata | Manifest-backed version and configuration schema. Recorded values flow into execution and reports. | `framework/version.json`, `framework/utilities/{version.mjs,version-metadata.cjs}` |
| Safe upgrade preview | Read-only comparison with a local candidate directory and optional original baseline. Reports compatibility and file changes. | `framework/utilities/{upgrade-preview.mjs,upgrade-preview.test.mjs}` |
| Scaffolding | Generates test, page, component, fixture, flow, JSON data, or utility source under `automation/`. Supports dry run and guards existing paths. | `framework/utilities/{generate.mjs,generate.test.mjs}` |
| Shop and Lab scenarios | Application-specific examples covering nine logical cases. | `automation/tests/**`, `automation/{fixtures,pages,components,business-flows,test-data,utilities}/` |
| Framework and PR validation | Framework-owned validation plus separate consumer example tests. | `eslint.config.mjs`, `tsconfig.json`, `package.json`, `.github/workflows/pr-validation.yml`, `framework/**/*.test.*`, `automation/**/*.test.mjs` |

## 4. Consumer configuration and precedence

`config/project.config.ts` is the consumer-owned source of truth. It uses `satisfies ProjectConfig` and exports via CommonJS. `project.cjs` loads it and performs runtime validation, including configuration schema, supported keys, types, non-production profiles, URLs, application directories, suite and gate definitions, and optional integration paths. `defaults.ts` owns internal device mappings, reporter defaults, and standard artifact paths. The root `playwright.config.ts` remains a native `defineConfig()` entry point.

| Decision | Effective precedence |
|---|---|
| Environment | Shell or CI `ENV` → `.env` `ENV` → configured `defaultEnvironment`. Blank, unknown, and reserved production selectors fail validation. |
| Credentials | Shell or CI → `.env`, within the selected environment prefix. There is no cross-environment fallback. Eligible hosted Public execution can additionally apply consumer-approved synthetic input overrides. |
| Browser projects and workers | Valid explicit CLI override → selected suite → project execution defaults where applicable. Browser projects must be in the configured supported set. |
| Test membership | Suite tag or match-all, intersected with optional application directory and native CLI filters. Extra filters can narrow a suite. |
| Retries and timeouts | Native supported CLI overrides → Playwright config. Local and CI retry defaults are separate. |
| Managed rerun | The recorded environment, suite, application, browser selection, repeat count, and compatible selection fingerprint take precedence over new selection requests. |
| Reporting | Framework paths and reporters → validated consumer labels and policy hooks. Managed commands reject conflicting artifact and reporter overrides. Direct Playwright retains native options. |

QA and UAT are the shipped profiles. Each provides a primary `baseURL` for Shop and a named `lab` target. Both profiles currently point to the same respective Shop and Lab URLs. A single-application consumer can omit `applications` and named targets. A multi-application consumer can map different test directories to the primary URL or named targets. An independent run selects one application or covers all configured test directories. Application-aware code can resolve its own target in an all-application run. [Consumer configuration](/C:/Users/VinothR/projects/qa-cortex-playwright-starter/config/project.config.ts) · [Configuration resolver](/C:/Users/VinothR/projects/qa-cortex-playwright-starter/framework/configuration/project.cjs) · [Playwright settings](/C:/Users/VinothR/projects/qa-cortex-playwright-starter/framework/configuration/playwright-settings.ts)

## 5. Framework core modules and responsibilities

All paths below are relative to the repository root.

| Module | Responsibility |
|---|---|
| `framework/configuration/project.cjs`, `project.types.ts`, `project.d.cts`, `defaults.ts` | Contract, runtime validation, normalized selectors, compatibility paths, artifact containment, and framework defaults. |
| `framework/configuration/credentials.cjs`, `suite-preflight.cjs` | Environment-scoped credential keys and validated optional consumer hook. |
| `framework/configuration/playwright-settings.ts` | Native Playwright projects, suite and application discovery filters, base URL, workers, reporter list, metadata, and output target. |
| `framework/configuration/test-suite.cjs` | Command parsing, CLI validation and forwarding, run selection, managed child lifecycle, signal and exit handling. |
| `framework/configuration/independent-run.cjs`, `run-selection.cjs` | Run allocation and summary, compatible rerun selection, latest pointer, report locks, hosted identity and digest checks. |
| `framework/configuration/hosted-suite.mjs` | Hosted entry point, synthetic input preparation, optional preflight and hosted approval state. |
| `framework/configuration/quality-gate.mjs`, `gate-results.mjs` | Ordered stage orchestration and reconciliation of planned cases, native outcomes, attempts, retries, and gate policy. |
| `framework/reporting/runtime-data.setup.ts`, `runtime-data.reporter.ts`, `framework/utilities/data-export.mts` | Runtime scope, staging, finalization, envelope reads and validation, optional CI diagnostics. |
| `framework/reporting/local-reports.cjs`, `hosted-report.mjs`, `ci-diagnostics.mjs` | Local report operations, hosted artifact resolution, workflow summaries, and allowlisted diagnostics. |
| `framework/reporting/dashboard-artifacts.mjs` | Safe report and download collection, application attribution, successful-attempt matching, and JSON ZIP creation. |
| `framework/reporting/execution-history.mjs`, `flaky-analytics.mjs` | Historical selection, metric reconciliation, comparable groups, and flaky rankings. |
| `framework/dashboard/build-dashboard.mjs`, `preview-dashboard.mjs`, `history-preview.mjs` | Dashboard bundle assembly, loopback file serving, and scoped read-only history queries. |
| `framework/dashboard/{index.html,history.html,report-unavailable.html,assets/}` | Overview, history and flaky client views, stylesheet and client code, report-unavailable pages. |
| `framework/security/{publication-policy,public-content-validation,public-reports}.mjs`, `credential-input.ts` | Consumer-policy loading, shared scanners, fail-closed native report preparation, and credential input handling. |
| `framework/utilities/` developer modules | Setup, Doctor, version, upgrade preview, scaffold generation, dynamic data, and optional auth-state storage. |
| `framework/security/validation-fixture.mjs` and `*.test.*` | Synthetic validation projects and isolated test environments. These are validation support. |

## 6. Application automation architecture

| Layer | Lab example | Shop example |
|---|---|---|
| Tests | Seven scenario specs under `automation/tests/lab/`. | `automation/tests/shop/shopping-e2e.spec.ts` contains existing-user and registration journeys. |
| Fixtures | `automation/fixtures/lab/lab.fixture.ts` lazily constructs `labHomePage` and `userInformationPage` using the native test-scoped `page`. | `automation/fixtures/shop/shop.fixture.ts` provides `shopAccount`, automatic `shopCredentials`, `authPage`, and `registrationTest`. |
| Pages | Home, user information, alerts, windows, invoice, frames, dynamic tables, element states, and dynamic text. | Auth, registration, catalogue, cart, checkout, confirmation, and history. `shop-url.ts` handles Shop URL resolution. |
| Components | `side-navigation.component.ts` owns reusable Lab navigation. | `header.component.ts` and `order-details.component.ts` own reusable Shop UI. |
| Flows | The specs orchestrate the Lab interactions. TC-05 binds its invoice page to the actual child tab and closes the tab in `finally`. | `shopping.flow.ts` orchestrates authentication, product selection, pricing, cart, checkout, confirmation, invoice, history, and logout. `order-runtime-data.ts` defines the business record. |
| Test data and utilities | JSON for form, appointment, feedback, and alert scenarios. | Registration and shopping JSON plus `shop-price.ts` for consistent monetary formatting. |
| Publication | Selected Lab content is reviewed through the consumer publication policy. | Shop-specific approved demo inputs, evidence rules, data schemas, and diagnostic mappings are in `automation/publication-policy.mjs`. |

The repository demonstrates three implementation styles: **traditional POM** in TC-04, **fixture-based POM** in TC-01, and **hybrid usage** in TC-05–TC-09, which share Lab navigation and construct scenario-specific objects directly. Fixture objects remain scoped to Playwright’s native test lifecycle. No shared `BasePage` or mandatory custom base fixture is required.

## 7. Dependency boundaries

- **Consumer-owned:** `config/project.config.ts`, all of `automation/`, application secrets, and application-specific GitHub Actions input and secret wiring.
- **Framework-owned:** `framework/`, reusable command implementation, configuration validation, artifact layout, security and policy enforcement, dashboard generation, and analytics.
- **Native Playwright:** browser and context isolation, discovery, locators, assertions, scheduling, retries, test outcomes, reporters, and debugging.
- **Explicit consumer extension points:** configured application directories and targets, optional suite preflight, optional publication policy and reporting labels, optional auth-state and data utility calls.
- **Allowed direction:** consumer specs and fixtures may call public framework utilities. Core resolves consumer hooks through validated configuration paths. There are no static core imports of Shop or Lab fixture, page, or flow implementations.
- **Replacement boundary:** removing the examples means replacing configured directories, targets, credentials, preflight, policy, and relevant workflow wiring. Core source does not need app-specific edits. The shipped workflow dispatch choices are explicit YAML inputs. Consumer-defined suites and gates work in the engine, while new hosted choices require consumer-owned workflow changes.

Sources: `framework/configuration/{project.cjs,suite-preflight.cjs}`, `framework/security/publication-policy.mjs`, `automation/fixtures/shop/shop-credentials.cjs`, `config/project.config.ts`, `.github/workflows/test-automation.yml`.

## 8. Local execution lifecycle

1. An npm suite command invokes `test-suite.cjs`. It validates the selection, computes effective CLI options, and launches native Playwright. `--list` discovers tests without allocating managed history or requiring application credentials.
2. A managed execution allocates `artifacts/runs/<run-id>/summary.json`. The launcher passes the resolved suite, optional app, and run context to Playwright. The root config resolves projects, filters, reporter paths, and optional preflight.
3. Native Playwright executes consumer specs and owns browser lifecycle and retry outcomes. Global runtime setup establishes the evidence scope. The example specs can stage business data during their tests.
4. Reporters write native HTML, JSON, JUnit, and Allure raw results. The runtime reporter finalizes eligible data. `independent-run.cjs` finalizes the run summary and advances the latest pointer for eligible completed runs under a lock.
5. The user selects the run for reporting. `report:html` opens existing HTML. `report:allure` generates then opens Allure, and the separate generate/open commands support staged use.
6. `build-dashboard.mjs --run=<run-id>` builds the selected dashboard. `preview-dashboard.mjs --run=<run-id>` serves the saved bundle and eligible history over loopback. Managed local execution, Allure HTML generation, dashboard build, and preview are distinct operations.
7. `test:fresh` starts a new isolated run of the default suite. `test:failed` validates native `.last-run.json`, preserves the source evidence, and replays failed IDs in a new run. `reports:clean` removes selected report and evidence outputs from a completed run while retaining its summary and finalized runtime exports.

Direct Playwright, UI, and Inspector use the root config and legacy shared artifact paths. They do not participate in the managed run lifecycle by default. Sources: `package.json`, `playwright.config.ts`, `framework/configuration/{test-suite.cjs,independent-run.cjs,run-selection.cjs}`, `framework/reporting/local-reports.cjs`, `framework/dashboard/{build-dashboard,preview-dashboard}.mjs`.

## 9. GitHub Actions execution lifecycle

| Phase | Implemented behavior |
|---|---|
| Dispatch | Manual `workflow_dispatch` selects environment, suite, strategy, application, and requested private diagnostics. Hosted execution uses Ubuntu. |
| Setup | SHA-pinned checkout and setup actions, `.nvmrc`, Java for Allure, `npm ci`, publication eligibility, TypeScript, and installation of the selected browsers and system dependencies. |
| Secrets | Workflow selectively injects QA or UAT app secrets. Raw private diagnostics become active only for a private repository meeting the workflow’s visibility condition. |
| Independent path | `hosted-suite.mjs` validates identity and preflight, applies optional approved inputs, and launches one managed run. `hosted-report.mjs` resolves the exact recorded run and attempt for later steps. |
| Gate path | `quality-gate.mjs` discovers planned stages, executes them in isolated directories, generates stage Allure where results exist, and assembles the gate dashboard. |
| Reporting and uploads | Private steps package eligible native reports, evidence, and Internal output. The Public path builds and uploads a separately validated dashboard. Hosted summary diagnostics use consumer-approved matching and bounded content. |
| Pages deployment | Separate job with scoped permissions, repository/event/ref checks, deployment concurrency, and a freshness check. An approved dashboard for a blocked gate may deploy while the automation job and overall run remain failed. |

The observed post-merge run illustrates the last distinction: Smoke passed, Sanity failed, Regression stayed unexecuted, the approved dashboard deployed, and both Sanity native reports were withheld. Display **execution outcome**, **report approval**, and **deployment outcome** as separate states. Sources: `.github/workflows/test-automation.yml`, `framework/configuration/{hosted-suite,quality-gate}.mjs`, `framework/reporting/{hosted-report,ci-diagnostics}.mjs`. [Observed hosted run](https://github.com/QACortex/qa-cortex-playwright-starter/actions/runs/47379730154)

## 10. Suite and browser execution matrix

| Shipped suite | Membership | Default projects | Workers | Expected discovery |
|---|---|---|---:|---:|
| Smoke | TC-01 via `@smoke` | Chromium | 1 | 1 |
| Sanity | TC-02 via `@sanity` | Chromium | 1 | 1 |
| Regression | TC-01–TC-09 via `@regression` | Chromium, Firefox, WebKit | 2 | 27 |
| All, the default | All nine cases via `matchAll` | Chromium, Firefox, WebKit | 2 | 27 |

| Case | App | Scenario | Source |
|---|---|---|---|
| TC-01 | Lab | User information form | `automation/tests/lab/user-information.spec.ts` |
| TC-02 | Shop | Existing-user shopping end-to-end | `automation/tests/shop/shopping-e2e.spec.ts` |
| TC-03 | Shop | Newly registered user shopping end-to-end | `automation/tests/shop/shopping-e2e.spec.ts` |
| TC-04 | Lab | JavaScript alerts | `automation/tests/lab/javascript-alerts.spec.ts` |
| TC-05 | Lab | Multiple windows and invoice evidence | `automation/tests/lab/browser-windows.spec.ts` |
| TC-06 | Lab | Iframes | `automation/tests/lab/frames-iframes.spec.ts` |
| TC-07 | Lab | Dynamic web tables | `automation/tests/lab/dynamic-web-tables.spec.ts` |
| TC-08 | Lab | Dynamic element states | `automation/tests/lab/dynamic-element-states.spec.ts` |
| TC-09 | Lab | Dynamic text and shipment state | `automation/tests/lab/dynamic-text-attributes.spec.ts` |

The shipped defaults are fully parallel and headless, with 30 s test, 5 s assertion, 10 s action, and 30 s navigation timeouts. Retries default to zero locally and two in CI. The expected matrix is derived from configuration and spec tags. Discovery was not rerun for this inventory. Sources: `config/project.config.ts`, `playwright.config.ts`, `framework/configuration/{defaults,playwright-settings}.ts`.

## 11. Quick and Release Gate orchestration

| Gate | Ordered stages | Planned default instances |
|---|---|---:|
| Quick | Smoke → Sanity | 2 |
| Release | Smoke → Sanity → Regression | 29 |

`npm run gate -- <name>` also accepts configured consumer gate names. The gate requires all applications and uses configured stage settings. Independent-run overrides are outside the gate interface.

The orchestrator creates an atomic gate summary with stages initially `not-executed`. It discovers planned cases, then validates and runs each reached stage in its own directory. It reconciles native results with the discovered test population, preserves retry and result counts, and blocks on a failed stage or invalid execution evidence. The starter also blocks on flaky outcomes and unexpected skips. Examples of fail-closed paths include credential validation failure, missing or invalid results, discovery failure, and interruption. Later stages remain `not-executed`. Allure generation runs after the stage outcome is recorded. Exit codes distinguish pass (`0`), block (`1`), and interruption (`130`). Sources: `config/project.config.ts`, `framework/configuration/{quality-gate,gate-results}.mjs`, `framework/configuration/quality-gate.test.mjs`.

## 12. Reporting, isolation, and retention

| Execution or evidence | Layout and ownership |
|---|---|
| Managed independent run | `artifacts/runs/<run-id>/`, with `summary.json`, native reports, raw Allure, test evidence, runtime exports, and mode-specific dashboards. `artifacts/runs/latest.json` points to the latest eligible completion. |
| Quality Gate | `artifacts/quality-gates/<gate-id>/` holds `allocation.json`, the `summary.json` checkpoint, `terminal.json` and `complete.json`. Stage evidence lives under `<suite>/` and the assembled gate bundle under `dashboard/<mode>/`. |
| Direct Playwright | Shared legacy locations directly under `artifacts/`. |
| Native reporting | `reports/playwright/`, `reports/json/results.json`, `reports/junit/results.xml`, `allure-results/`, and generated `reports/allure/`. |
| Browser failure evidence | `test-results/`. Screenshot only on failure, video and trace retained on failure under the starter defaults. |
| Business evidence | `runtime-exports/` for finalized JSON. Eligible dashboard PDFs are collected from the selected execution. |
| Local retention | Independent summaries and artifacts survive later runs. Cleanup is explicit. Managed report operations use selection and locking, and the dashboard does not borrow companion files from older runs. |
| Hosted retention | Artifact uploads are workflow- and mode-dependent. Private gate uploads use a 14-day retention policy. A public-repository run can lack a private failure archive even when a sanitized Pages artifact is uploaded. |

Sources: `framework/configuration/{defaults.ts,project.cjs,independent-run.cjs,run-selection.cjs,quality-gate.mjs}`, `framework/reporting/{local-reports.cjs,hosted-report.mjs,dashboard-artifacts.mjs}`, `.github/workflows/test-automation.yml`.

## 13. Runtime data export architecture

1. `runtime-data.setup.ts` establishes the output root and run scope. Independent managed runs reuse the managed run ID. Gate-stage and direct invocations use a runtime ID within their own output root.
2. Consumer code calls `stageRuntimeData(testInfo, data, optionalCaseId)`. The framework derives Playwright identity, browser project, retry, and repeat index. A consumer can group related records in one payload. The contract is one staged export per attempt.
3. `readStagedRuntimeData` supports a test validating its own staged data. `readRuntimeData` reads and validates a finalized envelope.
4. `runtime-data.reporter.ts` tracks attempts expected to pass that actually passed. Eligible attempts can be finalized even if a different test failed. Interrupted or globally timed-out executions do not finalize staged data. Persistence and staging cleanup failures are surfaced.
5. `dashboard-artifacts.mjs` reconciles finalized envelopes with the selected native result and successful attempt, derives application ownership, and produces eligible downloads. Public collection requires separate approval and policy validation.
6. The bundled producers are TC-02 and TC-03 for Shop orders and TC-05 for Lab invoice data. The framework envelope does not contain a Shop or Lab business schema.

Sources: `framework/utilities/data-export.mts`, `framework/reporting/{runtime-data.setup.ts,runtime-data.reporter.ts,dashboard-artifacts.mjs}`, `automation/tests/{shop/shopping-e2e.spec.ts,lab/browser-windows.spec.ts}`, `automation/business-flows/shop/order-runtime-data.ts`, `automation/publication-policy.mjs`.

## 14. Historical execution and flaky-test analytics

- **Execution history:** `execution-history.mjs` reads retained managed and gate summaries plus eligible native results. It reconciles outcomes, computes pass rate and wall-clock duration, and separates independent runs from gates. Comparable groups consider recorded selection, test population, runner settings, and gate sequence or policy as applicable. Filtered, incompatible, rerun, and incomplete records remain distinguishable. Historical labels and selectors are based on saved evidence, so a renamed or removed configuration entry does not by itself hide an older run.
- **Flaky analytics:** `flaky-analytics.mjs` consumes native Playwright outcomes through the same history engine. It measures unique logical flaky tests, occurrences, eligible instances, rates, browser breakdowns, rankings, and trends. Retry attempts do not inflate logical test-instance counts. Confirmed zero, partial coverage, and unavailable evidence are separate states. Allure results do not determine the flaky outcome.
- **Availability:** The read-only preview API exposes analytics for Local and explicitly authorized Internal contexts. Internal hosted history also checks the current workflow identity. Public bundles exclude both analytics views and their query route.

Sources: `framework/reporting/{execution-history,flaky-analytics}.mjs`, `framework/dashboard/{history-preview,preview-dashboard}.mjs`, `framework/dashboard/assets/history.js`.

## 15. Dashboard, filters, and downloads

| View | Implemented behavior |
|---|---|
| Overview | Default landing view. Shows run or gate status, counts, timing, browser breakdown, application attribution, report availability, and available evidence. |
| Application filter | Filters the displayed run statistics and per-application evidence when ownership is known. Native report links still represent the selected execution, rather than a filtered copy. |
| Gate view | Provides stage status and links to each available stage’s native reports and evidence. Unexecuted stages remain visible as such. |
| Execution Trends | Independent filters for suite, environment, application, and exact browser set. Gate filters for strategy and environment. Last 5, 10, 30, and All apply after filtering. |
| Flaky Tests | Shares historical filters and ranges. Shows coverage, metrics, browser breakdown, ranked tests, and navigation to eligible prior executions. |
| Downloads | Runtime JSON preview and download, eligible PDF downloads, and a ZIP of eligible runtime JSON. The full runtime ZIP is shown without an application filter. |
| Missing or withheld report | Manifest records availability and reason. Placeholder HTML can exist at a native report path, so HTTP success alone does not establish a native report is available. |

The builder writes a static bundle and `data/execution-summary.json`. Browser-side HTML, CSS, and JavaScript render it. The local Node preview adds scoped history queries and prior-execution navigation. Sources: `framework/dashboard/{build-dashboard.mjs,preview-dashboard.mjs,history-preview.mjs,index.html,history.html,report-unavailable.html,assets/dashboard.js,assets/history.js}`, `framework/reporting/dashboard-artifacts.mjs`.

## 16. Local, Internal, and Public modes

| Mode | Evidence and history | Deployment |
|---|---|---|
| **Local** | Selected local execution’s native reports and eligible evidence, with Local history through the loopback preview. No publication policy required. | Local output. |
| **Internal** | Selected private reports and eligible evidence. History requires explicit authorization, with hosted identity binding when applicable. No publication policy required for private report collection. | Hosted upload only under the workflow’s private diagnostic conditions. |
| **Public** | Sanitized static overview and only approved native reports and evidence. Playwright and Allure are reviewed independently. No private history, flaky analytics, or raw diagnostic bundle. | Approved hosted output can be uploaded and deployed to Pages after authorization and freshness checks. |

Dashboard mode is separate from test outcome. A failed run can have a Public summary, and that summary can accurately show that native reports were withheld. Sources: `framework/dashboard/{build-dashboard,preview-dashboard,history-preview}.mjs`, `framework/reporting/dashboard-artifacts.mjs`, `framework/security/{public-reports,publication-policy}.mjs`, `.github/workflows/test-automation.yml`.

## 17. Security, credentials, and publication controls

| Control | Implementation |
|---|---|
| Environment safety | Unknown profiles and reserved production selectors fail before browser work. Runtime overrides are validated. `framework/configuration/project.cjs` |
| Credential isolation | Environment-prefixed variables and shell/CI precedence. Generic credential handling is separate from Shop requirements. The starter Shop requires credentials for Sanity and both account types for Regression and All. Smoke and Lab discovery remain credential-free. `framework/configuration/{credentials,suite-preflight}.cjs`, `automation/fixtures/shop/{shop-credentials.cjs,shop.fixture.ts}`, `.env.example`, `.gitignore` |
| Safe credential diagnostics | Preflight emits fixed safe errors at framework boundaries. Hosted public execution suppresses unrestricted child output. Optional diagnostic mappings belong to the consumer. `framework/configuration/{suite-preflight.cjs,hosted-suite.mjs,quality-gate.mjs}`, `framework/reporting/ci-diagnostics.mjs` |
| Auth-state storage | Optional consumer-integrated helper scopes state by run, environment, application, account, browser project, and worker when configured. It validates state, supports expiry and cleanup, and uses guarded private files and locks. It is disabled by default. `framework/utilities/auth-state.ts`, `config/project.config.ts` |
| Run and path integrity | Safe IDs, contained paths, link and tree checks, workflow identity matching, digest verification for hosted managed evidence, and same-mode dashboard navigation. `framework/configuration/{project.cjs,run-selection.cjs,independent-run.cjs}`, `framework/dashboard/{preview-dashboard,history-preview}.mjs` |
| Public eligibility | Explicit policy and repository approval, approved environment, hosted `workflow_dispatch` on `main`, and validated execution evidence. Starter public approval is QA-only and bound to `QACortex/qa-cortex-playwright-starter`. `config/project.config.ts`, `framework/configuration/project.cjs`, `framework/dashboard/build-dashboard.mjs`, `.github/workflows/test-automation.yml` |
| Public content review | Shared credential and sensitive-content scanning, metadata allowlists, report-format and attempt reconciliation, and fail-closed report preparation. Optional consumer data rules and reviewed PDF profiles control export approval. `framework/security/{public-content-validation,publication-policy,public-reports}.mjs`, `framework/reporting/dashboard-artifacts.mjs`, `automation/publication-policy.mjs` |
| Publication freshness | Deployment uses a separate permission scope and checks current dispatch and attempt before deployment. `.github/workflows/test-automation.yml` |

## 18. Framework validation and PR checks

- `npm run check` runs ESLint, `tsc --noEmit`, and the Node test runner across framework and consumer validation files.
- ESLint uses flat config, with Playwright-specific rules scoped to application test files. Explicit checks include missing Playwright awaits, focused tests, and fixed waits.
- Validation covers configuration, credentials and preflight, generic suites and gates, run isolation and reruns, hosted authorization, artifact containment, Public content, runtime exports, analytics, and developer utilities. `validation-fixture.mjs` creates synthetic consumer projects and isolates subprocess CI context for the corrected fixtures.
- PR validation targets `main`, uses `.nvmrc`, `npm ci`, SHA-pinned actions and read-only contents permissions, cancels superseded runs per PR, runs `npm run check`, and lists Playwright tests without executing hosted application scenarios.

Sources: `package.json`, `eslint.config.mjs`, `tsconfig.json`, `.github/workflows/pr-validation.yml`, `framework/security/validation-fixture.mjs`, `framework/**/*.test.*`, `automation/**/*.test.mjs`.

## 19. Implemented, optional, deferred, and open

| Status | Capability or boundary |
|---|---|
| **Implemented and active in the starter** | Generic configuration, suites and gates, independent execution, Shop and Lab examples, reporting modes, runtime exports, history and flaky analytics, developer tooling, PR validation, and manual hosted workflow. See §§3–18 for source paths. |
| **Implemented and optional** | Consumer preflight, named targets, application mappings, custom gates, auth-state reuse, runtime staging, optional publication policy, synthetic Public inputs, reviewed PDF profiles, and diagnostic mappings. Sources: `framework/configuration/{project.cjs,project.types.ts,suite-preflight.cjs}`, `framework/utilities/{auth-state.ts,data-export.mts}`, `framework/security/{publication-policy,public-reports}.mjs`. |
| **Deferred** | NEW-16 Failure Categorisation and NEW-26 Interactive Setup Wizard. A gate block reason and Doctor diagnostic are existing narrow capabilities. There is no general categorisation engine or interactive setup wizard. Source of status: `docs/development-roadmap.md`. |
| **Open security limitation** | Public Allure can be withheld when legitimate generated identifiers match the phone-pattern detector. Trusted identifier provenance is deferred. The deterministic fixture correction did not change production scanning. Sources: `framework/security/{public-content-validation,public-reports}.mjs`, `docs/reporting.md`, `docs/development-roadmap.md`. |
| **Documented references or future work** | Automatic application workflow triggers, production execution, and illustrative Playwright configurations such as visual snapshots and a local `webServer` are outside the shipped execution setup. The user-facing architecture should not render reference examples as active features. Sources: `.github/workflows/test-automation.yml`, `playwright.config.ts`, `framework/configuration/project.cjs`, `docs/{playwright-configuration,development-roadmap}.md`. |
| **Operational acceptance still open** | Hosted QA Release Gate acceptance remains blocked at Sanity. The workflow and reporting paths exist, and the sanitized dashboard deployed. That result does not establish successful hosted cross-browser acceptance. [Hosted run](https://github.com/QACortex/qa-cortex-playwright-starter/actions/runs/47379730154) |

## 20. Component dependency and execution relationships

Use distinct arrow types for **invokes**, **loads configuration**, **writes or reads evidence**, and **authorizes**. This prevents a reporting edge from implying control over test execution.

| From → To | Relationship |
|---|---|
| `package.json` → `test-suite.cjs`, `quality-gate.mjs`, `local-reports.cjs`, utilities, or native CLI | Separate command entry points. |
| `project.cjs` → `config/project.config.ts`, `defaults.ts`, `version-metadata.cjs` | Loads consumer configuration and framework defaults and validates compatibility. |
| `playwright.config.ts` → `playwright-settings.ts` → `project.cjs`, `suite-preflight.cjs` | Resolves a native Playwright configuration. |
| `suite-preflight.cjs` → configured consumer preflight → `credentials.cjs` | Optional application validation through a bounded contract. |
| `hosted-suite.mjs` → `test-suite.cjs` → native Playwright | Hosted independent execution. |
| `quality-gate.mjs` → `test-suite.cjs` → native Playwright | Repeated discovery and execution for stages. `gate-results.mjs` reconciles each stage’s native result. |
| `test-suite.cjs` → `independent-run.cjs` / `run-selection.cjs` | Allocates managed runs, validates rerun source, and finalizes selection metadata. |
| Native Playwright → consumer specs → fixtures, flows, pages, components | Test execution uses consumer-owned composition and the native browser lifecycle. |
| Consumer spec → `data-export.mts` → staged payload | Optional business evidence written by a test. |
| Playwright global setup and reporter → `data-export.mts` → finalized export | Finalization binds the payload to an eligible attempt. |
| Native reporters and Allure generator → run or stage artifact tree | Execution outputs consumed by reports and dashboards. |
| `local-reports.cjs` / `hosted-report.mjs` → `run-selection.cjs` → artifact tree | Selected report management and hosted attempt validation. |
| `build-dashboard.mjs` → `dashboard-artifacts.mjs` and `public-reports.mjs` | Collects private evidence or prepares approved Public evidence. |
| `public-reports.mjs`, `dashboard-artifacts.mjs` → `public-content-validation.mjs` and configured policy | Shared scanning plus consumer-defined approval rules. Repository and artifact authorization remain framework-owned. |
| `preview-dashboard.mjs` → `history-preview.mjs` → `execution-history.mjs` / `flaky-analytics.mjs` | Read-only analytics for eligible Local and Internal views. |
| GitHub workflow → approved Public bundle → Pages artifact → deploy job | Publication is downstream of evidence validation, with a separate freshness check. |

## 21. Recommended static architecture diagram hierarchy

Use six bands arranged from entry points to outputs.

1. **Entry points:** Local npm commands, direct Playwright developer tools, hosted workflow dispatch, and PR validation. Put Setup, Doctor, Version, Upgrade Preview, and Generator on a side rail, separate from test execution.
2. **Configuration and policy:** Consumer project config and environment **key names only**. Show the framework loader and validator, native settings resolver, and optional preflight and publication hooks.
3. **Execution:** Independent launcher and Quality Gate orchestrator converging on native Playwright. Show suite selection, app scope, browser projects, and retry behavior as parameters. Keep the three engines under the Playwright node.
4. **Consumer automation:** A replaceable example box containing Shop and Lab. Inside, show specs → fixtures/flows → pages/components, with test data and utilities alongside.
5. **Evidence:** Three separate stores for managed runs, gate stages, and direct legacy outputs. Show native reports, raw Allure, screenshots/video/traces, summaries, and the staged-to-finalized runtime JSON branch.
6. **Reporting and delivery:** Dashboard builder branching to Local, Internal, and Public. History and flaky analytics attach to Local and authorized Internal. Public goes through report review and an optional Pages deployment. Show report withholding independently of execution pass or failure.

Use dashed outlines for optional components. Put deferred work outside the active architecture. Avoid diagram nodes for an analytics database, mandatory custom fixture layer, or deployment service beyond the implemented Pages workflow.

## 22. Recommended interactive execution animation sequence

| Step | What to animate |
|---|---|
| 1. Choose an entry | Offer **Managed Local**, **Hosted Independent**, **Quality Gate**, and **PR Validation**. Keep a small Direct Playwright branch for legacy outputs. |
| 2. Resolve inputs | Animate CLI or workflow selectors into validation, then show effective environment, application, suite, browser set, and worker count. Represent credentials by variable name or presence only. |
| 3. Discover | Show suite membership intersecting with app and CLI filters. For `--list` and the PR path, stop before browser execution and managed run allocation. |
| 4. Allocate | Open a unique independent run or gate-stage scope. Keep the source run visible and immutable during a failed-test rerun. |
| 5. Execute | Highlight native browser workers, then consumer test code. For a gate, move through stages in sequence. Offer a blocked Sanity branch that leaves Regression `not-executed`. |
| 6. Resolve attempts | Show initial attempt, optional retry, final native outcome, and separate failure-evidence retention. Use a recovered retry to demonstrate why flaky outcomes are counted per instance. |
| 7. Finalize evidence | Animate eligible staged JSON into a finalized envelope. Show HTML, JSON, JUnit, raw Allure and generated Allure separately. Finalize the run summary or stage result. |
| 8. Build and review | Route the chosen execution to its dashboard. Review Public Playwright, Allure, runtime JSON, and PDF independently. Label withheld reports on the manifest. |
| 9. Explore or deploy | Open Overview, then authorized History and Flaky views. Apply filters before the selected range, and follow a prior run to its own saved reports. On the Public branch, show artifact upload and freshness-checked Pages deployment independently of the gate status. |

The key visual distinction for both deliverables is **one native Playwright execution layer, three evidence scopes, and three reporting modes with different access rules**.
