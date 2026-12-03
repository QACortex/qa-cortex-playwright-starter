const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { compileFunction } = require('node:vm');
const { Worker } = require('node:worker_threads');
const ts = require('typescript');

// Playwright transpiles .ts imports. Use the existing TypeScript compiler for the Node test runner.
const source = readFileSync(join(__dirname, 'test-data.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const utilities = {};
compileFunction(outputText, ['require', 'exports'])(require, utilities);
const { uniqueId, uniqueEmail, randomString, randomNumber, randomBoolean, formatDate, timestamp } = utilities;

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';

test('generates a UUID with an optional readable prefix', () => {
  assert.match(uniqueId(), new RegExp(`^${uuid}$`));
  assert.match(uniqueId('case_1'), new RegExp(`^case_1-${uuid}$`));
  for (const prefix of ['', 'two words', '../path', 123, null]) {
    assert.throws(() => uniqueId(prefix), TypeError);
  }
});

test('concurrent workers generate identifiers without duplicates', async () => {
  const batches = await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
    const worker = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { compileFunction } = require('node:vm');
      const utilities = {};
      compileFunction(workerData, ['require', 'exports'])(require, utilities);
      parentPort.postMessage(Array.from({ length: 500 }, () => utilities.uniqueId('parallel')));
    `, { eval: true, workerData: outputText });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', code => {
      if (code !== 0) reject(new Error(`ID worker exited with code ${code}.`));
    });
  })));
  const ids = batches.flat();
  assert.equal(ids.length, 2000);
  assert.equal(new Set(ids).size, ids.length);
});

test('generates default and custom synthetic emails within address limits', () => {
  assert.match(uniqueEmail(), /^test-[a-f0-9]{32}@example\.invalid$/);
  assert.match(uniqueEmail('run_2', 'QA.Example.Invalid'), /^run_2-[a-f0-9]{32}@qa\.example\.invalid$/);
  assert.notEqual(uniqueEmail(), uniqueEmail());
  assert.equal(uniqueEmail('a'.repeat(31)).split('@')[0].length, 64);
  const domain = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(61)].join('.');
  assert.equal(uniqueEmail('x'.repeat(31), domain).length, 254);
  assert.throws(() => uniqueEmail('x'.repeat(31), domain + 'c'), RangeError);
  for (const prefix of ['', 'a'.repeat(32), 'name@domain', '-run', null]) {
    assert.throws(() => uniqueEmail(prefix), TypeError);
  }
  for (const invalid of ['localhost', 'a..invalid', '-a.invalid', 'a-.invalid', 'a.invalid.', 'a.invalid/path',
    'a.123', 'a b.invalid', 'é.invalid', 'https://a.invalid', 'a'.repeat(64) + '.invalid', null]) {
    assert.throws(() => uniqueEmail('test', invalid), TypeError);
  }
});

test('generates alphanumeric strings at the requested length', () => {
  assert.equal(randomString(0), '');
  for (const length of [1, 64, 4097, 1_000_000]) {
    const value = randomString(length);
    assert.equal(value.length, length);
    assert.match(value, /^[A-Za-z0-9]+$/);
  }
  for (const invalid of [-1, 2.5, 1_000_001, NaN, Infinity, '5']) {
    assert.throws(() => randomString(invalid), RangeError);
  }
});

test('generates inclusive integers across narrow, equal and full safe-integer ranges', () => {
  const low = Number.MIN_SAFE_INTEGER;
  const high = Number.MAX_SAFE_INTEGER;
  for (const value of [low, -5, 0, 5, high]) assert.equal(randomNumber(value, value), value);
  for (const [min, max] of [[-3, -1], [0, 1], [high - 1, high], [low, high]]) {
    for (let index = 0; index < 50; index++) {
      const value = randomNumber(min, max);
      assert.ok(Number.isSafeInteger(value) && value >= min && value <= max);
    }
  }
  for (const bounds of [[1, 0], [0.5, 1], [0, high + 1], [low - 1, 0], [NaN, 1], [0, Infinity], ['0', 1]]) {
    assert.throws(() => randomNumber(...bounds), RangeError);
  }
});

test('generates boolean values', () => {
  assert.equal(typeof randomBoolean(), 'boolean');
});

test('formats UTC dates and rejects invalid or out-of-format dates', () => {
  assert.equal(formatDate(new Date('2026-01-01T00:30:00+02:00')), '2025-12-31');
  assert.equal(formatDate(new Date('2024-02-29T23:59:59Z')), '2024-02-29');
  assert.equal(formatDate(new Date('0000-01-01T00:00:00Z')), '0000-01-01');
  assert.equal(formatDate(new Date('9999-12-31T23:59:59Z')), '9999-12-31');
  for (const invalid of [new Date(NaN), '2026-01-01', null]) {
    assert.throws(() => formatDate(invalid), TypeError);
  }
  assert.throws(() => formatDate(new Date('+010000-01-01T00:00:00Z')), RangeError);
});

test('generates a filename-safe UTC timestamp with milliseconds', () => {
  const before = Date.now();
  const value = timestamp();
  const after = Date.now();
  assert.match(value, /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z$/);
  const instant = Date.parse(value.replace(/T(\d{2})-(\d{2})-/, 'T$1:$2:'));
  assert.ok(instant >= before && instant <= after);
});
