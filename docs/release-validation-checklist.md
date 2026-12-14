# Release validation checklist

[Back to the README](../README.md)

Maintainers use this checklist before tagging a framework release. Run each command from the repository root on a clean checkout of the release candidate commit. Record the commit, operating system, Node.js and Playwright versions, and each result.

## Version consistency

- [ ] `framework/version.json`, `package.json` and both root entries in `package-lock.json` show the release version.
- [ ] `npm run framework:version` reports the release version and a compatible configuration.
- [ ] `npm ci` succeeds without changing `package-lock.json`. No dependency was upgraded unless the release notes say so.
- [ ] The release notes describe every fix, compatibility change and known limitation. README version references point to them.
- [ ] Earlier release tags are unchanged.

## Framework validation

Run on Windows and on Linux.

- [ ] `npm run lint` and `npm run typecheck` pass.
- [ ] `npm run test:validation` passes with no failures. Skips are limited to the real-browser tests covered below.
- [ ] `npx playwright install chromium`, then `npm run test:validation:browser`, passes with no skipped tests.
- [ ] `npx playwright test --list --reporter=list` discovers the expected tests.
- [ ] `npm run doctor` reports no unexpected failures.

## Dashboard command line

Use a disposable copy with saved runs and gates. Never use an execution that is still in use.

- [ ] `npm run dashboard` opens the latest independent run in the browser.
- [ ] `npm run dashboard -- --run=<run-id>` opens the selected run.
- [ ] `npm run dashboard -- <gate-id>` and `npm run dashboard -- --gate=<gate-id>` open the selected gate's existing dashboard.
- [ ] `node framework/dashboard/build-dashboard.mjs --run=<run-id>`, `--gate=<gate-id>`, `<gate-id>`, a legacy JSON report path and no argument each build the expected dashboard.
- [ ] Unknown, malformed, conflicting, duplicate and unsupported arguments exit `1` with one message and no stack trace, and change no artifacts.
- [ ] A finalised gate without a dashboard prints the two recovery commands with its gate ID, and running them restores the dashboard.
- [ ] Active, orphaned and unverified executions are refused with their own messages and no rebuild suggestion.

## Quality gates and recovery

- [ ] A passed Quick gate exits `0`, and a blocked gate exits `1`.
- [ ] Ctrl+C during a gate exits `130` and records the interruption.
- [ ] A passed gate whose dashboard fails exits `1`, keeps its saved decision and prints the recovery commands.
- [ ] Stale-lock and orphaned-execution recovery behave as described in [troubleshooting](troubleshooting.md), on disposable copies only.

## Documentation and repository hygiene

- [ ] Documented commands match `package.json` scripts and command-line behaviour.
- [ ] Documentation contains no personal filesystem paths, credentials, tokens or private hostnames. Search the Markdown and Word documents, for example for `C:\Users`, `/home/` and `file:///`.
- [ ] `docs/architecture-inventory.md` and `docs/architecture-inventory.docx` describe the same release.
- [ ] No generated artifacts, `.env` file or editor settings are committed.

## Hosted validation

- [ ] PR Validation passes on Ubuntu 24.04 and Windows 2025 for the release pull request.
- [ ] Required checks in branch protection include the intended operating systems.
- [ ] A manual QA Cortex Test Automation run, if required for the release, is executed only with the maintainer's approval and its outcome recorded.
