import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const repository = 'example/synthetic-project';

export function writeAllureFixture(directory, title) {
  for (const path of ['assets', 'data/test-cases', 'widgets']) mkdirSync(join(directory, path), { recursive: true });
  writeFileSync(join(directory, 'index.html'), '<title>' + title + '</title><script src="assets/report.js"></script>');
  writeFileSync(join(directory, 'assets/report.js'), '/* report */');
  writeFileSync(join(directory, 'data/test-cases/1.json'), JSON.stringify({ status: 'passed' }));
  writeFileSync(join(directory, 'widgets/summary.json'), JSON.stringify({
    statistic: { passed: 1, failed: 0, broken: 0, skipped: 0, unknown: 0, total: 1 },
  }));
}

// Keep executable discovery and OS settings while clearing the parent CI context.
export function validationEnvironment(overrides = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(?:GITHUB_|QA_CORTEX_HOSTED_|HOSTED_RUN_ID$|CI$|REPORT_MODE$)/i.test(key)));
  return { ...env, ...overrides };
}

const singleBrowser = { browsers: ['chromium'], workers: 1 };
const browsers = ['chromium', 'firefox', 'webkit'];
const allBrowsers = { browsers, workers: 2 };

// Keep starter compatibility scenarios reproducible in a consumer checkout.
// Override related settings together when a test needs a different topology.
export const syntheticSettings = {
  configurationSchemaVersion: 1,
  name: 'Synthetic Project', brand: 'Synthetic', brandMark: 'SP',
  description: 'Synthetic execution results', titleLines: ['Synthetic', 'Project'],
  homeUrl: 'https://example.invalid/', repository, previewPath: '/synthetic-project/', links: [],
  defaultEnvironment: 'qa',
  environments: {
    qa: { baseURL: 'https://qa.example.invalid/' },
    uat: { baseURL: 'https://uat.example.invalid/' },
  },
  applications: undefined,
  suitePreflight: undefined,
  authentication: { enabled: false, reuse: 'worker', maxAgeMinutes: 60 },
  reporting: undefined,
  publication: { policy: 'automation/synthetic-policy.mjs', repository, environment: 'qa' },
  execution: {
    fullyParallel: true, ...allBrowsers, defaultSuite: 'all',
    suites: {
      smoke: { ...singleBrowser, tag: '@smoke' },
      sanity: { ...singleBrowser, tag: '@sanity' },
      regression: { ...allBrowsers, tag: '@regression' },
      all: { ...allBrowsers, matchAll: true },
    },
    timeout: 30_000, assertionTimeout: 5_000, localRetries: 0, ciRetries: 2,
  },
  browser: { headless: true, testIdAttribute: 'data-test', actionTimeout: 10_000, navigationTimeout: 30_000 },
  evidence: { screenshot: 'only-on-failure', video: 'retain-on-failure', trace: 'retain-on-failure' },
  qualityGates: {
    gates: { quick: ['smoke', 'sanity'], release: ['smoke', 'sanity', 'regression'] },
    failOnFlaky: true, failOnSkipped: true,
  },
};

export function syntheticProject(overrides = {}, { linkDependencies = true } = {}) {
  const checkout = fileURLToPath(new URL('../../', import.meta.url));
  const root = mkdtempSync(join(tmpdir(), 'framework-validation-'));
  after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(resolve(checkout, 'framework'), join(root, 'framework'), {
    recursive: true,
    filter: path => !path.endsWith('.test.mjs') && !path.endsWith('.test.cjs'),
  });
  mkdirSync(join(root, 'config'));
  mkdirSync(join(root, 'automation'));
  // Resolve the installed reporter dependencies without copying application files.
  if (linkDependencies) symlinkSync(resolve(checkout, 'node_modules'), join(root, 'node_modules'), 'junction');
  writeFileSync(join(root, 'config/project.config.ts'), 'module.exports = ' + JSON.stringify({
    ...syntheticSettings,
    ...overrides,
  }));
  writeFileSync(join(root, 'automation/synthetic-policy.mjs'), `const policy = {
    publicSuiteInputs: () => ({ QA_PUBLIC_TOKEN: 'fixture-public-token' }),
    demoCredentialsApproved: () => false,
    isPublicFillApproved: () => false,
    publicRuntimeRecord: record => record.data.resourceId === 'record-100' ? record : null,
    isPublicRuntimeExport: () => false,
    isApprovedPhone: () => false,
    hasDemoCredential: () => false,
    approvedHosts: new Set(),
    approvedEmails: new Set(),
    diagnostics: new Map([
      ['Record lifecycle', { file: 'records/lifecycle.spec.ts', id: 'CASE-1' }],
      ['Create record', { file: 'records/create.spec.ts', id: 'CASE-2' }],
      ['Update record', { file: 'records/update.spec.ts', id: 'CASE-3' }],
      ['Read record', { file: 'records/read.spec.ts', id: 'CASE-4' }],
      ['Delete record', { file: 'records/delete.spec.ts', id: 'CASE-5' }],
    ]),
  };
  export default policy;`);
  return {
    root,
    load: path => import(pathToFileURL(join(root, 'framework', path)).href),
  };
}

export function saveLegacyGate(root, input) {
  const folder = join(root, 'artifacts/quality-gates', input.runId);
  mkdirSync(folder, { recursive: true });
  const stages = input.stages?.length ? input.stages : [{ suite: 'smoke', status: 'passed', executed: 1, exitCode: 0 }];
  const gate = { schemaVersion: 1, startedAt: '2026-01-01T00:00:00.000Z', endedAt: '2026-01-01T00:00:01.000Z',
    strategy: 'quick', environment: 'qa', status: 'passed', sequence: stages.map(stage => stage.suite), ...input, stages };
  writeFileSync(join(folder, 'summary.json'), JSON.stringify(gate));
  return gate;
}

// Preloaded with --import into a dashboard or gate command for deterministic filesystem fault injection. It fails
// selected directory renames with the requested error code and appends each classified rename attempt to FAULT_LOG.
// "times" of -1 fails every attempt. A rule with "corrupt" lets the rename succeed and then empties the new index.html.
// Writes to a dashboard root are faulted too: an "index" rule fails writing its index.html with the requested code, or
// with "kill" ends the builder abruptly just before it. A "hold" rule starts a separate process that opens the dashboard
// root's data/execution-summary.json as soon as it is written and keeps it open for "ms", as a virus scanner or indexer
// may; the holder's PID is written to FAULT_LOG + ".holder". Child processes that inherit it record nothing unless they
// write or rename dashboards.
export const renameFaultInjector = `
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname } from 'node:path';
const plan = JSON.parse(process.env.FAULTS ?? '[]');
const rename = fs.renameSync;
const write = fs.writeFileSync;
const dashboardRoot = path => ['local', 'next'].includes(basename(path));
fs.writeFileSync = (path, ...rest) => {
  const file = typeof path === 'string' ? path : null;
  const index = file && basename(file) === 'index.html' && dashboardRoot(dirname(file)) &&
    plan.find(item => item.kind === 'index' && item.times !== 0);
  if (index) {
    fs.appendFileSync(process.env.FAULT_LOG, 'index:' + (index.kill ? 'kill' : index.code) + '\\n');
    if (index.kill) process.kill(process.pid, 'SIGKILL');
    if (index.times > 0) index.times--;
    throw Object.assign(new Error(index.code + ': injected write failure'), { code: index.code });
  }
  const result = write(path, ...rest);
  const hold = file && basename(file) === 'execution-summary.json' && basename(dirname(file)) === 'data' &&
    dashboardRoot(dirname(dirname(file))) && plan.find(item => item.kind === 'hold' && item.times !== 0);
  if (hold) {
    hold.times = 0;
    const ready = process.env.FAULT_LOG + '.holder';
    const env = { ...process.env };
    delete env.NODE_OPTIONS;
    spawn(process.execPath, ['-e', "const fs = require('fs'); const [file, ready, ms] = process.argv.slice(1); " +
      "const fd = fs.openSync(file, 'r'); fs.writeFileSync(ready, String(process.pid)); setTimeout(() => fs.closeSync(fd), Number(ms));",
      file, ready, String(hold.ms)], { detached: true, stdio: 'ignore', env }).unref();
    const wait = new Int32Array(new SharedArrayBuffer(4));
    for (let waited = 0; !fs.existsSync(ready) && waited < 10000; waited += 10) Atomics.wait(wait, 0, 0, 10);
    fs.appendFileSync(process.env.FAULT_LOG, 'hold' + '\\n');
  }
  return result;
};
syncBuiltinESMExports();
function classify(from, to) {
  if (basename(from) === 'next') return 'next-output';
  if (basename(to) === 'prior') return 'output-prior';
  if (basename(from) === 'prior') return 'prior-output';
  if (basename(to) === 'rejected') return 'output-rejected';
  if (basename(from) === 'public' && basename(dirname(from)) === 'dashboard') return 'stage';
  return null;
}
fs.renameSync = (from, to) => {
  const kind = classify(String(from), String(to));
  const rule = kind && plan.find(item => item.kind === kind && item.times !== 0);
  if (kind) fs.appendFileSync(process.env.FAULT_LOG, kind + (rule ? ':' + (rule.code ?? 'corrupt') : '') + '\\n');
  if (rule?.corrupt) {
    rule.times = 0;
    rename(from, to);
    write(to + '/index.html', '');
    return;
  }
  if (rule) {
    if (rule.times > 0) rule.times--;
    throw Object.assign(new Error(rule.code + ': injected rename failure'), { code: rule.code });
  }
  return rename(from, to);
};
`;
