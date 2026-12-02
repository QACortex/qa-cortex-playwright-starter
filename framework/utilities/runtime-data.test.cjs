const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const {
  cleanRuntimeStaging, createRuntimeRunId, persistRuntimeData, readRuntimeData, stageRuntimeAttempt,
} = require('./data-export.mts');

const passed = { status: 'passed', expectedStatus: 'passed' };
const payload = { testId: 'example', data: { amountPence: 125, items: [{ quantity: 2 }] } };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'qa-runtime-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, 'exports');
  const attempt = {
    runId: createRuntimeRunId(),
    identity: 'checkout-a',
    testTitle: 'Same title',
    project: 'chromium',
    environment: 'qa',
    retry: 0,
    repeatIndex: 0,
    executedAt: new Date().toISOString(),
  };
  return { root, attempt };
}

async function exportAttempt(root, attempt, staged = payload) {
  await stageRuntimeAttempt(root, attempt.runId, attempt, staged);
  return persistRuntimeData(root, attempt, passed);
}

test('creates directories and round-trips numeric metadata and nested business data', async (t) => {
  const { root, attempt } = await fixture(t);
  const path = await exportAttempt(root, attempt);
  const result = await readRuntimeData(path, value => typeof value?.amountPence === 'number');
  assert.deepEqual(result.data, payload.data);
  assert.equal(result.schemaVersion, 1);
  assert.equal(result.status, 'passed');
  assert.equal(result.runId, attempt.runId);
  assert.equal(result.executedAt, attempt.executedAt);
  assert.equal(result.testTitle, attempt.testTitle);
  await assert.rejects(readRuntimeData(path, () => false), /Unexpected runtime business data structure/);
});

test('isolates parallel tests, duplicate titles, browsers, repeats, retries and separate executions', async (t) => {
  const { root, attempt } = await fixture(t);
  const otherRun = createRuntimeRunId();
  const variants = [
    attempt,
    { ...attempt, identity: 'checkout-b' },
    { ...attempt, project: 'other-browser' },
    { ...attempt, retry: 1 },
    { ...attempt, repeatIndex: 1 },
    { ...attempt, runId: otherRun },
  ];
  const paths = await Promise.all(variants.map(item => exportAttempt(root, item)));
  assert.equal(new Set(paths).size, variants.length);
  const snapshot = await readFile(paths[0]);
  await cleanRuntimeStaging(root, attempt.runId);
  await cleanRuntimeStaging(root, otherRun);
  assert.deepEqual(await readFile(paths[0]), snapshot);
  assert.equal((await readdir(root)).length, 2);
  const readBack = await Promise.all(paths.map(path => readRuntimeData(path)));
  for (const [index, result] of readBack.entries()) {
    const variant = variants[index];
    assert.equal(result.runId, variant.runId);
    assert.equal(result.project, variant.project);
    assert.equal(result.retry, variant.retry);
    assert.equal(result.repeatIndex, variant.repeatIndex);
  }
});

test('excludes unsuccessful, nonstandard and unstaged attempts and rejects staging paths', async (t) => {
  const { root, attempt } = await fixture(t);
  assert.equal(await persistRuntimeData(root, attempt, passed), undefined);
  await stageRuntimeAttempt(root, attempt.runId, attempt, payload);
  for (const status of ['failed', 'skipped', 'timedOut', 'interrupted']) {
    assert.equal(await persistRuntimeData(root, attempt, { ...passed, status }), undefined);
  }
  assert.equal(await persistRuntimeData(root, attempt, { ...passed, expectedStatus: 'failed' }), undefined);
  assert.equal(await persistRuntimeData(root, attempt, { status: 'failed', expectedStatus: 'failed' }), undefined);
  const run = join(root, attempt.runId);
  assert.deepEqual(await readdir(run), ['.staging']);
  const [staged] = await readdir(join(run, '.staging'));
  const payloadPath = join(run, '.staging', staged, 'payload.json');
  await assert.rejects(readRuntimeData(payloadPath), /finalized runtime JSON/);
  await rm(payloadPath);
  await assert.rejects(persistRuntimeData(root, attempt, passed), /Could not read staged runtime data: ENOENT/);
  await writeFile(payloadPath, '{"data":');
  await assert.rejects(persistRuntimeData(root, attempt, passed), /malformed JSON/);
  assert.deepEqual(await readdir(run), ['.staging']);
  await cleanRuntimeStaging(root, attempt.runId);
  assert.deepEqual(await readdir(run), []);
});

test('rejects traversal and prevents both staging and final filename collisions', async (t) => {
  const { root, attempt } = await fixture(t);
  await assert.rejects(stageRuntimeAttempt(root, '../outside', attempt, payload), /Invalid runtime data execution identifier/);
  const unsafe = { ...payload, testId: '../outside' };
  const path = await exportAttempt(root, attempt, unsafe);
  assert.match(path, /[-]outside-chromium-repeat0-retry0-/);
  await assert.rejects(stageRuntimeAttempt(root, attempt.runId, attempt, payload), /EEXIST/);
  await assert.rejects(persistRuntimeData(root, attempt, passed), /EEXIST/);
  assert.equal((await readRuntimeData(path)).testId, unsafe.testId);
});

test('reports missing files, malformed JSON, invalid metadata, and unsupported versions', async (t) => {
  const { root, attempt } = await fixture(t);
  const path = join(root, 'invalid.json');
  await assert.rejects(readRuntimeData(path), /ENOENT/);
  const valid = await readRuntimeData(await exportAttempt(root, attempt));
  for (const [contents, error] of [
    ['{', /malformed JSON/],
    [JSON.stringify({ ...valid, schemaVersion: 2 }), /Unsupported runtime data schema version/],
    [JSON.stringify({ ...valid, retry: -1 }), /Invalid runtime data metadata/],
    [JSON.stringify({ ...valid, executedAt: 'yesterday' }), /Invalid runtime data metadata/],
    [JSON.stringify({ ...valid, status: 'failed' }), /Invalid runtime data metadata/],
    [JSON.stringify({ ...valid, data: [] }), /Invalid runtime data payload/],
  ]) {
    await writeFile(path, contents);
    await assert.rejects(readRuntimeData(path), error);
  }
});

test('reports file system and serialization errors without creating an export', async (t) => {
  const { root, attempt } = await fixture(t);
  await mkdir(root);
  const blocker = join(root, attempt.runId);
  await writeFile(blocker, 'blocked');
  await assert.rejects(stageRuntimeAttempt(root, attempt.runId, attempt, payload), /Could not stage runtime data/);
  await rm(blocker);
  await stageRuntimeAttempt(root, attempt.runId, attempt, payload);
  const staging = join(blocker, '.staging');
  const [staged] = await readdir(staging);
  await rm(join(staging, staged, 'payload.json'));
  await mkdir(join(staging, staged, 'payload.json'));
  await assert.rejects(persistRuntimeData(root, attempt, passed), /Could not read staged runtime data/);
  const data = {};
  data.cycle = data;
  await assert.rejects(stageRuntimeAttempt(root, createRuntimeRunId(), attempt, { ...payload, data }), /without circular references/);
});

test('round-trips representative payloads from five unrelated domains', async (t) => {
  const { root, attempt } = await fixture(t);
  const domains = [
    { orderNumber: 'ORD-SAMPLE-001', totalAmountPence: 119520, currency: 'GBP' },
    { transactionId: 'TXN-SAMPLE-001', transferAmountMinorUnits: 500000, currency: 'GBP', transactionStatus: 'Completed' },
    { policyNumber: 'POL-SAMPLE-001', policyType: 'Motor Insurance', premiumAmountMinorUnits: 45000, currency: 'GBP' },
    { bookingReference: 'BKG-SAMPLE-001', bookingStatus: 'Confirmed', passengerCount: 2 },
    { resourceId: 'RESOURCE-SAMPLE-001', statusCode: 201 },
  ];
  for (const [index, data] of domains.entries()) {
    const path = await exportAttempt(root, { ...attempt, identity: 'domain-' + index }, { testId: 'SAMPLE-' + index, data });
    assert.deepEqual((await readRuntimeData(path)).data, data);
  }
});

test('rejects values that JSON would silently remove or coerce', async (t) => {
  const { root, attempt } = await fixture(t);
  const unsupported = [
    // eslint-disable-next-line no-sparse-arrays -- A sparse array is an intentional invalid payload.
    undefined, NaN, Infinity, -Infinity, -0, 1n, new Date(), new Map(), [, 1],
    Symbol('example'), () => {}, { [Symbol('key')]: 1 },
    { get value() { throw new Error('Getter must not run'); } },
  ];
  for (const value of unsupported) {
    await assert.rejects(
      stageRuntimeAttempt(root, attempt.runId, attempt, { testId: 'example', data: { value } }),
      /Runtime data/,
    );
  }
  assert.equal(await persistRuntimeData(root, attempt, passed), undefined);
});

test('validates the synthetic documentation sample with the real reader', async () => {
  const sample = await readRuntimeData(join(__dirname, '../..', 'docs/examples/runtime-data.sample.json'));
  assert.equal(sample.testId, 'E2E-SAMPLE-001');
  assert.equal(sample.data.orderNumber, 'ORD-SAMPLE-001');
  assert.equal(sample.data.products[0].quantity, 2);
  assert.equal(sample.data.totalAmountPence, 1100);
});
