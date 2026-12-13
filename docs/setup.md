# One-command setup

[Back to the README](../README.md)

Install Node.js with npm, preferably the version in [`.nvmrc`](../.nvmrc), and open a terminal in the directory containing `package.json` and `package-lock.json`.

```sh
npm run setup
```

Setup checks Node.js, runs `npm ci`, loads and validates your project configuration, installs the configured Playwright browsers, and prepares `.env`. Each successful step is marked in the terminal. A required step that fails stops setup and returns a nonzero exit status.

## Windows, macOS and Linux

- **Windows:** Use PowerShell or Command Prompt with Node.js and npm on your PATH.
- **macOS:** Use your preferred Node.js installer or version manager. With nvm, run `nvm install` and `nvm use` in the checkout.
- **Linux:** Setup installs browser binaries without installing system packages or requesting elevated privileges. If browser startup reports missing libraries, run `npx playwright install-deps chromium` for Chromium, substituting the browsers in your project. This separate command may require administrator privileges. Ask your administrator if you lack permission.

Java is only needed when you use the Allure CLI.

You can run setup, doctor, suites, gates and Local reports from an extracted copy without Git or a GitHub account. Repository and Actions Quick Links are optional. Configure your test environments and app URLs in `config/project.config.ts` and leave hosted publication unset unless you use an approved hosted workflow. See the [configuration guide](playwright-configuration.md) and [reporting guide](reporting.md).

## Environment files and repeated setup

Setup copies `.env.example` only when `.env` is absent. Repeating setup runs `npm ci` again, reuses installed browser binaries where available, and preserves your existing `.env`. Follow [local credential setup](test-data-management.md#local-setup) to fill in the keys required by your selection.

## Troubleshooting

| Failed step | What to check |
| --- | --- |
| Node.js compatibility | Run `node --version` and switch to the version in `.nvmrc`. Keep the pin within the `engines.node` range. |
| Dependency installation | Check registry and network access and verify the lockfile matches the manifest. Run `npm ci` separately for detailed output. |
| Project configuration | Check `config/project.config.ts` and paths it references. Run `node -e "require('./framework/configuration/project.cjs')"` for the loader's validation messages. |
| Browser installation | Check download access and run `npx playwright install chromium` separately, substituting the browsers configured for the project. |
| Environment file preparation | Check that `.env.example` exists if you need a new `.env`, and that the checkout is writable. |

Setup displays fixed failure messages so installer output and environment contents stay out of its console log.

## Consumer projects

Setup reads browser choices and environment definitions from the existing project config. A single-application project can use one environment with only `baseURL`. Multiple applications can retain their configured targets and credential conventions. Setup validates those settings and leaves them for the consumer to maintain.

After setup, run `npm run check` and `npm run test:all -- --list`. Choose a test only after configuring its application and any required credentials.

`npm run check` runs up to four framework test files at once. On smaller systems it uses one fewer than the available logical processors, with a minimum of one. The cap applies automatically on Windows and Linux and does not change the project's Playwright workers.
