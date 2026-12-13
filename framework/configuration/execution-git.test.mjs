import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import gitMetadata from './execution-git.cjs';
import { saveLegacyGate, repository, syntheticSettings, validationEnvironment } from '../security/validation-fixture.mjs';

const { captureExecutionGit } = gitMetadata;
const sha = '123abc0' + 'a'.repeat(33);
const env = validationEnvironment({ ENV: 'qa', GITHUB_SHA: sha });
const hosted = {
  GITHUB_ACTIONS: 'true', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', GITHUB_REPOSITORY: repository,
  GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_SHA: sha,
};

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'execution-git-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function git(root, ...args) {
  const result = spawnSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgsign=false', ...args], { cwd: root, env, encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout.trim();
}

function commit(root, message) {
  git(root, 'commit', '--allow-empty', '-qm', message);
  return git(root, 'rev-parse', 'HEAD');
}

const gitAvailable = spawnSync('git', ['--version'], { env }).status === 0;

test('local Git capture handles clean, dirty, unborn, and ZIP checkouts', { skip: !gitAvailable }, t => {
  const root = temporary(t);
  const describe = { describeWorkspace: true };
  assert.deepEqual(captureExecutionGit(root, env, describe), { workspace: 'non-git' });
  writeFileSync(join(root, '.git'), 'invalid metadata');
  assert.equal(captureExecutionGit(root, env, describe), null);
  rmSync(join(root, '.git'));
  git(root, 'init', '-q');
  assert.equal(captureExecutionGit(root, env, describe), null);
  assert.equal(captureExecutionGit(root, env), null);
  const first = commit(root, 'First');
  assert.deepEqual(captureExecutionGit(root, env), { commit: first, dirty: false });
  assert.deepEqual(captureExecutionGit(root, { ...env, ...hosted, GITHUB_SHA: first }), { commit: first, dirty: false });
  writeFileSync(join(root, 'local-change.txt'), 'private contents');
  assert.deepEqual(captureExecutionGit(root, env), { commit: first, dirty: true });
  const nestedZip = join(root, 'nested-zip');
  mkdirSync(nestedZip);
  assert.equal(captureExecutionGit(nestedZip, { ...env, GIT_DIR: join(root, '.git'), GIT_WORK_TREE: root }), null);
});

test('missing Git and misleading local SHA stay unavailable, while validated hosted identity persists', t => {
  const root = temporary(t);
  // Remove every case variant of PATH for Windows.
  const pathless = Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== 'PATH'));
  pathless.PATH = root;
  if (gitAvailable) {
    git(root, 'init', '-q');
    commit(root, 'First');
  }
  assert.equal(captureExecutionGit(root, pathless, { describeWorkspace: true }), null);
  assert.equal(captureExecutionGit(root, { ...pathless, ...hosted, GITHUB_RUN_ATTEMPT: '' }), null);
  assert.deepEqual(captureExecutionGit(root, { ...pathless, ...hosted }), { commit: sha, dirty: null });
});

function fixture(t) {
  const root = temporary(t);
  cpSync(new URL('../', import.meta.url), join(root, 'framework'), { recursive: true });
  mkdirSync(join(root, 'config'));
  writeFileSync(join(root, 'config/project.config.ts'), 'module.exports = ' +
    JSON.stringify({ ...syntheticSettings, publication: undefined }));
  writeFileSync(join(root, '.gitignore'), 'artifacts/\n');
  const run = (args, overrides = {}) => {
    const result = spawnSync(process.execPath, args, { cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
    return result.stdout;
  };
  return { root, run };
}

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const dashboard = (...parts) => read(join(...parts, 'data', 'execution-summary.json'));

test('independent dashboards rebuild from the original execution and support earlier summaries', t => {
  const { root, run } = fixture(t);
  if (gitAvailable) git(root, 'init', '-q');
  const first = gitAvailable ? commit(root, 'First') : null;
  const execute = overrides => run(['-e', `
const { mkdirSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
const project = require('./framework/configuration/project.cjs');
const { hostedIdentity } = require('./framework/configuration/run-selection.cjs');
const { allocateRun, recordRunOutcome, finishRun } = require('./framework/configuration/independent-run.cjs');
const hosted = process.env.GITHUB_ACTIONS === 'true' ? hostedIdentity(process.env) : undefined;
const { runId } = allocateRun({ suite: 'smoke', browsers: ['chromium'], hosted });
const report = project.runPath(runId, project.defaults.reporting.paths.json);
mkdirSync(dirname(report), { recursive: true });
writeFileSync(report, JSON.stringify({ config: { metadata: { environment: 'qa', independentRunId: runId } } }));
recordRunOutcome(runId, 'passed', ['chromium']);
finishRun(runId, { code: 0 }).then(() => console.log(runId));
`], overrides).trim();
  if (first) writeFileSync(join(root, 'local-change.txt'), 'private contents');
  const id = execute();
  const runRoot = join(root, 'artifacts', 'runs', id);
  const savedPath = join(runRoot, 'summary.json');
  const saved = read(savedPath);
  assert.deepEqual(saved.git, first ? { commit: first, dirty: true } : null);
  const build = selected => run(['framework/dashboard/build-dashboard.mjs', '--run=' + selected]);
  build(id);
  if (first) assert.notEqual(commit(root, 'Second'), first);
  build(id);
  const rebuilt = dashboard(runRoot, 'dashboard', 'local');
  assert.equal(rebuilt.commit, first?.slice(0, 7) ?? null);
  assert.equal(rebuilt.workingTreeDirty, first ? true : null);
  assert.doesNotMatch(JSON.stringify(rebuilt), /local-change|private contents/);
  delete saved.git;
  writeFileSync(savedPath, JSON.stringify(saved));
  build(id);
  assert.equal(dashboard(runRoot, 'dashboard', 'local').commit, null);

  const hostedId = execute(hosted);
  const hostedRoot = join(root, 'artifacts', 'runs', hostedId);
  const hostedPath = join(hostedRoot, 'summary.json');
  const hostedRun = read(hostedPath);
  assert.deepEqual(hostedRun.git, { commit: sha, dirty: null });
  build(hostedId);
  assert.equal(dashboard(hostedRoot, 'dashboard', 'local').commit, sha.slice(0, 7));
  delete hostedRun.git;
  writeFileSync(hostedPath, JSON.stringify(hostedRun));
  build(hostedId);
  assert.equal(dashboard(hostedRoot, 'dashboard', 'local').commit, sha.slice(0, 7));
});

test('gate overview and stages use one captured commit for local and hosted executions', t => {
  const { root, run } = fixture(t);
  const launcher = join(root, 'framework', 'configuration', 'test-suite.cjs');
  writeFileSync(launcher, `
const { mkdirSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');
const project = require('./project.cjs');
const listing = process.argv.includes('--list');
if (!listing) writeFileSync('changed-during-gate.txt', 'synthetic');
const test = { projectName: 'chromium', status: 'expected', expectedStatus: 'passed',
  results: listing ? [] : [{ status: 'passed', retry: 0, duration: 10 }] };
const report = { errors: [], config: { metadata: { environment: process.env.ENV } },
  suites: [{ specs: [{ id: 'fixture', file: 'one.spec.ts', title: 'Case',
  line: 1, column: 1, tests: [test] }] }], stats: { expected: 1, unexpected: 0, flaky: 0, skipped: 0,
  startTime: new Date().toISOString(), duration: 10 } };
if (listing) console.log(JSON.stringify(report));
else {
  const file = project.executionArtifactPath(project.defaults.reporting.paths.json);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(report));
}
`);
  let cleanCommit = null;
  if (gitAvailable) {
    git(root, 'init', '-q');
    git(root, 'add', '.');
    cleanCommit = commit(root, 'Track fixture');
  }
  const gates = join(root, 'artifacts', 'quality-gates');
  const local = run(['framework/configuration/quality-gate.mjs', 'quick']);
  const localId = local.match(/Gate passed: artifacts\/quality-gates\/(gate-[a-f0-9]{32})/)?.[1];
  assert.ok(localId, local);
  const localRoot = join(gates, localId);
  assert.deepEqual(read(join(localRoot, 'terminal.json')).git, cleanCommit ? { commit: cleanCommit, dirty: false } : null);
  for (const directory of ['', 'smoke', 'sanity']) {
    const data = dashboard(localRoot, 'dashboard', 'local', directory);
    assert.equal(data.commit, cleanCommit?.slice(0, 7) ?? null);
    assert.equal(data.workingTreeDirty, cleanCommit ? false : null);
  }
  run(['framework/configuration/quality-gate.mjs', 'quick'], hosted);
  const hostedRoot = join(gates, readdirSync(gates).find(id => id !== localId));
  assert.deepEqual(read(join(hostedRoot, 'terminal.json')).git, { commit: sha, dirty: null });
  for (const directory of ['', 'smoke', 'sanity']) {
    assert.equal(dashboard(hostedRoot, 'dashboard', 'local', directory).commit, sha.slice(0, 7));
  }

  const legacyId = 'gate-' + 'b'.repeat(32);
  saveLegacyGate(root, { runId: legacyId });
  run(['--input-type=module', '-e', `
import { buildGateDashboard } from './framework/dashboard/build-dashboard.mjs';
await buildGateDashboard({ runId: '${legacyId}', strategy: 'quick', environment: 'qa', stages: [] }, 'local', new Map());
`]);
  assert.equal(dashboard(gates, legacyId, 'dashboard', 'local').commit, null);
});
