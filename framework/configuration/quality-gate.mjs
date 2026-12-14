import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { replaceJson } from './replace-json.cjs';
import { createRequire } from 'node:module';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import project from './project.cjs';
import { handoffGate } from './gate-handoff.mjs';
import { allocateGate, commitGate } from './gate-terminal.mjs';
import executionOwner from './execution-owner.cjs';
import runSelection from './run-selection.cjs';
import executionGit from './execution-git.cjs';
import { emptyCounts, evaluateStage, fingerprintTestPopulation, gateAccounting, readTestInstances } from './gate-results.mjs';
import { buildGateDashboard } from '../dashboard/build-dashboard.mjs';
import { recoveryGuidance } from '../dashboard/dashboard-cli.mjs';
import { demoCredentialsApproved, preparePublicSuiteInputs } from '../security/public-reports.mjs';
import { publicationPolicy } from '../security/publication-policy.mjs';
import { createRuntimeRunId } from '../utilities/data-export.mts';
import suitePreflight from './suite-preflight.cjs';
import allureGenerations from '../reporting/allure-generations.cjs';
import cliErrors from './cli-errors.cjs';

const require = createRequire(import.meta.url);
const { paths } = project.defaults.reporting;
const relativePath = (base, target) => relative(base, target).replaceAll('\\', '/');
const safeCliEnvironment = {
  PLAYWRIGHT_JSON_OUTPUT_FILE: '', PLAYWRIGHT_JSON_OUTPUT_DIR: '', PLAYWRIGHT_JSON_OUTPUT_NAME: '',
  PLAYWRIGHT_JUNIT_OUTPUT_FILE: '', PLAYWRIGHT_JUNIT_OUTPUT_DIR: '', PLAYWRIGHT_JUNIT_OUTPUT_NAME: '',
  PLAYWRIGHT_HTML_OUTPUT_DIR: '', PLAYWRIGHT_HTML_REPORT: '', PLAYWRIGHT_HTML_ATTACHMENTS_BASE_URL: '',
  PLAYWRIGHT_HTML_OPEN: 'never', PWDEBUG: '', PWTEST_WATCH: '', FORCE_COLOR: '0',
};

// Gate selection refusals print one concise line until the gate is allocated.
const acceptRefusals = cliErrors.reportStartupRefusals();
const [strategy, ...extra] = process.argv.slice(2);
if (extra.length) {
  throw new Error('Use npm run gate -- <gate> without execution overrides.');
}
const sequence = project.resolveGate(strategy);
const policy = project.qualityGates;
project.loadLocalEnvironment();
if ([process.env.SELECTED_APPLICATION, process.env.QA_TEST_APPLICATION].some(id => id && id !== 'all')) {
  throw new Error('Quality gates require all applications. Use an independent suite for application selection.');
}
const { name: environment, label: environmentLabel } = project.resolveEnvironment();
const runId = 'gate-' + randomUUID().replaceAll('-', '');
const root = project.gatePath(runId);
const summaryPath = resolve(root, 'summary.json');
const summary = {
  hosted: process.env.GITHUB_ACTIONS === 'true' ? runSelection.hostedIdentity(process.env) : null,
  schemaVersion: 2, runId, strategy, environment, environmentLabel, configuredBrowsers: project.settings.execution.browsers, startedAt: new Date().toISOString(), endedAt: null,
  git: executionGit.captureExecutionGit(project.root, process.env, { describeWorkspace: true }),
  applicationSnapshot: runSelection.captureApplicationSnapshot(),
  frameworkVersion: project.frameworkVersion.version, configurationSchemaVersion: project.configurationSchemaVersion,
  durationMs: null, status: 'running', blockingStage: null, reason: null,
  policy: { failOnFlaky: policy.failOnFlaky, skipPolicy: policy.skipPolicy },
  sequence,
  stages: sequence.map(suite => ({
    suite, browsers: project.settings.execution.suites[suite].browsers, status: 'not-executed', startedAt: null, endedAt: null, durationMs: null,
    selectionFingerprint: runSelection.fingerprintSelection(project.resolveSuite(suite)),
    uniqueCases: null, planned: null, executed: 0, attempts: 0, retries: 0, unexpectedSkipped: 0,
    counts: emptyCounts(), exitCode: null, reason: null, artifacts: {},
  })),
};
// Record the owning process outside the gate's evidence so an unfinalised gate can be classified later.
const releaseOwner = executionOwner.claimExecution('quality-gates', runId);
try {
  allocateGate(summary);
} catch (error) {
  releaseOwner();
  throw error;
}
acceptRefusals();
const cases = new Set();
const decisions = new Map();
const hosted = process.env.GITHUB_ACTIONS === 'true';
const privateDiagnostics = process.env.PRIVATE_DIAGNOSTICS === 'true';
const publicationAllowed = hosted && Boolean(publicationPolicy) && project.isHostedPublication({ ...process.env, ENV: environment });
const mode = hosted ? privateDiagnostics ? 'internal' : publicationAllowed ? 'public' : 'local' : 'local';
let child;
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    interrupted = true;
    // Attached Windows children receive the same console Ctrl+C event.
    if (process.platform !== 'win32' || signal !== 'SIGINT') child?.kill(signal);
  });
}

function updateTotals() {
  summary.uniqueCases = summary.stages.every(stage => stage.planned !== null) ? cases.size : null;
  summary.planned = summary.stages.every(stage => stage.planned !== null)
    ? summary.stages.reduce((count, stage) => count + stage.planned, 0) : null;
  for (const key of ['executed', 'attempts', 'retries', 'unexpectedSkipped']) {
    summary[key] = summary.stages.reduce((count, stage) => count + stage[key], 0);
  }
  summary.counts = emptyCounts();
  for (const stage of summary.stages) for (const key of Object.keys(summary.counts)) summary.counts[key] += stage.counts[key];
  if (summary.endedAt) summary.accounting = gateAccounting(summary.stages);
}

let checkpointFailure;
let checkpointDigest;
function checkpoint() {
  updateTotals();
  try {
    replaceJson(summaryPath, summary);
    if (mode === 'internal') checkpointDigest = runSelection.reportDigest(JSON.stringify(summary, null, 2) + '\n');
  } catch (error) {
    checkpointFailure = error;
    throw error;
  }
}

function runNode(file, args, env, capture = false) {
  return new Promise((accept, reject) => {
    const stdio = capture ? ['ignore', 'pipe', hosted && !privateDiagnostics ? 'ignore' : 'inherit']
      : hosted && !privateDiagnostics ? 'ignore' : 'inherit';
    if (hosted) delete env.GITHUB_OUTPUT;
    child = spawn(process.execPath, [file, ...args], { cwd: project.root, env, stdio });
    const chunks = [];
    child.stdout?.on('data', chunk => chunks.push(chunk));
    child.once('error', reject);
    child.once('close', (code, signal) => {
      child = undefined;
      accept({ code: code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1), stdout: Buffer.concat(chunks).toString() });
    });
  });
}

function stageEnvironment(stage) {
  return {
    ...process.env, ...safeCliEnvironment, ENV: environment, SELECTED_SUITE: stage,
    QA_TEST_SUITE: stage, QA_CORTEX_GATE_RUN: runId, QA_CORTEX_GATE_STAGE: stage, QA_CORTEX_GATE_STAGE_RUN_ID: '',
  };
}

function block(stage, reason, interruptionPhase) {
  stage.reason = reason;
  stage.status = reason === 'interrupted' ? 'interrupted' : 'blocked';
  if (interruptionPhase && stage.status === 'interrupted') stage.interruptionPhase = interruptionPhase;
  summary.status = stage.status;
  summary.blockingStage = stage.suite;
  summary.reason = reason;
}

const launcher = fileURLToPath(new URL('./test-suite.cjs', import.meta.url));
const plans = new Map();
async function executeGate() {
  checkpoint();
  for (const stage of summary.stages) {
    if (interrupted) {
      block(stage, 'interrupted', 'discovery');
      break;
    }
    try {
      const env = stageEnvironment(stage.suite);
      suitePreflight.loadSuitePreflight()?.clearUnusedCredentials(stage.suite, env);
      const result = await runNode(launcher, [stage.suite, '--list', '--reporter=json', '--pass-with-no-tests'], env, true);
      if ([130, 143].includes(result.code)) interrupted = true;
      if (interrupted || result.code !== 0) throw new Error('Discovery failed.');
      const report = JSON.parse(result.stdout);
      const instances = readTestInstances(report);
      if (report.errors.length) throw new Error('Discovery reported errors.');
      const browsers = new Set([...instances.values()].map(test => test.projectName));
      const required = project.settings.execution.suites[stage.suite].browsers;
      if (instances.size && (browsers.size !== required.length || required.some(browser => !browsers.has(browser)))) {
        throw new Error('Discovery did not include every stage browser.');
      }
      const ids = new Set([...instances.values()].map(test => test.caseId));
      for (const id of ids) cases.add(id);
      stage.planned = instances.size;
      stage.plannedPopulationFingerprint = fingerprintTestPopulation(instances);
      stage.uniqueCases = ids.size;
      plans.set(stage.suite, instances);
    } catch {
      // Evaluate this discovery failure only if the stage is reached.
    }
    if (interrupted) {
      block(stage, 'interrupted', 'discovery');
      break;
    }
    checkpoint();
  }
  for (const stage of summary.status === 'interrupted' ? [] : summary.stages) {
    stage.startedAt = new Date().toISOString();
    stage.status = 'running';
    checkpoint();
    const started = Date.now();
    const env = stageEnvironment(stage.suite);
    const stagePath = project.gatePath(runId, stage.suite);
    try {
      if (interrupted) block(stage, 'interrupted', 'execution');
      else if (stage.planned === null) block(stage, 'discovery-error');
      else if (!stage.planned) block(stage, 'no-tests-discovered');
      else {
        project.assertArtifactPath(stagePath);
        mkdirSync(stagePath);
        try {
          const preflight = suitePreflight.loadSuitePreflight();
          preflight?.clearUnusedCredentials(stage.suite, env);
          await preparePublicSuiteInputs(stage.suite, env);
          preflight?.validate(stage.suite, env);
        } catch {
          console.error(`Credential validation failed for ${stage.suite}.`);
          block(stage, 'credential-error');
        }
        if (stage.status === 'running') {
          try {
            decisions.set(stage.suite, { approved: demoCredentialsApproved(env) });
          } catch {
            throw new Error('Public credential approval failed.');
          }
          stage.runId = createRuntimeRunId();
          env.QA_CORTEX_GATE_STAGE_RUN_ID = stage.runId;
          decisions.get(stage.suite).runId = stage.runId;
          checkpoint();
          const result = await runNode(launcher, [stage.suite], env);
          stage.exitCode = result.code;
          try {
            const report = JSON.parse(readFileSync(resolve(stagePath, paths.json), 'utf8'));
            if (report.config?.metadata?.environment !== environment) throw new Error('Unexpected result environment.');
            Object.assign(stage, evaluateStage(report, plans.get(stage.suite), result.code, policy));
            if (hosted) decisions.get(stage.suite).digest = runSelection.reportDigest(JSON.stringify(report));
            if (interrupted || stage.reason) block(stage, interrupted ? 'interrupted' : stage.reason, 'execution');
            else stage.status = 'passed';
          } catch {
            block(stage, interrupted || [130, 143].includes(result.code) ? 'interrupted' : 'missing-or-invalid-result', 'execution');
          }
          stage.endedAt = new Date().toISOString();
          stage.durationMs = Date.now() - started;
          checkpoint();
          const raw = resolve(stagePath, paths.allureResults);
          const reports = resolve(stagePath, paths.reports);
          if (stage.status !== 'interrupted') {
            try {
              runSelection.assertArtifactTree(raw);
              if (existsSync(raw) && readdirSync(raw).some(name => name.endsWith('-result.json'))) {
                const directory = allureGenerations.begin(reports);
                const cli = resolve(dirname(require.resolve('allure-commandline/package.json')), 'bin/allure');
                const result = await runNode(cli, ['generate', raw, '--output', directory], env);
                if (interrupted || [130, 143].includes(result.code)) {
                  interrupted = true;
                  throw new Error('Allure generation was interrupted.');
                }
                if (result.code !== 0) throw new Error('Check Java and the CLI output.');
                allureGenerations.complete(reports, directory);
              }
            } catch (error) {
              console.warn('Allure report unavailable for ' + stage.suite + '.' +
                (!hosted || privateDiagnostics ? ' ' + error.message : ' Check Java and report storage.'));
            }
          }
          for (const [key, path] of Object.entries({
            playwright: paths.html + '/index.html', allureResults: paths.allureResults,
            json: paths.json, junit: paths.junit, runtime: paths.runtimeExports, evidence: paths.testResults,
          })) {
            stage.artifacts[key] = existsSync(resolve(stagePath, path)) ? `${stage.suite}/${path}` : null;
          }
          const allure = allureGenerations.resolveReport(reports);
          stage.artifacts.allure = allure ? relativePath(root, resolve(allure, 'index.html')) : null;
          if (interrupted && stage.status !== 'interrupted') block(stage, 'interrupted', 'reporting');
        }
      }
    } catch (error) {
      if (checkpointFailure) throw error;
      if (!hosted || privateDiagnostics) console.error(error);
      block(stage, interrupted ? 'interrupted' : 'execution-error', 'execution');
    } finally {
      stage.endedAt ??= new Date().toISOString();
      stage.durationMs ??= Date.now() - started;
      console.log(`${stage.suite}: ${stage.status}${stage.reason ? ' (' + stage.reason + ')' : ''}`);
      if (!checkpointFailure && stage.status === 'passed' && stage !== summary.stages.at(-1)) checkpoint();
    }
    if (stage.status !== 'passed') break;
  }
  if (summary.status === 'running') summary.status = 'passed';
}

async function finishGate() {
  summary.endedAt = new Date().toISOString();
  summary.durationMs = Date.parse(summary.endedAt) - Date.parse(summary.startedAt);
  updateTotals();
  let saved;
  try {
    saved = commitGate(summary);
  } catch (error) {
    console.error('Gate ' + summary.status + ' terminal save failed. Check artifact storage. Approval withheld.');
    if (!hosted || privateDiagnostics) console.error(error);
    process.exitCode = 1;
    return;
  }
  try {
    releaseOwner();
  } catch {
    // A leftover marker for a committed gate is ignored by unfinalised-execution checks.
    console.warn('Could not remove the owner marker for ' + runId + '. It can be deleted from artifacts/.owners/quality-gates.');
  }
  console.log(`Gate ${saved.status}: ${relativePath(project.root, resolve(root, 'terminal.json'))}`);
  const upload = mode !== 'local' && process.env.EXECUTION_STRATEGY;
  const manifest = upload ? new Map() : undefined;
  let built = false;
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Quality gate: ${strategy} (${environment})\n\n` +
      `Status: ${saved.status} · Planned: ${saved.planned ?? 'unavailable'} · Executed: ${saved.executed}\n\n` +
      saved.stages.map(stage => `- ${stage.suite}: ${stage.status}${stage.reason ? ' (' + stage.reason + ')' : ''}`).join('\n') + '\n');
  }
  try {
    await buildGateDashboard(saved, mode, decisions, { hosted: hosted ? process.env : null, manifest });
    built = true;
  } catch (error) {
    console.error('Dashboard unavailable. The gate decision was saved. ' + recoveryGuidance('gate', runId));
    if (!hosted || privateDiagnostics) console.error(error);
    process.exitCode = 1;
  }
  // Deliver console signals queued during synchronous dashboard writes before choosing the exit code.
  await yieldTurn();
  await yieldTurn();
  if (upload && (mode === 'internal' || (built && !interrupted && saved.status !== 'interrupted'))) {
    try {
      handoffGate({ saved, mode, decisions, manifest: built ? manifest : null, checkpoint: checkpointDigest });
    } catch {
      console.error('Gate upload withheld. Check workflow identity, stage evidence, credential exclusion, dashboard integrity and output storage.');
      process.exitCode = saved.status === 'blocked' ? 2 : 1;
    }
  }
  if (interrupted || saved.status === 'interrupted') process.exitCode = 130;
  else process.exitCode ??= saved.status === 'passed' ? 0 : 1;
}

try {
  await executeGate();
} catch (error) {
  if (!checkpointFailure) throw error;
  const detail = !hosted || privateDiagnostics ? ' (' + (error.code ?? 'I/O') + ') ' + runId : '';
  console.error('Gate checkpoint failed' + detail + '. Check artifact storage and locks. Execution stopped without approval.');
  process.exitCode = 1;
}
if (!checkpointFailure) await finishGate();
