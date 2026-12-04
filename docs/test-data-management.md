# Test data management

[Back to the README](../README.md)

The project separates browser configuration, credentials, and scenario inputs. QA Cortex Shop is a public automation practice application with demo accounts, sample orders, and simulated payments. Use only demo data in the shop and follow the [public report policy](reporting.md#public-report-policy) when sharing results.

| Source | Contents |
| --- | --- |
| [Environment map](../config/project.config.ts) | Explicit Shop and Lab base URLs for `qa` and `uat`. Both ship with the same demo targets. |
| [.env.example](../.env.example) | Blank QA and UAT credential keys and a QA default. Copy it to an ignored local `.env` if needed. |
| [shopping.json](../automation/test-data/shop/shopping.json) | Demo customer and shipping data, product selection and quantities, coupon rate, delivery methods and charges, simulated payment inputs, and expected statuses. |
| [Lab fixtures](../automation/test-data/lab/) | Form fields and independently verified alert expectations. |
| [Shopping spec](../automation/tests/shop/shopping-e2e.spec.ts) | Runtime prices, computed pence totals, generated expiry, order ID, order date, and invoice path. |

## Environment and credentials

[The Playwright configuration](../playwright.config.ts) loads a single local `.env`. Shell and CI values take precedence, including explicitly empty values. An unset selector uses the configured default, which is QA in the bundled starter. The resolver trims and lowercases explicit selectors and rejects unconfigured profiles before browser execution. Credentials come only from the selected profile.

```properties
ENV=qa
QA_USERNAME=
QA_PASSWORD=
```

Set `ENV=uat` to switch to `UAT_USERNAME` and `UAT_PASSWORD`. Smoke, Lab tests, and discovery require no Shop credentials. Sanity and the existing-user Shop scenario require the sign-in pair. Regression and All also require the selected prefix's `REGISTRATION_EMAIL` and `REGISTRATION_PASSWORD` keys. The directly selected registration scenario requires its registration pair. If an existing username is supplied, the registration email must differ. Keep the Shop URL's trailing slash because `AuthPage.open()` navigates to `./`. The scenario verifies the approved demo origin before entering credentials or sample payment data.

Each non-production profile in [`config/project.config.ts`](../config/project.config.ts) requires a primary `baseURL`. A single-application project can omit both `targets` and `applications`. For [multiple applications](multi-application.md), define each selectable application with a name and an existing, non-overlapping test directory under `automation/tests/`. An application uses the profile's `baseURL` unless it specifies a named `target`. Each referenced target must be present in every environment profile's `targets` map. URLs must be absolute HTTP or HTTPS URLs without embedded credentials.

Credential prefixes use uppercase letters and digits, with `-` encoded as `_H` and `_` as `_U` to keep names distinct. For example, `preview` uses `PREVIEW_USERNAME`, `team-preview` uses `TEAM_HPREVIEW_USERNAME`, and `team_preview` uses `TEAM_UPREVIEW_USERNAME`. Keep credentials in the shell, ignored `.env`, or CI secrets. Leave the tracked template blank.

## Static input data

The TypeScript configuration enables `resolveJsonModule` and `esModuleInterop`. The package is CommonJS with NodeNext module resolution. The test imports fixture data directly:

```ts
import shoppingData from '../../automation/test-data/shop/shopping.json';
```

Page objects receive values as method parameters. Prices come from the catalogue's current selling-price elements, then the test converts them to integer pence before calculating subtotals and rounding the coupon discount. It builds the expiry month and year at runtime and reuses the captured ID and display date between confirmation, invoice, and history. Keep the fixture file limited to demo inputs and stable expectations. Store phone numbers, postcodes, card numbers, and CVV values as strings. Use the sample payment data only in the QA Cortex simulator.

## Runtime output data

Runtime exports record approved outputs produced during execution, such as order numbers, transaction references, financial values, booking references, and API resource identifiers. They live under the ignored repository-root `artifacts/runtime-exports/` directory and leave static fixtures under `test-data/` intact. See [Runtime data export](runtime-data-export.md) for the export and read APIs.
