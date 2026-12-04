import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkNodeVersion } from './setup.mjs';

const secret = 'synthetic-registry-password-never-show';
const minimum = '26.13.1';
const range = '>=26.13.1 <27';

test('checks the runtime range and recommends the compatible version in .nvmrc', () => {
  for (const version of ['26.13.1', '26.13.2', '26.99.0']) {
    assert.equal(checkNodeVersion(version, range, minimum), minimum);
  }
  for (const version of ['25.99.99', '26.13.0', '27.0.0', '26.13.1-rc.0']) {
    assert.throws(() => checkNodeVersion(version, range, minimum), /Switch to the Node.js version in .nvmrc/);
  }
  for (const pinned of ['25.0.0', '27.0.0', 'lts/*', secret]) {
    assert.throws(() => checkNodeVersion(minimum, range, pinned), error =>
      /pins a Node.js version/.test(error.message) && !error.message.includes(secret));
  }
});

function fixture(t, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'setup-validation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'framework/utilities'), { recursive: true });
  copyFileSync(new URL('./setup.mjs', import.meta.url), join(root, 'framework/utilities/setup.mjs'));
  copyFileSync(new URL('./version.mjs', import.meta.url), join(root, 'framework/utilities/version.mjs'));
  copyFileSync(new URL('./version-metadata.cjs', import.meta.url), join(root, 'framework/utilities/version-metadata.cjs'));
  if (!options.missingFramework) copyFileSync(new URL('../version.json', import.meta.url), join(root, 'framework/version.json'));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ engines: { node: options.range ?? range } }));
  writeFileSync(join(root, '.nvmrc'), options.pin ?? minimum);
  if (options.template !== false) writeFileSync(join(root, '.env.example'), 'ENV=preview\n');
  if (options.existing) writeFileSync(join(root, '.env'), secret);
  const npm = join(root, 'npm-simulator.cjs');
  const browser = `
    const fs = require('node:fs');
    fs.appendFileSync('calls.jsonl', JSON.stringify(process.argv.slice(2)) + '\\n');
    console.error('${secret}');
    process.exitCode = Number(process.env.FAIL_BROWSER || 0);
  `;
  const config = `
    require('node:fs').appendFileSync('calls.jsonl', JSON.stringify(['config']) + '\\n');
    console.log('${secret}');
    if (process.env.FAIL_CONFIG) throw new Error('${secret}');
    module.exports = { settings: {
      name: 'Field Records',
      environments: { preview: { baseURL: 'http://localhost:3010/' } },
      execution: { browsers: ${JSON.stringify(options.browsers ?? ['chromium'])},
        defaultSuite: 'critical', suites: { critical: { tag: '@critical' } } },
    } };
  `;
  writeFileSync(npm, `
    const fs = require('node:fs');
    fs.appendFileSync('calls.jsonl', JSON.stringify(process.argv.slice(2)) + '\\n');
    console.log('${secret}');
    if (process.env.FAIL_DEPS) process.exit(2);
    fs.mkdirSync('node_modules/@playwright/test', { recursive: true });
    fs.writeFileSync('node_modules/@playwright/test/cli.js', ${JSON.stringify(browser)});
    fs.mkdirSync('framework/configuration', { recursive: true });
    fs.writeFileSync('framework/configuration/project.cjs', ${JSON.stringify(config)});
  `);
  return {
    root,
    run(overrides = {}) {
      const { status, stdout, stderr } = spawnSync(process.execPath, ['framework/utilities/setup.mjs'], {
        cwd: root, env: { ...process.env, npm_execpath: npm, ...overrides }, encoding: 'utf8', timeout: 30_000,
      });
      const output = stdout + stderr;
      assert.doesNotMatch(output, new RegExp(secret + '|ENV=preview'));
      return { status, output };
    },
    calls() {
      const log = join(root, 'calls.jsonl');
      return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
    },
  };
}

test('installs dependencies before loading config and only installs configured browsers', t => {
  const app = fixture(t, { browsers: ['webkit', 'firefox'] });
  const result = app.run();
  assert.equal(result.status, 0, result.output);
  assert.deepEqual(app.calls(), [['ci'], ['config'], ['install', 'webkit', 'firefox']]);
  assert.match(result.output, /Project configuration · Field Records/);
  assert.match(result.output, /Framework version · \S+ · configuration schema \d+/);
  assert.match(result.output, /Setup complete · Field Records/);
  assert.match(result.output, /Run npm test -- --list to see available tests\./);
  assert.doesNotMatch(result.output, /test:all/);
  assert.equal(readFileSync(join(app.root, '.env'), 'utf8'), 'ENV=preview\n');
});

test('repeated setup preserves the existing .env without needing the template', t => {
  const app = fixture(t, { existing: true, template: false });
  for (let index = 0; index < 2; index++) {
    const result = app.run();
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /Existing .env preserved/);
    assert.ok(readFileSync(join(app.root, '.env'), 'utf8') === secret);
  }
  assert.deepEqual(app.calls(), [['ci'], ['config'], ['install', 'chromium'], ['ci'], ['config'], ['install', 'chromium']]);
});

test('an incompatible runtime stops before installers and environment preparation', t => {
  const app = fixture(t, { range: '>=99.0.0 <100', pin: '99.0.0' });
  const result = app.run();
  assert.equal(result.status, 1);
  assert.match(result.output, /\[FAILED\] Node.js compatibility.*\.nvmrc/);
  assert.equal(app.calls().length, 0);
  assert.equal(existsSync(join(app.root, '.env')), false);
});

test('missing framework metadata stops before dependency installation', t => {
  const app = fixture(t, { missingFramework: true });
  const result = app.run();
  assert.equal(result.status, 1);
  assert.match(result.output, /\[FAILED\] Framework version.*framework\/version.json/);
  assert.equal(app.calls().length, 0);
});

for (const [name, overrides, expected, calls] of [
  ['npm ci', { FAIL_DEPS: '1' }, /\[FAILED\] Dependency installation.*npm ci separately/, [['ci']]],
  ['configuration', { FAIL_CONFIG: '1' }, /\[FAILED\] Project configuration.*config\/project.config.ts/, [['ci'], ['config']]],
  ['browser installer', { FAIL_BROWSER: '1' }, /\[FAILED\] Browser installation.*Playwright install/, [['ci'], ['config'], ['install', 'chromium']]],
  ['environment template', {}, /\[FAILED\] Environment file preparation.*\.env\.example/, [['ci'], ['config'], ['install', 'chromium']]],
]) {
  test(`stops on ${name} failure without disclosing subprocess output`, t => {
    const app = fixture(t, { template: name !== 'environment template' });
    const result = app.run(overrides);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, expected);
    assert.match(result.output, /Setup incomplete/);
    assert.doesNotMatch(result.output, /Setup complete/);
    assert.deepEqual(app.calls(), calls);
    assert.equal(existsSync(join(app.root, '.env')), false);
  });
}
