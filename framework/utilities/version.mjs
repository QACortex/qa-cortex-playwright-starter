import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import version from './version-metadata.cjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const { loadFrameworkVersion, isFrameworkVersion, safeProjectName } = version;
export const { isSchemaVersion, resolveConfigurationSchema, recordedFrameworkVersion, validateFrameworkVersion } = version;
export { loadFrameworkVersion, isFrameworkVersion, safeProjectName };

function consumerConfiguration() {
  const result = spawnSync(process.execPath, ['-e', `
    const fs = require('node:fs');
    let result = { status: 'invalid configuration' };
    try {
      const project = require('./framework/configuration/project.cjs');
      result = { status: 'compatible', name: project.settings.name, schema: project.configurationSchemaVersion };
    } catch (error) {
      if (error.code === 'CONFIG_SCHEMA_UNSUPPORTED') result = { status: 'unsupported schema', schema: error.configurationSchemaVersion };
    }
    fs.writeFileSync(3, JSON.stringify(result));
  `], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'ignore', 'ignore', 'pipe'], timeout: 10_000 });
  if (result.status === 0) {
    try { return JSON.parse(result.output[3]); } catch { /* Treat an unreadable probe response as unavailable. */ }
  }
  return { status: 'configuration unavailable' };
}

function main() {
  let framework;
  try {
    framework = loadFrameworkVersion();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  const configuration = consumerConfiguration();
  let packageVersion;
  let playwright;
  try { packageVersion = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; }
  catch { /* The installed framework manifest is sufficient for version reporting. */ }
  try { playwright = require('@playwright/test/package.json').version; }
  catch { /* Playwright may be absent before setup. */ }
  console.log(framework.name);
  console.log(`Installed framework version · ${framework.version}`);
  console.log(`Supported configuration schema · ${framework.configurationSchemaVersion}`);
  console.log(`Consumer project · ${safeProjectName(configuration.name) || 'Unavailable'}`);
  console.log(`Consumer package version · ${isFrameworkVersion(packageVersion) ? packageVersion : 'Unavailable'}`);
  console.log(`Consumer configuration schema · ${configuration.schema ?? 'Unavailable'}`);
  console.log(`Node.js · ${process.versions.node}`);
  console.log(`Playwright · ${isFrameworkVersion(playwright) ? playwright : 'Unavailable'}`);
  console.log(`Configuration compatibility · ${configuration.status}`);
  if (configuration.status !== 'compatible') {
    console.error('Check config/project.config.ts and consult docs/version-management.md.');
    process.exitCode = 1;
  }
}

if (import.meta.main) main();
