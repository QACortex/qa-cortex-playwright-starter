import { createRequire } from 'node:module';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readRuntimeData } from '../utils/runtime-data.utils.mts';

const safeName = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,240}$/;
const runName = /^run-\d{8}T\d{9}Z-[a-f0-9]{32}$/;
const exportName = /^[a-zA-Z0-9_-]+\.json$/;
const binaryType = /\.(?:pdf|png|jpe?g|webm|zip)$/i;
const reportType = /\.(?:html|js|css|json|csv|xml|txt|ico|woff2?|ttf|webmanifest|svg|pdf|png|jpe?g|webm|zip|md|dat)$/i;
const labels = { '.pdf': 'Invoice PDF', '.png': 'Screenshot', '.jpg': 'Screenshot', '.jpeg': 'Screenshot', '.webm': 'Video', '.zip': 'Trace ZIP' };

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

export function collectPrivateReports(root, files, summary) {
  if (!root || !directory(root)) return;
  const manifest = summary.artifacts;
  for (const [kind, folder] of [['playwright', 'html'], ['allure', 'allure-report']]) {
    const directoryName = join(root, folder);
    const index = directory(directoryName) && regularFile(join(directoryName, 'index.html'));
    if (index && index.mtimeMs < Date.parse(summary.startedAt)) {
      summary.reportStatus[kind] = { state: 'failed-validation', reason: 'The report predates the selected execution.' };
      continue;
    }
    const report = safeTree(directoryName, reportType);
    if (!report.has('index.html')) continue;
    summary.reports[kind] = true;
    summary.reportStatus[kind] = { state: 'available' };
    for (const [name, bytes] of report) files.set(kind + '/' + name, bytes);
  }
  for (const [name, bytes] of safeTree(join(root, 'test-results'), binaryType)) {
    const filename = basename(name);
    // A generic arbitrary ZIP could contain credentials or state. Only Playwright traces qualify.
    if (/\.zip$/i.test(filename) && filename !== 'trace.zip') continue;
    if (/\.pdf$/i.test(filename) && !/^QA-Cortex-Invoice-[A-Z0-9-]+\.pdf$/.test(filename)) continue;
    const type = labels[filename.slice(filename.lastIndexOf('.')).toLowerCase()];
    const path = 'artifacts/test-results/' + name;
    files.set(path, bytes);
    manifest.push(artifact(path, filename, type, bytes));
  }
  for (const [name, type] of [['junit/results.xml', 'JUnit XML'], ['json/results.json', 'Playwright JSON']]) {
    const path = join(root, name);
    if (!directory(join(root, name.split('/')[0])) || !regularFile(path)) continue;
    const bytes = readFileSync(path);
    files.set('artifacts/' + name, bytes);
    manifest.push(artifact('artifacts/' + name, basename(name), type, bytes));
  }
}

function matchesKeys(object, keys) {
  return object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
}

const amountKeys = ['subtotalPence', 'discountPence', 'deliveryChargePence', 'totalAmountPence'];
const money = n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;
const shopTitles = new Map([
  ['TC-02', 'TC-02 – Existing User Shopping End-to-End'],
  ['TC-03', 'TC-03 – Newly Registered User Shopping End-to-End'],
]);
const labInvoiceTitle = 'TC-05 – Handling Multiple Windows';
const labInvoiceCustomer = 'Synthetic Invoice Customer';

function isLabInvoiceData(data, customer) {
  return matchesKeys(data, ['invoiceNumber', 'customer', 'amount', 'status']) &&
    data.invoiceNumber === 'INV-10042' && data.customer === customer && data.status === 'Paid' &&
    matchesKeys(data.amount, ['minorUnits', 'currency']) &&
    data.amount.minorUnits === 125000 && data.amount.currency === 'GBP';
}

export function publicRuntimeRecord(record) {
  // The public copy uses a synthetic name for the reviewed, app-owned Lab invoice.
  if (record.testId === 'TC-05' && isLabInvoiceData(record.data, 'Daniel Foster')) {
    record = { ...record, data: { ...record.data, customer: labInvoiceCustomer } };
  }
  return isPublicRuntimeExport(record) ? record : null;
}

const reviewedProducts = ['Apple iPhone 15', 'Dell Inspiron 15'];

export function isPublicRuntimeExport(record) {
  if (!matchesKeys(record, ['schemaVersion', 'runId', 'testId', 'testTitle', 'project', 'environment',
    'retry', 'repeatIndex', 'executedAt', 'status', 'data']) ||
    record.schemaVersion !== 1 || record.status !== 'passed' || record.environment !== 'qa' ||
    !runName.test(record.runId) || !['chromium', 'firefox', 'webkit'].includes(record.project) ||
    !Number.isSafeInteger(record.repeatIndex) || record.repeatIndex < 0 ||
    !Number.isSafeInteger(record.retry) || record.retry < 0 ||
    !Number.isFinite(Date.parse(record.executedAt))) return false;
  const d = record.data;
  if (record.testId === 'TC-05') return record.testTitle === labInvoiceTitle && isLabInvoiceData(d, labInvoiceCustomer);
  if (!shopTitles.has(record.testId) || shopTitles.get(record.testId) !== record.testTitle) return false;
  if (!matchesKeys(d, ['orderNumber', 'orderDate', 'currency', 'products', 'couponCode', ...amountKeys]) ||
    typeof d.orderNumber !== 'string' || !/^QA-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/.test(d.orderNumber) ||
    typeof d.orderDate !== 'string' || !/^\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}, \d{2}:\d{2} \(UK time\)$/.test(d.orderDate) ||
    d.currency !== 'GBP' || d.couponCode !== 'QA10' || !amountKeys.every(k => money(d[k])) ||
    !Array.isArray(d.products) || d.products.length !== reviewedProducts.length) return false;
  if (!d.products.every(p => matchesKeys(p, ['name', 'quantity', 'unitPricePence', 'subtotalPence']) &&
    reviewedProducts.includes(p.name) && Number.isSafeInteger(p.quantity) && p.quantity > 0 && p.quantity <= 99 &&
    money(p.unitPricePence) && money(p.subtotalPence) && p.quantity * p.unitPricePence === p.subtotalPence)) return false;
  return new Set(d.products.map(p => p.name)).size === reviewedProducts.length &&
    d.products.reduce((sum, p) => sum + p.subtotalPence, 0) === d.subtotalPence &&
    d.subtotalPence - d.discountPence + d.deliveryChargePence === d.totalAmountPence;
}

function attemptKey(title, project, at, retry) {
  return JSON.stringify([title, project, Date.parse(at), retry]);
}

export function collectAttempts(report) {
  const set = new Set();
  function visit(suites) {
    if (!Array.isArray(suites)) return;
    for (const suite of suites) {
      for (const spec of Array.isArray(suite?.specs) ? suite.specs : []) {
        for (const test of Array.isArray(spec?.tests) ? spec.tests : []) {
          if (test?.expectedStatus !== 'passed') continue;
          for (const result of Array.isArray(test.results) ? test.results : []) {
            if (result?.status === 'passed') set.add(attemptKey(spec.title, test.projectName, result.startTime, result.retry));
          }
        }
      }
      visit(suite?.suites);
    }
  }
  visit(report?.suites);
  return set;
}

export async function collectRuntimeData(root, report, mode, approved, files, summary) {
  const candidates = new Map();
  const attempts = collectAttempts(report);
  const start = Date.parse(report?.stats?.startTime);
  const end = start + report?.stats?.duration;
  if (!directory(root) || !attempts.size || !Number.isFinite(end)) return;
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !runName.test(entry.name)) continue;
    const run = join(root, entry.name);
    const records = [];
    let invalid = false;
    for (const file of readdirSync(run, { withFileTypes: true })) {
      if (!file.isFile() || !exportName.test(file.name)) continue;
      const path = join(run, file.name);
      const stat = regularFile(path);
      if (!stat || stat.size > 512 * 1024) { invalid = true; continue; }
      try {
        const item = await readRuntimeData(path);
        const key = attemptKey(item.testTitle, item.project, item.executedAt, item.retry);
        if (item.runId !== entry.name || !attempts.has(key) || Date.parse(item.executedAt) < start ||
            Date.parse(item.executedAt) > end || item.environment !== summary.environment ||
            records.some(record => record.key === key)) {
          invalid = true;
          continue;
        }
        records.push({ key, item, name: file.name });
      } catch { invalid = true; }
    }
    if (records.length) candidates.set(entry.name, { invalid, records });
  }

  if (candidates.size !== 1 || [...candidates.values()][0].invalid) {
    if (candidates.size) summary.runtimeStatus = { state: 'failed-validation', reason: 'Runtime exports did not match one execution.' };
    return;
  }

  let blocked = 0;
  for (const { item, name } of [...candidates.values()][0].records) {
    const exported = mode === 'public' ? publicRuntimeRecord(item) : item;
    if (mode === 'public' && (!approved || !exported ||
        !new RegExp('^' + item.testId + '-' + item.project + '-repeat' + item.repeatIndex + '-retry' + item.retry + '-[a-f0-9]{24}\\.json$').test(name))) { blocked++; continue; }
    const path = 'runtime/' + name;
    const bytes = Buffer.from(JSON.stringify(exported, null, 2) + '\n');
    files.set(path, bytes);
    const type = shopTitles.has(item.testId) ? 'Order JSON' : item.testId === 'TC-05' ? 'Invoice JSON' : 'Runtime JSON';
    summary.runtime.push({
      ...artifact(path, name, type, bytes), testId: item.testId, title: item.testTitle,
      browser: item.project, environment: item.environment, runId: item.runId, executedAt: item.executedAt,
      retry: item.retry, repeatIndex: item.repeatIndex,
    });
    summary.artifacts.push(artifact(path, name, type, bytes));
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
