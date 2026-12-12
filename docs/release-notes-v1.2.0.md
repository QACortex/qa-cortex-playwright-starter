# QA Cortex Playwright Starter v1.2.0

This release extends the managed Playwright execution, Quality Gates and reporting capabilities available in [v1.1.0](release-notes-v1.1.0.md). Configuration schema 1 remains supported. See the [migration guide](migrate-v1.1-to-v1.2.md) before updating a consumer workspace.

## Dashboard navigation and execution overview

- Execution Overview, Execution History and Quality Gates are separate destinations. The local entry point selects the latest independent execution, and Quality Gates opens its own latest gate. Saved executions can be opened directly by ID.
- The overview identifies the selected run and attributes results to applications and browsers. Additional retries are counted separately from logical test outcomes.
- Expand an outcome to inspect logical tests and their individual attempts. Open the exact native Playwright test entry when the original report and link are available.

## Quality Gates

- Quality Gates default to Tolerant policy. Tests that pass on retry count towards overall passed and remain flaky in reliability analytics. Opt into Strict policy with `failOnFlaky: true`. Strict gates can block while all executed tests eventually pass. Permanent failures still block and saved gate outcomes remain unchanged.

- A dedicated overview presents stages in execution order with visual connectors. Each stage shows counts, its execution identity and available links to its dashboard, reports, artifacts and runtime exports.
- Gate results distinguish planned, executed, skipped, interrupted and never-started instances. Declared and unexpected skips are counted separately. Configure gates to block on all skips, unexpected skips only, or neither.
- Gate summaries show the primary blocking reason and additional violations. Gate history separates approval from clean test pass rate. Approval measures passed gates among passed or blocked gates in the selected eligible series.

## Historical execution analytics

- Compare compatible execution series and inspect clean pass rate, wall-clock duration and outcome distribution. Selected or incomplete runs can remain visible in History while remaining outside comparable trends.
- Hover or focus chart points to inspect execution identity, time, outcomes and comparison context. Use the point details to open the originating dashboard and relevant evidence.
- Independent executions without verified full-suite coverage explain the missing guard when applicable and show how to run Regression with `--forbid-only`.

## Flaky test insights

- See unique flaky tests, occurrences and eligible logical instances. Rates are available overall, per browser, per test and per test/browser where evidence supports them.
- Frequency rankings use horizontal percentage bars and expandable execution references with direct links to the origin. Independent and gate analytics are separate and default to their own newest eligible comparison series.
- The dashboard distinguishes incomplete evidence from confirmed zero flakiness.

## Runtime data exports

- Consumer-defined export names and JSON payloads are attributed to executions and attempts, including browser, repeat, retry, attempt outcome, final logical outcome and parent gate outcome when applicable.
- Preview or copy JSON, download an original file, or download filtered or complete permitted sets as ZIPs. Finalised private JSON remains available in its original form.
- Export lifecycle isolation keeps repeated and concurrent executions separate and avoids duplicate listings in the artifact inventory.

## Execution artifacts and reporting

- Filter archived evidence by category, purpose, format and available test and attempt attributes. Group by category or by test and attempt, and reset filters independently of runtime exports.
- Technical evidence includes screenshot previews, trace downloads and safe text viewing of Playwright error-context Markdown. Business documents have their own classification. Downloads preserve original files and saved metadata where available.
- Playwright HTML and Allure links reflect independent availability. Missing or cleaned source evidence can limit previews, attribution and links.

## Configuration and consumer adoption

- Use typed configuration with custom applications, non-production environments, browsers, suites and gates. Consumers own their application automation. The starter can be installed from an extracted ZIP without Git.
- Diagnostics provide setup and configuration feedback. Dashboard preview uses a loopback port, tries the configured fallback range by default and reports port conflicts. Quick Links appear only for valid configured destinations.

## Reliability and defect corrections

- Graceful Windows interruption records interrupted execution, stops gate progression and cleans up framework-owned processes. Completed stage evidence is preserved. Forced termination can prevent finalisation.
- Allure publishes validated, execution-bound report generations without renaming the report directory. Earlier completed reports remain available if Windows locks a file or regeneration is interrupted. Diagnostics identify the affected generation and recovery step.
- Artifact collection handles long Windows paths more reliably. Preview serves attachment downloads, and resetting artifact filters restores the count, table and default grouping. Report links and evidence attribution use the selected execution.

## Security and controlled publication

- Local and explicitly authorised Internal previews protect private execution context. Public output follows a separate allowlist and excludes private history, diagnostics and sensitive evidence.
- Publication requires authorised hosted context, execution provenance, eligibility and applicable approval. Missing provenance or approval fails closed. Native reports and runtime payloads have separate controls.

## UI and accessibility

- Responsive tables and filters, light and dark themes, concise execution identifiers and expandable technical metadata make evidence easier to scan. Copy actions retain complete identifiers.
- Chart interactions support keyboard focus. Evidence actions use consistent, accessible controls, and filter reset is scoped to its own table.
