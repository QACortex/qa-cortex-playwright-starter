
const { spawn } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const { constants } = require('node:os');
const { dirname } = require('node:path');
const { parseArgs } = require('node:util');
const project = require('./project.cjs');
const { root, settings, resolveApplication } = project;
const { allocateRun, finishRun } = require('./independent-run.cjs');
const { artifact, lockArtifacts, readArtifactJson, runArguments, selectRun } = require('./run-selection.cjs');

const [command, ...args] = process.argv.slice(2);
const rerun = command === '--failed';
const fresh = command === '--fresh';
const selection = rerun ? runArguments(args, { allowPositionals: true }) : null;
const source = selection ? selectRun(selection.id) : null;
const suite = source?.suite ?? (fresh || rerun ? 'all' : command);
const extra = selection?.remaining ?? args;

const { suites } = settings.execution;
if (!Object.hasOwn(suites, suite)) {
  throw new Error('Choose a suite: ' + Object.keys(suites).join(', ') + '.');
}
// Only inspect options that affect suite safety or that Playwright parses as numbers.
// Forward the original arguments so Playwright handles selection, wildcards and help.
const numericOptions = { workers: 1, 'repeat-each': 1, retries: 0, timeout: 0, 'global-timeout': 0, 'max-failures': 0 };
const valueOptions = [
  ...Object.keys(numericOptions), 'app', 'config', 'browser', 'project', 'grep', 'grep-invert',
  'output', 'reporter', 'add-reporter', 'last-failed-file', 'run-agents', 'shard',
  'test-list', 'test-list-invert', 'trace', 'tsconfig', 'ui-host', 'ui-port', 'update-source-method',
];
const options = Object.fromEntries(valueOptions.map(name => [name, { type: 'string' }]));
for (const [name, short] of Object.entries({ config: 'c', workers: 'j', grep: 'g', 'grep-invert': 'G' })) {
  options[name].short = short;
}
const { tokens } = parseArgs({ args: extra, options, tokens: true, strict: false, allowPositionals: true });
const isList = tokens.some(token => token.kind === 'option' && token.name === 'list');
const hasOption = (...names) => tokens.some(token => token.kind === 'option' && names.includes(token.name));
const applicationOptions = tokens.filter(token => token.kind === 'option' && token.name === 'app');
if (applicationOptions.length > 1 || (applicationOptions.length && !applicationOptions[0].value)) {
  throw new Error('Specify one application as --app=<id>.');
}
const application = resolveApplication(source?.application ?? applicationOptions[0]?.value);
if (application && tokens.some(token => token.kind === 'option' && token.name === 'pass-with-no-tests')) {
  throw new Error('Application selection requires matching tests. Remove --pass-with-no-tests.');
}
const appToken = applicationOptions[0];
const forwarded = appToken ? extra.filter((_, index) => index !== appToken.index &&
  (appToken.inlineValue || index !== appToken.index + 1)) : extra;
if (isList && tokens.some(token => token.kind === 'option' && ['ui', 'ui-host', 'ui-port'].includes(token.name))) {
  throw new Error('Use --list for discovery or --ui for interactive execution.');
}
const seen = new Set();
for (const token of tokens) {
  if (token.kind !== 'option') continue;
  const { name, rawName, value } = token;
  if (name === 'config') throw new Error('Suite commands use playwright.config.ts. Use npx playwright test --config for a separate config.');
  if (name === 'browser') throw new Error('Use --project to select a configured browser with a suite command.');
  if (value === '--list' && !token.inlineValue) {
    throw new Error(`Pass a value to ${rawName} before --list, or use an inline value.`);
  }
  const numeric = Object.hasOwn(numericOptions, name);
  const single = numeric || name === 'grep' || name === 'grep-invert' || name === 'x';
  if (single) {
    const key = name === 'x' ? 'max-failures' : name;
    if (seen.has(key)) throw new Error(`Specify --${key} only once.`);
    seen.add(key);
  }
  if (!numeric || value === undefined) continue; // Playwright supplies missing-argument errors.
  const percentage = name === 'workers' && value.endsWith('%');
  const digits = percentage ? value.slice(0, -1) : value;
  if (!/^\d+$/.test(digits) || !Number.isSafeInteger(Number(digits)) || Number(digits) < numericOptions[name]) {
    const expected = name === 'workers' ? 'a positive integer or percentage' :
      numericOptions[name] === 0 ? 'a non-negative integer' : 'a positive integer';
    throw new Error(`Invalid ${rawName}: expected ${expected}.`);
  }
}

// Keep ordinary and hosted suites on their existing paths until hosted migration.
const gate = project.gateStage();
if (gate && (fresh || rerun)) throw new Error('Fresh runs and failed-test reruns are independent executions.');
const isolated = Boolean(!gate && (fresh || source || (process.env.QA_CORTEX_ISOLATE_RUN === '1' && !rerun)));
const managed = isolated && !isList && !hasOption('help', 'h');
const reporters = tokens.filter(token => token.kind === 'option' && token.name === 'reporter');
const customReporter = reporters.length > 0 && (!isList || reporters.some(token => token.value !== 'list'));
if (isolated && (customReporter || hasOption('output', 'add-reporter', 'ui', 'ui-host', 'ui-port', 'debug', 'last-failed', 'last-failed-file'))) {
  throw new Error('Isolated suite runs use framework artifact paths, reporters and non-interactive execution.');
}
if (rerun && (isList || hasOption('help', 'h', 'last-failed', 'last-failed-file', 'pass-with-no-tests'))) {
  throw new Error('Use test:failed to execute recorded failures. Use a suite command for discovery.');
}
if (source && (source.status !== 'completed' || !source.browsers?.length ||
    source.browsers.some(browser => !settings.execution.browsers.includes(browser)))) {
  throw new Error('The source must be a completed run with compatible browser selection.');
}
if (source && (tokens.some(token => token.kind === 'positional') ||
    hasOption('app', 'project', 'grep', 'grep-invert', 'repeat-each', 'shard', 'test-list', 'test-list-invert'))) {
  throw new Error('A managed failed-test rerun uses the source run’s recorded test selection.');
}
let failureState;
let releaseLegacy;
let repeatEach = Number(tokens.find(token => token.kind === 'option' && token.name === 'repeat-each')?.value ?? 1);
if (rerun) {
  const { paths } = project.defaults.reporting;
  const release = lockArtifacts(source);
  try {
    const native = readArtifactJson(artifact(source, paths.testResults, '.last-run.json'));
    if (!['passed', 'failed', 'timedout', 'interrupted'].includes(native?.status) ||
        !Array.isArray(native.failedTests) || native.failedTests.some(id => typeof id !== 'string' || !/^[a-f0-9]{20}-[a-f0-9]{20}$/.test(id))) {
      throw new Error('Incompatible Playwright failure state. Run the suite again to create compatible state.');
    }
    if (!native.failedTests.length) throw new Error('The selected execution contains no failed tests.');
    failureState = native;
    if (source) {
      const report = source.repeatEach === undefined ? readArtifactJson(artifact(source, paths.json)) : null;
      repeatEach = source.repeatEach ?? Math.max(1, ...(report.config?.projects ?? []).map(entry => entry.repeatEach ?? 1));
      if (!Number.isSafeInteger(repeatEach) || repeatEach < 1) throw new Error('Incompatible repeat selection.');
    }
  } catch (error) {
    release();
    if (error instanceof SyntaxError) {
      console.error('Playwright failure state or required report metadata is invalid. Run the suite again.');
      process.exit(1);
    }
    if (error.code === 'ENOENT') {
      throw new Error('Playwright failure state or required report metadata is missing or unreadable. Run the suite again.', { cause: error });
    }
    throw error;
  }
  if (source) release();
  else releaseLegacy = release;
}
if (managed) project.loadLocalEnvironment();
const run = managed ? allocateRun({
  suite, application: application?.id ?? null, browsers: source?.browsers ?? (hasOption('project') ? null : suites[suite].browsers),
  sourceRunId: source?.runId, repeatEach, env: source ? { ENV: source.environment } : process.env,
}) : null;
const failureFile = rerun && artifact(run, project.defaults.reporting.paths.testResults, '.last-run.json');
if (source) {
  project.assertArtifactPath(failureFile, false);
  mkdirSync(dirname(failureFile), { recursive: true });
  writeFileSync(failureFile, JSON.stringify(failureState), { flag: 'wx' });
}
if (!gate && !managed && !isList && !hasOption('help', 'h') && !releaseLegacy) releaseLegacy = lockArtifacts(null);
const managedEnvironment = isolated ? {
  PLAYWRIGHT_JSON_OUTPUT_FILE: '', PLAYWRIGHT_JSON_OUTPUT_DIR: '', PLAYWRIGHT_JSON_OUTPUT_NAME: '',
  PLAYWRIGHT_JUNIT_OUTPUT_FILE: '', PLAYWRIGHT_JUNIT_OUTPUT_DIR: '', PLAYWRIGHT_JUNIT_OUTPUT_NAME: '',
  PLAYWRIGHT_HTML_OUTPUT_DIR: '', PLAYWRIGHT_HTML_REPORT: '', PLAYWRIGHT_HTML_ATTACHMENTS_BASE_URL: '',
  PLAYWRIGHT_HTML_OPEN: 'never', PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: '',
  PWDEBUG: '', PWTEST_WATCH: '',
} : {};
if (run) console.log(`Independent run: ${run.runId}`);

const child = spawn(process.execPath, [
  require.resolve('@playwright/test/cli'),
  'test',
  ...(rerun ? ['--last-failed', '--last-failed-file', failureFile] : []),
  ...(source ? [...source.browsers.map(browser => '--project=' + browser),
    '--repeat-each=' + repeatEach] : []),
  ...(isolated && isList && !reporters.length ? ['--reporter=list'] : []),
  ...forwarded,
], {
  cwd: root,
  env: {
    ...process.env,
    ...managedEnvironment,
    ...(source && { ENV: source.environment }),
    ...(run && { QA_CI_RUNTIME_DIAGNOSTICS: '1' }),
    QA_CORTEX_RUN_ID: run?.runId ?? '',
    QA_TEST_SUITE: rerun && !source ? '' : suite,
    QA_TEST_APPLICATION: application?.id ?? '',
  },
  stdio: 'inherit',
});

let requestedSignal;
const handlers = new Map(['SIGINT', 'SIGTERM'].map(signal => [signal, () => {
  requestedSignal = signal;
  child.kill(signal);
}]));
for (const [signal, handler] of handlers) process.on(signal, handler);
child.once('error', error => console.error('Could not start Playwright:', error.message));
child.once('close', async (code, signal) => {
  for (const [name, handler] of handlers) process.off(name, handler);
  process.exitCode = code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1);
  if (releaseLegacy) {
    try { releaseLegacy(); } catch { console.error('Could not release legacy report lock. See docs/reporting.md.'); }
  }
  if (run) {
    try {
      const summary = await finishRun(run.runId, { code, signal: signal ?? requestedSignal });
      if (source && summary.status === 'aborted') {
        console.error('Rerun did not execute recorded tests. If test identities changed, run the source suite again.');
      }
    } catch (error) {
      console.error(error.message.startsWith('Latest-run pointer is locked') ? error.message :
        'Could not finalize independent run metadata. Check the run directory.');
      if (process.exitCode === 0) process.exitCode = 1;
    }
  }
});
