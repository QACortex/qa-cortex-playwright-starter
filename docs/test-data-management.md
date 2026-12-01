# Test data management

[Back to the README](../README.md)

The project separates browser configuration, credentials, and scenario inputs. QA Cortex Shop is a public automation practice application with demo accounts, sample orders, and simulated payments. Use only demo data in the shop and follow the [public report policy](reporting.md#public-report-policy) when sharing results.

| Source | Contents |
| --- | --- |
| [Environment map](../config/environments.json) | Base URLs for `dev`, `qa`, `uat`, `staging`, and `prod`. Each profile maps the Shop and Lab base URLs separately. |
| [.env.example](../.env.example) | Credential keys with blank values and a QA default. Copy to an ignored local `.env` and fill in the QA keys. |
| [shopping.json](../automation/test-data/shop/shopping.json) | Demo customer and shipping data, product selection and quantities, coupon rate, delivery methods and charges, simulated payment inputs, and expected statuses. |
| [Lab fixtures](../automation/test-data/lab/) | Form fields and independently verified alert expectations. |
| [Shopping spec](../automation/tests/shop/shopping-e2e.spec.ts) | Runtime prices, computed pence totals, generated expiry, order ID, order date, and invoice path. |

## Environment and credentials

[The Playwright configuration](../playwright.config.ts) loads the local `.env` using Node.js `process.loadEnvFile()`. Existing process environment variables take precedence. The loader tolerates a missing `.env`, defaults to QA, trims and lowercases the selector, and rejects unknown names and malformed or non-HTTP(S) base URLs. Selecting `prod` requires `ALLOW_PRODUCTION=true`.

```properties
ENV=qa
QA_USERNAME=
QA_PASSWORD=
```

Fill both keys using the demo sign-in values displayed by the shop. The template lists `DEV_`, `UAT_`, `STAGING_`, and `PROD_` as reserved environment prefixes. The current spec explicitly reads `QA_USERNAME` and `QA_PASSWORD`, even if another environment key is selected. Keep the shop URL's trailing slash because `AuthPage.open()` navigates to `./`. The test verifies the simulated checkout origin and demo-payment notice before entering the sample payment data.

The production guard is a configuration check. Production access controls belong to the target environment. Keep credentials in the shell environment, local `.env`, or your CI secret store, and leave [the tracked template](../.env.example) blank. [Git exclusions](../.gitignore) also cover environment variants and browser authentication state.

## Static input data

The TypeScript configuration enables `resolveJsonModule` and `esModuleInterop`. The package is CommonJS with NodeNext module resolution. The test imports fixture data directly:

```ts
import shoppingData from '../../automation/test-data/shop/shopping.json';
```

Page objects receive values as method parameters. Prices come from the catalogue's current selling-price elements, then the test converts them to integer pence before calculating subtotals and rounding the coupon discount. It builds the expiry month and year at runtime and reuses the captured ID and display date between confirmation, invoice, and history. Keep the fixture file limited to demo inputs and stable expectations. Store phone numbers, postcodes, card numbers, and CVV values as strings. Use the sample payment data only in the QA Cortex simulator.

## Runtime output data

Runtime exports record approved outputs produced during execution, such as order numbers, transaction references, financial values, booking references, and API resource identifiers. They live under the ignored repository-root `artifacts/runtime-exports/` directory and leave static fixtures under `test-data/` intact. See [Runtime data export](runtime-data-export.md) for the export and read APIs.
