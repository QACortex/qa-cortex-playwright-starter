const { spawnSync } = require('node:child_process');
const { appendFileSync, readdirSync, rmSync } = require('node:fs');
const { dirname, relative, resolve, sep } = require('node:path');
const project = require('../configuration/project.cjs');
const generations = require('./allure-generations.cjs');
const { artifact, assertArtifactFile, assertArtifactTree, lockArtifacts, runArguments, selectHostedRun, selectRun } =
  require('../configuration/run-selection.cjs');

const { paths } = project.defaults.reporting;

function launch(cli, args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: project.root, stdio: 'inherit' });
  if (result.error) throw new Error('Could not launch the report command.');
  return result.status ?? 1;
}

function reportIndex(path, name) {
  try {
    assertArtifactFile(resolve(path, 'index.html'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`${name} report unavailable for the selected execution.`, { cause: error });
    throw error;
  }
}

function clean(run) {
  if (run && run.status !== 'completed') throw new Error('Only a completed independent run can be cleaned.');
  const targets = [paths.reports, paths.testResults, paths.allureResults, 'dashboard'].map(path => artifact(run, path));
  for (const target of targets) assertArtifactTree(target);
  for (const target of targets) rmSync(target, { recursive: true, force: true });
}

function hasAllureResults(run) {
  const raw = artifact(run, paths.allureResults);
  assertArtifactTree(raw);
  try {
    return readdirSync(raw, { withFileTypes: true })
      .some(entry => entry.isFile() && entry.name.endsWith('-result.json'));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function execute(operation, run, launchCli = launch) {
  if (operation === 'clean') return clean(run);
  if (operation === 'html') {
    const html = artifact(run, paths.html);
    reportIndex(html, 'Playwright HTML');
    assertArtifactTree(html);
    return launchCli(require.resolve('@playwright/test/cli'), ['show-report', html]);
  }
  const allure = require.resolve('allure-commandline/package.json');
  const cli = resolve(dirname(allure), 'bin/allure');
  const reports = artifact(run, paths.reports);
  let output;
  if (operation !== 'allure-open') {
    const raw = artifact(run, paths.allureResults);
    if (!hasAllureResults(run)) {
      throw new Error('Allure raw results unavailable for the selected execution.');
    }
    let directory;
    try {
      directory = generations.begin(reports);
    } catch (error) {
      throw generations.generationError('create', reports, error);
    }
    const status = launchCli(cli, ['generate', raw, '--clean', '--output', directory]);
    if (status !== 0) return status;
    generations.complete(reports, directory);
    output = directory;
    if (operation === 'allure-generate') {
      if (process.env.QA_CORTEX_HOSTED_REPORT === '1' && process.env.PRIVATE_DIAGNOSTICS === 'true' && process.env.GITHUB_OUTPUT) {
        appendFileSync(process.env.GITHUB_OUTPUT, 'allure_html_path=' + relative(project.root, output).split(sep).join('/') + '\n');
      }
      return status;
    }
  }
  output ??= generations.resolveReport(reports);
  if (!output) throw new Error('Allure report unavailable for the selected execution. Run report:allure:generate for that execution.');
  reportIndex(output, 'Allure');
  assertArtifactTree(output);
  return launchCli(cli, ['open', output]);
}

module.exports = { execute, hasAllureResults };

if (require.main === module) {
  try {
    const [operation, ...args] = process.argv.slice(2);
    if (!['html', 'allure', 'allure-generate', 'allure-open', 'clean'].includes(operation)) throw new Error('Unknown report command.');
    const { id } = runArguments(args);
    const run = process.env.QA_CORTEX_HOSTED_REPORT === '1' ? selectHostedRun(id) : selectRun(id);
    const release = operation === 'allure-open' ? null : lockArtifacts(run);
    try {
      process.exitCode = execute(operation, run) ?? 0;
    } finally {
      release?.();
    }
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid report metadata JSON.' : error.message);
    process.exitCode = 1;
  }
}
