const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, utimesSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const { afterEach, beforeEach, test } = require('node:test');
const { compileFunction } = require('node:vm');
const ts = require('typescript');

const { outputText } = ts.transpileModule(readFileSync(join(__dirname, 'auth-state.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const enable = { enabled: true, reuse: 'worker', maxAgeMinutes: 60 };
const secret = 'synthetic-private-cookie-never-log';
const state = {
  cookies: [{ name: 'session', value: secret, domain: 'example.invalid', path: '/', expires: -1,
    httpOnly: true, secure: true, sameSite: 'Lax' }],
  origins: [],
};

let originalEnvironment;
beforeEach(() => {
  originalEnvironment = process.env.ENV;
  process.env.ENV = 'qa';
});
afterEach(() => {
  if (originalEnvironment === undefined) delete process.env.ENV;
  else process.env.ENV = originalEnvironment;
});

async function fixture(authentication) {
  const { syntheticProject } = await import('../security/validation-fixture.mjs');
  const project = syntheticProject({ authentication, defaultEnvironment: 'qa' });
  const exports = {};
  compileFunction(outputText, ['require', 'exports'])(createRequire(join(project.root, 'framework/utilities/auth-state.ts')), exports);
  const scope = { runId: randomUUID(), application: 'records', account: 'primary', browserProject: 'chromium', parallelIndex: 0 };
  return { ...project, ...exports, scope, directory: join(project.root, 'artifacts/auth', scope.runId) };
}

function callbacks() {
  let logins = 0;
  return { get logins() { return logins; }, login: async () => { logins++; return state; },
    isAuthenticated: async candidate => candidate.cookies[0]?.value === secret };
}

test('omitting authentication or disabling it performs no authentication work', async () => {
  for (const policy of [undefined, { ...enable, enabled: false }]) {
    const app = await fixture(policy);
    assert.equal(await app.getAuthState(app.scope, {}), undefined);
    assert.equal(existsSync(app.directory), false);
  }
});

test('the configuration loader rejects invalid authentication settings without echoing values', async () => {
  const { syntheticProject } = await import('../security/validation-fixture.mjs');
  for (const [key, value] of [['enabled', secret], ['reuse', secret], ['maxAgeMinutes', 0],
    ['maxAgeMinutes', 0.5], ['maxAgeMinutes', Number.MAX_SAFE_INTEGER]]) {
    const project = syntheticProject({ authentication: { ...enable, [key]: value } });
    await assert.rejects(project.load('configuration/project.cjs'), error =>
      error.message.includes('authentication.' + key) && !error.message.includes(secret));
  }
});

test('concurrent requests share one login and isolate scopes and cleanup', async () => {
  const app = await fixture(enable);
  const auth = callbacks();
  const all = await Promise.all(Array.from({ length: 5 }, () => app.getAuthState(app.scope, auth)));
  assert.equal(auth.logins, 1);
  assert.ok(all.every(value => value.cookies[0].value === secret));
  const alternateRun = { ...app.scope, runId: randomUUID() };
  for (const change of [{ application: 'other-records' }, { account: 'secondary' }, { browserProject: 'firefox' },
    { parallelIndex: 1 }, alternateRun]) await app.getAuthState({ ...app.scope, ...change }, auth);
  process.env.ENV = 'uat';
  await app.getAuthState(app.scope, auth);
  assert.equal(auth.logins, 7);
  for (const file of readdirSync(app.directory)) assert.match(file, /^[a-f0-9]{64}\.json$/);
  await app.cleanAuthRun(app.scope.runId);
  assert.equal(existsSync(app.directory), false);
  assert.equal(existsSync(join(app.root, 'artifacts/auth', alternateRun.runId)), true);
});

test('missing, expired, malformed and invalid sessions regenerate safely', async () => {
  const app = await fixture({ ...enable, reuse: 'shared' });
  const auth = callbacks();
  await app.getAuthState(app.scope, auth);
  await app.getAuthState({ ...app.scope, parallelIndex: 2 }, auth);
  assert.equal(auth.logins, 1);
  const file = join(app.directory, readdirSync(app.directory)[0]);
  utimesSync(file, new Date(0), new Date(0));
  await app.getAuthState(app.scope, auth);
  writeFileSync(file, '{');
  await app.getAuthState(app.scope, auth);
  writeFileSync(file, JSON.stringify({ ...state, cookies: [{ ...state.cookies[0], value: 'expired-on-server' }] }));
  await app.getAuthState(app.scope, auth);
  assert.equal(auth.logins, 4);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).cookies[0].value, secret);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('cached state is reused up to one second future-dated and before expiry, and regenerated beyond either bound', async t => {
  const app = await fixture({ ...enable, reuse: 'shared' });
  const auth = callbacks();
  await app.getAuthState(app.scope, auth);
  const file = join(app.directory, readdirSync(app.directory)[0]);
  const written = Date.parse('2026-12-15T00:00:00.000Z');
  const maxAgeMs = enable.maxAgeMinutes * 60_000;
  // Each clock reading is relative to the state's modification time.
  for (const [offset, reused] of [[-1000, true], [-1001, false], [maxAgeMs - 1, true], [maxAgeMs, false]]) {
    utimesSync(file, new Date(written), new Date(written));
    assert.equal(statSync(file).mtimeMs, written);
    const before = auth.logins;
    const clock = t.mock.method(Date, 'now', () => written + offset);
    const value = await app.getAuthState(app.scope, auth);
    clock.mock.restore();
    assert.equal(auth.logins - before, reused ? 0 : 1, 'clock offset ' + offset + ' ms');
    assert.equal(value.cookies[0].value, secret);
  }
  // A state written moments earlier is reused with the real clock, whose reading can trail the file time on Windows.
  const fresh = callbacks();
  const scope = { ...app.scope, runId: randomUUID() };
  for (let index = 0; index < 50; index++) {
    await app.cleanAuthRun(scope.runId);
    await app.getAuthState(scope, fresh);
    await app.getAuthState({ ...scope, parallelIndex: 1 }, fresh);
    assert.equal(fresh.logins, index + 1);
  }
});

test('unsafe aliases, links and authentication failures fail without exposing values', async () => {
  const app = await fixture(enable);
  const auth = callbacks();
  const sanitized = error => /Authentication/.test(error.message) && !error.message.includes(secret);
  for (const input of [{ runId: '../' + secret }, { account: '../' + secret }, { parallelIndex: -1 }]) {
    await assert.rejects(app.getAuthState({ ...app.scope, ...input }, auth), sanitized);
  }
  await assert.rejects(app.getAuthState(app.scope, { ...auth, login: async () => { throw new Error(secret); } }), sanitized);
  const outside = join(app.root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(app.root, 'artifacts/auth', randomUUID()), 'junction');
  const link = readdirSync(join(app.root, 'artifacts/auth')).find(name => name !== app.scope.runId);
  await assert.rejects(app.getAuthState({ ...app.scope, runId: link }, auth), sanitized);
  assert.deepEqual(readdirSync(outside), []);
  await app.getAuthState(app.scope, auth);
  const file = join(app.directory, readdirSync(app.directory)[0]);
  linkSync(file, join(outside, 'hardlink.json'));
  await assert.rejects(app.getAuthState(app.scope, auth), sanitized);
});

test('T07 killed cache writer leaves no reusable session and a new run does not steal the lock', async () => {
  const app = await fixture(enable);
  const modulePath = join(app.root, 'framework/utilities/auth-probe.cjs');
  writeFileSync(modulePath, outputText);
  const child = spawn(process.execPath, ['-e', `
    const { getAuthState } = require('./framework/utilities/auth-probe.cjs');
    getAuthState(JSON.parse(process.argv[1]), {
      login: () => new Promise(() => { process.on('message', () => {}); process.send('locked'); }),
    });
  `, JSON.stringify(app.scope)], { cwd: app.root, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const done = once(child, 'close');
  try {
    assert.equal((await Promise.race([once(child, 'message'), done]))[0], 'locked');
  } finally {
    child.kill('SIGKILL');
    await done;
  }
  const files = readdirSync(app.directory);
  assert.equal(files.length, 1);
  assert.match(files[0], /\.lock$/);
  await assert.rejects(app.cleanAuthRun(app.scope.runId), /Could not clean/);
  assert.deepEqual(await app.getAuthState({ ...app.scope, runId: randomUUID() }, callbacks()), state);
  assert.deepEqual(readdirSync(app.directory), files);
});

test('authentication storage is outside dashboard and workflow upload sources', async () => {
  const app = await fixture(enable);
  await app.getAuthState(app.scope, callbacks());
  const filename = readdirSync(app.directory)[0];
  for (const mode of ['local', 'internal', 'public']) {
    const result = spawnSync(process.execPath, ['framework/dashboard/build-dashboard.mjs'], {
      cwd: app.root, env: { ...process.env, ENV: 'qa', GITHUB_ACTIONS: '', REPORT_MODE: mode }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    const output = join(app.root, 'artifacts/dashboard', mode);
    const files = readdirSync(output, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
    assert.ok(files.length);
    for (const file of files) {
      assert.notEqual(file.name, filename);
      assert.equal(readFileSync(join(file.parentPath, file.name)).includes(secret), false);
    }
  }
  const workflow = join(__dirname, '../../.github/workflows/test-automation.yml');
  if (existsSync(workflow)) {
    assert.doesNotMatch(readFileSync(workflow, 'utf8'), /^\s*(?:path:\s*)?artifacts\/(?:auth(?:\/|$)|\*|$)/m);
  }
  assert.match(readFileSync(join(__dirname, '../../.gitignore'), 'utf8'), /^\/artifacts\/$/m);
});
