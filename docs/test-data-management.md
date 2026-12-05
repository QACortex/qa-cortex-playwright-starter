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

### Local setup

1. From the repository root, run [`npm run setup`](setup.md) to install dependencies and browsers and create `.env` if it is missing. If you installed dependencies and browsers separately, copy [`.env.example`](../.env.example) to `.env` in the same directory as `package.json`. Preserve any existing `.env`.
2. Open `.env` locally and set `ENV=qa` or `ENV=uat`. Fill in the credential pairs needed for your selection using one `KEY=value` entry per line. Use quotes around values containing `#` so the parser treats it as part of the value. Leave unused keys blank.
3. Choose a command for your application and suite. For example, these commands list the Shop scenarios, run Lab without Shop credentials, and run Shop Sanity with the selected profile's existing account.

```sh
npm run test:all -- --app=shop --list
npm run test:all -- --app=lab
npm run test:sanity -- --app=shop
```

The [configuration loader](../framework/configuration/project.cjs) reads the repository-root `.env`. You can also inject values into the shell that launches the command. Shell and CI values take precedence, including explicitly empty values. An unset `ENV` uses `defaultEnvironment` (QA in the starter). Explicit selectors are trimmed and lowercased. A blank or unknown selector fails configuration validation. Both bundled profiles point to the same demo URLs and each reads only its own credential keys.

### Required credentials by run

| Account | QA keys | UAT keys |
| --- | --- | --- |
| Existing Shop user | `QA_USERNAME`, `QA_PASSWORD` | `UAT_USERNAME`, `UAT_PASSWORD` |
| New Shop registration | `QA_REGISTRATION_EMAIL`, `QA_REGISTRATION_PASSWORD` | `UAT_REGISTRATION_EMAIL`, `UAT_REGISTRATION_PASSWORD` |

Use the email address and password of an existing demo account for the sign-in pair. TC-03 creates a browser-local account using the registration pair. Choose a synthetic email distinct from the existing username. The [Shop credential check](../automation/fixtures/shop/shop-credentials.cjs) compares them after trimming and ignoring case.

| Selection | Required Shop credentials |
| --- | --- |
| Smoke, any Lab-only run, or test discovery with `--list` | None |
| Sanity with Shop included, or direct Playwright execution of TC-02 (existing user) | Existing-user pair |
| Regression or All with Shop included | Both pairs |
| Direct Playwright execution of TC-03 (new registration) | Registration pair. If an existing username is supplied, it must differ from the registration email. |
| Quick Gate | Existing-user pair for Sanity |
| Release Gate | Both pairs across Sanity and Regression, subject to the hosted exception below |

Plain `npm test` runs All in the bundled starter. Managed suite preflight follows the suite and application selection even when you narrow scenarios with `--grep`. Direct Playwright execution checks credentials in the selected scenario's fixture.

### GitHub Actions

Add the required keys from the table as repository Actions secrets and select the matching **Environment** in the manual workflow. Eligible hosted QA runs can generate the registration pair. See [workflow secrets](github-actions.md#workflow-secrets) for the setup steps and eligibility details.

### Secure handling

Use dedicated demo accounts and synthetic data for the examples. Keep the tracked template's credential values blank, the ignored `.env` local, and CI values in Actions secrets. Keep credentials out of source, test data, URLs, shell history, logs, and shared reports. Treat signed-in traces, screenshots, and saved browser state as sensitive. Restrict access to local secret files and rotate any exposed credentials. See [credential troubleshooting](troubleshooting.md#sign-in-or-configuration-errors) for common failures.

### Consumer profiles

Keep the Shop URL's trailing slash because `AuthPage.open()` navigates to `./`. The bundled Shop scenarios check the approved demo origin before entering credentials or sample payment data.

Each non-production profile in [`config/project.config.ts`](../config/project.config.ts) requires a primary `baseURL`. A single-application project can omit both `targets` and `applications`. For [multiple applications](multi-application.md), define each selectable application with a name and an existing, non-overlapping test directory under `automation/tests/`. An application uses the profile's `baseURL` unless it specifies a named `target`. Each referenced target must be present in every environment profile's `targets` map. URLs must be absolute HTTP or HTTPS URLs without embedded credentials.

Applications define their own credential requirements in their fixtures and can opt into [suite preflight](playwright-configuration.md#optional-suite-preflight). When using the framework's environment-based credential resolver, prefixes use uppercase letters and digits, with `-` encoded as `_H` and `_` as `_U` to keep names distinct. For example, the suffix `USERNAME` gives `PREVIEW_USERNAME` for `preview`, `TEAM_HPREVIEW_USERNAME` for `team-preview`, and `TEAM_UPREVIEW_USERNAME` for `team_preview`.

## Static input data

The TypeScript configuration enables `resolveJsonModule` and `esModuleInterop`. The package is CommonJS with NodeNext module resolution. The test imports fixture data directly:

```ts
import shoppingData from '../../automation/test-data/shop/shopping.json';
```

Page objects receive values as method parameters. Prices come from the catalogue's current selling-price elements, then the test converts them to integer pence before calculating subtotals and rounding the coupon discount. It builds the expiry month and year at runtime and reuses the captured ID and display date between confirmation, invoice, and history. Keep the fixture file limited to demo inputs and stable expectations. Store phone numbers, postcodes, card numbers, and CVV values as strings. Use the sample payment data only in the QA Cortex simulator.

## Runtime output data

Runtime exports record approved outputs produced during execution, such as order numbers, transaction references, financial values, booking references, and API resource identifiers. They live under the ignored repository-root `artifacts/runtime-exports/` directory and leave static fixtures under `test-data/` intact. See [Runtime data export](runtime-data-export.md) for the export and read APIs.
