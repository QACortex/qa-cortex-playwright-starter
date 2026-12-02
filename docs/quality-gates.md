# Quality gates

Use Independent to run Smoke, Sanity, Regression, or All on its own. Quick runs Smoke → Sanity. Release runs Smoke → Sanity → Regression. Regression intentionally repeats the Smoke and Sanity cases. The default plans contain 2 and 29 browser test instances, respectively. Release covers nine unique cases. Retries are attempts against the same instance.

```powershell
npm run gate:quick
npm run gate:release
```

Configure stage order and strictness in [project.config.ts](../config/project.config.ts). Configured gates use distinct suite names. The runner discovers each stage without executing tests and uses the plan to verify the stage's structured Playwright JSON. Each executed stage runs with its suite browsers, workers, credential preflight, and native retries. The next stage starts after a pass. Gate commands reject arguments so a filter or browser override cannot reduce coverage.

Both strictness flags default to true. Failed tests, interruption, missing or inconsistent results, zero discovered or executed tests, and configuration or credential errors block progression. `failOnFlaky` controls tests that pass on retry. `failOnSkipped` controls unexpected skips. Declared skips are recorded, and a stage still needs at least one executed instance. The summary records native stage exit codes separately from the gate exit code.

## Artifacts and dashboard

```text
artifacts/quality-gates/<run-id>/
  summary.json
  smoke/
    reports/
    allure-results/
    test-results/
    runtime-exports/
  sanity/
  regression/
  dashboard/<mode>/
```

Executed stages preserve their own HTML, JSON and JUnit reports, Allure raw results and HTML when Java and results are available, runtime exports, and retained failure evidence. The gate decision reflects test results. Missing optional HTML is shown as unavailable. Reports and runtime exports can contain sensitive data. Keep raw stage directories private.

The summary distinguishes planned instances, executed instances, retries and unique cases. A blocked gate identifies its blocking stage and reason. A later stage may have a discovery count even though it was never executed. Open the local dashboard by passing the printed run ID.

```powershell
node framework/dashboard/preview-dashboard.mjs <run-id>
```

Use the stage report links for failures and the stage runtime and evidence link for available downloads. For invalid or missing results, check the original terminal output and the isolated stage directory. A force-killed process may leave the last saved summary in the running state.

## GitHub Actions

Select Independent, Quick Gate, or Release Gate in the manual workflow. The suite input applies to Independent. The selected environment's existing account is needed if the gate reaches Sanity. Registration credentials are needed for Regression unless an eligible public QA run can synthesize them. The gate runner produces the final outcome and dashboard on the same runner. Private diagnostics require the existing private-repository opt-in. Public builds use validated stage dashboards and allowlisted summary fields. UAT remains ineligible for Pages publication.
