import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { syntheticProject } from '../security/validation-fixture.mjs';

const fixture = syntheticProject({ suitePreflight: 'automation/preflight.cjs' });
writeFileSync(join(fixture.root, 'automation/preflight.cjs'), `
exports.validate = (suite, env) => {
  if (suite === 'regression' && !env.UAT_ACCOUNT_TOKEN) throw new Error('Missing token');
};`);
const checkout = new URL('../../', import.meta.url);
const scripts = JSON.parse(readFileSync(new URL('package.json', checkout), 'utf8')).scripts;
for (const file of ['package.json', 'playwright.config.ts']) {
  copyFileSync(new URL(file, checkout), join(fixture.root, file));
}
const specs = join(fixture.root, 'automation', 'tests');
mkdirSync(specs);
writeFileSync(join(specs, 'first.spec.ts'), `
import { test } from '@playwright/test';
test('TC-01 synthetic first case', { tag: ['@smoke', '@regression'] }, () => {});
`);
writeFileSync(join(specs, 'second.spec.ts'), `
import { test } from '@playwright/test';
test('TC-02 synthetic second case', { tag: ['@sanity', '@regression'] }, () => {});
`);
writeFileSync(join(fixture.root, 'probe.cjs'), `module.exports = class {
  onBegin(config, suite) {
    const projects = suite.suites.map(({ title }) => title);
    const { repeatEach, timeout, retries, use } = config.projects.find(project => projects.includes(project.name));
    console.log(JSON.stringify({ projects, workers: config.workers, repeatEach, timeout, retries,
      headless: use.headless, maxFailures: config.maxFailures }));
  }
};`);

const env = { ...process.env, CI: '', ENV: 'uat', UAT_ACCOUNT_TOKEN: '' };
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: fixture.root, env, encoding: 'utf8', timeout: 45_000, ...options });
  if (result.error) throw result.error;
  return { status: result.status, output: result.stdout + result.stderr, stdout: result.stdout };
}

function suite(name, ...args) {
  return run(process.execPath, ['framework/configuration/test-suite.cjs', name, ...args]);
}

function npm(args, options = {}) {
  if (process.env.npm_execpath) return run(process.execPath, [process.env.npm_execpath, ...args], options);
  return run('npm', args, { shell: process.platform === 'win32', ...options });
}

function inspect(name, ...args) {
  const result = suite(name, '--list', '--reporter=./probe.cjs', ...args);
  assert.equal(result.status, 0, result.output);
  return JSON.parse(result.stdout.trim());
}

test('npm test and test:all discover the same suite', () => {
  assert.equal(scripts.test, scripts['test:all']);
  const flags = ['--', '--list', '--reporter=list'];
  const short = npm(['test', ...flags]);
  const named = npm(['run', 'test:all', ...flags]);
  for (const result of [short, named]) assert.equal(result.status, 0, result.output);
  assert.equal(short.stdout.split('Listing tests:')[1], named.stdout.split('Listing tests:')[1]);
  assert.match(short.stdout, /Total: 6 tests/);
});

test('suite defaults and native CLI overrides resolve through Playwright', () => {
  for (const [name, projects, workers] of [
    ['smoke', ['chromium'], 1], ['sanity', ['chromium'], 1],
    ['regression', ['chromium', 'firefox', 'webkit'], 2], ['all', ['chromium', 'firefox', 'webkit'], 2],
  ]) {
    const actual = inspect(name);
    assert.deepEqual(actual.projects, projects, name);
    assert.equal(actual.workers, workers, name);
  }
  assert.deepEqual(inspect('smoke', '--project=webkit').projects, ['webkit']);
  assert.deepEqual(inspect('regression', '--project', 'chromium', 'firefox', '--project=webkit',
    '--headed', '-j4', '--retries=1', '--timeout=42000', '--repeat-each=2', '--max-failures=1'), {
    projects: ['chromium', 'firefox', 'webkit'], workers: 4, headless: false, retries: 1,
    timeout: 42_000, repeatEach: 2, maxFailures: 1,
  });
});

test('native filters intersect suite membership and preserve test exit codes', () => {
  const defaults = ['--list', '--reporter=list'];
  const bounded = suite('smoke', 'second.spec.ts', ...defaults, '--grep', 'TC-02', '--pass-with-no-tests');
  assert.equal(bounded.status, 0, bounded.output);
  assert.match(bounded.output, /Total: 0 tests/);
  const excluded = suite('sanity', ...defaults, '-G', 'TC-02', '--pass-with-no-tests');
  assert.equal(excluded.status, 0, excluded.output);
  assert.match(excluded.output, /Total: 0 tests/);
  const empty = suite('smoke', '--grep=TC-02', '--reporter=list');
  assert.equal(empty.status, 1, empty.output);
  assert.match(empty.output, /No tests found/);
  const selected = suite('regression', 'first.spec.ts', '--project=firefox', '--grep=TC-01', '--reporter=list');
  // Discovery-only filters do not change the credential requirements of a named suite.
  assert.equal(selected.status, 1, selected.output);
  assert.match(selected.output, /Credential validation failed for regression/);
  const passing = suite('smoke', '--project=firefox', '--grep=TC-01', '--reporter=list');
  assert.equal(passing.status, 0, passing.output);
  assert.match(passing.output, /1 passed/);
});

test('invalid options are actionable and cannot replace the suite configuration', () => {
  for (const [args, expected] of [
    [['--project=safari'], /Available projects: .*chromium.*firefox.*webkit/],
    [['--not-a-playwright-flag'], /unknown option/],
    [['--workers=1typo'], /positive integer or percentage/],
    [['--retries=-1'], /non-negative integer/],
    [['--timeout'], /argument missing/],
    [['--workers=1', '-j2'], /Specify --workers only once/],
    [['--config=alternate.ts'], /Suite commands use playwright.config.ts/],
    [['--browser=firefox'], /Use --project/],
    [['--ui'], /Use --list for discovery or --ui/],
  ]) {
    const result = suite('smoke', '--list', ...args);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, expected);
  }
  const disguised = suite('all', '--output', '--list');
  assert.equal(disguised.status, 1, disguised.output);
  assert.match(disguised.output, /Pass a value to --output before --list/);
});

test('the Allure shortcut opens only after successful generation', () => {
  const cwd = join(fixture.root, 'allure-probe');
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: {
    'report:allure': scripts['report:allure'],
    'report:allure:generate': 'node probe.cjs generate',
    'report:allure:open': 'node probe.cjs open',
  } }));
  writeFileSync(join(cwd, 'probe.cjs'), `const step = process.argv[2];
console.log('PROBE ' + step);
if (step === 'generate') process.exitCode = Number(process.env.PROBE_GENERATION_STATUS);
`);
  const success = npm(['run', 'report:allure'], { cwd, env: { ...env, PROBE_GENERATION_STATUS: '0' } });
  assert.equal(success.status, 0, success.output);
  assert.match(success.output, /PROBE generate[\s\S]*PROBE open/);
  const failed = npm(['run', 'report:allure'], { cwd, env: { ...env, PROBE_GENERATION_STATUS: '17' } });
  assert.equal(failed.status, 17, failed.output);
  assert.match(failed.output, /PROBE generate/);
  assert.doesNotMatch(failed.output, /PROBE open/);
});
