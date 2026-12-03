# Static and dynamic test data

[Back to the README](../README.md) · [Environment and credential setup](test-data-management.md)

Use static JSON for stable inputs and expected values. Generate dynamic data when the application requires a fresh identifier or when parallel runs could otherwise use the same record. The [framework utilities](../framework/utilities/test-data.ts) supply generic values. Keep application-specific builders, schemas and scenario defaults under `automation/`.

## Static JSON

Put stable test inputs under `automation/test-data/`. For example, a consumer could create `automation/test-data/observation.json` with:

```json
{ "category": "Field observation", "quantity": 2 }
```

Import the file in the spec and use its values as inputs or assertions. Keep credentials in the configured environment or secret store.

## Dynamic data

Import the utilities in a Playwright TypeScript spec or a consumer fixture. Call them inside the test body or fixture callback, so listing tests never generates data.

```ts
import { uniqueId } from '../../framework/utilities/test-data';

// Inside a test body or test-scoped fixture:
const reference = uniqueId('observation');
```

To run a standalone example from the repository root without opening a browser:

```sh
npx tsc --ignoreConfig framework/utilities/test-data.ts --module commonjs --target ES2022 --types node --outDir artifacts/test-data-demo
node -e "const { uniqueId, uniqueEmail, formatDate } = require('./artifacts/test-data-demo/test-data.js'); console.log({ id: uniqueId('sample'), email: uniqueEmail(), observedOn: formatDate(new Date('2026-12-03T09:15:00Z')) });"
```

The example prints synthetic values and writes the compiled helper under the ignored `artifacts/` directory. It makes no network requests.

| Function | Example output and boundaries |
| --- | --- |
| `uniqueId(prefix?: string): string` | `case-550e8400-e29b-41d4-a716-446655440000`. Omitting the prefix returns a UUID v4. Prefixes start with an ASCII letter or digit and may also contain hyphens and underscores. |
| `uniqueEmail(prefix?: string, domain?: string): string` | `test-550e8400e29b41d4a716446655440000@example.invalid`. Prefixes use the same characters as ID prefixes and may be up to 31 characters. Domains are dotted ASCII hostnames and are lowercased. Use reserved domains or a test domain you control. |
| `randomString(length: number): string` | `a8Gm` for length 4. Accepts integer lengths from 0 to 1,000,000 and uses ASCII letters and digits. |
| `randomNumber(min: number, max: number): number` | `3` for bounds 1 and 5. Both bounds are inclusive safe integers. Equal bounds return that value. |
| `randomBoolean(): boolean` | `true` or `false`. |
| `formatDate(date: Date): string` | `2026-12-03`. Formats a valid date in UTC, with a four-digit year from 0000 through 9999. |
| `timestamp(): string` | `2026-12-03T09-15-00.042Z`. Use it for readable filenames and references. Pair it with a UUID when the filename must be unique. |

## Hybrid data

Combine stable data with a generated reference during execution. This example assumes a spec directly under `automation/tests/`.

```ts
import defaults from '../test-data/observation.json';
import { uniqueEmail, uniqueId } from '../../framework/utilities/test-data';

// Inside the test body:
const observation = {
  ...defaults,
  reference: uniqueId('observation'),
  contact: uniqueEmail('observer'),
};
```

Generate a fresh record per test attempt when retrying the same value could cause conflicts. Keep that value in a local variable for the steps and assertions in the attempt. For a workflow that deliberately reuses a record across retries, manage its identity and cleanup in consumer code. Crypto-generated values are unseeded. Prefer explicit inputs when a failure must reproduce with the same data.

For richer synthetic data, consumers may install a library such as Faker.js in their own project and call it from their application-specific builders. Keep generated contact details separate from sign-in credentials and use synthetic domains.
