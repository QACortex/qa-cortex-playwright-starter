import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { generate } from './generate.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'scaffolding-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const args = (type, app = 'field-records', name = 'record-2-view') =>
    [`--type=${type}`, `--app=${app}`, `--name=${name}`];
  return { root, args, run: (type, app, name) => generate(args(type, app, name), root) };
}

test('generates all seven file types with the expected path, names and TODO contracts', t => {
  const { root, run } = fixture(t);
  const files = [
    ['test', 'tests/field-records/record-2-view.spec.ts', /test\.fixme\('Record 2 View', \{ tag: '@regression' \}/],
    ['page', 'pages/field-records/record-2-view.page.ts', /class Record2ViewPage/],
    ['component', 'components/field-records/record-2-view.component.ts', /class Record2ViewComponent/],
    ['fixture', 'fixtures/field-records/record-2-view.fixture.ts', /test = base\.extend\(\{\}\)/],
    ['flow', 'business-flows/field-records/record-2-view.flow.ts', /async function runRecord2View/],
    ['data', 'test-data/field-records/record-2-view.json', /^\{\}\n$/],
    ['utility', 'utilities/field-records/record-2-view.ts', /function record2View/],
  ];
  for (const [type, path, pattern] of files) {
    const output = run(type);
    assert.ok(output.includes(`Target · automation/${path}`));
    assert.match(output, /Status · Generated/);
    assert.match(readFileSync(join(root, 'automation', path), 'utf8'), pattern);
  }
  assert.equal(readdirSync(join(root, 'automation'), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).length, 7);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'automation', files[5][1]), 'utf8')), {});
});

test('dry-run and help create no directories and configured branding is read without evaluation', t => {
  const { root, args } = fixture(t);
  assert.match(generate(['--help'], root), /Usage:/);
  const config = join(root, 'config');
  mkdirSync(config);
  const settings = "const brand = 'Field Records';\nthrow new Error('config should not run');\n";
  writeFileSync(join(config, 'project.config.ts'), settings);
  const output = generate([...args('page'), '--dry-run'], root);
  assert.match(output, /^Field Records code scaffolding/);
  assert.match(output, /Status · Dry run/);
  assert.equal(existsSync(join(root, 'automation')), false);
  assert.equal(readFileSync(join(config, 'project.config.ts'), 'utf8'), settings);
});

test('rejects ambiguity, traversal, invalid identifiers and Windows reserved names', t => {
  const { root, args } = fixture(t);
  for (const input of [[], ['--help', ...args('page')], [...args('page'), '--name=duplicate'],
    [...args('page'), '--other=value'], [...args('page'), '--dry-run', '--dry-run'], [...args('page'), '--'],
    args('unknown'), args('page', '../escape'), args('page', 'app', 'C:/path'), args('page', 'nul'), args('page', 'all'),
    args('data', 'app', 'com4'), args('fixture', 'app', 'UpperCase'), args('page', 'app', '1page'),
    args('page', 'app', 'a--b'), args('utility', 'app', 'class'), args('utility', 'app', 'require')]) {
    assert.throws(() => generate(input, root), /Use |Specify |Choose |must be/);
  }
  assert.deepEqual(readdirSync(root), []);
  assert.match(generate(args('data', 'banking_v2'), root), /automation\/test-data\/banking_v2\//);
});

test('preserves existing files and rejects linked target directories and linked files', t => {
  const { root, run } = fixture(t);
  run('data');
  const target = join(root, 'automation/test-data/field-records/record-2-view.json');
  writeFileSync(target, '{"keep":true}\n');
  assert.throws(() => run('data'), /already exists/);
  assert.equal(readFileSync(target, 'utf8'), '{"keep":true}\n');
  const outside = join(root, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(root, 'automation/pages'), 'junction');
  assert.throws(() => run('page'), /without symbolic links or junctions/);
  assert.deepEqual(readdirSync(outside), []);
  const directory = join(root, 'automation/components/field-records');
  mkdirSync(directory, { recursive: true });
  symlinkSync(outside, join(directory, 'record-2-view.component.ts'), 'junction');
  assert.throws(() => run('component'), /already exists/);
});

test('concurrent CLI runs targeting the same file have exactly one winner', async t => {
  const { root, args } = fixture(t);
  const dir = join(root, 'framework/utilities');
  mkdirSync(dir, { recursive: true });
  const cli = join(dir, 'generate.mjs');
  copyFileSync(new URL('./generate.mjs', import.meta.url), cli);
  const results = await Promise.all(Array.from({ length: 4 }, () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args('utility')], { cwd: root });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, output }));
  })));
  assert.equal(results.filter(result => result.code === 0).length, 1);
  for (const result of results.filter(item => item.code !== 0)) assert.match(result.output, /already exists/);
  assert.match(readFileSync(join(root, 'automation/utilities/field-records/record-2-view.ts'), 'utf8'), /export function record2View/);
});
