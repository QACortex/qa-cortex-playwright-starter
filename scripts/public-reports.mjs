import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

const demoEmail = 'demo@qacortex.com';
const demoPassword = 'Test@123';
const registrationEmail = 'registration-automation@example.invalid';
const registrationPassword = /QaSynthetic-[a-f0-9]{32}!/;
const demoPhone = '07700900123';
const orderId = /^QA-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/;
const approvedLabEmails = ['lab-user@example.invalid', 'lab-feedback@example.invalid'];
const approvedFill = new Set([
  'Synthetic Lab User', 'Demo Address', 'Synthetic Lab Customer', 'Synthetic feedback for automation.',
  ...approvedLabEmails,
  'Sample', 'Shopper', demoPhone, '25 Test Street', 'Flat 4', 'London', 'SW1A 1AA',
  'Apple', 'QA10', 'Test User', '4242424242424242', '123',
]);
const approvedUrls = new Set(['qacortex.com', 'github.com', 'playwright.dev']);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const maxFile = 8 * 1024 * 1024;
const allureAssets = new Map([
  ['assets/index-DNFr1qcs.js', '8da2cc17d6258b60c73ca71af9375c0650f6d7e6769fe8b25e1035663eb9d0b7'],
  ['assets/favicon-BDLHVmV7.ico', '4ad711c50b7f12a981f768129681062503812b6d09b81f5f77a76a159b7d2030'],
]);
const allureData = /^(?:summary\.json|data\/(?:(?:behaviors|categories|packages|suites|timeline)\.json|(?:behaviors|categories|suites)\.csv)|history\/(?:history|categories-trend|duration-trend|history-trend|retry-trend)\.json|widgets\/(?:behaviors|categories|categories-trend|duration|duration-trend|environment|executors|globals|history-trend|launch|retry-trend|severity|status-chart|suites|summary)\.json)$/;
const omittedExports = new Set(['export/influxDbData.txt', 'export/mail.html', 'export/prometheusData.txt']);
const allureDirs = new Set(['assets', 'data', 'data/attachments', 'data/test-cases', 'export', 'history', 'widgets']);
const playwrightPdf = /^data\/[\da-f]{40}\.pdf$/;
// Allure 2 generates IDs from eight random bytes formatted as unpadded lowercase hex.
const allureId = '(?:0|[1-9a-f][0-9a-f]{0,15})';
const allureCase = new RegExp('^data/test-cases/' + allureId + '\\.json$');
const allurePdf = new RegExp('^' + allureId + '\\.pdf$');
const playwrightContext = /^data\/[\da-f]{40}\.md$/;
const allureContext = new RegExp('^data/attachments/' + allureId + '\\.md$');

function isAllureReportData(name) {
  const prefix = 'data/attachments/';
  return name.startsWith(prefix) ? allurePdf.test(name.slice(prefix.length)) : allureCase.test(name) || allureData.test(name);
}

export function publicRegistrationInputs(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== 'QACortex/qa-cortex-playwright-starter' ||
      env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.ENV !== 'qa' || env.PRIVATE_DIAGNOSTICS === 'true' ||
      !['all', 'regression'].includes(env.SELECTED_SUITE) ||
      env.QA_USERNAME !== demoEmail || env.QA_PASSWORD !== demoPassword) return null;
  return { email: registrationEmail, password: 'QaSynthetic-' + randomBytes(16).toString('hex') + '!' };
}

export function demoCredentialsApproved(env) {
  if (env.SELECTED_SUITE === 'smoke' && !env.QA_USERNAME && !env.QA_PASSWORD &&
      !env.QA_REGISTRATION_EMAIL && !env.QA_REGISTRATION_PASSWORD) return true;
  if (env.QA_USERNAME !== demoEmail || env.QA_PASSWORD !== demoPassword) return false;
  const { QA_REGISTRATION_EMAIL: email, QA_REGISTRATION_PASSWORD: password } = env;
  const needsRegistration = ['all', 'regression'].includes(env.SELECTED_SUITE);
  return !needsRegistration && !email && !password || email === registrationEmail &&
    /^QaSynthetic-[a-f0-9]{32}!$/.test(password ?? '');
}

export function isReportOutputFile(name) {
  if (/^playwright\//.test(name)) {
    const relative = name.slice('playwright/'.length);
    return relative === 'index.html' || playwrightPdf.test(relative);
  }
  if (/^allure\//.test(name)) {
    const relative = name.slice('allure/'.length);
    return relative === 'index.html' || allureAssets.has(relative) || isAllureReportData(relative);
  }
  return false;
}

class ReportBlocked extends Error {}

function check(condition, reason) {
  if (!condition) throw new ReportBlocked(reason);
}

function readTree(root, allowedDirectory) {
  const files = new Map();
  check(lstatSync(root).isDirectory(), 'Unexpected report directory type.');

  function collect(directory, prefix = '') {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      const fullPath = resolve(directory, entry.name);
      if (entry.isDirectory() && allowedDirectory.has(relative)) {
        collect(fullPath, relative + '/');
      } else {
        check(entry.isFile() && files.size < 150 && lstatSync(fullPath).size <= maxFile,
          'Unsupported report entry or file size.');
        files.set(relative, readFileSync(fullPath));
      }
    }
  }

  collect(root);
  return files;
}

export function isPublicFillApproved(value) {
  return approvedFill.has(value) || orderId.test(value ?? '') || /^(?:0[1-9]|1[0-2])\/\d{2}$/.test(value ?? '');
}

function scanCredentialValues(value) {
  check(!value.includes(demoPassword) && !registrationPassword.test(value), 'A demo credential value was recorded.');
}

function scanText(value) {
  scanCredentialValues(value);
  // Check serialized values before writing; never include matched strings in diagnostics.
  check(!/(?:-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:github_pat_|gh[pousr]_|xox[baprs]-|sk-(?:proj-)?)[\w-]{18,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_.=-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:^|[^\w])(?:[A-Z]:[\\/]|\/(?:home|Users|mnt|private|opt\/hostedtoolcache)\/)|file:\/\/|\\\\[^\\\s]+\\[^\\\s]+)/i.test(value),
    'Credential-shaped data or a machine-specific path was detected.');
  check(!/data:[^,\s]{0,120};base64,|(?:^|[^\w+/])[A-Za-z0-9+/]{512,}={0,2}(?:$|[^\w+/])/i.test(value),
    'Unexpected encoded content in report data.');
  for (const email of value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []) {
    check([demoEmail, registrationEmail, ...approvedLabEmails].includes(email.toLowerCase()), 'An email address outside the approved demo account was detected.');
  }
  check(!/(?:[?&](?:token|session|secret|password|api[_-]?key|auth|signature)=|https?:\/\/[^/\s]+@)/i.test(value),
    'A credential-bearing URL was detected.');
  for (const url of value.match(/https?:\/\/[A-Za-z0-9.-]+/g) ?? []) {
    check(approvedUrls.has(new URL(url).hostname), 'A non-approved URL host was detected.');
  }
  for (const phone of value.match(/(?:^|[^\d])(?:\+44\d{10}|07\d{9})(?!\d)/g) ?? []) {
    check(phone.trim().endsWith(demoPhone), 'A phone number outside the approved demo fixture was detected.');
  }
}

function scanJson(value, onObject) {
  if (typeof value === 'string') {
    scanText(value);
  } else if (value && typeof value === 'object') {
    if (!Array.isArray(value)) onObject(value);
    for (const [key, child] of Object.entries(value)) {
      check(!/^(?:password|secret|token|api[_-]?key|authorization|cookie|set-cookie|session[_-]?id)$/i.test(key),
        'An authentication or session data field was detected.');
      scanJson(child, onObject);
    }
  }
}

// The shop currently emits this one-page, uncompressed jsPDF invoice. Only the
// reviewed document structure, drawing operators, and demo text forms may pass.
function validateInvoice(bytes) {
  const pdf = bytes.toString('latin1');
  const match = /^(.*?\bstream\n)([\s\S]+?)(\nendstream[\s\S]+)$/s.exec(pdf);
  check(match && /^%PDF-1\.3\n/.test(pdf), 'Unrecognized demo invoice document.');
  const [, prefix, stream, suffix] = match;
  const structural = (prefix + '{stream}' + suffix)
    .replace(/\/Length \d+/g, '/Length {n}')
    .replace(/\/CreationDate \(D:\d{14}[+-]\d{2}'\d{2}'\)/g, '/CreationDate {date}')
    .replace(/\/ID \[ <[A-F0-9]{32}> <[A-F0-9]{32}> \]/gi, '/ID {id}')
    .replace(/^\d{10}( \d{5} [fn] )$/gm, '{offset}$1')
    .replace(/startxref\n\d+/g, 'startxref\n{offset}');
  check(sha(Buffer.from(structural, 'latin1')) === '52cb2349add450180c2d276c833273800b223a2265fa6adc15b527130254f8a9',
    'Unrecognized demo invoice structure or metadata.');
  check(Number(/\/Length (\d+)/.exec(prefix)?.[1]) === stream.length, 'Invalid demo invoice stream length.');

  const text = [];
  for (const line of stream.split('\n')) {
    const literal = /^\((.*)\) Tj$/.exec(line);
    if (literal) text.push(literal[1]);
    else check(!line || /^(?:(?:-?\d+(?:\.\d*)?|\.\d+|\/F[12]) )*(?:w|G|rg|re|f|BT|Tf|TL|g|Td|ET|m|l|c|h|RG|S)$/.test(line.trim()),
      'Unsupported content in the demo invoice.');
  }
  const price = /^£(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/;
  const expected = [
    'QA Cortex Shop', 'Demo Invoice',
    /^Order ID: QA-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/,
    /^Order date: \d{1,2} [A-Za-z]{3} \d{4}, \d{2}:\d{2} \\\(UK time\\\)$/,
    'Order status: Confirmed', 'Shipping Address', /^(?:Demo Customer|Sample Shopper)$/, '25 Test Street', 'Flat 4',
    'London, SW1A 1AA', 'United Kingdom', 'Ordered Products', 'Product', 'Unit price', 'Qty', 'Subtotal',
    'Apple iPhone 15', price, '1', price, 'Dell Inspiron 15', price, '1', price,
    'Order Summary', 'Product subtotal', price, 'Coupon discount \\(QA10\\)', /^-£[\d,]+\.\d{2}$/,
    'Delivery charge', price, 'Grand total', price, 'Payment method: Credit / Debit Card',
    'Payment status: Simulated Paid',
    'This is a simulated invoice generated for automation testing purposes only. No actual payment has been',
    'processed.', 'Page 1 of 1',
  ];
  check(text.length === expected.length && expected.every((pattern, i) =>
    typeof pattern === 'string' ? text[i] === pattern : pattern.test(text[i])),
  'Invoice text differs from the approved demo fixture.');
}

const embeddedZip = /(<template id="playwrightReportBase64">data:application\/zip;base64,)([\w+/=]+)(<\/template>)/;
const playwrightShell = 'c7ad9feebfccf41641b3036163c6689c3dd7227e981d1ec0978860df83ef0948';

async function readPlaywrightZip(bytes) {
  // Reuse the ZIP reader bundled with the locked Playwright installation.
  const { yauzl } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle');
  const archive = await new Promise((resolveZip, reject) =>
    yauzl.fromBuffer(bytes, { lazyEntries: true }, (error, zip) => error ? reject(error) : resolveZip(zip)));
  return new Promise((resolveEntries, reject) => {
    const entries = new Map();
    archive.on('error', reject);
    archive.on('end', () => resolveEntries(entries));
    archive.on('entry', entry => {
      if (!/^(?:report|[\da-f]{20})\.json$/.test(entry.fileName) || entries.has(entry.fileName)
        || entries.size >= 20 || entry.uncompressedSize > maxFile) {
        archive.close();
        reject(new ReportBlocked('Unrecognized embedded Playwright report entry.'));
        return;
      }
      archive.openReadStream(entry, (error, stream) => {
        if (error) {
          archive.close();
          reject(error);
          return;
        }
        const chunks = [];
        stream.on('data', chunk => chunks.push(chunk));
        stream.on('error', reject);
        stream.on('end', () => {
          entries.set(entry.fileName, Buffer.concat(chunks).toString('utf8'));
          archive.readEntry();
        });
      });
    });
    archive.readEntry();
  });
}

export function isPlaywrightRunMetadataApproved(metadata, env) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)
    || !Object.keys(metadata).every(key => ['framework', 'environment', 'actualWorkers', 'ci'].includes(key))) {
    return false;
  }
  if (!Object.hasOwn(metadata, 'ci')) return true;

  const ci = metadata.ci;
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_SERVER_URL !== 'https://github.com'
    || env.GITHUB_REPOSITORY?.toLowerCase() !== 'qacortex/qa-cortex-playwright-starter'
    || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? '') || !/^\d{1,20}$/.test(env.GITHUB_RUN_ID ?? '')
    || !ci || typeof ci !== 'object' || Array.isArray(ci) || Object.keys(ci).length !== 3) {
    return false;
  }

  const repository = env.GITHUB_SERVER_URL + '/' + env.GITHUB_REPOSITORY;
  return ci.commitHash === env.GITHUB_SHA
    && ci.commitHref === repository + '/commit/' + env.GITHUB_SHA
    && ci.buildHref === repository + '/actions/runs/' + env.GITHUB_RUN_ID;
}

function executionAttempts(report) {
  const attempts = new Map();
  function visit(suites) {
    for (const suite of suites ?? []) {
      for (const spec of suite.specs ?? []) {
        for (const test of spec.tests ?? []) {
          for (const result of test.results ?? []) {
            const key = attemptKey(spec.title, test.projectName, result.startTime);
            check(!attempts.has(key), 'Duplicate attempt identity in Playwright JSON.');
            attempts.set(key, result.status);
          }
        }
      }
      visit(suite.suites);
    }
  }
  visit(report?.suites);
  check(attempts.size > 0, 'No execution attempts were available for report verification.');
  return attempts;
}

function attemptKey(title, project, startTime) {
  const start = typeof startTime === 'string' ? Date.parse(startTime) : startTime;
  check(typeof title === 'string' && typeof project === 'string' && Number.isFinite(start), 'Invalid case identity.');
  return JSON.stringify([title, project, start]);
}

function assertSameAttempts(expected, observed) {
  check(observed.size === expected.size && [...expected].every(([key, status]) => observed.get(key) === status),
    'Report attempts do not match the selected execution.');
}

function safeFailure(value) {
  const message = stripVTControlCharacters(value).replaceAll('\r\n', '\n');
  const closedTarget = /^Error: locator\.click: Target page, context or browser has been closed(?=\n|$)/.exec(message);
  if (closedTarget) {
    scanText(message);
    return closedTarget[0];
  }
  const approved = /^Error: expect\(received\)\.toBe\(expected\) \/\/ Object\.is equality\n\nExpected: (?:-?\d{1,6}|true|false)\nReceived: (?:-?\d{1,6}|true|false)(?=\n|$)/.exec(message);
  check(approved, 'Failure diagnostics are outside the reviewed public formats.');
  return approved[0];
}

function cleanDiagnostics(data) {
  if (Array.isArray(data)) {
    for (const child of data) cleanDiagnostics(child);
  } else if (data && typeof data === 'object') {
    for (const [key, value] of Object.entries(data)) {
      if (typeof value === 'string' && ['snippet', 'codeframe', 'stack', 'statusTrace'].includes(key)) {
        scanCredentialValues(value);
        delete data[key];
      } else if (typeof value === 'string' &&
        ['error', 'message', 'statusMessage', 'statusDetails'].includes(key)) {
        scanCredentialValues(value);
        data[key] = value === '' ? '' : safeFailure(value);
      } else {
        cleanDiagnostics(value);
      }
    }
  }
}

async function writePlaywrightZip(entries) {
  const { yazl } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle');
  const zip = new yazl.ZipFile();
  const output = new Promise((resolveBytes, reject) => {
    const chunks = [];
    zip.outputStream.on('data', chunk => chunks.push(chunk));
    zip.outputStream.on('end', () => resolveBytes(Buffer.concat(chunks)));
    zip.outputStream.on('error', reject);
    zip.on('error', reject);
  });
  for (const [name, data] of entries) zip.addBuffer(Buffer.from(JSON.stringify(data)), name);
  zip.end();
  return output;
}

async function preparePlaywright(root, summary, env, expectedAttempts) {
  const files = readTree(root, new Set(['data']));
  const html = files.get('index.html')?.toString('utf8');
  const match = html?.match(embeddedZip);
  check(match && sha(html.replace(embeddedZip, '$1$3')) === playwrightShell,
    'Unrecognized Playwright HTML shell or embedded report format.');
  const attachments = new Set();
  const verifiedAttempts = new Map();
  const publicEntries = new Map();
  const omittedContexts = new Set();
  const entries = await readPlaywrightZip(Buffer.from(match[2], 'base64'));
  check(entries.has('report.json') && entries.size > 1, 'Missing embedded Playwright report details.');

  for (const [name, source] of entries) {
    const data = JSON.parse(source);
    if (name === 'report.json') {
      check(data.startTime === Date.parse(summary.startedAt) && data.stats?.total === summary.statistics.total
        && data.stats?.expected === summary.statistics.passed && data.stats?.skipped === summary.statistics.skipped
        && data.stats?.unexpected === summary.statistics.failed && data.stats?.flaky === summary.statistics.flaky,
      'Playwright HTML does not match the selected execution.');
      check(Array.isArray(data.machines) && data.machines.length === 0
        && isPlaywrightRunMetadataApproved(data.metadata ?? {}, env),
      'Unexpected Playwright machine or run metadata.');
      check(Array.isArray(data.errors) && data.errors.length === 0, 'Unreviewed run-level Playwright diagnostics.');
    } else {
      check(Array.isArray(data.tests), 'Playwright test details are missing.');
      for (const test of data.tests) {
        for (const result of test.results) {
          const key = attemptKey(test.title, test.projectName, result.startTime);
          check(!verifiedAttempts.has(key), 'Duplicate Playwright HTML attempt.');
          verifiedAttempts.set(key, result.status);
        }
      }
    }
    cleanDiagnostics(data);
    publicEntries.set(name, data);
    scanJson(data, object => {
      if (typeof object.title === 'string' && object.title.startsWith('Fill ')) {
        const value = /^Fill "([^"]*)"$/.exec(object.title)?.[1];
        check(isPublicFillApproved(value),
          'A recorded fill action contained an unapproved demo value.');
      }
      if ('attachments' in object) {
        check(Array.isArray(object.attachments), 'Unexpected Playwright attachment list.');
        for (const [index, attachment] of object.attachments.entries()) {
          // Step details reference the result's attachment list by index.
          if (typeof object.title === 'string' && Number.isSafeInteger(attachment) && attachment >= 0 && attachment < 150) continue;
          if (attachment?.name === 'error-context' && attachment.contentType === 'text/markdown' &&
              !('body' in attachment) && playwrightContext.test(attachment.path)) {
            omittedContexts.add(attachment.path);
            // Preserve native step attachment indexes while removing the captured DOM context.
            object.attachments[index] = { name: 'Failure context omitted', contentType: 'text/plain', body: 'Private diagnostic omitted.' };
            continue;
          }
          check(attachment?.name === 'Order Invoice' && attachment.contentType === 'application/pdf'
            && !('body' in attachment) && playwrightPdf.test(attachment.path),
          'An unsupported Playwright attachment was detected.');
          attachments.add(attachment.path);
        }
      }
    });
  }
  assertSameAttempts(expectedAttempts, verifiedAttempts);
  for (const [name, bytes] of files) {
    if (name === 'index.html') continue;
    if (omittedContexts.has(name)) {
      scanCredentialValues(bytes.toString('utf8'));
      files.delete(name);
      continue;
    }
    check(playwrightPdf.test(name) && attachments.has(name), 'An unsupported or unreferenced Playwright output file was detected.');
    validateInvoice(bytes);
  }
  check([...attachments].every(name => files.has(name)), 'A Playwright invoice attachment is missing.');
  const publicZip = (await writePlaywrightZip(publicEntries)).toString('base64');
  files.set('index.html', html.replace(embeddedZip, (_full, open, _old, close) => open + publicZip + close));
  return files;
}

function prepareAllure(root, summary, expectedAttempts) {
  const files = readTree(root, allureDirs);
  const html = files.get('index.html')?.toString('utf8').replaceAll('\r\n', '\n');
  check(html && sha(html.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/g, '{report-uuid}'))
    === '516d15007748fc20e187271eb5c2aa14fd9c2526b3c2639897d5c41cb0d33cdd',
  'Unrecognized Allure HTML shell.');
  const cleanHtml = html.replace(/^.*<script async src="https:\/\/www\.googletagmanager\.com[\s\S]*?(?=<\/body>)/m, '');
  const exported = new Map([['index.html', cleanHtml]]);
  const attachments = new Set();
  const invoices = new Set();
  const runnerLabels = new Set();
  const omittedContexts = new Set();
  const verifiedAttempts = new Map();
  const primaryCounts = { passed: 0, failed: 0, broken: 0, skipped: 0 };

  for (const name of allureAssets.keys()) {
    check(files.has(name), 'A required Allure UI asset is missing.');
  }
  const statistic = JSON.parse(files.get('widgets/summary.json')?.toString('utf8') ?? '{}').statistic;
  check(statistic?.total === summary.statistics.total,
  'Allure statistics do not match the selected execution.');

  // Process attachments after case JSON identifies the runner-generated context files.
  const orderedFiles = [...files].sort(([a], [b]) => Number(a.startsWith('data/attachments/')) - Number(b.startsWith('data/attachments/')));
  for (const [name, bytes] of orderedFiles) {
    if (name === 'index.html' || omittedExports.has(name)) continue;
    if (omittedContexts.has(name)) {
      scanCredentialValues(bytes.toString('utf8'));
      continue;
    }
    if (allureAssets.has(name)) {
      check(sha(bytes) === allureAssets.get(name), 'An Allure UI asset did not match the reviewed version.');
    } else {
      check(isAllureReportData(name), 'An unsupported Allure report file was detected.');
      if (name.endsWith('.pdf')) {
        validateInvoice(bytes);
        invoices.add(name.slice('data/attachments/'.length));
      } else if (name.endsWith('.json')) {
        const data = JSON.parse(bytes.toString('utf8'));
        if (name.startsWith('data/test-cases/')) {
          check(Object.hasOwn(primaryCounts, data.status) && typeof data.retry === 'boolean',
            'Unexpected Allure case status.');
          const project = data.parameters?.find(parameter => parameter.name === 'Project')?.value;
          const key = attemptKey(data.name, project, data.time?.start);
          const expected = expectedAttempts.get(key);
          const status = data.status === 'broken' && ['failed', 'timedOut', 'interrupted'].includes(expected)
            ? expected : data.status;
          check(!verifiedAttempts.has(key), 'Duplicate Allure attempt.');
          verifiedAttempts.set(key, status);
          if (!data.retry) primaryCounts[data.status]++;
          check(Array.isArray(data.labels), 'Unexpected Allure label format.');
          // These labels can expose local machine names or runner identifiers.
          data.labels = data.labels.filter(label => {
            if (!['host', 'thread'].includes(label?.name)) return true;
            if (typeof label.value === 'string' && label.value.length >= 4) runnerLabels.add(label.value);
            return false;
          });
        }
        if (name === 'data/timeline.json') {
          // Keep timeline grouping and timings while replacing machine and thread identifiers.
          check(Array.isArray(data.children), 'Unexpected Allure timeline format.');
          for (const [hostIndex, host] of data.children.entries()) {
            check(Array.isArray(host?.children), 'Unexpected Allure timeline host group.');
            host.name = `Execution host ${hostIndex + 1}`;
            for (const [threadIndex, thread] of host.children.entries()) {
              check(Array.isArray(thread?.children), 'Unexpected Allure timeline thread group.');
              thread.name = `Worker ${threadIndex + 1}`;
            }
          }
        }
        cleanDiagnostics(data);
        scanJson(data, object => {
          if ('attachments' in object) {
            check(Array.isArray(object.attachments), 'Unexpected Allure attachment list.');
            object.attachments = object.attachments.filter(attachment => {
              const path = 'data/attachments/' + attachment?.source;
              if (attachment?.name === 'error-context' && attachment.type === 'text/markdown' && allureContext.test(path)) {
                omittedContexts.add(path);
                return false;
              }
              check(attachment?.name === 'Order Invoice' && attachment.type === 'application/pdf'
                && allurePdf.test(attachment.source), 'An unsupported Allure attachment was detected.');
              attachments.add(attachment.source);
              return true;
            });
          }
        });
        exported.set(name, JSON.stringify(data));
        continue;
      } else {
        scanText(bytes.toString('utf8'));
      }
    }
    exported.set(name, bytes);
  }
  assertSameAttempts(expectedAttempts, verifiedAttempts);
  check(Object.entries(primaryCounts).every(([status, count]) => (statistic[status] ?? 0) === count),
    'Allure outcome counts do not match its primary cases.');
  check(attachments.size === invoices.size && [...attachments].every(name => invoices.has(name)),
    'Allure invoice attachments are missing or unreferenced.');
  for (const [name, contents] of exported) {
    if (!/\.(?:json|csv)$/.test(name)) continue;
    const material = contents.toString();
    check([...runnerLabels].every(label => !material.includes(label)
      && !material.includes(JSON.stringify(label).slice(1, -1))),
    'A runner identifier remains in the public Allure data.');
  }
  return exported;
}

export async function preparePublicReports(reportRoot, summary, env, report, diagnostic = () => {}) {
  const exports = new Map();
  if (env.PUBLIC_DEMO_APPROVED !== 'true' || (summary.dataStatus !== 'complete' && !summary.reportIntegrity)) {
    const reason = env.PUBLIC_DEMO_APPROVED !== 'true' ? 'Synthetic inputs were not approved.' : 'Execution evidence could not be reconciled.';
    for (const name of ['playwright', 'allure']) diagnostic(name, 'blocked-policy', reason);
    console.warn('Full public reports require reconcilable execution evidence and approved synthetic inputs.');
    return exports;
  }

  let expectedAttempts;
  try {
    expectedAttempts = executionAttempts(report);
  } catch {
    for (const name of ['playwright', 'allure']) diagnostic(name, 'failed-validation', 'Execution attempts could not be verified.');
    console.warn('Full public reports require usable Playwright execution identities.');
    return exports;
  }

  for (const [name, folder, prepare] of [
    ['playwright', 'html', root => preparePlaywright(root, summary, env, expectedAttempts)],
    ['allure', 'allure-report', root => prepareAllure(root, summary, expectedAttempts)],
  ]) {
    try {
      if (!existsSync(resolve(reportRoot, folder, 'index.html'))) {
        diagnostic(name, 'not-generated', 'No report index was found.');
        continue;
      }
      exports.set(name, await prepare(resolve(reportRoot, folder)));
    } catch (error) {
      const reason = error instanceof ReportBlocked ? error.message : 'The report was unreadable or malformed.';
      diagnostic(name, 'failed-validation', reason);
      console.warn(name + ' public report unavailable: ' + reason);
    }
  }
  return exports;
}
