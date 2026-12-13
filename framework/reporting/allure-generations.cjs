const { createHash } = require('node:crypto');
const { closeSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } = require('node:fs');
const { basename, dirname, join, relative, sep } = require('node:path');
const project = require('../configuration/project.cjs');
const { assertArtifactFile, readArtifactJson } = require('../configuration/run-selection.cjs');

const folder = 'allure-generations';
const generationId = /^g-(\d{13})-[a-zA-Z0-9]{6}$/;
const safeName = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,240}$/;
const sha256 = /^[a-f0-9]{64}$/;
const scope = reports => relative(project.artifactPath(), reports).split(sep).join('/');

function generationStore(reports) {
  const store = join(reports, folder);
  project.assertArtifactPath(store);
  return store;
}

function entries(store) {
  try { return readdirSync(store); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

function begin(reports) {
  const store = generationStore(reports);
  mkdirSync(store, { recursive: true });
  const sequence = entries(store).reduce((latest, name) =>
    Math.max(latest, Number(generationId.exec(name)?.[1] ?? 0) + 1), Date.now());
  return mkdtempSync(join(store, 'g-' + sequence + '-'));
}

function inspect(directory) {
  const files = new Set();
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(64 * 1024);
  function visit(dir) {
    project.assertArtifactPath(dir);
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (!safeName.test(entry.name)) throw new Error('Unsafe Allure report filename.');
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(path);
        continue;
      }
      const stat = assertArtifactFile(path);
      const name = relative(directory, path).split(sep).join('/');
      files.add(name);
      hash.update(JSON.stringify([name, stat.size]) + '\n');
      const handle = openSync(path, 'r');
      try {
        const sameFile = actual => actual.isFile() && actual.nlink === 1 && actual.dev === stat.dev && actual.ino === stat.ino &&
          actual.size === stat.size && actual.mtimeMs === stat.mtimeMs;
        if (!sameFile(fstatSync(handle))) throw new Error('Allure report changed while being inspected.');
        let total = 0;
        for (let size; (size = readSync(handle, buffer)) > 0;) {
          total += size;
          hash.update(buffer.subarray(0, size));
        }
        if (total !== stat.size || !sameFile(fstatSync(handle))) throw new Error('Allure report changed while being inspected.');
      } finally {
        closeSync(handle);
      }
    }
  }
  visit(directory);
  const index = join(directory, 'index.html');
  assertArtifactFile(index);
  const html = readFileSync(index, 'utf8');
  const resources = [...html.matchAll(/\b(?:src|href)=["'](assets\/[a-zA-Z0-9._-]+)["']/g)].map(match => match[1]);
  if (!resources.some(name => name.endsWith('.js')) || resources.some(name => !files.has(name))) {
    throw new Error('Allure report is missing an index dependency.');
  }
  const { statistic } = readArtifactJson(join(directory, 'widgets', 'summary.json'), { maxBytes: 1024 * 1024 });
  const counts = ['failed', 'broken', 'skipped', 'passed', 'unknown'].map(key => statistic?.[key]);
  const cases = [...files].filter(name => /^data\/test-cases\/[\w.-]+\.json$/.test(name));
  if (!Number.isSafeInteger(statistic?.total) || statistic.total < 1 || cases.length < statistic.total ||
      !counts.every(value => Number.isSafeInteger(value) && value >= 0) ||
      counts.reduce((sum, count) => sum + count, 0) !== statistic.total) {
    throw new Error('Allure report has incomplete test case or summary data.');
  }
  function checkAttachments(node) {
    for (const attachment of node?.attachments ?? []) {
      if (!safeName.test(attachment?.source ?? '') || !files.has('data/attachments/' + attachment.source)) {
        throw new Error('Allure report is missing a test attachment.');
      }
    }
    for (const child of node?.steps ?? []) checkAttachments(child);
    for (const child of node?.beforeStages ?? []) checkAttachments(child);
    for (const child of node?.afterStages ?? []) checkAttachments(child);
    if (node?.testStage) checkAttachments(node.testStage);
  }
  for (const name of cases) {
    const result = JSON.parse(readFileSync(join(directory, name), 'utf8'));
    if (!['passed', 'failed', 'broken', 'skipped', 'unknown'].includes(result?.status)) {
      throw new Error('Allure report has malformed test case data.');
    }
    checkAttachments(result);
  }
  return hash.digest('hex');
}

function complete(reports, directory) {
  const id = basename(directory);
  try {
    if (dirname(directory) !== generationStore(reports) || !generationId.test(id)) {
      throw new Error('Generation is outside the selected execution.');
    }
    const record = { schema: 1, scope: scope(reports), id, digest: inspect(directory) };
    // This new file is read only when the entire record, including its final newline, is present.
    writeFileSync(directory + '.done', JSON.stringify(record) + '\n', { flag: 'wx', flush: true });
  } catch (error) {
    throw generationError('finalize', directory, error);
  }
}

function generationError(operation, directory, error) {
  const details = [error.code, error.syscall, error.path, error.dest].filter(Boolean).join(' · ');
  return new Error(`Could not ${operation} Allure generation at "${directory}"${details ? ' (' + details + ')' : ''}. ` +
    `${error.message} Check available storage and file access, then rerun report:allure:generate for the same execution. ` +
    'Previous completed reports and generated evidence are retained.', { cause: error });
}

function resolveReport(reports, legacy = 'allure') {
  try {
    const store = generationStore(reports);
    for (const name of entries(store).filter(name => name.endsWith('.done') && generationId.test(name.slice(0, -5))).sort().reverse()) {
      const id = name.slice(0, -5);
      const directory = join(store, id);
      try {
        const marker = join(store, name);
        const record = readArtifactJson(marker, { maxBytes: 1024 });
        if (record?.schema !== 1 || record.id !== id || record.scope !== scope(reports) || !sha256.test(record.digest)) continue;
        if (readFileSync(marker, 'utf8') !== JSON.stringify({ schema: 1, scope: record.scope, id, digest: record.digest }) + '\n') continue;
        if (inspect(directory) === record.digest) return directory;
      } catch {
        // Failed or interrupted generations cannot displace an earlier completed report.
      }
    }
  } catch {
    // A missing or inaccessible generation store does not prevent a legacy report from being read.
  }
  const directory = join(reports, legacy);
  try {
    const stat = lstatSync(join(directory, 'index.html'));
    return stat.isFile() && stat.nlink === 1 && stat.size ? directory : null;
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM', 'EBUSY'].includes(error.code)) return null;
    throw error;
  }
}

module.exports = { begin, complete, generationError, resolveReport };
