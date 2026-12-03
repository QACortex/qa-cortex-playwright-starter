import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { syntheticProject } from '../security/validation-fixture.mjs';
import { isRunId } from '../utilities/data-export.mts';

const execute = promisify(execFile);
const readJson = (...parts) => JSON.parse(readFileSync(join(...parts), 'utf8'));

function fixture() {
  const { root, load } = syntheticProject({ publication: undefined });
  copyFileSync(new URL('../../playwright.config.ts', import.meta.url), join(root, 'playwright.config.ts'));
  mkdirSync(join(root, 'automation/tests'));
  writeFileSync(join(root, 'automation/tests/synthetic.spec.ts'), `
    import { test, expect } from '@playwright/test';
    import { writeFile } from 'node:fs/promises';
    import { stageRuntimeData } from '../../framework/utilities/data-export.mjs';
    test('synthetic export', { tag: ['@smoke', '@sanity', '@regression'] }, async ({}, info) => {
      const artifact = info.outputPath('synthetic.txt');
      await writeFile(artifact, 'isolated evidence');
      await info.attach('synthetic evidence', { path: artifact });
      await stageRuntimeData(info, { record: 'synthetic' });
      expect(process.env.SYNTHETIC_FAIL).not.toBe('1');
    });
  `);
  const suite = async (args = [], overrides = {}) => {
    try {
      const { stdout } = await execute(process.execPath, ['framework/configuration/test-suite.cjs', 'smoke', ...args], {
        cwd: root,
        env: { ...process.env, ENV: 'qa', QA_CORTEX_ISOLATE_RUN: '1', QA_CI_RUNTIME_DIAGNOSTICS: '',
          SYNTHETIC_FAIL: '0', ...overrides },
        timeout: 30_000,
      });
      return { code: 0, stdout };
    } catch (error) {
      if (typeof error.code !== 'number') throw error;
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };
  return { root, runs: join(root, 'artifacts/runs'), load, suite };
}

function inspectRun(runs, result, browser = 'chromium') {
  const id = result.stdout.match(/Independent run: (\S+)/)?.[1];
  assert.ok(isRunId(id), result.stdout + result.stderr);
  const root = join(runs, id);
  const summary = readJson(root, 'summary.json');
  assert.equal(summary.runId, id);
  assert.equal(summary.suite, 'smoke');
  assert.equal(summary.environment, 'qa');
  assert.equal(summary.application, null);
  assert.deepEqual(summary.browsers, [browser]);
  assert.equal(summary.status, 'completed');
  assert.ok(summary.completedAt >= summary.startedAt);
  for (const artifact of ['reports/playwright/index.html', 'reports/junit/results.xml',
    'reports/json/results.json', 'reports/runtime-diagnostics.json', 'test-results/.last-run.json']) {
    assert.ok(existsSync(join(root, artifact)), artifact);
  }
  assert.ok(readdirSync(join(root, 'test-results'), { recursive: true }).some(file => file.endsWith('synthetic.txt')));
  assert.ok(readdirSync(join(root, 'allure-results')).some(file => file.endsWith('-result.json')));
  if (summary.outcome === 'passed') {
    const runtime = join(root, 'runtime-exports', id);
    const [record] = readdirSync(runtime);
    assert.equal(readJson(runtime, record).runId, id);
  }
  return summary;
}

test('discovery and legacy reporting retain their existing paths and create no managed history', async () => {
  const { root, runs, suite } = fixture();
  const listing = await suite(['--list']);
  assert.equal(listing.code, 0, listing.stderr);
  assert.match(listing.stdout, /Total: 1 test/);
  assert.equal(existsSync(join(root, 'artifacts')), false);
  const legacy = await suite([], { QA_CORTEX_ISOLATE_RUN: '' });
  assert.equal(legacy.code, 0, legacy.stdout + legacy.stderr);
  assert.equal(existsSync(join(root, 'artifacts/reports/playwright/index.html')), true);
  assert.equal(existsSync(join(root, 'artifacts/runtime-exports')), true);
  assert.equal(existsSync(runs), false);
});

test('sequential and concurrent Playwright runs isolate reports, evidence and runtime exports', async () => {
  const { root, runs, suite } = fixture();
  const firstResult = await suite();
  assert.equal(firstResult.code, 0, firstResult.stdout + firstResult.stderr);
  const first = inspectRun(runs, firstResult);
  const failedResult = await suite([], { SYNTHETIC_FAIL: '1' });
  assert.equal(failedResult.code, 1, failedResult.stdout + failedResult.stderr);
  const failed = inspectRun(runs, failedResult);
  assert.equal(failed.outcome, 'failed');
  assert.equal(readJson(runs, 'latest.json').runId, failed.runId);

  const concurrent = await Promise.all([suite(), suite(['--project=firefox'])]);
  const completed = concurrent.map((result, index) => {
    assert.equal(result.code, 0, result.stdout + result.stderr);
    return inspectRun(runs, result, index === 0 ? 'chromium' : 'firefox');
  });
  assert.equal(new Set([first, failed, ...completed].map(summary => summary.runId)).size, 4);
  assert.deepEqual(readJson(runs, first.runId, 'summary.json'), first);
  const pointer = readJson(runs, 'latest.json');
  const newest = completed.find(summary => summary.runId === pointer.runId);
  assert.ok(newest);
  assert.equal(pointer.completedAt, completed.map(summary => summary.completedAt).sort().at(-1));
  assert.match(pointer.completionTick, /^\d+$/);
  const discovery = await suite(['--list', '--reporter=list']);
  assert.equal(discovery.code, 0, discovery.stderr);
  assert.equal(readJson(runs, 'latest.json').runId, newest.runId);
  assert.equal(readdirSync(runs).length, 5);
  assert.equal(existsSync(join(root, 'artifacts/reports')), false);
});

test('complete summaries are atomically replaced and stale or interrupted runs cannot advance latest', async () => {
  const { runs, load } = fixture();
  const { default: lifecycle } = await load('configuration/independent-run.cjs');
  const start = () => lifecycle.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } });
  const newer = start();
  const older = start();
  const interrupted = start();
  const aborted = start();
  const tied = start();
  const summaryPath = join(runs, newer.runId, 'summary.json');
  const allocation = readJson(runs, newer.runId, 'summary.json');
  assert.equal(allocation.status, 'running');
  assert.equal(existsSync(join(runs, 'latest.json')), false);
  lifecycle.recordRunOutcome(newer.runId, 'passed', ['chromium']);
  lifecycle.recordRunOutcome(older.runId, 'passed', ['chromium']);
  lifecycle.recordRunOutcome(tied.runId, 'passed', ['chromium']);
  const originalFile = statSync(summaryPath, { bigint: true }).ino;
  await lifecycle.finishRun(newer.runId, { code: 0, completedAt: '2030-01-01T00:00:02.000Z', completionTick: 20n });
  assert.notEqual(statSync(summaryPath, { bigint: true }).ino, originalFile);
  await lifecycle.finishRun(older.runId, { code: 0, completedAt: '2030-01-01T00:00:01.000Z' });
  await lifecycle.finishRun(tied.runId, { code: 0, completedAt: '2030-01-01T00:00:02.000Z', completionTick: 19n });
  lifecycle.recordRunOutcome(interrupted.runId, 'passed', ['chromium']);
  await lifecycle.finishRun(interrupted.runId, { code: 1, signal: 'SIGINT' });
  await lifecycle.finishRun(aborted.runId, { code: 1 });
  assert.equal(readJson(runs, interrupted.runId, 'summary.json').status, 'interrupted');
  assert.equal(readJson(runs, aborted.runId, 'summary.json').status, 'aborted');
  assert.equal(readJson(runs, 'latest.json').runId, newer.runId);
  assert.deepEqual(readdirSync(join(runs, newer.runId)), ['summary.json']);
  assert.equal(readJson(runs, newer.runId, 'summary.json').status, 'completed');
});

test('run paths reject invalid IDs, traversal and junctions while gate paths retain their layout', async () => {
  const { root, runs, load } = fixture();
  const { default: project } = await load('configuration/project.cjs');
  const { default: lifecycle } = await load('configuration/independent-run.cjs');
  assert.throws(() => project.runPath('../outside'), /Invalid independent run ID/);
  const { runId } = lifecycle.allocateRun({ suite: 'smoke', browsers: ['chromium'], env: { ENV: 'qa' } });
  assert.throws(() => project.runPath(runId, '../outside'), /escapes its run/);
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(runs, runId, 'reports'), 'junction');
  assert.throws(() => project.assertArtifactPath(project.runPath(runId, 'reports/json')), /real directories/);
  const gate = 'gate-' + 'a'.repeat(32);
  assert.equal(
    project.gateStage({ QA_CORTEX_GATE_RUN: gate, QA_CORTEX_GATE_STAGE: 'smoke', QA_CORTEX_RUN_ID: runId }).path,
    join(root, 'artifacts/quality-gates', gate, 'smoke'),
  );
});
