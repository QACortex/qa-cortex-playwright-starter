
const { spawn } = require('node:child_process');
const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs');
const { constants } = require('node:os');
const { dirname } = require('node:path');
const { parseArgs } = require('node:util');
// Selection refusals print one concise line until Playwright starts.
const acceptRefusals = require('./cli-errors.cjs').reportStartupRefusals();
const project = require('./project.cjs');
const { root, settings, resolveApplication } = project;
const { allocateRun, finishRun } = require('./independent-run.cjs');
const { artifact, fingerprintSelection, hostedIdentity, lockArtifacts, readArtifactJson, runArguments, selectRun } = require('./run-selection.cjs');

const [command, ...args] = process.argv.slice(2);
const rerun = command === '--failed';
const fresh = command === '--fresh';
const selection = rerun ? runArguments(args, { allowPositionals: true }) : null;
const source = selection ? selectRun(selection.id) : null;
if (source) project.resolveEnvironment({ ENV: source.environment });
const suite = source?.suite ?? (fresh || rerun || command === '--default' ? project.defaultSuite : command);
const extra = selection?.remaining ?? args;

const suiteSettings = project.resolveSuite(suite);
if (!suiteSettings) throw new Error('Specify a suite with npm run test:suite -- <suite>.');
const legacyUnfiltered = rerun && !source && !suiteSettings.grep;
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
// Only known non-selecting overrides can accompany a full-suite invocation.
const selectionFilters = ['grep', 'grep-invert', 'shard', 'test-list', 'test-list-invert', 'only-changed', 'last-failed'];
const suiteOptions = ['app', 'project', 'workers', 'retries', 'repeat-each', 'timeout', 'global-timeout',
  'headed', 'trace', 'pass-with-no-tests', 'forbid-only', 'fail-on-flaky-tests', 'quiet'];
function classifySelection() {
  if (rerun || hasOption(...selectionFilters) || tokens.some(token => token.kind === 'option' &&
      (token.name === 'x' || token.name === 'max-failures' && token.value !== '0'))) return 'filtered';
  let variadicProjects = false;
  let ambiguous = false;
  for (const token of tokens) {
    if (token.kind === 'positional') {
      if (!variadicProjects) return 'filtered';
      ambiguous = true;
    } else {
      // Playwright accepts more browser names after --project. The generic
      // parser cannot distinguish those tokens from file filters.
      variadicProjects = token.kind === 'option' && token.name === 'project';
    }
  }
  if (ambiguous) return 'unknown';
  if (tokens.some(token => token.kind === 'option' && !suiteOptions.includes(token.name) &&
      !(token.name === 'max-failures' && token.value === '0'))) return 'unknown';
  return 'suite';
}
const applicationOptions = tokens.filter(token => token.kind === 'option' && token.name === 'app');
if (applicationOptions.length > 1 || (applicationOptions.length && !applicationOptions[0].value)) {
  throw new Error('Specify one application as --app=<id>.');
}
const application = resolveApplication(source?.application ?? applicationOptions[0]?.value);
const selectionFingerprint = fingerprintSelection(suiteSettings, application?.id);
if (source && source.selectionFingerprint !== selectionFingerprint) {
  throw new Error('Cannot verify the source run’s suite and application selection. Run the source suite again to create compatible failure state.');
}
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

const gate = project.gateStage();
if (gate && (fresh || rerun)) throw new Error('Fresh runs and failed-test reruns are independent executions.');
const isolated = !gate;
const managed = isolated && !isList && !hasOption('help', 'h');
const hosted = managed && process.env.QA_CORTEX_HOSTED_SUITE === '1'
  ? { ...hostedIdentity(process.env), demoApproved: process.env.QA_CORTEX_HOSTED_DEMO_APPROVED === 'true' }
  : undefined;
const reporters = tokens.filter(token => token.kind === 'option' && token.name === 'reporter');
if (managed && (reporters.length || hasOption('output', 'add-reporter', 'ui', 'ui-host', 'ui-port', 'debug', 'last-failed', 'last-failed-file'))) {
  throw new Error('Isolated suite runs use framework artifact paths, reporters and non-interactive execution.');
}
if (rerun && (isList || hasOption('help', 'h', 'last-failed', 'last-failed-file', 'pass-with-no-tests'))) {
  throw new Error('Use test:failed to execute recorded failures. Use a suite command for discovery.');
}
if (source?.status === 'running') {
  throw new Error('The source run is still running or did not finalize, so its failures cannot be replayed. Run npm run doctor to check whether it is active or orphaned. See docs/troubleshooting.md#unfinalised-executions.');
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
  release();
}
if (managed) project.loadLocalEnvironment();
const run = managed ? allocateRun({
  suite, application: application?.id ?? null, browsers: source?.browsers ?? (hasOption('project') ? null : suiteSettings.browsers),
  sourceRunId: source?.runId, repeatEach, selectionScope: classifySelection(), selectionFingerprint, hosted, rerun,
  env: source ? { ENV: source.environment } : process.env,
}) : null;
const failureFile = rerun && artifact(run, project.defaults.reporting.paths.testResults, '.last-run.json');
if (rerun) {
  project.assertArtifactPath(failureFile, false);
  mkdirSync(dirname(failureFile), { recursive: true });
  writeFileSync(failureFile, JSON.stringify(failureState), { flag: 'wx' });
}
const managedEnvironment = isolated ? {
  PLAYWRIGHT_JSON_OUTPUT_FILE: '', PLAYWRIGHT_JSON_OUTPUT_DIR: '', PLAYWRIGHT_JSON_OUTPUT_NAME: '',
  PLAYWRIGHT_JUNIT_OUTPUT_FILE: '', PLAYWRIGHT_JUNIT_OUTPUT_DIR: '', PLAYWRIGHT_JUNIT_OUTPUT_NAME: '',
  PLAYWRIGHT_HTML_OUTPUT_DIR: '', PLAYWRIGHT_HTML_REPORT: '', PLAYWRIGHT_HTML_ATTACHMENTS_BASE_URL: '',
  PLAYWRIGHT_HTML_OPEN: 'never', PLAYWRIGHT_LAST_RUN_OUTPUT_FILE: '',
  PWDEBUG: '', PWTEST_WATCH: '',
} : {};
if (run) console.log(`Independent run: ${run.runId}`);
if (hosted && process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `managed_run_id=${run.runId}\n`);
}

acceptRefusals();
const child = spawn(process.execPath, [
  require.resolve('@playwright/test/cli'),
  'test',
  ...(rerun ? ['--last-failed', '--last-failed-file', failureFile] : []),
  ...(source ? [...source.browsers.map(browser => '--project=' + browser),
    '--repeat-each=' + repeatEach] : []),
  ...(legacyUnfiltered && !hasOption('project')
    ? suiteSettings.browsers.map(browser => '--project=' + browser) : []),
  ...(legacyUnfiltered && !hasOption('workers') ? ['--workers=' + suiteSettings.workers] : []),
  ...(isolated && isList && !reporters.length ? ['--reporter=list'] : []),
  ...forwarded,
], {
  cwd: root,
  env: {
    ...process.env,
    ...managedEnvironment,
    ...(source && { ENV: source.environment }),
    ...(hosted && { GITHUB_OUTPUT: '', QA_CORTEX_HOSTED_SUITE: '1', QA_CORTEX_HOSTED_DEMO_APPROVED: '' }),
    ...(run && { QA_CI_RUNTIME_DIAGNOSTICS: '1' }),
    QA_CORTEX_RUN_ID: run?.runId ?? '',
    QA_TEST_SUITE: legacyUnfiltered ? '' : suite,
    QA_TEST_APPLICATION: application?.id ?? '',
  },
  stdio: 'inherit',
});

let requestedSignal;
const handlers = new Map(['SIGINT', 'SIGTERM'].map(signal => [signal, () => {
  requestedSignal = signal;
  // Windows broadcasts console Ctrl+C to the attached children. Sending
  // SIGINT with child.kill would force-terminate Playwright before it can report.
  if (process.platform !== 'win32' || signal !== 'SIGINT') child.kill(signal);
}]));
for (const [signal, handler] of handlers) process.on(signal, handler);
child.once('error', error => console.error('Could not start Playwright:', error.message));
child.once('close', async (code, signal) => {
  for (const [name, handler] of handlers) process.off(name, handler);
  const interruption = requestedSignal ?? signal;
  process.exitCode = interruption ? 128 + (constants.signals[interruption] ?? 0) : code ?? 1;
  if (run) {
    try {
      const summary = await finishRun(run.runId, { code, signal: signal ?? requestedSignal });
      if (summary.status === 'aborted') {
        console.error(source ? 'Rerun did not execute recorded tests. If test identities changed, run the source suite again.' :
          'Independent outcome unavailable. Check reporter output and run storage. Latest was not advanced.');
        if (process.exitCode === 0) process.exitCode = 1;
      }
    } catch (error) {
      console.error(error.code === 'LATEST_UPDATE_FAILED' ? error.message :
        'Could not finalize independent run metadata (' + (error.code ?? 'I/O') + '). Check run storage and locks. Latest was not advanced.');
      if (process.exitCode === 0) process.exitCode = 1;
    }
  }
});
