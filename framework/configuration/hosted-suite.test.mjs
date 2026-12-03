import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { repository, syntheticProject } from '../security/validation-fixture.mjs';

test('independent hosted execution shares preflight and sends approved inputs only to the suite', () => {
  const { root } = syntheticProject({ suitePreflight: 'automation/preflight.cjs' });
  const policy = join(root, 'automation/synthetic-policy.mjs');
  writeFileSync(policy, readFileSync(policy, 'utf8').replace('demoCredentialsApproved: () => false',
    'demoCredentialsApproved: env => env.QA_PUBLIC_TOKEN === "fixture-public-token"'));
  writeFileSync(join(root, 'automation/preflight.cjs'), `
exports.validate = (_, env) => {
  if (env.ENV === 'qa' && env.QA_PUBLIC_TOKEN !== 'fixture-public-token') throw new Error(env.SYNTHETIC_SECRET);
};`);
  writeFileSync(join(root, 'framework/configuration/test-suite.cjs'), `
const { mkdirSync, writeFileSync } = require('node:fs');
mkdirSync('artifacts/reports', { recursive: true });
writeFileSync('artifacts/reports/outcome', process.argv[2]);
console.log(process.env.QA_PUBLIC_TOKEN, process.env.SYNTHETIC_SECRET);
process.exitCode = Number(process.env.PROBE_EXIT ?? 0);
`);
  const output = join(root, 'outputs');
  const env = {
    ...process.env, SELECTED_SUITE: 'regression', ENV: 'qa', GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
    PRIVATE_DIAGNOSTICS: 'false', GITHUB_OUTPUT: output, QA_PUBLIC_TOKEN: '', SYNTHETIC_SECRET: 'private-synthetic-value',
  };
  const run = overrides => spawnSync(process.execPath, ['framework/configuration/hosted-suite.mjs'], {
    cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 30_000,
  });
  mkdirSync(join(root, 'artifacts/reports'), { recursive: true });
  writeFileSync(join(root, 'artifacts/reports/stale'), 'stale');
  const approved = run({ PROBE_EXIT: '7' });
  assert.equal(approved.status, 7, approved.stdout + approved.stderr);
  assert.equal(existsSync(join(root, 'artifacts/reports/stale')), false);
  assert.equal(readFileSync(join(root, 'artifacts/reports/outcome'), 'utf8'), 'regression');
  assert.match(readFileSync(output, 'utf8'), /^demo_report_approved=true\r?\n$/);

  for (const overrides of [{ GITHUB_REPOSITORY: 'fork/example' }, { PRIVATE_DIAGNOSTICS: 'true' }]) {
    const failed = run(overrides);
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /Credential validation or approval failed for regression/);
    assert.doesNotMatch(failed.stdout + failed.stderr, /fixture-public-token|private-synthetic-value/);
  }
  const uat = run({ ENV: 'uat' });
  assert.equal(uat.status, 0, uat.stdout + uat.stderr);
  assert.match(readFileSync(output, 'utf8'), /demo_report_approved=false/);
  assert.doesNotMatch(approved.stdout + approved.stderr + uat.stdout + uat.stderr + readFileSync(output, 'utf8'),
    /fixture-public-token|private-synthetic-value/);
});
