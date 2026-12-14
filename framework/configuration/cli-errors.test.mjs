import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import cliErrors from './cli-errors.cjs';
import { syntheticProject, validationEnvironment } from '../security/validation-fixture.mjs';

const runId = n => 'run-20260101T10' + String(n).padStart(2, '0') + '00000Z-' + String(n).repeat(32);
const fixture = syntheticProject();
const running = runId(1);
mkdirSync(join(fixture.root, 'artifacts/runs', running), { recursive: true });
writeFileSync(join(fixture.root, 'artifacts/runs', running, 'summary.json'), JSON.stringify({
  schemaVersion: 1, runId: running, suite: 'smoke', environment: 'uat', application: null, browsers: ['chromium'],
  frameworkVersion: '1.0.0', configurationSchemaVersion: 1,
  startedAt: '2026-01-01T10:00:00.000Z', completedAt: null, status: 'running', outcome: null, executionType: 'independent',
}));
const env = validationEnvironment({ ENV: 'uat' });

function cli(script, ...args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: fixture.root, env, encoding: 'utf8', timeout: 60_000 });
  assert.ifError(result.error);
  return result;
}

// Expected refusals: exit 1, the framework message only, no stack trace and nothing started.
function assertRefusal(result, message) {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.doesNotMatch(result.stderr, /^\s+at |node:internal|Error:/m, result.stderr);
  if (message instanceof RegExp) assert.match(result.stderr.trim(), message);
  else assert.equal(result.stderr.trim(), message);
  assert.doesNotMatch(result.stdout, /Independent run:|Running \d+ test/);
}

test('suite and failed-test refusals print one concise message', () => {
  const unknown = runId(9);
  const before = readdirSync(join(fixture.root, 'artifacts/runs'));
  assertRefusal(cli('framework/configuration/test-suite.cjs', 'nosuch'), /^Choose a configured suite with npm run test:suite -- <suite>\./);
  assertRefusal(cli('framework/configuration/test-suite.cjs', '--failed', '--run=run-1'), 'Invalid independent run ID.');
  assertRefusal(cli('framework/configuration/test-suite.cjs', '--failed', '--run=' + unknown), 'Selected run was not found. Check the run ID.');
  assertRefusal(cli('framework/configuration/test-suite.cjs', 'smoke', '--reporter=list'),
    'Isolated suite runs use framework artifact paths, reporters and non-interactive execution.');
  assert.deepEqual(readdirSync(join(fixture.root, 'artifacts/runs')), before);
});

test('gate selection refusals print one concise message and allocate no gate', () => {
  assertRefusal(cli('framework/configuration/quality-gate.mjs', 'nosuch'), /^Choose a configured gate with npm run gate -- <gate>\./);
  assertRefusal(cli('framework/configuration/quality-gate.mjs', 'quick', '--workers=2'), 'Use npm run gate -- <gate> without execution overrides.');
  assert.deepEqual(readdirSync(join(fixture.root, 'artifacts')), ['runs']);
});

test('report command refusals print one concise message', () => {
  assertRefusal(cli('framework/reporting/local-reports.cjs', 'unknown'), 'Unknown report command.');
  assertRefusal(cli('framework/reporting/local-reports.cjs', 'html', '--run=run-1'), 'Invalid independent run ID.');
  assertRefusal(cli('framework/reporting/local-reports.cjs', 'html', '--run=' + running),
    new RegExp(`^Run ${running} did not finalize and its owner cannot be verified, `));
});

test('programming errors keep their stack and unexpected causes stay visible', t => {
  const errors = [];
  t.mock.method(console, 'error', value => errors.push(value));
  const exitCode = process.exitCode;
  t.after(() => { process.exitCode = exitCode; });
  const bug = new TypeError('Cannot read properties of undefined');
  const wrapped = new Error('Report could not be prepared.', { cause: bug });
  cliErrors.reportCliError(bug);
  cliErrors.reportCliError(wrapped);
  cliErrors.reportCliError(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }));
  cliErrors.reportCliError(new SyntaxError('Unexpected token'), { syntaxMessage: 'Invalid report metadata JSON.' });
  cliErrors.reportCliError(new SyntaxError('Unexpected token in configuration'));
  assert.equal(errors[0], bug);
  assert.deepEqual(errors.slice(1, 3), ['Report could not be prepared.', bug]);
  assert.deepEqual(errors.slice(3, 5), ['EBUSY: resource busy', 'Invalid report metadata JSON.']);
  assert.ok(errors[5] instanceof SyntaxError);
  assert.equal(process.exitCode, 1);
});

test('a programming error during suite validation still prints its stack', () => {
  writeFileSync(join(fixture.root, 'broken.cjs'), `
    const accept = require('./framework/configuration/cli-errors.cjs').reportStartupRefusals();
    null.selection;
    accept();`);
  const result = cli('broken.cjs');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /TypeError: Cannot read properties of null/);
  assert.match(result.stderr, /^\s+at /m);
});
