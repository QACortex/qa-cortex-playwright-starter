# Runtime data export

[Back to test data management](test-data-management.md)

Static input fixtures under `test-data/` define what a scenario uses and expects. Runtime exports under `artifacts/runtime-exports/` preserve selected values that the application returned during a passing test. Use them to reconcile a transaction with another system, investigate changes across executions, or provide an explicit input for a later reconciliation task.

## Quick start

Keep [global setup](../framework/reporting/runtime-data.setup.ts) and the [runtime reporter](../framework/reporting/runtime-data.reporter.ts) registered in [Playwright configuration](../playwright.config.ts). Run a spec with `npx playwright test path/to/example.spec.ts --project=chromium --workers=1`, or use `npm run test:regression` for the shop demonstration. On the first staged export, Playwright creates the output directory automatically.

## Capture and export

Add `stageRuntimeData` after the business assertions in a UI or API test. It accepts Playwright's native `testInfo`, a JSON-compatible object, and an optional human-readable case ID. Without a case ID it uses Playwright's test ID. Stage once per attempt. A second call fails with `EEXIST` and preserves the first staged payload. Final persistence and execution IDs are handled by the framework.

Use a plain object with enumerable string-keyed properties. Values can be strings, booleans, finite numbers other than negative zero, null, nested plain objects, or dense arrays. Encode dates as strings and large integer identifiers as strings. Values such as undefined, NaN, Infinity, BigInt, functions, class instances, accessors, and circular references are rejected before anything is written.

```ts
import { stageRuntimeData } from '../../../framework/utilities/data-export.mjs';

// UI scenario - use values already captured and validated from the order page.
await stageRuntimeData(testInfo, orderData, 'TC-02');

// API scenario - extract and validate these fields from the response first.
await stageRuntimeData(testInfo, { receiptId, settledAmountPence, currency }, 'API-001');
```

The shopping workflow reads order number, display date, product names, quantities, prices and totals from the validated order confirmation. The payload contains only those approved fields and the displayed coupon and discount. Monetary values are integer pence, including a positive discount amount. The transaction currency is GBP. The order date preserves the application's display text. The envelope timestamp is ISO 8601 in UTC.

## Examples from other applications

The runtime infrastructure is independent of page objects, application URLs, and business models. These synthetic examples show the same call in separate test attempts. Extract and validate the relevant values in your own UI or API tests before staging them.

```ts
await stageRuntimeData(testInfo, { orderNumber: 'ORD-SAMPLE-001', totalAmountPence: 119520, currency: 'GBP' }, 'ORDER-001');
await stageRuntimeData(testInfo, { transactionId: 'TXN-SAMPLE-001', transferAmountMinorUnits: 500000, currency: 'GBP', transactionStatus: 'Completed' }, 'BANK-001');
await stageRuntimeData(testInfo, { policyNumber: 'POL-SAMPLE-001', policyType: 'Motor Insurance', premiumAmountMinorUnits: 45000, currency: 'GBP' }, 'POLICY-001');
await stageRuntimeData(testInfo, { bookingReference: 'BKG-SAMPLE-001', bookingStatus: 'Confirmed', passengerCount: 2 }, 'TRAVEL-001');
await stageRuntimeData(testInfo, { resourceId: 'RESOURCE-SAMPLE-001', statusCode: 201 }, 'API-201');
```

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

The [synthetic sample JSON](examples/runtime-data.sample.json) shows a complete envelope without using an actual order or generated run ID. The reader validates the metadata and schema version. With no type guard it returns an object whose business fields have type `unknown`. Supply a type guard to validate and narrow your payload type. Missing files, malformed JSON, unsupported versions, invalid metadata, unfinished files, and rejected business payloads produce errors. `npm run test:validation` includes the runtime export tests, which exercise the reader and writer with temporary directories.

QA Cortex Shop stores orders in browser-local storage. Reading a saved order number in a later execution does not recover the order in a fresh context. The two shopping scenarios run independently and can each create their own data without any previous export.

## Execution directories and test outcomes

Each Playwright invocation creates one timestamped UUID and passes it to its workers through global setup. A run with staged data writes under `artifacts/runtime-exports/run-<timestamp>-<uuid>/`. An export has a name such as `TC-02-chromium-repeat0-retry0-<hash>.json`. The hash includes Playwright's stable test identity, project, repeat index and retry index, so matching titles in separate specs remain independent.

```text
artifacts/runtime-exports/
├── run-<timestamp>-<uuid>/
│   ├── TC-02-chromium-repeat0-retry0-<hash>.json
│   └── TC-03-chromium-repeat0-retry0-<hash>.json
└── run-<timestamp>-<another-uuid>/
    └── TC-02-chromium-repeat0-retry0-<hash>.json
```

Each file contains a versioned envelope with `runId`, `testId`, `testTitle`, `project`, `environment`, `repeatIndex`, `retry`, `executedAt`, `status`, and the business object under `data`. The runtime reporter sees the completed attempt after hooks and fixture teardown. It finalizes staged data only for attempts that were expected to pass and actually passed. Skips, expected failures, and unexpected passes are excluded. A successful retry exports with that retry's index. Interrupted or globally timed-out runs skip finalization. Each file is finalized atomically on the local filesystem, using a hard link that fails if the destination exists. Export errors fail the Playwright command.

Keep the configured runtime reporter and global setup enabled when running tests that stage data. Direct Playwright CLI and existing npm commands use both by default. A CLI `--reporter` override that excludes the runtime reporter makes staging fail before writing. Use the configured reporter list when exports are needed. An abrupt process termination can also leave a hidden `.staging` directory. The finalized reader accepts only successful exports. TC-05 uses the staged reader within the current attempt to compare the child invoice JSON with the parent tab. The runtime reporter promotes it only after the test passes.

## Security and cleanup

Pass an explicit allowlist of reusable business fields. Keep credentials, tokens, cookies, card data, personal details, headers, browser state and raw responses out of payloads and test titles. Git ignores generated files and staging. They remain readable locally and can be archived securely if approved. The utility cannot identify every sensitive field, and Git ignore rules provide no access control. The utility creates no attachments, and the existing CI uploads target restricted report paths under `artifacts/` and `artifacts/dashboard/public/`. Review the approved fields before sharing files manually.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Runtime directory or JSON is missing | Confirm the test invoked `stageRuntimeData()`, used the configured setup and reporter, and finished with a passing eligible outcome. |
| The command failed after the test passed | Check the runtime reporter diagnostic. A staged payload that goes missing is a persistence failure. Check directory permissions and whether the local filesystem supports hard links. NTFS and common Linux filesystems support them. |
| The reader rejects a file | Select a finalized JSON file and check its envelope or caller-supplied type guard. For an unsupported schema version, use the matching reader or migrate a copy explicitly. |

## Manual cleanup

Managed npm suite executions, including `test:fresh`, preserve earlier reports and exports. Their exports live under `artifacts/runs/<run-id>/runtime-exports/<run-id>/`. Direct Playwright still uses `artifacts/runtime-exports/`, where historical legacy exports remain readable. Hosted dashboards use exports from the verified run, and Public downloads must pass the existing policy. Stop the relevant processes before removing expired export folders or stale `.staging` directories. There is no automatic retention policy.
