const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const project = require('../configuration/project.cjs');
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

function publishAllure(staging, output, rename = renameSync) {
  const delays = [50, 100, 200, 400];
  const timer = new Int32Array(new SharedArrayBuffer(4));
  function move(from, to) {
    for (let attempt = 0; ; attempt++) {
      try {
        rename(from, to);
        return;
      } catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt === delays.length) throw error;
        Atomics.wait(timer, 0, 0, delays[attempt]);
      }
    }
  }
  const backup = staging + '-previous';
  let backedUp = false;
  try {
    mkdirSync(dirname(output), { recursive: true });
    if (existsSync(output)) {
      move(output, backup);
      backedUp = true;
    }
    move(staging, output);
  } catch (error) {
    let recovery = '';
    if (backedUp) {
      try {
        move(backup, output);
      } catch {
        recovery = ` Previous report retained at "${backup}".`;
      }
    }
    throw new Error(`Could not publish Allure report (${error.code ?? 'filesystem error'}). Generated report retained at "${staging}".` +
      recovery + ' Close programs using the report directory and retry generation for the same execution.', { cause: error });
  }
  if (backedUp) {
    try {
      rmSync(backup, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      console.warn(`Allure report published. Could not remove previous report at "${backup}".`);
    }
  }
}

function execute(operation, run, launchCli = launch, rename) {
  if (operation === 'clean') return clean(run);
  if (operation === 'html') {
    const html = artifact(run, paths.html);
    reportIndex(html, 'Playwright HTML');
    assertArtifactTree(html);
    return launchCli(require.resolve('@playwright/test/cli'), ['show-report', html]);
  }
  const allure = require.resolve('allure-commandline/package.json');
  const cli = resolve(dirname(allure), 'bin/allure');
  const output = artifact(run, paths.reports, 'allure');
  if (operation !== 'allure-open') {
    const raw = artifact(run, paths.allureResults);
    assertArtifactTree(output);
    if (!hasAllureResults(run)) {
      throw new Error('Allure raw results unavailable for the selected execution.');
    }
    // A generator can outlive this process. Give it a private destination so it
    // cannot change the published report after a later command recovers the lock.
    const staging = mkdtempSync(artifact(run, '.allure-staging-'));
    let status;
    let generated = false;
    try {
      status = launchCli(cli, ['generate', raw, '--clean', '--output', staging]);
      if (status === 0) {
        reportIndex(staging, 'Allure');
        assertArtifactTree(staging);
        generated = true;
        publishAllure(staging, output, rename);
      }
    } finally {
      if (!generated) rmSync(staging, { recursive: true, force: true, maxRetries: 3 });
    }
    if (status !== 0 || operation === 'allure-generate') return status;
  }
  reportIndex(output, 'Allure');
  assertArtifactTree(output);
  return launchCli(cli, ['open', output]);
}

module.exports = { execute, hasAllureResults, publishAllure };

if (require.main === module) {
  try {
    const [operation, ...args] = process.argv.slice(2);
    if (!['html', 'allure', 'allure-generate', 'allure-open', 'clean'].includes(operation)) throw new Error('Unknown report command.');
    const { id } = runArguments(args);
    const run = process.env.QA_CORTEX_HOSTED_REPORT === '1' ? selectHostedRun(id) : selectRun(id);
    const release = lockArtifacts(run);
    try {
      process.exitCode = execute(operation, run) ?? 0;
    } finally {
      release();
    }
  } catch (error) {
    console.error(error instanceof SyntaxError ? 'Invalid report metadata JSON.' : error.message);
    process.exitCode = 1;
  }
}
