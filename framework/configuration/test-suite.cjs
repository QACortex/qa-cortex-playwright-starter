
const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

const [suite, ...extra] = process.argv.slice(2);

const workers = {
  smoke: 1,
  sanity: 1,
  regression: 2,
  all: 2,
};

const browsers = {
  smoke: ['chromium'],
  sanity: ['chromium'],
  regression: ['chromium', 'firefox', 'webkit'],
  all: ['chromium', 'firefox', 'webkit'],
};

if (!Object.hasOwn(workers, suite)) {
  throw new Error('Choose smoke, sanity, regression, or all.');
}

if (extra.some(flag => /^(?:--(?:project|workers|grep(?:-invert)?)(?:=|$)|-[gj])/.test(flag))) {
  throw new Error('Suite selection, browser, and worker count are fixed by this command.');
}

const grep = suite === 'all'
  ? []
  : ['--grep', '@' + suite + '\\b'];

const projects = browsers[suite].map(
  browser => '--project=' + browser
);

const result = spawnSync(process.execPath, [
  require.resolve('@playwright/test/cli'),
  'test',
  ...grep,
  ...extra,
  ...projects,
  '--workers=' + workers[suite],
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
