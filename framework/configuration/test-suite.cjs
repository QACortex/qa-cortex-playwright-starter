
const { spawn } = require('node:child_process');
const { constants } = require('node:os');
const { parseArgs } = require('node:util');
const project = require('./project.cjs');
const { root, settings, resolveApplication } = project;
const { allocateRun, finishRun } = require('./independent-run.cjs');

const [suite, ...extra] = process.argv.slice(2);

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
const application = resolveApplication(applicationOptions[0]?.value);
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

// Opt in while report commands and hosted consumers still use the legacy paths.
const isolated = process.env.QA_CORTEX_ISOLATE_RUN === '1' && !project.gateStage();
const managed = isolated && !isList && !hasOption('help', 'h');
const reporters = tokens.filter(token => token.kind === 'option' && token.name === 'reporter');
const customReporter = reporters.length > 0 && (!isList || reporters.some(token => token.value !== 'list'));
if (isolated && (customReporter || hasOption('output', 'add-reporter', 'ui', 'ui-host', 'ui-port', 'last-failed', 'last-failed-file'))) {
  throw new Error('Isolated suite runs use framework artifact paths, reporters and non-interactive execution.');
}
if (managed) project.loadLocalEnvironment();
const run = managed ? allocateRun({
  suite, application: application?.id ?? null, browsers: hasOption('project') ? null : suites[suite].browsers,
}) : null;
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
  ...(isolated && isList && !reporters.length ? ['--reporter=list'] : []),
  ...forwarded,
], {
  cwd: root,
  env: {
    ...process.env,
    ...managedEnvironment,
    ...(run && { QA_CI_RUNTIME_DIAGNOSTICS: '1' }),
    QA_CORTEX_RUN_ID: run?.runId ?? '',
    QA_TEST_SUITE: suite,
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
  if (run) {
    try {
      await finishRun(run.runId, { code, signal: signal ?? requestedSignal });
    } catch {
      console.error('Could not finalize independent run metadata. Check the run directory.');
      if (process.exitCode === 0) process.exitCode = 1;
    }
  }
});
