import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkNodeVersion, safeProjectName } from './setup.mjs';
import { loadFrameworkVersion } from './version.mjs';
import executionOwner from '../configuration/execution-owner.cjs';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const browsers = ['chromium', 'firefox', 'webkit'];

const configurationProbePath = fileURLToPath(new URL('./doctor-configuration-probe.cjs', import.meta.url));

const browserProbe = `
  const fs = require('node:fs');
  const playwright = require('@playwright/test');
  const { chromium, firefox, webkit } = playwright;
  const state = { version: require('@playwright/test/package.json').version, browsers: {} };
  for (const [name, browser] of Object.entries({ chromium, firefox, webkit })) {
    try {
      fs.accessSync(browser.executablePath(), fs.constants.X_OK);
      state.browsers[name] = true;
    } catch { state.browsers[name] = false; }
  }
  try {
    const { registry } = require('playwright-core/lib/coreBundle').registry;
    fs.accessSync(registry.findExecutable('chromium-headless-shell').executablePath(), fs.constants.X_OK);
    state.headlessChromium = true;
  } catch { state.headlessChromium = false; }
  fs.writeFileSync(3, JSON.stringify(state));
`;

const unfinalisedGuidance = 'See docs/troubleshooting.md#unfinalised-executions.';

function listExecutions(items) {
  const shown = items.slice(0, 3).map(item => item.id + (item.pid ? ` (PID ${item.pid})` : ''));
  return shown.join(', ') + (items.length > shown.length ? ` and ${items.length - shown.length} more` : '');
}

// Read-only. Reports executions without a final record; it never completes, repairs or removes them.
function checkUnfinalisedExecutions(root, add) {
  let found;
  try {
    found = executionOwner.findUnfinalisedExecutions(join(root, 'artifacts'));
  } catch {
    add('WARN', 'Unfinalised executions', 'Could not inspect saved executions. Check artifact permissions.');
    return;
  }
  if (!found.length) {
    add('PASS', 'Unfinalised executions', 'None found.');
    return;
  }
  const byState = state => found.filter(item => item.state === state);
  const [active, orphaned, unknown] = ['active', 'orphaned', 'owner-unknown'].map(byState);
  if (active.length) add('PASS', 'Active executions', `${active.length} in progress: ${listExecutions(active)}. Wait for them to finish.`);
  if (orphaned.length) {
    add('WARN', 'Orphaned executions', `${orphaned.length} found: ${listExecutions(orphaned)}. ` +
      `The owning process stopped before saving a final record. They are never completed automatically. ${unfinalisedGuidance}`);
  }
  if (unknown.length) {
    add('WARN', 'Unverified executions', `${unknown.length} found without a verifiable owner: ${listExecutions(unknown)}. ` +
      `Confirm no QA Cortex process on any host is still using them. ${unfinalisedGuidance}`);
  }
}

function countTests(suites) {
  return suites.reduce((total, suite) => total +
    (suite.specs ?? []).reduce((count, spec) => count + spec.tests.length, 0) +
    countTests(suite.suites ?? []), 0);
}

function probeStorage(root) {
  let folder;
  let file;
  try {
    const artifacts = join(root, 'artifacts');
    const parent = lstatSync(artifacts, { throwIfNoEntry: false }) ? artifacts : root;
    if (!lstatSync(parent).isDirectory()) return false;
    folder = mkdtempSync(join(parent, '.doctor-'));
    file = join(folder, 'write-probe');
    writeFileSync(file, '', { flag: 'wx' });
    return true;
  } catch {
    return false;
  } finally {
    if (file && existsSync(file)) unlinkSync(file);
    if (folder) rmdirSync(folder);
  }
}

export function diagnose({
  root = projectRoot, version = process.versions.node, run = spawnSync, discoveryTimeout = 20_000,
} = {}) {
  const rows = [];
  let brand = '';
  let group = 'System and Dependencies';
  const add = (status, check, detail) => rows.push({ group, status, check, detail });
  const runChild = (command, args, options = {}) => run(command, args, {
    cwd: root, encoding: 'utf8', timeout: 10_000, windowsHide: true, maxBuffer: 1024 * 1024, ...options,
  });
  const readProbe = (args) => {
    const result = runChild(process.execPath, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    if (result.status !== 0) return null;
    try { return JSON.parse(result.output[3]); } catch { return null; }
  };
  const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
  const dependency = name => join(root, 'node_modules', name, 'package.json');
  const safeVersion = value => /^\d+\.\d+\.\d+$/.test(value ?? '');
  let manifest;
  let nodeCompatible = false;
  try {
    manifest = readJson(join(root, 'package.json'));
    const preferred = checkNodeVersion(version, manifest.engines?.node, readFileSync(join(root, '.nvmrc'), 'utf8'));
    nodeCompatible = true;
    add('PASS', 'Node.js', `${version} · recommended ${preferred}`);
  } catch {
    add('FAIL', 'Node.js', 'Use a supported Node.js version from .nvmrc and check package.json engines.node.');
  }

  const npm = process.env.npm_execpath
    ? runChild(process.execPath, [process.env.npm_execpath, '--version'])
    : process.platform === 'win32'
      ? runChild('cmd.exe', ['/d', '/c', 'npm --version'])
      : runChild('npm', ['--version']);
  const npmVersion = npm.stdout?.trim();
  if (npm.status === 0 && safeVersion(npmVersion)) add('PASS', 'npm', npmVersion);
  else add('FAIL', 'npm', 'Install Node.js with npm and verify npm --version.');

  const dependencies = { ...manifest?.dependencies, ...manifest?.devDependencies };
  delete dependencies['allure-commandline'];
  const installed = Boolean(manifest) && Object.keys(dependencies).every(name => existsSync(dependency(name)));
  if (!manifest) add('SKIP', 'Dependencies', 'Package manifest unavailable.');
  else if (installed) add('PASS', 'Dependencies', 'Required packages installed.');
  else add('FAIL', 'Dependencies', 'Run npm ci or npm run setup.');

  const git = runChild('git', ['--version']);
  if (git.status !== 0) {
    add('WARN', 'Git', 'Git is unavailable. Install it if you use source control.');
    add('SKIP', 'Repository', 'Git is unavailable.');
  } else {
    add('PASS', 'Git', 'Available.');
    const repo = runChild('git', ['status', '--porcelain'], { env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    if (repo.status === 0) add('PASS', 'Repository', repo.stdout.trim() ? 'Working tree has changes.' : 'Working tree is clean.');
    else add('SKIP', 'Repository', 'Git working-tree status is unavailable for this checkout.');
  }

  const available = nodeCompatible && installed ? readProbe(['-e', browserProbe]) : null;
  if (!nodeCompatible || !installed) add('SKIP', 'Playwright', 'Requires compatible Node.js and installed dependencies.');
  else if (!safeVersion(available?.version)) add('FAIL', 'Playwright', 'Run npm ci to restore the locked Playwright installation.');
  else add('PASS', 'Playwright', available.version);

  group = 'Project Configuration';
  let framework;
  try {
    framework = loadFrameworkVersion(join(root, 'framework/version.json'));
    add('PASS', 'Framework version', `${framework.version} · supports schema ${framework.configurationSchemaVersion}`);
  } catch {
    add('FAIL', 'Framework version', 'Restore framework/version.json from the installed framework.');
  }
  const probe = nodeCompatible && installed && framework ? readProbe([configurationProbePath]) : null;
  const config = probe?.unsupportedSchema ? null : probe;
  const suites = config?.suites ?? [];
  if (!nodeCompatible || !installed || !framework) add('SKIP', 'Configuration', 'Requires compatible Node.js, installed dependencies and framework metadata.');
  else if (probe?.unsupportedSchema) add('FAIL', 'Configuration schema', `Use schema ${framework.configurationSchemaVersion}. See docs/version-management.md.`);
  else if (!config) add('FAIL', 'Configuration', 'Check config/project.config.ts and its referenced directories.');
  else {
    brand = safeProjectName(config.name);
    add('PASS', 'Configuration', `Project configuration validated · schema ${config.schema} compatible.`);
  }
  if (!config) add('SKIP', 'Selected environment', 'Requires valid project configuration.');
  else if (config.environment) add('PASS', 'Selected environment', 'Configured environment resolved.');
  else add('FAIL', 'Selected environment', 'Check ENV in the shell or .env against the configured profiles.');
  if (config?.applications) add('PASS', 'Application directories', `${config.applications} validated by the config loader.`);
  else add('SKIP', 'Application directories', config ? 'No application mappings configured.' : 'Requires valid project configuration.');
  if (existsSync(join(root, '.env'))) add('PASS', 'Environment file', '.env is available.');
  else if (existsSync(join(root, '.env.example'))) add('WARN', 'Environment file', 'No .env found. Run npm run setup if local environment values are needed.');
  else add('SKIP', 'Environment file', 'No .env template configured.');
  if (config?.invalidPreflight) add('FAIL', 'Credential preflight', 'Check the configured suite preflight module.');
  else if (!config?.credentials) add('SKIP', 'Credential readiness', config?.environment
    ? 'No consumer suite preflight configured.' : 'Requires a valid configuration and environment.');
  else for (const [index, suite] of suites.entries()) {
    if (config.credentials[index]) add('PASS', `${suite} credentials`, 'Consumer preflight passed.');
    else add('WARN', `${suite} credentials`, 'Consumer preflight did not pass. Review the suite’s local credential requirements.');
  }

  group = 'Browser Availability';
  if (!available || !config) add('SKIP', 'Configured browsers', 'Requires Playwright and valid project configuration.');
  else for (const browser of config.browsers.filter(name => browsers.includes(name))) {
    if (available.browsers[browser] && (browser !== 'chromium' || !config.headless || available.headlessChromium)) {
      add('PASS', browser, 'Required executable available.');
    } else add('FAIL', browser, `Run npx --no-install playwright install ${browser}. On Linux, install system libraries separately if needed.`);
  }

  group = 'Test Discovery';
  if (!suites.length) add('SKIP', 'Suite discovery', 'Requires valid project configuration.');
  for (const suite of suites) {
    if (!available || !config?.environment || config.invalidPreflight) {
      add('SKIP', suite, 'Requires Playwright, valid configuration and a valid environment.');
      continue;
    }
    let directory;
    let resultPath;
    try {
      directory = mkdtempSync(join(tmpdir(), 'framework-doctor-'));
      resultPath = join(directory, 'discovery.json');
      // Match the suite launcher’s native environment and require credential-free listing.
      const discoveryEnv = { ...process.env, QA_TEST_SUITE: suite, QA_TEST_APPLICATION: '',
        PLAYWRIGHT_JSON_OUTPUT_FILE: resultPath };
      delete discoveryEnv.QA_CORTEX_GATE_RUN;
      delete discoveryEnv.QA_CORTEX_GATE_STAGE;
      const result = runChild(process.execPath, [
        join(root, 'node_modules/@playwright/test/cli.js'), 'test', '--list', '--reporter=json', '--pass-with-no-tests',
      ], {
        timeout: discoveryTimeout,
        stdio: 'ignore',
        env: discoveryEnv,
      });
      if (result.error?.code === 'ETIMEDOUT') {
        add('FAIL', suite, 'Discovery timed out. Review config and spec module loading.');
      } else {
        if (result.status !== 0) throw new Error();
        const report = readJson(resultPath);
        if (!Array.isArray(report.suites) || !Array.isArray(report.errors) || report.errors.length) throw new Error();
        const count = countTests(report.suites);
        if (count) add('PASS', suite, `${count} test instance${count === 1 ? '' : 's'} discovered.`);
        else add('WARN', suite, '0 test instances. Check suite tags if you expected tests.');
      }
    } catch {
      add('FAIL', suite, 'Discovery failed. Run the suite with --list separately and review configuration and spec loading.');
    } finally {
      try {
        if (resultPath && existsSync(resultPath)) unlinkSync(resultPath);
        if (directory) rmdirSync(directory);
      } catch {
        add('FAIL', `${suite} discovery cleanup`, 'Check write permissions in your system temporary directory.');
      }
    }
  }

  group = 'Reporting and Storage';
  const allure = existsSync(join(root, 'node_modules/allure-commandline/bin/allure'));
  if (allure) add('PASS', 'Allure CLI', 'Installed.');
  else add('WARN', 'Allure CLI', 'Optional. Run npm ci if you need to generate Allure reports.');
  const java = runChild('java', ['-version']);
  if (java.status === 0) add('PASS', 'Java', 'Available.');
  else add('WARN', 'Java', 'Install Java if you need the Allure CLI.');
  try {
    if (!probeStorage(root)) throw new Error();
    add('PASS', 'Artifacts', 'Artifact directory or its parent is writable.');
  } catch {
    add('FAIL', 'Artifacts', 'Check write permissions and ensure artifacts is a real directory.');
  }
  checkUnfinalisedExecutions(root, add);

  const totals = { PASS: 0, WARN: 0, FAIL: 0, SKIP: 0 };
  for (const row of rows) totals[row.status]++;
  return { brand, rows, totals, exitCode: totals.FAIL ? 1 : 0 };
}

function main() {
  const { brand, rows, totals, exitCode } = diagnose();
  console.log(`Framework Doctor${brand ? ' · ' + brand : ''}`);
  let group;
  for (const row of rows) {
    if (row.group !== group) {
      group = row.group;
      console.log('\n' + group);
    }
    console.log(`[${row.status}] ${row.check} · ${row.detail}`);
  }
  console.log(`\nTotals · ${totals.PASS} passed, ${totals.WARN} warned, ${totals.FAIL} failed, ${totals.SKIP} skipped.`);
  console.log(exitCode ? 'Framework needs attention.' : totals.WARN ? 'Framework ready with warnings.' : 'Framework ready.');
  console.log('Application connectivity and browser execution were not tested.');
  process.exitCode = exitCode;
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
