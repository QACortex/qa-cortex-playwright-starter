import project from '../configuration/project.cjs';
import allureGenerations from './allure-generations.cjs';
import { publicationPolicy } from '../security/publication-policy.mjs';
import { scanJson } from '../security/public-content-validation.mjs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { parseRuntimeData } from '../utilities/data-export.mts';

const safeName = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,240}$/;
const runName = /^run-\d{8}T\d{9}Z-[a-f0-9]{32}$/;
const exportName = /^[a-zA-Z0-9_-]+\.json$/;
const evidenceType = /(?:^error-context\.md$|\.(?:pdf|docx|xlsx|csv|png|jpe?g|webm|zip)$)/i;
const reportType = /\.(?:html|js|css|json|csv|xml|txt|ico|woff2?|ttf|webmanifest|svg|pdf|png|jpe?g|webm|zip|md|dat)$/i;
const labels = { '.pdf': project.settings.reporting?.pdfLabel ?? 'PDF attachment', '.docx': 'Word document',
  '.xlsx': 'Excel workbook', '.csv': 'CSV document', '.png': 'Screenshot', '.jpg': 'Screenshot', '.jpeg': 'Screenshot', '.webm': 'Video', '.zip': 'Trace ZIP' };

export function regularFile(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() && stat.nlink === 1 ? stat : null;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function directory(path) {
  try { return lstatSync(path).isDirectory(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
}

function safeTree(root, pattern) {
  const output = new Map();
  function visit(dir, prefix = '') {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!safeName.test(entry.name)) continue;
      const rel = prefix + entry.name;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path, rel + '/');
      else if (entry.isFile() && pattern.test(entry.name) && regularFile(path)) output.set(rel, readFileSync(path));
    }
  }
  if (directory(root)) visit(root);
  return output;
}

const artifact = (path, name, type, bytes) => ({ path, name, type, size: bytes.length });

const logicalOutcomes = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' };
const attemptOutcomes = new Set(['passed', 'failed', 'skipped', 'interrupted', 'timedOut']);
const attemptIndex = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;

function attachmentAttempts(report, resultsRoot, mappings, reportIntegrity, managed) {
  const attempts = new Map();
  const projects = Array.isArray(report?.config?.projects) ? report.config.projects : [];
  const singleRepeat = new Set(projects.filter(item => item?.repeatEach === 1).map(item => item.name));
  const normalizedRoot = resultsRoot.replaceAll('\\', '/');
  const marker = '/artifacts/';
  const archivePath = managed && normalizedRoot.includes(marker)
    ? normalizedRoot.slice(normalizedRoot.lastIndexOf(marker)) : null;
  function visit(suites) {
    for (const suite of Array.isArray(suites) ? suites : []) {
      for (const spec of Array.isArray(suite?.specs) ? suite.specs : []) {
        for (const test of Array.isArray(spec?.tests) ? spec.tests : []) {
          const output = projects.find(item => item?.name === test?.projectName)?.outputDir;
          const originalRoot = typeof output === 'string' ? output.replaceAll('\\', '/').replace(/\/$/, '') : '';
          for (const result of Array.isArray(test?.results) ? test.results : []) {
            for (const attachment of Array.isArray(result?.attachments) ? result.attachments : []) {
              if (typeof attachment?.path !== 'string') continue;
              const attachmentPath = attachment.path.replaceAll('\\', '/');
              // Match report metadata to retained files. The report never supplies a path to read.
              const candidates = [project.root, dirname(resultsRoot)].map(base =>
                relative(resultsRoot, resolve(base, attachmentPath)).replaceAll('\\', '/'));
              // A relocated archive can still pair its own recorded output directory with the full attachment path.
              if (archivePath && originalRoot.endsWith(archivePath) && attachmentPath.startsWith(originalRoot + '/')) {
                candidates.push(attachmentPath.slice(originalRoot.length + 1));
              }
              for (const name of candidates) {
                if (!evidenceType.test(basename(name)) || !name.split('/').every(part => safeName.test(part))) continue;
                const application = report.config?.metadata?.application ?? project.applicationForTestFile(spec.file, mappings);
                attempts.set(name, attempts.has(name) ? null : {
                  title: typeof spec.title === 'string' ? spec.title : undefined,
                  testId: typeof spec.id === 'string' ? spec.id : undefined,
                  browser: typeof test.projectName === 'string' ? test.projectName : undefined,
                  application: typeof application === 'string' && Object.hasOwn(mappings ?? {}, application)
                    ? mappings[application].name : undefined,
                  repeatIndex: attemptIndex(result.repeatEachIndex ?? test.repeatEachIndex) ?? (singleRepeat.has(test.projectName) ? 0 : undefined),
                  retry: attemptIndex(result.retry),
                  attemptOutcome: attemptOutcomes.has(result.status) ? result.status : undefined,
                  finalOutcome: reportIntegrity && Object.hasOwn(logicalOutcomes, test.status) ? logicalOutcomes[test.status] : undefined,
                  executedAt: typeof result.startTime === 'string' ? result.startTime : undefined,
                });
                break;
              }
            }
          }
        }
      }
      visit(suite?.suites);
    }
  }
  visit(report?.suites);
  return attempts;
}

const parentFolder = name => name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';

// Playwright copies a file attached by path into the attempt's attachments folder and records only that copy.
// The original keeps the recorded attempt only when that copy, in the same attempt folder, has identical bytes.
// A file matching several attempts, or none, stays unattributed.
function copiedAttachmentAttempt(name, bytes, attempts, tree) {
  const folder = parentFolder(name);
  const attachments = (folder ? folder + '/' : '') + 'attachments';
  let match;
  for (const [path, attempt] of attempts) {
    if (!attempt || parentFolder(path) !== attachments || !tree.get(path)?.equals(bytes)) continue;
    if (match && match !== attempt) return undefined;
    match = attempt;
  }
  return match;
}

function evidencePath(output, name) {
  const path = 'artifacts/test-results/' + name;
  if (process.platform !== 'win32' || !output) return path;
  const target = resolve(output, path);
  // Generated URLs use a shorter name when legacy Windows clients cannot open the full path.
  if (target.length < 260 && dirname(target).length < 248) return path;
  const digest = createHash('sha256').update(name).digest('hex').slice(0, 24);
  return 'artifacts/evidence/' + digest + extname(name).toLowerCase();
}

export function collectPrivateReports(root, files, summary, { runtimeDiagnostics = false, report, output,
  managed = false, startedAt = summary.startedAt, applicationMappings, runId } = {}) {
  if (!root || (!managed && !directory(root))) return;
  const manifest = summary.artifacts;
  const folders = managed ? { playwright: 'playwright', allure: 'allure', testResults: '../test-results' } : project.companionReports(root);
  for (const kind of ['playwright', 'allure']) {
    const folder = folders[kind];
    try {
      const directoryName = (kind === 'allure' && allureGenerations.resolveReport(root, folder)) || join(root, folder);
      const folderStat = lstatSync(directoryName, { throwIfNoEntry: false });
      if (!folderStat) continue;
      const index = folderStat.isDirectory() && regularFile(join(directoryName, 'index.html'));
      if (!index || !index.size) {
        summary.reportStatus[kind] = { state: 'unavailable', reason: 'The report folder has no usable index.' };
        continue;
      }
      if (index.mtimeMs < Date.parse(startedAt)) {
        summary.reportStatus[kind] = { state: 'failed-validation', reason: 'The report predates the selected execution.' };
        continue;
      }
      const reportFiles = safeTree(directoryName, reportType);
      if (!reportFiles.get('index.html')?.length) throw new Error('Missing report index.');
      summary.reports[kind] = true;
      summary.reportStatus[kind] = { state: 'available' };
      for (const [name, bytes] of reportFiles) files.set(kind + '/' + name, bytes);
    } catch {
      summary.reportStatus[kind] = { state: 'unavailable', reason: 'The selected report could not be read.' };
    }
  }
  const resultsRoot = resolve(root, folders.testResults);
  const attempts = attachmentAttempts(report, resultsRoot, applicationMappings, summary.reportIntegrity, managed);
  const evidence = safeTree(resultsRoot, evidenceType);
  for (const [name, bytes] of evidence) {
    const filename = basename(name);
    // A generic arbitrary ZIP could contain credentials or state. Only Playwright traces qualify.
    if (/\.zip$/i.test(filename) && filename !== 'trace.zip') continue;
    if (/\.pdf$/i.test(filename) && project.settings.reporting?.privatePdfName && !project.settings.reporting.privatePdfName.test(filename)) continue;
    const context = filename.toLowerCase() === 'error-context.md';
    const type = context ? 'Error context' : labels[extname(filename).toLowerCase()];
    const path = evidencePath(output, name);
    files.set(path, bytes);
    manifest.push({ ...artifact(path, filename, type, bytes),
      sourcePath: 'test-results/' + name,
      ...(runId && { runId }), ...(attempts.has(name) ? attempts.get(name) : copiedAttachmentAttempt(name, bytes, attempts, evidence)),
    });
  }
  for (const [name, type] of [['junit/results.xml', 'JUnit XML'], ['json/results.json', 'Playwright JSON']]) {
    const path = join(root, name);
    if (!directory(join(root, name.split('/')[0])) || !regularFile(path)) continue;
    const bytes = readFileSync(path);
    files.set('artifacts/' + name, bytes);
    manifest.push(artifact('artifacts/' + name, basename(name), type, bytes));
  }
  const diagnostics = join(root, 'runtime-diagnostics.json');
  if (runtimeDiagnostics && regularFile(diagnostics)) {
    const bytes = readFileSync(diagnostics);
    const path = 'artifacts/runtime-diagnostics.json';
    files.set(path, bytes);
    manifest.push(artifact(path, 'runtime-diagnostics.json', 'Runtime diagnostics', bytes));
  }
}

export const publicRuntimeRecord = record => publicationPolicy?.publicRuntimeRecord(record) ?? null;
export const isPublicRuntimeExport = record => publicationPolicy?.isPublicRuntimeExport(record) === true;

function runtimeLabel(id) {
  const labels = project.settings.reporting?.runtimeLabels ?? {};
  return Object.hasOwn(labels, id) ? labels[id] : 'Runtime JSON';
}

function attemptKey(title, project, at, retry) {
  return JSON.stringify([title, project, Date.parse(at), retry]);
}

function collectAttempts(report, applicationMappings) {
  const attempts = new Map();
  function visit(suites) {
    if (!Array.isArray(suites)) return;
    for (const suite of suites) {
      for (const spec of Array.isArray(suite?.specs) ? suite.specs : []) {
        for (const test of Array.isArray(spec?.tests) ? spec.tests : []) {
          if (test?.expectedStatus !== 'passed') continue;
          for (const result of Array.isArray(test.results) ? test.results : []) {
            if (result?.status === 'passed') {
              const key = attemptKey(spec.title, test.projectName, result.startTime, result.retry);
              const finalOutcome = Object.hasOwn(logicalOutcomes, test.status) ? logicalOutcomes[test.status] : undefined;
              attempts.set(key, attempts.has(key) ? null : {
                application: project.applicationForTestFile(spec.file, applicationMappings), finalOutcome,
                caseKey: typeof spec.id === 'string' && spec.id ? createHash('sha256').update(spec.id).digest('hex') : undefined,
              });
            }
          }
        }
      }
      visit(suite?.suites);
    }
  }
  visit(report?.suites);
  return attempts;
}

export async function collectRuntimeData(root, report, mode, approved, files, summary, runId, applicationMappings) {
  const candidates = new Map();
  const attempts = collectAttempts(report, applicationMappings);
  const start = Date.parse(report?.stats?.startTime);
  const end = start + report?.stats?.duration;
  if (!directory(root) || !attempts.size || !Number.isFinite(end)) return;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !runName.test(entry.name) || (runId && entry.name !== runId)) continue;
    const run = join(root, entry.name);
    const records = [];
    const identities = new Set();
    let invalid = false;
    for (const file of readdirSync(run, { withFileTypes: true })) {
      if (!file.isFile() || !exportName.test(file.name)) continue;
      const path = join(run, file.name);
      const stat = regularFile(path);
      if (!stat || stat.size > 512 * 1024) { invalid = true; continue; }
      try {
        const raw = readFileSync(path);
        if (raw.length > 512 * 1024) throw new Error('Runtime export is too large.');
        const item = parseRuntimeData(raw.toString('utf8'));
        const key = attemptKey(item.testTitle, item.project, item.executedAt, item.retry);
        if (item.runId !== entry.name || !attempts.has(key) || Date.parse(item.executedAt) < start ||
            Date.parse(item.executedAt) > end || item.environment !== summary.environment ||
            identities.has(key)) {
          invalid = true;
          continue;
        }
        identities.add(key);
        records.push({ key, item, name: file.name, raw });
      } catch { invalid = true; }
    }
    if (records.length || (runId && invalid)) candidates.set(entry.name, { invalid, records });
  }

  if (candidates.size !== 1 || [...candidates.values()][0].invalid) {
    if (candidates.size) summary.runtimeStatus = { state: 'failed-validation', reason: 'Runtime exports did not match one execution.' };
    return;
  }

  let blocked = 0;
  for (const { key, item, name, raw } of [...candidates.values()][0].records) {
    const reviewed = mode === 'public' ? publicRuntimeRecord(item) : item;
    const { schemaVersion, runId, testId, testTitle, project, environment, repeatIndex, retry, executedAt, status } = item;
    const exported = reviewed ? { schemaVersion, runId, testId, testTitle, project, environment,
      repeatIndex, retry, executedAt, status, data: reviewed.data } : null;
    if (mode === 'public' && (!approved || !exported ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(item.testId) ||
        !new RegExp('^' + item.testId + '-' + item.project + '-repeat' + item.repeatIndex + '-retry' + item.retry + '-[a-f0-9]{24}\\.json$').test(name))) { blocked++; continue; }
    const type = runtimeLabel(item.testId);
    if (mode === 'public') {
      try { scanJson(exported); scanJson(type); } catch { blocked++; continue; }
    }
    const path = 'runtime/' + name;
    const bytes = mode === 'public' ? Buffer.from(JSON.stringify(exported, null, 2) + '\n') : raw;
    const evidence = attempts.get(key);
    files.set(path, bytes);
    summary.runtime.push({
      ...artifact(path, name, type, bytes), testId: item.testId, title: item.testTitle,
      browser: item.project, environment: item.environment, runId: item.runId, executedAt: item.executedAt,
      retry: item.retry, repeatIndex: item.repeatIndex,
      ...(evidence?.application && { application: evidence.application }),
      attemptOutcome: item.status,
      ...(mode !== 'public' && { finalOutcome: summary.reportIntegrity ? evidence?.finalOutcome : undefined, caseKey: evidence?.caseKey }),
    });
  }

  if (!summary.runtime.length) {
    summary.runtimeStatus = { state: 'blocked-policy', reason: 'No matching runtime export met the public data policy.' };
    return;
  }
  summary.runtimeStatus = { state: 'available', blocked };
  const { yazl } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle');
  const zip = new yazl.ZipFile();
  const result = new Promise((resolve, reject) => {
    const chunks = [];
    zip.outputStream.on('data', data => chunks.push(data));
    zip.outputStream.on('error', reject);
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
  });
  for (const file of summary.runtime) zip.addBuffer(files.get(file.path), file.name);
  zip.end();
  files.set('runtime/exports.zip', await result);
  summary.runtimeZip = 'runtime/exports.zip';
}
