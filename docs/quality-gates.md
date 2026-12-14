# Quality gates

Use Independent to run Smoke, Sanity, Regression, or All on its own. Quick runs Smoke → Sanity. Release runs Smoke → Sanity → Regression. Regression intentionally repeats the Smoke and Sanity cases. The default plans contain 2 and 29 browser test instances, respectively. Release covers nine unique cases. Retries are attempts against the same instance.

```powershell
npm run gate:quick
npm run gate:release
```

Define gates under `qualityGates.gates` in [project.config.ts](../config/project.config.ts). For example, a consumer with `critical`, `functional` and `e2e` suites can use:

```ts
qualityGates: {
  gates: {
    deployment: ['critical', 'functional'],
    certification: ['critical', 'functional', 'e2e'],
  },
  failOnFlaky: false,
  skipPolicy: 'unexpected-only',
},
```

```powershell
npm run gate -- deployment
npm run gate -- certification
```

Gate IDs start with a lowercase letter and contain up to 40 lowercase letters, digits or hyphens. Reserved filesystem names and unsafe path identifiers are rejected. Each sequence must have at least one stage and reference distinct configured suites. Omit `qualityGates` for independent execution only. Existing schema 1 configurations with top-level `quick` and `release` sequences still work. Use the nested map when adding custom gates. The starter aliases select `quick` and `release` and fail with available-gate guidance if those IDs are absent.

The runner discovers each stage without executing tests and uses the plan to verify the stage's structured Playwright JSON. Each executed stage runs with its suite browsers, workers, credential preflight, and native retries. The next stage starts after a pass. The generic command accepts only the gate ID, and aliases accept no additional arguments. Gates always cover all configured applications.

`failOnFlaky` defaults to `false` (Tolerant). A test that passes on retry contributes to overall passed and remains classified as flaky. Set `failOnFlaky: true` for Strict policy, which blocks progression on any flaky outcome without reclassifying it as a failed test. A strict gate can be Blocked at 100% overall pass rate. Explicit consumer settings are retained and historical gates keep their recorded policy and approval outcome.

`skipPolicy` defaults to `unexpected-only`. Use `none` to allow both declared and runtime skips, `unexpected-only` to block unexpected skips, or `all` to block any skip. Existing `failOnSkipped: true` maps to `unexpected-only` and `false` maps to `none`. Remove the legacy setting when selecting a conflicting mode. Failed tests, interruption, missing or inconsistent results, zero discovered or executed tests, and configuration or credential errors block progression under every skip policy. New gate summaries record the resolved policy and native stage exit codes. Gate approval does not authorise Public publication.

Each planned instance represents a discovered test case, project and repeat within its stage. Retries are attempts of that instance. Started instances have a non-skipped attempt or worker-backed runtime skip evidence. Executed instances have at least one non-skipped attempt. Declared skips follow discovery, and runtime skips are unexpected when discovery did not declare them. A stage prevented from running contributes its verified discovery count to Never started. A completed and reconciled result reports zero never-started instances when every planned instance is accounted for. Interrupted instances require a native interrupted attempt. An interrupted stage can leave that count and other totals unavailable. Gate totals aggregate stage instances, so a case selected in multiple stages contributes once per selected stage and project/repeat.

On Windows, use Ctrl+C in the gate's console for graceful interruption. The gate saves the affected stage and phase and exits with code 130. Interruption during discovery starts no stage. If the interruption happens during Allure generation after verified browser results have been saved, the gate keeps those results and stops progression. Native Playwright totals can include interrupted attempts under skipped. Gate accounting reports the two separately when evidenced. Forced process termination can prevent the final summary from being written. A saved running summary remains ineligible for trends and approval.

Firefox on Windows has a known, intermittent context-teardown timeout. Under the default Tolerant policy a retry that passes records the test as flaky and the gate can still pass. Under Strict policy the same flaky outcome blocks the gate. See [Firefox context teardown timeout](troubleshooting.md#firefox-context-teardown-timeout-on-windows).

### Exit codes

The gate's exit code reports the saved gate decision and whether the requested dashboard was built.

| Outcome | Exit code |
| --- | ---: |
| Gate passed and its dashboard was generated | `0` |
| Gate blocked by a stage, whether or not its dashboard was generated | `1` |
| Gate passed but its dashboard could not be generated | `1` |
| Gate interrupted, for example by Ctrl+C, including when its dashboard could not be generated | `130` |
| Gate selection refused before any stage started, or the terminal decision could not be saved | `1` |
| Hosted runs only: the private or Public upload was withheld | `1`, or `2` when the gate was blocked |

A passed gate whose dashboard failed still has a saved, authoritative decision in `terminal.json` and `complete.json`. The nonzero exit code reports the missing dashboard. It does not change or withdraw the decision, and rebuilding the dashboard never reruns tests or alters the outcome. The launcher prints the exact recovery commands with the gate ID, for example:

```text
Dashboard unavailable. The gate decision was saved. Rebuild the dashboard, then open it:
  node framework/dashboard/build-dashboard.mjs --gate=gate-0123456789abcdef0123456789abcdef
  npm run dashboard -- --gate=gate-0123456789abcdef0123456789abcdef
```

Open **Quality Gates** for ordered stages, the recorded policy, and the exact reason progression stopped. Open the relevant stage for its Playwright and Allure reports, runtime exports, and execution artifacts. Historical gates with no saved policy show it as unavailable.

## Artifacts and dashboard

```text
artifacts/quality-gates/<run-id>/
  allocation.json
  summary.json
  terminal.json
  complete.json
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

New gates bind the execution identity and recorded policy in `allocation.json` before the first progress checkpoint. The mutable `summary.json` can still show a running gate after completion. The gate resolver validates the write-once `terminal.json` against the allocation and the gate ID and SHA-256 digest in `complete.json`. Keep all three files together. Only older gates without any of these files can use a valid terminal schema 1 summary.

If completion is missing or invalid, retain the directory for investigation. Never rename a temporary file into place or reconstruct an approval from stage results. A previous completed gate can still appear in history under its own ID.

The terminal record distinguishes planned instances, executed instances, retries and unique cases. A blocked gate identifies its blocking stage and reason. A later stage may have a discovery count even though it was never executed. Open the local dashboard by passing the printed gate ID.

The gate overview shows the recorded stage browser selections and any browsers represented in the available stage results. Local and Internal views show the selected gate ID and Run IDs assigned when stages launch. Older records may have no stage Run ID. Stage cards link to their own reports, runtime data and artifacts when available. The primary blocking reason is retained alongside additional violations supported by the recorded policy and outcome counts.

The dashboard uses the gate ID and ordered stage sequence recorded with the execution. Renaming or removing a gate, including omitting `qualityGates` entirely, leaves its saved dashboards and history readable. See [Execution History](reporting.md#execution-history) for preview access and [comparison eligibility](reporting.md#eligibility-and-coverage) for how blocked stages affect trends.

```powershell
npm run dashboard -- --gate=<gate-id>
```

`npm run dashboard -- <gate-id>` is equivalent. Opening a gate never regenerates its dashboard. If it has not been generated, the command prints the build command to run first.

Use the stage report links for failures and the stage runtime and evidence link for available downloads. For invalid or missing results, check the original terminal output and the isolated stage directory. A force-killed process may leave the last saved summary in the running state.

### Recover a local Quick or Release dashboard

If assembly stopped after the terminal decision was saved, use the printed gate ID. Replace the example below with that ID. These commands rebuild and open the local dashboard from saved evidence without launching tests.

```powershell
$gate = 'gate-0123456789abcdef0123456789abcdef'
node framework/dashboard/build-dashboard.mjs "--gate=$gate"
npm run dashboard -- "--gate=$gate"
```

The build also accepts the gate ID without `--gate=`. Recovery requires a validated terminal gate or a supported completed legacy summary. An unknown or malformed ID, a gate that is still running, or a gate that never finalized is refused with a message that names the reason. Only a finalized gate is offered a rebuild. See [Unfinalised executions](troubleshooting.md#unfinalised-executions). It cannot approve an incomplete execution or publish a site. A missing or invalid stage report can remain unavailable. Use the original stage directory to investigate. If the dashboard is locked, close the affected files and follow the [report lock guidance](reporting.md#private-dashboard-recovery). Keep the gate directory and all Allure generations.

## GitHub Actions

The hosted launcher resolves the current modern decision and verifies its workflow identity. The private opt-in package includes allocation, checkpoint, terminal record, completion marker, selected stage evidence and the validated Internal dashboard when available. Restore it under the original gate ID to preserve Allure scope. Legacy gates remain available for local history only.

Pages receives only the current sanitised dashboard after the launcher checks stage provenance, approved report links and every generated file. A failed test can still produce a summary. Full reports and runtime data retain separate input approval and content checks. An interrupted gate cannot publish. Both uploads require a verified receipt for this run and attempt. A reporting or handoff failure leaves the immutable decision intact.

Select Independent, Quick Gate, or Release Gate in the manual workflow. The suite input applies to Independent. The selected environment's existing account is needed if the gate reaches Sanity. Registration credentials are needed for Regression unless an eligible public QA run can synthesize them. The gate runner produces the final outcome and dashboard on the same runner. Private diagnostics require the existing private-repository opt-in. Public builds use validated stage dashboards and allowlisted summary fields. UAT remains ineligible for Pages publication.
