# Runtime data export

[Back to test data management](test-data-management.md)

Runtime exports preserve selected business data returned during a test. Use them to reconcile a transaction, investigate changes across executions, or supply data to a later task.

## Quick start

After validating the business data in a test, pass Playwright's native `testInfo` and a plain JSON object. This example uses synthetic values.

```ts
import { stageRuntimeData } from '../../../framework/utilities/data-export.mjs';

await stageRuntimeData(testInfo, {
  transactionId: 'TXN-SAMPLE-001',
  amountMinorUnits: 250,
  currency: 'GBP',
  status: 'Completed',
});
```

The optional third argument supplies a stable custom case ID, such as `'BANK-001'`. It can make filenames and dashboard labels easier to recognize and give a consumer publication policy a stable key to check. Without it, the export uses Playwright's native test ID. Keep the existing explicit IDs for TC-02, TC-03 and TC-05 because the bundled Public policy checks them.

## Payload and finalization

Use a plain object with enumerable string-keyed properties. Values can be strings, booleans, finite numbers other than negative zero, null, nested plain objects, or dense arrays. Encode dates as strings and large integer identifiers as strings. Values such as undefined, NaN, Infinity, BigInt, functions, class instances, accessors, and circular references are rejected before anything is written.

Stage one payload per attempt. A second call for the same attempt fails with `EEXIST` and preserves the first payload, even when given a different case ID. Group related records within the same object when needed.

```ts
await stageRuntimeData(testInfo, {
  batchId: 'BATCH-SAMPLE-001',
  transactions: [
    { transactionId: 'TXN-SAMPLE-002', amountMinorUnits: 150 },
    { transactionId: 'TXN-SAMPLE-003', amountMinorUnits: 100 },
  ],
  currency: 'GBP',
}, 'BANK-001');
```

Staging writes a temporary payload and returns its path. At the end of the run, the reporter finalizes staged payloads only for attempts that were expected to pass and actually passed, including any successful retry. Failed attempts, skips, expected failures, and unexpected passes produce no finalized export. Interrupted or globally timed-out runs skip finalization.

## Setup and reporter requirements

Keep [global setup](../framework/reporting/runtime-data.setup.ts) and the [runtime reporter](../framework/reporting/runtime-data.reporter.ts) registered in the [Playwright configuration](../playwright.config.ts). The starter's npm suite commands and direct Playwright with the starter configuration include both by default. A native override such as `--reporter=list` removes the runtime reporter and makes staging fail before writing. Use the configured reporter list when an execution needs runtime exports.

## Read and reuse

```ts
import { readRuntimeData } from '../../../framework/utilities/data-export.mjs';

type Receipt = { receiptId: string; settledAmountPence: number; currency: string };

function isReceipt(value: unknown): value is Receipt {
  return typeof value === 'object' && value !== null &&
    'receiptId' in value && typeof value.receiptId === 'string' &&
    'settledAmountPence' in value && typeof value.settledAmountPence === 'number' &&
    Number.isSafeInteger(value.settledAmountPence) &&
    'currency' in value && typeof value.currency === 'string';
}

const { data, runId } = await readRuntimeData(approvedExportPath, isReceipt);
const amountPence = data.settledAmountPence;
```

The [synthetic sample JSON](examples/runtime-data.sample.json) shows a complete envelope. `readRuntimeData(path, typeGuard?)` validates finalized JSON, including its metadata and schema version, and rejects staging paths. Supply a type guard to validate and narrow your business data. Without one, business fields have type `unknown`.

Use `readStagedRuntimeData(stagedPath, caseId, typeGuard)` only when the current attempt needs to read back its temporary payload. Pass the path returned by `stageRuntimeData()` and the same case ID, or `testInfo.testId` if you omitted it. The staged reader checks the ID and returns the validated payload. It does not finalize the export.

QA Cortex Shop stores orders in browser-local storage. Reading a saved order number in a later execution does not recover the order in a fresh context. The two shopping scenarios run independently and can each create their own data without any previous export.

## Execution directories and test outcomes

| Execution | Runtime export directory |
| --- | --- |
| Managed independent run | `artifacts/runs/<run-id>/runtime-exports/<run-id>/` |
| Quality Gate stage | `artifacts/quality-gates/<gate-id>/<stage>/runtime-exports/<runtime-id>/` |
| Direct Playwright | `artifacts/runtime-exports/<runtime-id>/` |

Managed independent runs reuse their execution ID. Quality Gate stages and direct Playwright executions receive their own runtime ID. The framework builds filenames automatically, such as `BANK-001-chromium-repeat0-retry0-<hash>.json`. The hash uses Playwright's test identity, project, repeat index and retry index to distinguish attempts.

Each finalized file contains a versioned envelope with `runId`, `testId`, `testTitle`, `project`, `environment`, `repeatIndex`, `retry`, `executedAt`, `status`, and the business object under `data`. Finalization writes the file atomically using a hard link that fails if the destination already exists. A persistence error can fail the Playwright command. An abrupt termination can leave a hidden `.staging` directory.

## Dashboard exports

The runtime section shows the saved execution context and counts of finalised exports, distinct tests and browsers. Browser, test case and attempt filters narrow the table and its counts. **Download all exports (ZIP)** keeps its original scope. **Download filtered ZIP** packages the matching rows and is limited to 32 MiB of file content. Individual and ZIP downloads preserve the file bytes served by the dashboard. Public downloads use the reviewed export approved by the publication policy.

**View** shows the business payload as highlighted JSON text. Use **Show envelope** to inspect the validated metadata and **Copy payload** or **Copy envelope** to copy the active view. Details show the passing attempt, its final logical test outcome and, for a gate stage, the parent gate outcome when recorded. A successful retry can therefore show Passed, Flaky and Blocked together.

Playwright JSON can omit the native repeat ID. When multiple attempts cannot be distinguished by test title, project, start time and retry in the saved report, the dashboard avoids assigning a guessed logical outcome or listing duplicate evidence.

## Security and cleanup

Pass an explicit allowlist of reusable business fields. Keep credentials, tokens, cookies, card data, personal details, headers, browser state and raw responses out of payloads and test titles. Git ignores generated files and staging, which remain readable locally.

Staging and finalization grant no Public publication approval. A Public dashboard can include exports only from an authorized execution after the consumer publication policy and framework validation approve the records. Local and Internal dashboards have their own access requirements. See the [public report policy](reporting.md#public-report-policy).

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Runtime directory or JSON is missing | Confirm the test invoked `stageRuntimeData()`, used the configured setup and reporter, and finished with a passing eligible outcome. |
| The command failed after the test passed | Check the runtime reporter diagnostic. A staged payload that goes missing is a persistence failure. Check directory permissions and whether the local filesystem supports hard links. NTFS and common Linux filesystems support them. |
| The reader rejects a file | Select a finalized JSON file and check its envelope or caller-supplied type guard. For an unsupported schema version, use the matching reader or migrate a copy explicitly. |

## Manual cleanup

Managed npm suite executions, including `test:fresh`, preserve earlier reports and exports. Historical exports remain readable. Stop the relevant processes before removing expired export folders or stale `.staging` directories. There is no automatic retention policy.
