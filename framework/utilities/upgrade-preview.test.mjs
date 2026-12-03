import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runPreview } from './upgrade-preview.mjs';

const secret = 'private-synthetic-secret';
const origin = { name: 'Synthetic Framework', repository: 'example/framework', configurationSchemaVersion: 1 };

function write(root, file, contents) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

function scenario(t, options = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'upgrade-preview-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [installed, candidate, baseline] = ['installed', 'candidate', 'baseline'].map(name => join(root, name));
  for (const [dir, version, changes] of [
    [installed, options.installed ?? '1.2.3', {}],
    [candidate, options.candidate ?? '1.2.4', options.manifest ?? {}],
    [baseline, options.baseline ?? options.installed ?? '1.2.3', {}],
  ]) {
    write(dir, 'framework/version.json', JSON.stringify({ ...origin, version, ...changes }));
    write(dir, 'framework/same.cjs', 'same');
    write(dir, '.nvmrc', '26.13.1');
    write(dir, 'package.json', JSON.stringify({ engines: { node: '>=26.13.1 <27' } }));
  }
  return { root, installed, candidate, baseline, run: (threeWay = false) =>
    runPreview(['--source=' + candidate, ...(threeWay ? ['--baseline=' + baseline] : [])], installed) };
}

test('classifies SemVer upgrades, downgrades, prerelease order and build-only changes', t => {
  for (const [from, to, expected] of [
    ['1.2.3', '1.2.4', 'Patch upgrade'], ['1.2.3', '1.3.0', 'Minor upgrade'], ['1.2.3', '2.0.0', 'Major upgrade'],
    ['1.2.3', '1.2.3', 'Same version'], ['1.2.3', '1.2.2', 'Downgrade'],
    ['1.2.3-rc.2', '1.2.3-rc.10', 'Prerelease upgrade'], ['1.2.3-1', '1.2.3-beta', 'Prerelease upgrade'],
    ['1.2.3-rc.1', '1.2.3', 'Prerelease upgrade'], ['1.2.3', '1.2.3-rc.1', 'Downgrade'],
    ['1.2.3+old', '1.2.3+new', 'Same version (build metadata differs)'],
  ]) {
    const output = scenario(t, { installed: from, candidate: to }).run();
    assert.ok(output.includes('Upgrade classification · ' + expected), output);
    if (from.includes('-') || to.includes('-')) assert.match(output, /Prerelease transition/);
    if (from === to) assert.match(output, /Assessment · No changes detected/);
  }
});

test('reports schema migration and changes to the Node requirement and recommended version', t => {
  const app = scenario(t, { manifest: { configurationSchemaVersion: 2 } });
  write(app.candidate, 'package.json', JSON.stringify({ engines: { node: '>=99.0.0 <100' } }));
  write(app.candidate, '.nvmrc', '99.0.0');
  const output = app.run();
  assert.match(output, /Configuration schema · 1 → 2 · Migration review required/);
  assert.match(output, /Node.js engine · >=26\.13\.1 <27 → >=99\.0\.0 <100/);
  assert.match(output, /Recommended Node.js · 26\.13\.1 → 99\.0\.0/);
  assert.match(output, /Current runtime is outside/);
  assert.match(output, /Assessment · Compatibility issue detected/);
});

test('hashes framework and shared files and compares safe package metadata without reading protected files', t => {
  const app = scenario(t);
  write(app.installed, 'framework/removed.cjs', 'local');
  write(app.candidate, 'framework/added.cjs', 'new');
  write(app.installed, 'framework/edited.cjs', 'before');
  write(app.candidate, 'framework/edited.cjs', 'after');
  write(app.candidate, '.github/workflows/build.yml', secret);
  write(app.candidate, 'package-lock.json', secret);
  const engines = { node: '>=26.13.1 <27' };
  write(app.installed, 'package.json', JSON.stringify({ engines, dependencies: { lodash: '^1.0.0', local: 'file:' + secret },
    scripts: { custom: 'echo ' + secret } }));
  write(app.candidate, 'package.json', JSON.stringify({ engines, dependencies: { lodash: '^2.0.0' },
    devDependencies: { '@test/types': '^2.0.0' }, scripts: { setup: 'echo ' + secret } }));
  for (const dir of [app.installed, app.candidate]) {
    for (const file of ['.env', 'automation/credentials.ts', 'artifacts/auth/state.json', 'docs/notes.md', 'README.md', 'config/project.config.ts']) {
      write(dir, file, secret);
    }
  }
  // A symlink in protected consumer code must never be visited.
  symlinkSync(join(app.installed, 'framework'), join(app.candidate, 'automation/ignored'), 'junction');
  const output = app.run();
  assert.equal(app.run(), output);
  assert.match(output, /Added · 1\n {2}framework\/added.cjs/);
  assert.match(output, /Modified · 2/);
  assert.match(output, /Removed · 1\n {2}framework\/removed.cjs/);
  assert.match(output, /Unchanged · 1\n {2}framework\/same.cjs/);
  assert.match(output, /\.github\/workflows\/build.yml · Added/);
  assert.match(output, /Lockfile differs/);
  assert.match(output, /lodash · Modified · \^1.0.0 → \^2.0.0/);
  assert.match(output, /local · Installed only · \[redacted requirement\]/);
  assert.match(output, /devDependencies · @test\/types · Added/);
  assert.match(output, /scripts · custom · Installed only/);
  assert.doesNotMatch(output, new RegExp(secret + '|credentials.ts|notes.md|automation/ignored'));
});

test('three-way comparison distinguishes upstream, consumer, identical and conflicting changes', t => {
  const app = scenario(t);
  for (const [file, before, local, upstream] of [
    ['upstream', 'old', 'old', 'new'], ['consumer', 'old', 'custom', 'old'],
    ['conflict', 'old', 'custom', 'upstream'], ['identical', 'old', 'same', 'same'],
    ['deleted', 'old', undefined, undefined], ['add-conflict', undefined, 'one', 'two'],
    ['delete-conflict', 'old', undefined, 'upstream'],
  ]) {
    for (const [dir, value] of [[app.baseline, before], [app.installed, local], [app.candidate, upstream]]) {
      if (value !== undefined) write(dir, 'framework/' + file + '.cjs', value);
    }
  }
  const pkg = (root, scripts) => write(root, 'package.json', JSON.stringify({ engines: { node: '>=26.13.1 <27' }, scripts }));
  pkg(app.baseline, { original: 'same' });
  pkg(app.installed, { original: 'same', custom: 'local' });
  pkg(app.candidate, { original: 'same', upstream: 'new' });
  const output = app.run(true);
  for (const [file, label] of [
    ['upstream', 'Upstream only'], ['consumer', 'Consumer only'], ['conflict', 'Potential conflict'],
    ['identical', 'Identical changes'], ['deleted', 'Identical changes'], ['add-conflict', 'Potential conflict'],
    ['delete-conflict', 'Potential conflict'],
  ]) assert.ok(output.includes(`framework/${file}.cjs · ${label}`), output);
  assert.match(output, /scripts · custom · Installed only · Consumer only/);
  assert.match(output, /package\.json · Modified · Potential conflict/);
  assert.match(output, /Potential conflicts · 4/);
  assert.match(output, /Assessment · Potential conflicts detected/);
});

test('rejects invalid manifests, inconsistent identities and wrong baseline versions', t => {
  for (const manifest of [{ version: '1.0.0-01' }, { configurationSchemaVersion: 0 }, { name: '' }]) {
    assert.throws(() => scenario(t, { manifest }).run(), /manifest is missing or invalid/);
  }
  const missing = scenario(t);
  rmSync(join(missing.candidate, 'framework/version.json'));
  assert.throws(() => missing.run(), /manifest is missing or invalid/);
  assert.throws(() => scenario(t, { manifest: { repository: 'other/framework' } }).run(), /identities or upstream/);
  assert.throws(() => scenario(t, { baseline: '1.2.3+other' }).run(true), /baseline framework version/);
});

test('rejects ambiguous arguments, overlap, traversal, links and oversized compared files', t => {
  const app = scenario(t);
  assert.match(runPreview(['--help'], app.installed), /Usage:/);
  for (const args of [[], ['--other=x'], ['--source=' + app.candidate, '--source=' + app.candidate], ['--help', '--source=x']]) {
    assert.throws(() => runPreview(args, app.installed), /source/);
  }
  assert.throws(() => runPreview(['--source=' + app.installed], app.installed), /must not overlap/);
  assert.throws(() => runPreview(['--source=' + app.candidate, '--baseline=' + app.candidate], app.installed), /must not overlap/);
  assert.throws(() => runPreview(['--source=../candidate'], app.installed), /parent traversal/);
  symlinkSync(app.candidate, join(app.root, 'candidate-link'), 'junction');
  assert.throws(() => runPreview(['--source=' + join(app.root, 'candidate-link')], app.installed), /symbolic link|junction/);
  symlinkSync(join(app.baseline, 'framework'), join(app.candidate, 'framework', 'linked'), 'junction');
  assert.throws(() => app.run(), /symbolic link|junction/);
  const hard = scenario(t);
  linkSync(join(hard.installed, 'framework/same.cjs'), join(hard.candidate, 'framework/hard.cjs'));
  assert.throws(() => hard.run(), /regular file/);
  const large = scenario(t);
  write(large.candidate, 'framework/large.txt', '');
  truncateSync(join(large.candidate, 'framework/large.txt'), 4 * 1024 * 1024 + 1);
  assert.throws(() => large.run(), /file-size limit/);
});

test('CLI exits correctly, never executes candidate code and preserves all three directories', t => {
  const app = scenario(t);
  for (const base of [app.installed, app.candidate, app.baseline]) {
    for (const name of ['upgrade-preview.mjs', 'setup.mjs', 'version.mjs', 'version-metadata.cjs']) {
      const file = join(base, 'framework/utilities', name);
      mkdirSync(dirname(file), { recursive: true });
      copyFileSync(new URL('./' + name, import.meta.url), file);
    }
    write(base, '.env', secret);
    write(base, 'config/project.config.ts', `require('node:fs').writeFileSync('${'EXECUTED'}', 'unsafe');`);
  }
  write(app.candidate, 'framework/utilities/setup.mjs', "throw new Error('Candidate code executed');");
  const snapshot = root => readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => {
      const file = join(entry.parentPath, entry.name);
      return [file, readFileSync(file)];
    }).sort(([a], [b]) => a.localeCompare(b));
  const before = snapshot(app.root);
  const run = args => spawnSync(process.execPath, ['framework/utilities/upgrade-preview.mjs', ...args], {
    cwd: app.installed, encoding: 'utf8', timeout: 30_000,
  });
  const valid = run(['--source=' + app.candidate, '--baseline=' + app.baseline]);
  assert.equal(valid.status, 0, valid.stderr);
  assert.doesNotMatch(valid.stdout + valid.stderr, /Candidate code executed|private-synthetic-secret/);
  const invalid = run(['--source=' + join(app.root, secret)]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Preview could not be completed/);
  assert.doesNotMatch(invalid.stderr, new RegExp(secret));
  assert.equal(existsSync(join(app.installed, 'EXECUTED')), false);
  assert.deepEqual(snapshot(app.root), before);
});
