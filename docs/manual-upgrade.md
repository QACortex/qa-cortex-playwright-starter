# Manual framework upgrade

[Back to the README](../README.md) · [Compatibility policy](compatibility-policy.md) · [Upgrade preview](upgrade-preview.md)

Upgrades are manual. This guide applies a candidate release to a consumer project without losing consumer automation, configuration, documentation or execution history. It was verified from v1.2.0 to v1.2.1. Read the candidate's release notes as well, because they list any release-specific migration steps.

The examples use PowerShell and three folders:

- the consumer project, opened as the current directory;
- the extracted candidate release, for example `C:\Downloads\qa-cortex-v1.2.1`;
- a pristine copy of the release you installed, for example `C:\Downloads\qa-cortex-v1.2.0`. This baseline is optional but recommended.

## 1. Prepare

1. Obtain the candidate from a trusted upstream channel and verify its checksum or signature if the publisher provides one.
2. Stop running dashboard previews and test commands.
3. Run `npm run doctor` and resolve any unfinalised executions it lists. See [unfinalised executions](troubleshooting.md#unfinalised-executions).
4. Commit your consumer changes if the project uses Git.
5. Back up the whole project except `node_modules`, including `.env` and `artifacts/`. Record the backup's checksum:

   ```powershell
   tar.exe --exclude=./node_modules -cf ..\backup-before-upgrade.tar .
   Get-FileHash ..\backup-before-upgrade.tar
   ```

   The backup contains your local environment file and execution evidence. Store it as securely as the project itself.

## 2. Preview the change

Run a three-way [upgrade preview](upgrade-preview.md) when you have the baseline, or a two-way preview otherwise:

```powershell
npm run framework:upgrade:preview -- --source="C:\Downloads\qa-cortex-v1.2.1" --baseline="C:\Downloads\qa-cortex-v1.2.0"
```

The preview lists framework file changes and shared integration files to review. It changes nothing. It does not list documentation changes, and it does not check that a merged lockfile matches the merged manifest. The next sections cover both.

## 3. Replace the framework

Replace `framework/` as a whole, so that files removed upstream are also removed:

```powershell
Remove-Item -LiteralPath .\framework -Recurse -Force
Copy-Item -LiteralPath 'C:\Downloads\qa-cortex-v1.2.1\framework' -Destination .\framework -Recurse
```

Do not keep local edits inside `framework/`. If the preview reports **Consumer only** or **Potential conflict** for a framework file, move that customisation into consumer-owned configuration or automation before replacing the folder.

## 4. Merge shared integration files

### package.json

Merge `package.json`. Do not replace it. Start from the candidate's manifest and keep what belongs to the consumer:

| Field | Keep from | Rule |
| --- | --- | --- |
| `name`, `version`, `description`, `private`, `license`, `author`, `repository` | Consumer | Package identity belongs to the consumer and is independent of the framework version. |
| Framework scripts, those present in the candidate | Candidate | Adopt new and changed framework scripts. If you changed a framework script locally, reconcile it by hand. |
| Consumer scripts, absent from the candidate | Consumer | Keep them. The preview reports them as **Installed only**. |
| `devDependencies` and `dependencies` the candidate declares | Candidate | Use the candidate's version ranges, unless your project deliberately pins a different version and you have validated it. |
| Dependencies only the consumer declares | Consumer | Keep them. |
| `engines` | Candidate | The framework's Node.js requirement. |

### package-lock.json

The lockfile must describe the merged manifest exactly. `npm ci` refuses a lockfile that misses a declared dependency. It accepts a lockfile whose package name or version differs from the manifest, so that inconsistency passes unnoticed.

- **Your dependency declarations match the candidate's:** copy the candidate's `package-lock.json`. If your package identity differs from the candidate's, update the lockfile's identity as below.
- **You declare extra or different dependencies:** do not copy the candidate's lockfile on its own. Copy it, then let npm add your declarations to it.

To bring the lockfile in line with the merged manifest, run:

```powershell
npm install --package-lock-only --ignore-scripts
npm ci
```

The first command updates the lockfile's package identity and adds missing declarations. It keeps locked versions that still satisfy the manifest. It may contact the npm registry for dependencies not yet locked. Before continuing, review the lockfile diff. Framework dependency versions should match the candidate's lockfile, and only your own dependencies and package identity should differ. `npm ci` must then complete without errors.

### Other integration files

Review each remaining integration file the preview reports: `playwright.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `.nvmrc`, `.gitignore`, `.env.example` and `.github/workflows/*.yml`. A file marked **Upstream only** can be taken from the candidate. A file marked **Consumer only** keeps your version. A **Potential conflict** needs a manual merge. Keep your workflow inputs, environment names and secret mappings.

## 5. Update documentation

The preview protects `README.md` and `docs/`, so it does not list upstream documentation changes. Do not replace `docs/` or `README.md` as a whole. That would remove or overwrite documentation you own.

1. List the upstream documentation changes by comparing the baseline release with the candidate. These commands do not need a Git repository. `git diff --no-index` exits with code 1 when it finds differences.

   ```powershell
   git diff --no-index --name-status "C:\Downloads\qa-cortex-v1.2.0\docs" "C:\Downloads\qa-cortex-v1.2.1\docs"
   git diff --no-index --stat "C:\Downloads\qa-cortex-v1.2.0\README.md" "C:\Downloads\qa-cortex-v1.2.1\README.md"
   ```

   Without Git, compare file hashes:

   ```powershell
   $old = 'C:\Downloads\qa-cortex-v1.2.0'; $new = 'C:\Downloads\qa-cortex-v1.2.1'
   $hash = { param($root) Get-ChildItem -LiteralPath (Join-Path $root 'docs') -Recurse -File |
     ForEach-Object { [pscustomobject]@{ Path = $_.FullName.Substring($root.Length + 1); Hash = (Get-FileHash -LiteralPath $_.FullName).Hash } } }
   Compare-Object (& $hash $old) (& $hash $new) -Property Path, Hash | Sort-Object Path
   ```

2. For each changed or added upstream file, check whether you edited your copy. Compare it with the baseline release, for example `git diff --no-index "C:\Downloads\qa-cortex-v1.2.0\docs\setup.md" docs\setup.md`.
   - **Unedited:** copy the candidate's file.
   - **Edited:** merge the upstream change into your copy by hand.
   - **Added upstream:** copy the new file.
   - **Removed upstream:** delete your copy only if you have not edited it and nothing you own links to it.
3. Leave every documentation file that exists only in your project unchanged. Merge `README.md` the same way and keep your own sections.

Without a baseline, you cannot tell your edits from upstream changes. Review every documentation file that differs from the candidate before changing it.

## 6. Validate

```powershell
npm ci
npm run framework:version
npm run check
npx playwright install chromium
npm run test:validation:browser
npm run doctor
npm run test:all -- --list
```

`npm run framework:version` must report the candidate version and a compatible configuration. Suite discovery should list the same consumer tests as before. Then rebuild one historical dashboard, for example `node framework/dashboard/build-dashboard.mjs --run=<run-id>`, and run a representative consumer suite against your configured environment. Rebuilding a dashboard does not change its execution record.

## Roll back

Rollback is manual. To return to the previous release, restore the pre-upgrade backup:

1. Stop dashboard previews and test commands.
2. Verify the backup checksum you recorded with `Get-FileHash`.
3. Preserve anything created after the upgrade that you want to keep, especially new folders under `artifacts/runs/` and `artifacts/quality-gates/`. Copy them outside the project.
4. Remove the project's contents except `node_modules`, then restore the backup with `tar.exe -xf ..\backup-before-upgrade.tar -C .`.
5. Run `npm ci`, `npm run framework:version` and `npm run doctor`.

Restoring the backup returns the framework, configuration, automation, environment file and execution history to their pre-upgrade state. **It discards every execution created after the upgrade unless you preserved it separately.** The earlier release has not been verified to read records created by a later release, so keep preserved records apart rather than copying them back into `artifacts/`.

If the project uses Git, `git checkout` restores tracked files only. It does not restore `.env` or `artifacts/`, which are ignored, so use the backup for those.
