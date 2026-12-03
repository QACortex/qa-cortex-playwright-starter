import { spawnSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadFrameworkVersion, safeProjectName } from './version.mjs';
export { safeProjectName } from './version.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);

function versionParts(value, allowMajor = false) {
  const match = /^v?(0|[1-9]\d*)(?:\.(0|[1-9]\d*)\.(0|[1-9]\d*))?$/.exec(value);
  if (!match || (!allowMajor && match[2] === undefined)) return null;
  const parts = match.slice(1).map(part => Number(part ?? 0));
  return parts.every(Number.isSafeInteger) ? parts : null;
}

function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function checkNodeVersion(version, requirement, pinned) {
  // Parse the repository's bounded engine range without relying on npm or installed packages.
  const bounds = /^>=(\S+)\s+<(\S+)$/.exec(requirement?.trim?.());
  const lower = bounds && versionParts(bounds[1]);
  const upper = bounds && versionParts(bounds[2], true);
  const preferred = versionParts(pinned?.trim?.());
  if (!lower || !upper || !preferred || compare(preferred, lower) < 0 || compare(preferred, upper) >= 0) {
    throw new Error('Check that .nvmrc pins a Node.js version within the package.json engines.node range (>=x.y.z <major).');
  }
  const current = versionParts(version);
  if (!current || compare(current, lower) < 0 || compare(current, upper) >= 0) {
    throw new Error('Switch to the Node.js version in .nvmrc, then run npm run setup again.');
  }
  return preferred.join('.');
}

function runInstaller(cli, args) {
  // Child output can include configuration or registry credentials. Print only step status.
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: 'ignore' });
  if (result.error || result.status !== 0) throw new Error('Installer failed.');
}

function loadProjectSettings() {
  // Keep configuration stdout and stderr out of setup, just like installer output.
  const result = spawnSync(process.execPath, ['-e', `
    const { settings } = require('./framework/configuration/project.cjs');
    require('node:fs').writeFileSync(3, JSON.stringify({ name: settings.name, browsers: settings.execution.browsers }));
  `], { cwd: root, stdio: ['ignore', 'ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error('Project configuration failed.');
  return JSON.parse(result.output[3]);
}

function prepareEnvironment() {
  const destination = resolve(root, '.env');
  try {
    lstatSync(destination);
    return 'Existing .env preserved.';
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  try {
    copyFileSync(resolve(root, '.env.example'), destination, constants.COPYFILE_EXCL);
    return '.env created from .env.example.';
  } catch (error) {
    if (error.code === 'EEXIST') return 'Existing .env preserved.';
    throw error;
  }
}

function setup() {
  let step = 'Node.js compatibility';
  let guidance = 'Check package.json and .nvmrc, then run npm run setup again.';
  try {
    const { engines } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
    const pinned = readFileSync(resolve(root, '.nvmrc'), 'utf8');
    console.log('Framework setup');
    try {
      const preferred = checkNodeVersion(process.versions.node, engines.node, pinned);
      console.log(`[OK] ${step} · ${process.versions.node} (recommended ${preferred})`);
    } catch (error) {
      if (typeof engines?.node === 'string') guidance = error.message;
      throw error;
    }

    step = 'Framework version';
    guidance = 'Restore framework/version.json from the installed framework.';
    const framework = loadFrameworkVersion();
    console.log(`[OK] ${step} · ${framework.version} · configuration schema ${framework.configurationSchemaVersion}`);

    step = 'Dependency installation';
    guidance = 'Check the lockfile, npm registry access and network connection. Run npm ci separately for details.';
    console.log(`[RUN] ${step} · npm ci`);
    if (!process.env.npm_execpath) {
      guidance = 'Start setup with npm run setup from the project directory.';
      throw new Error();
    }
    runInstaller(process.env.npm_execpath, ['ci']);
    console.log(`[OK] ${step}`);

    step = 'Project configuration';
    guidance = 'Check config/project.config.ts and ensure its values and referenced paths are valid.';
    const { name, browsers } = loadProjectSettings();
    const brand = safeProjectName(name);
    console.log(`[OK] ${step}${brand ? ' · ' + brand : ''}`);

    step = 'Browser installation';
    guidance = 'Check the browser download connection. Run the Playwright install command separately for details.';
    if (process.platform === 'linux') {
      guidance += ' If system libraries are missing, use npx playwright install-deps with the configured browser names, or ask your administrator.';
    }
    console.log(`[RUN] ${step} · ${browsers.join(', ')}`);
    runInstaller(require.resolve('@playwright/test/cli'), ['install', ...browsers]);
    console.log(`[OK] ${step}`);

    step = 'Environment file preparation';
    guidance = 'Check that .env.example is available and that the project directory is writable.';
    console.log(`[OK] ${step} · ${prepareEnvironment()}`);
    console.log(`Setup complete${brand ? ' · ' + brand : ''}.`);
    console.log('Next steps');
    console.log('  Review .env and set any required environment values locally.');
    console.log('  Run npm run check to validate the framework.');
    console.log('  Run npm run test:all -- --list to see available tests.');
    if (process.platform === 'linux') {
      console.log(`  If Linux system libraries are missing, ask your administrator or run npx playwright install-deps ${browsers.join(' ')}.`);
    }
  } catch {
    console.error(`[FAILED] ${step}. ${guidance}`);
    console.error('Setup incomplete.');
    process.exitCode = 1;
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) setup();
