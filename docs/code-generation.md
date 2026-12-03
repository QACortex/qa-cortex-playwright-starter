# Code scaffolding

Use `npm run generate` to create an application-owned automation file. Run it from the project root and pass the options after npm's `--` separator.

```sh
npm run generate -- --type=page --app=banking --name=login
npm run generate -- --type=page --app=banking --name=login --dry-run
npm run generate -- --help
```

## File types and locations

In the examples below, prefix each set of arguments with `npm run generate --`.

| Type | Example arguments | Generated file |
| --- | --- | --- |
| Test | `--type=test --app=banking --name=money-transfer` | `automation/tests/banking/money-transfer.spec.ts` |
| Page | `--type=page --app=banking --name=login` | `automation/pages/banking/login.page.ts` |
| Component | `--type=component --app=banking --name=navigation` | `automation/components/banking/navigation.component.ts` |
| Fixture | `--type=fixture --app=banking --name=banking` | `automation/fixtures/banking/banking.fixture.ts` |
| Flow | `--type=flow --app=banking --name=money-transfer` | `automation/business-flows/banking/money-transfer.flow.ts` |
| Data | `--type=data --app=banking --name=customer` | `automation/test-data/banking/customer.json` |
| Utility | `--type=utility --app=banking --name=account-number` | `automation/utilities/banking/account-number.ts` |

Application IDs start with a lowercase letter and may include letters, digits, hyphens and underscores. The ID `all` is reserved for combined runs. File names use lowercase kebab-case, start with a letter and may include digits. Omit the extension. The generator rejects reserved Windows filenames and utility names that would produce a reserved TypeScript identifier. A page name such as `account-details` becomes `AccountDetailsPage`. The corresponding utility would export `accountDetails`.

## Preview and protect existing work

Use `--dry-run` to see the exact target and check its path before generating. Dry runs leave the filesystem untouched. Generation creates only the necessary directories and opens the target exclusively. If the target exists, choose a different name or edit the existing file yourself. Use a trusted checkout with real directories under `automation/`. Links and junctions in the target path are rejected.

## Complete and register the scaffold

Generated specs use `test.fixme` with the existing `@regression` tag. Replace the deliberately failing placeholder assertion with the scenario steps and web-first assertions, then change `test.fixme` to `test`. Flow and utility skeletons throw until you implement them and supply the intended types. Page objects and scoped components start with the native Playwright types, so you can add your app's own locators and URL handling.

You can scaffold an existing or new application. If you want to select a new application with `--app=<id>`, create or generate its test directory, register that directory in `config/project.config.ts`, and add a named target in each environment when the application needs a URL separate from the primary one. See [Multiple applications](multi-application.md). The scaffold leaves project configuration, credentials and environment mappings in your hands.

Scaffolding creates individual files from explicit command arguments. The future interactive setup wizard is a separate capability.
