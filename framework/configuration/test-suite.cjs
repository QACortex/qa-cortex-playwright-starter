
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');
const { settings } = require('./project.cjs');

const [suite, ...extra] = process.argv.slice(2);

const { suites } = settings.execution;
if (!Object.hasOwn(suites, suite)) {
  throw new Error('Choose a suite: ' + Object.keys(suites).join(', ') + '.');
}
const { browsers, workers } = suites[suite];

if (extra.some(flag => /^(?:--(?:project|workers|grep(?:-invert)?)(?:=|$)|-[gj])/.test(flag))) {
  throw new Error('Suite selection, browser, and worker count are fixed by this command.');
}

const grep = suite === 'all'
  ? []
  : ['--grep', '@' + suite + '\\b'];

const projects = browsers.map(
  browser => '--project=' + browser
);

const result = spawnSync(process.execPath, [
  require.resolve('@playwright/test/cli'),
  'test',
  ...grep,
  ...extra,
  ...projects,
  '--workers=' + workers,
], {
  cwd: resolve(__dirname, '../..'),
  env: {
    ...process.env,
    QA_TEST_SUITE: suite,
  },
  stdio: 'inherit',
});

if (result.error) {
  console.error('Could not start Playwright:', result.error.message);
}

process.exitCode = result.status ?? 1;
