import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const demoEmail = 'demo@qacortex.com';
const demoPassword = 'Test@123';
const demoPhone = '07700900123';
const orderId = /^QA-[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/;
const approvedFill = new Set([
  demoEmail, demoPassword, demoPhone, '25 Test Street', 'Flat 4', 'London', 'SW1A 1AA',
  'Apple', 'QA10', 'Test User', '4242424242424242', '123',
]);
const approvedUrls = new Set(['qacortex.com', 'github.com', 'playwright.dev']);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const maxFile = 8 * 1024 * 1024;
const allureAssets = new Map([
  ['assets/index-DNFr1qcs.js', '8da2cc17d6258b60c73ca71af9375c0650f6d7e6769fe8b25e1035663eb9d0b7'],
  ['assets/favicon-BDLHVmV7.ico', '4ad711c50b7f12a981f768129681062503812b6d09b81f5f77a76a159b7d2030'],
]);
const allureData = /^(?:summary\.json|data\/(?:test-cases\/[\da-f]{16}\.json|(?:behaviors|categories|packages|suites|timeline)\.json|(?:behaviors|categories|suites)\.csv)|history\/(?:history|categories-trend|duration-trend|history-trend|retry-trend)\.json|widgets\/(?:behaviors|categories|categories-trend|duration|duration-trend|environment|executors|globals|history-trend|launch|retry-trend|severity|status-chart|suites|summary)\.json)$/;
const omittedExports = new Set(['export/influxDbData.txt', 'export/mail.html', 'export/prometheusData.txt']);
const allureDirs = new Set(['assets', 'data', 'data/attachments', 'data/test-cases', 'export', 'history', 'widgets']);
const playwrightPdf = /^data\/[\da-f]{40}\.pdf$/;
const allurePdf = /^[\da-f]{15,16}\.pdf$/;

function isAllureReportData(name) {
  const prefix = 'data/attachments/';
  return name.startsWith(prefix) ? allurePdf.test(name.slice(prefix.length)) : allureData.test(name);
}

export function demoCredentialsApproved(env) {
  return env.QA_USERNAME === demoEmail && env.QA_PASSWORD === demoPassword;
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

function scanText(value) {
  // Check serialized values before writing; never include matched strings in diagnostics.
  check(!/(?:-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:github_pat_|gh[pousr]_|xox[baprs]-|sk-(?:proj-)?)[\w-]{18,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_.=-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:^|[^\w])(?:[A-Z]:[\\/]|\/(?:home|Users|mnt|private|opt\/hostedtoolcache)\/)|file:\/\/|\\\\[^\\\s]+\\[^\\\s]+)/i.test(value),
    'Credential-shaped data or a machine-specific path was detected.');
  check(!/data:[^,\s]{0,120};base64,|(?:^|[^\w+/])[A-Za-z0-9+/]{512,}={0,2}(?:$|[^\w+/])/i.test(value),
    'Unexpected encoded content in report data.');
  for (const email of value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []) {
    check(email.toLowerCase() === demoEmail, 'An email address outside the approved demo account was detected.');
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
    'Order status: Confirmed', 'Shipping Address', 'Demo Customer', '25 Test Street', 'Flat 4',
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

async function preparePlaywright(root, summary, env) {
  const files = readTree(root, new Set(['data']));
  const html = files.get('index.html')?.toString('utf8');
  const match = html?.match(embeddedZip);
  check(match && sha(html.replace(embeddedZip, '$1$3')) === playwrightShell,
    'Unrecognized Playwright HTML shell or embedded report format.');
  const attachments = new Set();
  const fills = new Set();
  const entries = await readPlaywrightZip(Buffer.from(match[2], 'base64'));
  check(entries.has('report.json') && entries.size > 1, 'Missing embedded Playwright report details.');

  for (const [name, source] of entries) {
    const data = JSON.parse(source);
    if (name === 'report.json') {
      check(data.startTime === Date.parse(summary.startedAt) && data.stats?.total === summary.statistics.total
        && data.stats?.expected === summary.statistics.passed && data.stats?.skipped === summary.statistics.skipped
        && data.stats?.unexpected === 0 && data.stats?.flaky === 0,
      'Playwright HTML does not match the selected execution.');
      check(Array.isArray(data.machines) && data.machines.length === 0
        && isPlaywrightRunMetadataApproved(data.metadata ?? {}, env),
      'Unexpected Playwright machine or run metadata.');
    }
    scanJson(data, object => {
      if (typeof object.title === 'string' && object.title.startsWith('Fill ')) {
        const value = /^Fill "([^"]*)"$/.exec(object.title)?.[1];
        check(approvedFill.has(value) || orderId.test(value ?? '') || /^(?:0[1-9]|1[0-2])\/\d{2}$/.test(value ?? ''),
          'A recorded fill action contained an unapproved demo value.');
        fills.add(value);
      }
      if ('attachments' in object) {
        check(Array.isArray(object.attachments), 'Unexpected Playwright attachment list.');
        for (const attachment of object.attachments) {
          // Step details reference the result's attachment list by index.
          if (typeof object.title === 'string' && Number.isSafeInteger(attachment) && attachment >= 0 && attachment < 150) continue;
          check(attachment?.name === 'Order Invoice' && attachment.contentType === 'application/pdf'
            && !('body' in attachment) && playwrightPdf.test(attachment.path),
          'An unsupported Playwright attachment was detected.');
          attachments.add(attachment.path);
        }
      }
    });
  }
  check(fills.has(demoEmail) && fills.has(demoPassword), 'The recorded Playwright login could not be verified as the approved demo account.');
  for (const [name, bytes] of files) {
    if (name === 'index.html') continue;
    check(playwrightPdf.test(name) && attachments.has(name), 'An unsupported or unreferenced Playwright output file was detected.');
    validateInvoice(bytes);
  }
  check(attachments.size > 0 && [...attachments].every(name => files.has(name)), 'A Playwright invoice attachment is missing.');
  return files;
}

function prepareAllure(root, summary) {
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
  let caseCount = 0;
  let passed = 0;

  for (const name of allureAssets.keys()) {
    check(files.has(name), 'A required Allure UI asset is missing.');
  }
  const statistic = JSON.parse(files.get('widgets/summary.json')?.toString('utf8') ?? '{}').statistic;
  check(statistic?.total === summary.statistics.total && statistic?.passed === summary.statistics.passed
    && (statistic?.failed ?? 0) === 0 && (statistic?.broken ?? 0) === 0,
  'Allure statistics do not match the selected execution.');

  for (const [name, bytes] of files) {
    if (name === 'index.html' || omittedExports.has(name)) continue;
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
          caseCount++;
          check(data.status === 'passed' || data.status === 'skipped', 'Unexpected status in the public Allure report.');
          const start = Date.parse(summary.startedAt);
          check(Number.isFinite(data.time?.start) && data.time.start >= start
            && data.time.start <= start + summary.durationSeconds * 1000 + 150,
          'An Allure test case does not belong to the selected execution.');
          check(!data.flaky && !data.retry && data.retriesCount === 0,
            'Allure contains retry or flaky diagnostics.');
          if (data.status === 'passed') passed++;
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
        scanJson(data, object => {
          if ('attachments' in object) {
            check(Array.isArray(object.attachments), 'Unexpected Allure attachment list.');
            for (const attachment of object.attachments) {
              check(attachment?.name === 'Order Invoice' && attachment.type === 'application/pdf'
                && allurePdf.test(attachment.source), 'An unsupported Allure attachment was detected.');
              attachments.add(attachment.source);
            }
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
  check(caseCount === summary.statistics.total && passed === summary.statistics.passed, 'Allure case counts do not match the selected execution.');
  check(attachments.size > 0 && attachments.size === invoices.size && [...attachments].every(name => invoices.has(name)),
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

export async function preparePublicReports(reportRoot, summary, env) {
  const exports = new Map();
  if (summary.suite === 'multi-user') {
    console.warn('Public multi-user runs publish aggregate results only.');
    return exports;
  }
  if (summary.dataStatus !== 'complete' || summary.status !== 'passed'
    || env.GITHUB_ACTIONS === 'true' && env.PUBLIC_DEMO_APPROVED !== 'true') {
    console.warn('Full public reports require a complete passing demo execution.');
    return exports;
  }

  for (const [name, folder, prepare] of [
    ['playwright', 'html', preparePlaywright], ['allure', 'allure-report', prepareAllure],
  ]) {
    // Local Allure cannot prove which credentials were used without its companion Playwright report.
    if (name === 'allure' && env.GITHUB_ACTIONS !== 'true' && !exports.has('playwright')) continue;
    try {
      exports.set(name, await prepare(resolve(reportRoot, folder), summary, env));
    } catch (error) {
      console.warn(name + ' public report unavailable: '
        + (error instanceof ReportBlocked ? error.message : 'The report was missing, unreadable, or malformed.'));
    }
  }
  return exports;
}
