import { appendFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { credentialPrefix } from './credentials.cjs';
import project from './project.cjs';
import selection from './run-selection.cjs';
import { readGate } from './gate-terminal.mjs';
import { stageDashboardPath } from '../dashboard/build-dashboard.mjs';
import allure from '../reporting/allure-generations.cjs';
import { publicationPolicy } from '../security/publication-policy.mjs';
import { isReportOutputFile } from '../security/public-reports.mjs';

function check(ok) {
  if (!ok) throw new Error('Gate handoff validation failed.');
}

function bytes(path) {
  selection.assertArtifactFile(path);
  return readFileSync(path);
}

// Compare every file against the builder's in-memory output, including nested report assets.
function verifyTree(root, expected) {
  project.assertArtifactPath(root);
  const remaining = new Set(expected.keys());
  const directories = new Set();
  for (const name of remaining) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join('/'));
  }
  function visit(prefix) {
    for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory() && directories.has(name)) visit(name + '/');
      else check(entry.isFile() && remaining.delete(name) &&
        selection.reportDigest(bytes(join(root, name))) === expected.get(name));
    }
  }
  visit('');
  check(!remaining.size);
}

function diagnostic(name) {
  return isReportOutputFile(name) ||
    /^playwright\/data\/[a-f0-9]{40}\.(?:png|jpe?g|webm|zip|pdf|txt|md)$/.test(name) ||
    /^allure\/(?:summary\.json|export\/(?:mail\.html|(?:influxDbData|prometheusData)\.txt)|data\/attachments\/[a-f0-9]{12,32}\.(?:png|jpe?g|webm|zip|txt|md))$/.test(name);
}

function dashboardEvidence(gate, mode, decisions, manifest) {
  const root = project.gatePath(gate.runId, 'dashboard', mode);
  verifyTree(root, manifest);
  const summary = path => JSON.parse(bytes(join(root, path, 'data/execution-summary.json')));
  const { qualityGate: view } = summary('');
  check(view.status === gate.status && view.strategy === gate.strategy && view.environment === gate.environment &&
    view.startedAt === gate.startedAt && view.endedAt === gate.endedAt && view.stages.length === gate.stages.length);
  const publicMode = mode === 'public';
  if (!publicMode) check(view.runId === gate.runId);
  let executed = false;
  for (const [i, stage] of gate.stages.entries()) {
    const item = view.stages[i];
    const prefix = stageDashboardPath(stage.suite);
    check(item.suite === stage.suite && item.status === stage.status);
    if (stage.status === 'not-executed') {
      check(!item.dashboard);
      continue;
    }
    const decision = decisions.get(stage.suite);
    if (!publicMode && !item.dashboard && stage.exitCode === null) continue;
    check(decision?.runId === stage.runId && item.dashboard === './' + prefix + '/' &&
      manifest.has(prefix + '/index.html'));
    const source = selection.readArtifactJson(project.gatePath(gate.runId, stage.suite, 'reports/json/results.json'));
    check(selection.reportDigest(JSON.stringify(source)) === decision.digest);
    const report = summary(prefix);
    check(report.mode === mode && report.suite === stage.suite && report.environment === gate.environment);
    if (!publicMode) check(report.executionIdentity?.runId === stage.runId && report.runtimeExecution?.gateId === gate.runId);
    if (publicMode) {
      check(stage.executed > 0 && !['execution-error', 'missing-or-invalid-result'].includes(stage.reason) &&
        typeof decision.approved === 'boolean' && report.dataStatus === 'complete' && report.reportIntegrity &&
        report.runUrl === project.repositoryUrl + '/actions/runs/' + gate.hosted.workflowRun);
      if (!decision.approved) check(!report.reports.playwright && !report.reports.allure &&
        !report.runtime.length && !report.artifacts.length);
    }
    for (const kind of ['playwright', 'allure']) {
      const link = prefix + '/' + kind + '/';
      check(report.reports[kind] ? item.reports[kind] === './' + link && manifest.has(link + 'index.html')
        : !item.reports[kind]);
    }
    executed = true;
  }
  if (publicMode) check(executed && gate.status !== 'interrupted');
  return root;
}

function internalEvidence(gate, decisions, checkpoint, add) {
  const root = project.gatePath(gate.runId);
  for (const name of ['allocation.json', 'summary.json', 'terminal.json', 'complete.json']) {
    const data = bytes(join(root, name));
    if (name === 'summary.json') check(selection.reportDigest(data) === checkpoint);
    add(name, data);
  }
  for (const stage of gate.stages) {
    if (!stage.runId) continue;
    const prefix = stage.suite + '/';
    const decision = decisions.get(stage.suite);
    check(decision?.runId === stage.runId);
    if (decision.digest) {
      const data = bytes(join(root, prefix, 'reports/json/results.json'));
      check(selection.reportDigest(JSON.stringify(JSON.parse(data))) === decision.digest);
      add(prefix + 'reports/json/results.json', data);
    }
    if (stage.artifacts.junit) add(prefix + 'reports/junit/results.xml', bytes(join(root, prefix, 'reports/junit/results.xml')));
    if (stage.artifacts.allure) {
      const selected = allure.resolveReport(join(root, prefix, 'reports'));
      check(selected && join(selected, 'index.html') === join(root, stage.artifacts.allure));
      const folder = stage.artifacts.allure.slice(0, -'/index.html'.length);
      const files = readdirSync(selected, { recursive: true, withFileTypes: true });
      selection.assertArtifactTree(selected);
      for (const file of files) {
        if (file.isDirectory()) continue;
        const path = join(file.parentPath, file.name);
        const name = path.slice(selected.length + 1).replaceAll('\\', '/');
        check(diagnostic('allure/' + name));
        add(folder + '/' + name, bytes(path));
      }
      add(folder + '.done', bytes(selected + '.done'));
    }
    const raw = join(root, prefix, 'allure-results');
    project.assertArtifactPath(raw);
    if (lstatSync(raw, { throwIfNoEntry: false })) {
      for (const name of readdirSync(raw)) {
        if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-(?:(?:result|container)\.json|attachment\.(?:png|jpe?g|webm|zip|pdf|txt|md))$/.test(name)) {
          add(prefix + 'allure-results/' + name, bytes(join(raw, name)));
        }
      }
    }
  }
}

export function handoffGate({ saved, mode, decisions, manifest, checkpoint }, env = process.env) {
  const gate = readGate(saved.runId, { hosted: env });
  check(isDeepStrictEqual(saved, gate) && gate.strategy === env.EXECUTION_STRATEGY &&
    gate.environment === env.ENV && gate.git.commit === env.GITHUB_SHA);
  const internal = mode === 'internal';
  check(internal ? env.PRIVATE_DIAGNOSTICS === 'true' :
    mode === 'public' && env.PRIVATE_DIAGNOSTICS === 'false' && publicationPolicy && project.isHostedPublication(env));
  const output = env.GITHUB_OUTPUT;
  const stat = lstatSync(output);
  check(stat.isFile() && stat.nlink === 1 && stat.size === 0);
  const key = gate.hosted.workflowRun + '-' + gate.hosted.attempt;
  const root = project.artifactPath('hosted-gates', key, mode);
  project.assertArtifactPath(root);

  // Restricted diagnostics still must not carry literal workflow credentials.
  const prefix = credentialPrefix(gate.environment) + '_';
  const credentials = internal ? Object.entries(env)
    .filter(([name, value]) => value && name.startsWith(prefix) &&
      /_(?:USERNAME|EMAIL|PASSWORD|TOKEN|SECRET|API_KEY)$/.test(name))
    .flatMap(([, value]) => [value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value)]) : [];
  const expected = new Map();
  function add(name, data) {
    check(!credentials.some(value => name.includes(value) || data.includes(value)));
    const path = join(root, name);
    project.assertArtifactPath(path, false);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data, { flag: 'wx' });
    expected.set(name, selection.reportDigest(data));
  }

  let dashboard;
  if (manifest) {
    try {
      dashboard = dashboardEvidence(gate, mode, decisions, manifest);
    } catch (error) {
      if (!internal) throw error;
      console.warn('Internal dashboard withheld. Retaining validated gate diagnostics only.');
    }
  }
  check(dashboard || internal);
  mkdirSync(dirname(root), { recursive: true });
  mkdirSync(root);
  if (internal) internalEvidence(gate, decisions, checkpoint, add);
  if (dashboard) {
    for (const [name, digest] of manifest) {
      const data = bytes(join(dashboard, name));
      check(selection.reportDigest(data) === digest);
      if (internal) {
        for (const stage of gate.stages) {
          const prefix = stageDashboardPath(stage.suite) + '/';
          if (!name.startsWith(prefix)) continue;
          const file = name.slice(prefix.length);
          if (/^(?:playwright|allure)\//.test(file)) {
            check(diagnostic(file));
            if (file.startsWith('playwright/')) add(stage.suite + '/reports/' + file, data);
          }
          if (file.startsWith('artifacts/test-results/')) add(stage.suite + '/' + file.slice(10), data);
        }
      }
      add((internal ? 'dashboard/internal/' : '') + name, data);
    }
  }
  verifyTree(root, expected);
  check(isDeepStrictEqual(readGate(saved.runId, { hosted: env }), saved));
  const status = internal && !manifest && gate.status === 'passed' ? 'diagnostics' : gate.status;
  const line = 'gate_handoff=' + mode + '-' + key + '-' + status + '\n';
  check(lstatSync(output).size === 0);
  appendFileSync(output, line, { flush: true });
  check(readFileSync(output, 'utf8') === line);
}
