# Safe framework upgrade preview

Use the preview to compare your installed framework with an extracted candidate release. It reads local files and prints a comparison. Applying, backing up and rolling back upgrades remain manual operations. Follow the [manual upgrade guide](manual-upgrade.md) and see the [compatibility policy](compatibility-policy.md) for file ownership.

## Prepare the inputs

Obtain the candidate archive from a trusted upstream distribution channel. Review the release notes and verify signatures or checksums if the publisher provides them. Extract the archive to a separate local directory. Select the directory that contains `framework/version.json`, `package.json` and `.nvmrc`. The installed, candidate and baseline directories must be separate and must not contain one another. Use real local paths rather than symlinks, junctions or network shares.

If you keep a pristine copy of the original release, store it separately when installing or updating the framework. This copy can serve as your baseline. The baseline manifest must match the installed framework identity and exact version, including build metadata if present.

## Run the comparison

**Two-way preview**

```powershell
npm run framework:upgrade:preview -- --source="C:\Downloads\qa-cortex-v1.2.1"
```

**Three-way preview**

```powershell
npm run framework:upgrade:preview -- --source="C:\Downloads\qa-cortex-v1.2.1" --baseline="C:\Downloads\qa-cortex-v1.2.0"
```

On macOS or Linux, use local paths such as `"$HOME/Downloads/qa-cortex-v1.2.1"`. Use `npm run framework:upgrade:preview -- --help` to see the arguments.

## Interpret the results

- **Version and configuration:** The comparison uses SemVer precedence, so build metadata alone does not advance a version. Prerelease differences are flagged. A schema change needs configuration migration review. Node.js compatibility checks the bounded `>=x.y.z <major` engine range supported by Setup and the recommended version in `.nvmrc`. Passing these checks does not establish runtime compatibility.
- **Framework files:** Added, Modified, Removed and Unchanged describe installed versus candidate content using SHA-256 hashes. With a baseline, each changed path can also be marked **Upstream only**, **Consumer only**, **Identical changes** or **Potential conflict**. Consumer-only entries should be preserved when preparing a manual upgrade. Two-way comparison cannot identify whether a difference came from upstream or a local customisation.
- **Integration files:** Review the reported package manifest, lockfile, Playwright config, TypeScript and ESLint settings, Node pin, environment template, Git ignore rules and workflows individually. Package dependency requirements and script names are compared separately. Script bodies, URLs, local dependency paths and other nonstandard requirements are withheld. An installed-only dependency or script is a review item.
- **Protected paths:** Application code, project settings, local environment files, authentication state, reports, artifacts and consumer documentation stay outside the comparison. The command reads framework files and the listed shared integration paths. It executes no candidate or baseline code.

## Documentation is not compared

The preview protects `README.md` and `docs/` because consumers may have edited them. As a result, it does not list documentation that changed upstream. Do not replace `docs/` or `README.md` as a whole. Compare the baseline and candidate releases yourself, then copy unedited files and merge edited ones. See [update documentation](manual-upgrade.md#5-update-documentation).

## Limits of the comparison

The conflict check compares whole files and package entries. It cannot determine whether two edits can merge or whether independent changes will behave correctly together. A manifest identity or version match is not proof that a release or baseline is authentic or unmodified. Conflict counts include both file-level differences and package entries.

The command rejects links, junctions, hard-linked files and unsupported entries in inspected paths. The comparison is limited to 2,000 directory entries, 24 nested levels, 4 MiB per file and 64 MiB of contents per input. Use an intact release directory if preview cannot complete.

## Exit codes and manual follow-up

- **0** means the preview completed. The assessment can still report manual review, conflicts or a compatibility issue.
- **1** means input validation failed or the comparison could not be completed.

Before applying anything manually, verify the release provenance, back up the project, and review candidate framework files, root integration changes and documentation changes in a separate branch or checkout. Merge `package.json` and keep `package-lock.json` consistent with it, as described in [package integration](manual-upgrade.md#packagejson). Follow the release's migration notes for any schema change. After applying your reviewed changes, run `npm run setup`, `npm run doctor`, `npm run check` and suite discovery. Run targeted application tests only after configuring the intended environment.
