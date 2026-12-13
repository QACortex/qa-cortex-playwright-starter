import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { repository, syntheticProject, validationEnvironment } from '../security/validation-fixture.mjs';

const secret = 'private-synthetic-value';

function fixture() {
  const { root } = syntheticProject({ suitePreflight: 'automation/preflight.cjs' });
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(root, 'playwright.config.ts'));
  const policy = join(root, 'automation/synthetic-policy.mjs');
  writeFileSync(policy, readFileSync(policy, 'utf8')
    .replace('demoCredentialsApproved: () => false',
      'demoCredentialsApproved: env => env.QA_PUBLIC_TOKEN === "fixture-public-token"')
    .replace('approvedHosts: new Set()', 'approvedHosts: new Set(["github.com", "qa.example.invalid"])'));
  writeFileSync(join(root, 'automation/preflight.cjs'), `
exports.validate = (_, env) => {
  if (env.ENV === 'qa' && env.QA_PUBLIC_TOKEN !== 'fixture-public-token') throw new Error(env.SYNTHETIC_SECRET);
};`);
  mkdirSync(join(root, 'automation/tests/records'), { recursive: true });
  writeFileSync(join(root, 'automation/tests/records/lifecycle.spec.ts'), `
import { expect, test } from '@playwright/test';
import { stageRuntimeData } from '../../../framework/utilities/data-export.mjs';
test('Record lifecycle', { tag: '@smoke' }, async ({}, info) => {
  await stageRuntimeData(info, { resourceId: 'record-100' });
  expect(process.env.FORCE_FAILURE === '1').toBe(false);
});`);
  const output = join(root, 'outputs');
  const jobSummary = join(root, 'job-summary');
  const env = validationEnvironment({
    SELECTED_SUITE: 'smoke', SELECTED_APPLICATION: 'all', ENV: 'qa', GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_RUN_ID: '12345', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: 'a'.repeat(40), GITHUB_SERVER_URL: 'https://github.com',
    PRIVATE_DIAGNOSTICS: 'false', GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: jobSummary, QA_PUBLIC_TOKEN: '',
    SYNTHETIC_SECRET: secret, FORCE_FAILURE: '0', HOSTED_RUN_ID: '',
  });
  const invoke = (command, args = [], overrides = {}) => {
    const result = spawnSync(process.execPath, ['framework/' + command, ...args], {
      cwd: root, env: { ...env, ...overrides }, encoding: 'utf8', timeout: 30_000,
    });
    if (result.error) throw result.error;
    const log = result.stdout + result.stderr;
    assert.doesNotMatch(log, /fixture-public-token|private-synthetic-value/);
    return { status: result.status, log };
  };
  const launch = (overrides = {}, exit = 0) => {
    writeFileSync(output, '');
    const result = invoke('configuration/hosted-suite.mjs', [], overrides);
    assert.equal(result.status, exit, result.log);
    const outputs = readFileSync(output, 'utf8');
    assert.doesNotMatch(outputs, /fixture-public-token|private-synthetic-value/);
    const id = outputs.match(/^managed_run_id=(run-[a-zA-Z0-9-]+)$/m)?.[1];
    assert.ok(id, outputs);
    return { id, outputs, directory: join(root, 'artifacts/runs', id) };
  };
  return { root, output, jobSummary, invoke, launch };
}

test('hosted execution binds one run and attempt to reporting, Allure inputs and diagnostic summary', () => {
  const { root, output, jobSummary, invoke, launch } = fixture();
  mkdirSync(join(root, 'artifacts/reports'), { recursive: true });
  writeFileSync(join(root, 'artifacts/reports/stale'), secret);
  const first = launch();
  const second = launch({ GITHUB_RUN_ATTEMPT: '2', FORCE_FAILURE: '1' }, 1);
  assert.notEqual(first.id, second.id);
  assert.ok(existsSync(join(root, 'artifacts/reports/stale')));
  assert.match(first.outputs, /demo_report_approved=true/);
  const summary = JSON.parse(readFileSync(join(second.directory, 'summary.json')));
  assert.equal(summary.status, 'completed');
  assert.equal(summary.outcome, 'failed');
  assert.equal(summary.hosted.workflowRun, '12345');
  assert.equal(summary.hosted.attempt, '2');
  assert.match(summary.hosted.digests.json, /^[a-f0-9]{64}$/);
  assert.ok(readdirSync(join(first.directory, 'allure-results')).some(path => path.endsWith('-result.json')));
  assert.ok(readdirSync(join(second.directory, 'allure-results')).some(path => path.endsWith('-result.json')));

  writeFileSync(output, '');
  const vars = { HOSTED_RUN_ID: first.id };
  assert.equal(invoke('reporting/hosted-report.mjs', ['inspect'], vars).status, 0);
  assert.equal(readFileSync(output, 'utf8'), `run_root=artifacts/runs/${first.id}\nallure_available=true\njson_available=true\n`);
  assert.equal(invoke('reporting/hosted-report.mjs', ['summary'], vars).status, 0);
  const job = readFileSync(jobSummary, 'utf8');
  assert.match(job, /\| Passed \| 1 \|/);
  assert.match(job, /\| chromium \| CASE-1 \| 0 \| passed \|/);
  assert.doesNotMatch(job, /private-synthetic-value/);
  assert.equal(invoke('reporting/local-reports.cjs', ['allure-generate', '--run=' + first.id],
    { QA_CORTEX_HOSTED_REPORT: '1', GITHUB_RUN_ATTEMPT: '2' }).status, 1);
  for (const overrides of [{ GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_RUN_ID: '23456' }, { SELECTED_SUITE: 'all' }, { HOSTED_RUN_ID: '../outside' }]) {
    writeFileSync(output, '');
    assert.equal(invoke('reporting/hosted-report.mjs', ['inspect'], { ...vars, ...overrides }).status, 1);
    assert.equal(readFileSync(output, 'utf8'), '');
  }
  writeFileSync(jobSummary, '');
  assert.equal(invoke('reporting/hosted-report.mjs', ['summary']).status, 0);
  assert.match(readFileSync(jobSummary, 'utf8'), /\| Passed \| Unavailable \|/);
  for (const overrides of [{ GITHUB_REPOSITORY: 'fork/example' }, { PRIVATE_DIAGNOSTICS: 'true' }]) {
    writeFileSync(output, '');
    const blocked = invoke('configuration/hosted-suite.mjs', [], overrides);
    assert.equal(blocked.status, 1);
    assert.match(blocked.log, /Credential validation or approval failed for smoke/);
    assert.equal(readFileSync(output, 'utf8'), '');
  }
});

test('Public builds require this attempt and cannot publish stale, missing or private execution data', () => {
  const { invoke, launch } = fixture();
  const first = launch();
  const second = launch({ GITHUB_RUN_ATTEMPT: '2' });
  const mode = { REPORT_MODE: 'public', TEST_OUTCOME: 'success', PUBLIC_DEMO_APPROVED: 'true' };
  const build = (id, variables = {}) => invoke('dashboard/build-dashboard.mjs', id ? ['--run=' + id] : [], { ...mode, ...variables });
  const result = build(first.id);
  assert.equal(result.status, 0, result.log);
  const output = join(first.directory, 'dashboard/public');
  const names = readdirSync(output, { recursive: true });
  assert.ok(names.includes(join('data', 'execution-summary.json')));
  assert.ok(names.every(name => !/^(?:summary\.json|latest\.json)$|last-run|runtime-diagnostics|runtime-exports|test-results/.test(name)));
  const path = join(output, 'data/execution-summary.json');
  const original = readFileSync(path, 'utf8');
  assert.equal(JSON.parse(original).independentOutcomes, undefined);
  assert.equal(JSON.parse(original).reports.playwright, true, result.log);
  assert.doesNotMatch(original, new RegExp(first.id + '|private-synthetic-value|fixture-public-token|reportDigest|workflowRun'));
  for (const overrides of [
    { ENV: 'uat' }, { GITHUB_REPOSITORY: 'fork/example' }, { GITHUB_REF: 'refs/heads/other' },
    { GITHUB_EVENT_NAME: 'push' }, { GITHUB_RUN_ATTEMPT: '2' }, { PRIVATE_DIAGNOSTICS: 'true' },
    { TEST_OUTCOME: 'cancelled' },
  ]) assert.equal(build(first.id, overrides).status, 1);
  assert.equal(build().status, 1);
  assert.equal(build(second.id).status, 1);
  const firstJson = join(first.directory, 'reports/json/results.json');
  const secondJson = readFileSync(join(second.directory, 'reports/json/results.json'));
  writeFileSync(firstJson, Buffer.concat([secondJson, Buffer.from('\n')]));
  assert.equal(build(first.id).status, 1);
  assert.equal(readFileSync(path, 'utf8'), original);
  assert.equal(existsSync(join(second.directory, 'dashboard/public')), false);
});
