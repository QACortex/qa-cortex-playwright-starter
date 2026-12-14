const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { readRuntimeData } = require('./data-export.mts');
const { syntheticSettings } = require('../security/validation-fixture.mjs');

const cli = require.resolve('@playwright/test/cli');
const playwright = require.resolve('@playwright/test');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'qa-runtime-lifecycle-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'specs'));
  const files = [
    'framework/configuration/project.cjs', 'framework/configuration/defaults.ts', 'framework/configuration/gate-policy.cjs',
    'framework/configuration/independent-run.cjs', 'framework/configuration/run-selection.cjs',
    'framework/configuration/execution-git.cjs', 'framework/configuration/execution-owner.cjs', 'framework/configuration/replace-json.cjs',
    'framework/reporting/runtime-data.setup.ts', 'framework/reporting/runtime-data.reporter.ts',
    'framework/utilities/data-export.mts', 'framework/utilities/version-metadata.cjs', 'framework/version.json',
  ];
  for (const file of files) {
    await mkdir(join(root, require('node:path').dirname(file)), { recursive: true });
    await copyFile(join(__dirname, '../..', file), join(root, file));
  }
  const localSettings = { ...syntheticSettings, publication: undefined };
  await mkdir(join(root, 'config'));
  await writeFile(join(root, 'config/project.config.ts'), 'module.exports = ' + JSON.stringify(localSettings));
  await writeFile(join(root, 'playwright.config.cjs'), `
module.exports = {
  testDir: 'specs',
  globalSetup: './framework/reporting/runtime-data.setup.ts',
  reporter: [['list'], ['./framework/reporting/runtime-data.reporter.ts', { environment: 'synthetic' }]],
  projects: [{ name: 'chromium' }],
  fullyParallel: true,
};
`);
  return root;
}

async function writeSpec(root, body) {
  await writeFile(join(root, 'specs', 'synthetic.spec.cjs'), `
const { test, expect } = require(${JSON.stringify(playwright)});
const { readdir, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { stageRuntimeData } = require('../framework/utilities/data-export.mts');
const stage = info => stageRuntimeData(info, { resourceId: 'synthetic' }, info.title);
${body}
`);
}

function run(root, args = [], env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, 'test', '--project=chromium', '--workers=2', ...args], {
      cwd: root, env: { ...process.env, FORCE_COLOR: '0', QA_CI_RUNTIME_DIAGNOSTICS: '1', ...env }, timeout: 60000,
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, output }));
  });
}

async function readExports(root) {
  const runtime = join(root, 'artifacts/runtime-exports');
  const runs = await readdir(runtime);
  const files = [];
  for (const id of runs) {
    const directory = join(runtime, id);
    for (const name of await readdir(directory)) files.push(await readRuntimeData(join(directory, name)));
  }
  return { runs, files };
}

test('final outcomes exclude failed and nonstandard attempts and retain successful retries and repeats', async t => {
  const root = await fixture(t);
  await writeSpec(root, `
test('success', async ({}, info) => { await stage(info); });
test('hard', async ({}, info) => { await stage(info); expect(false).toBe(true); });
test('soft', async ({}, info) => { await stage(info); expect.soft(false).toBe(true); });
test('skip', async ({}, info) => { await stage(info); test.skip(); });
test('expected failure', async ({}, info) => { test.fail(); await stage(info); expect(false).toBe(true); });
test('unexpected pass', async ({}, info) => { test.fail(); await stage(info); });
test('test timeout', async ({}, info) => { await stage(info); test.setTimeout(100); await new Promise(() => {}); });
test.describe('hook', () => {
  test.afterEach(() => { throw new Error('synthetic hook failure'); });
  test('afterEach', async ({}, info) => { await stage(info); });
});
const teardown = test.extend({ resource: async ({}, use) => {
  await use('fixture');
  throw new Error('synthetic teardown failure');
}});
teardown('fixture teardown', async ({ resource }, info) => { expect(resource).toBeTruthy(); await stage(info); });
test.describe('retry', () => {
  test.describe.configure({ retries: 1 });
  test('retry success', async ({}, info) => { await stage(info); expect(info.retry).toBe(1); });
});
`);
  const result = await run(root, ['--repeat-each=2']);
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /12 failed/);
  assert.match(result.output, /2 flaky/);
  assert.match(result.output, /2 skipped/);
  const { runs, files } = await readExports(root);
  assert.equal(runs.length, 1);
  assert.deepEqual(files.map(({ testId, retry, repeatIndex }) => [testId, retry, repeatIndex]).sort(), [
    ['retry success', 1, 0], ['retry success', 1, 1], ['success', 0, 0], ['success', 0, 1],
  ]);
});

test('fails the command when a staged payload is lost, and fails early without the reporter', async t => {
  const root = await fixture(t);
  await writeSpec(root, `
test('persist', async ({}, info) => {
  await stage(info);
  const staging = join(process.env.QA_CORTEX_RUNTIME_ROOT, process.env.QA_CORTEX_RUNTIME_RUN_ID, '.staging');
  const [receipt] = await readdir(staging);
  await rm(join(staging, receipt, 'payload.json'));
});
`);
  const failure = await run(root);
  assert.equal(failure.code, 1, failure.output);
  assert.match(failure.output, /Runtime data export failed: Could not read staged runtime data: ENOENT/);
  assert.deepEqual((await readExports(root)).files, []);
  const diagnostic = JSON.parse(await readFile(join(root, 'artifacts/reports', 'runtime-diagnostics.json'), 'utf8'));
  assert.equal(diagnostic.status, 'failed');
  assert.deepEqual(Object.values(diagnostic.attempts), ['failed']);
  assert.doesNotMatch(JSON.stringify(diagnostic), /ENOENT|payload|synthetic/);
  const override = await run(root, ['--reporter=list']);
  assert.equal(override.code, 1, override.output);
  assert.match(override.output, /requires the configured runtime reporter/);
  assert.equal((await readExports(root)).runs.length, 1);

  const { allocateRun, finishRun } = require(join(root, 'framework/configuration/independent-run.cjs'));
  const { runId } = allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } });
  const managed = await run(root, [], { QA_CORTEX_RUN_ID: runId });
  assert.equal(managed.code, 1, managed.output);
  const summary = await finishRun(runId, { code: managed.code });
  assert.equal(summary.status, 'completed');
  assert.equal(summary.outcome, 'failed');
  assert.equal(summary.postTestFailure, 'runtime-export');
});

test('simultaneous CLI invocations produce independent runs without any shop files', async t => {
  const root = await fixture(t);
  await writeSpec(root, `test('same case', async ({}, info) => { await stage(info); });`);
  const results = await Promise.all([
    run(root, ['--output=first-results']), run(root, ['--output=second-results']),
  ]);
  for (const result of results) assert.equal(result.code, 0, result.output);
  const { runs, files } = await readExports(root);
  assert.equal(runs.length, 2);
  assert.equal(files.length, 2);
  assert.deepEqual(new Set(files.map(file => file.runId)), new Set(runs));
  for (const file of files) assert.deepEqual(file.data, { resourceId: 'synthetic' });
});
