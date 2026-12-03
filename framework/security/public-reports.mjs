import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import project from '../configuration/project.cjs';
import preflight from '../configuration/suite-preflight.cjs';
import { publicationPolicy } from './publication-policy.mjs';
import { recordedFrameworkVersion } from '../utilities/version.mjs';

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

export function publicSuiteInputs(suite, env) {
  if (!project.isHostedPublication(env) || env.PRIVATE_DIAGNOSTICS === 'true') return null;
  return publicationPolicy?.publicSuiteInputs?.(suite, { ...env }) ?? null;
}

export async function preparePublicSuiteInputs(suite, env) {
  const inputs = await publicSuiteInputs(suite, env);
  if (inputs !== null) preflight.applyCredentialInputs(env, inputs);
}

export function demoCredentialsApproved(env) {
  return publicationPolicy?.demoCredentialsApproved(env) === true;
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
  return publicationPolicy?.isPublicFillApproved(value) === true;
}

function scanCredentialValues(value) {
  check(!publicationPolicy?.hasDemoCredential(value), 'A demo credential value was recorded.');
}

function scanText(value) {
  scanCredentialValues(value);
  // Check serialized values before writing; never include matched strings in diagnostics.
  check(!/(?:-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:github_pat_|gh[pousr]_|xox[baprs]-|sk-(?:proj-)?)[\w-]{18,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:Bearer|Basic)\s+[A-Za-z0-9+/_.=-]{12,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:^|[^\w])(?:[A-Z]:[\\/]|\/(?:home|Users|mnt|private|opt\/hostedtoolcache)\/)|file:\/\/|\\\\[^\\\s]+\\[^\\\s]+)/i.test(value),
    'Credential-shaped data or a machine-specific path was detected.');
  check(!/data:[^,\s]{0,120};base64,|(?:^|[^\w+/])[A-Za-z0-9+/]{512,}={0,2}(?:$|[^\w+/])/i.test(value),
    'Unexpected encoded content in report data.');
  for (const email of value.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []) {
    check(publicationPolicy?.approvedEmails.has(email.toLowerCase()), 'An email address outside the approved demo account was detected.');
  }
  check(!/(?:[?&](?:token|session|secret|password|api[_-]?key|auth|signature)=|https?:\/\/[^/\s]+@)/i.test(value),
    'A credential-bearing URL was detected.');
  for (const url of value.match(/https?:\/\/[A-Za-z0-9.-]+/g) ?? []) {
    check(publicationPolicy?.approvedHosts.has(new URL(url).hostname), 'A non-approved URL host was detected.');
  }
  for (const phone of value.match(/(?:^|[^\d])(?:\+44\d{10}|07\d{9})(?!\d)/g) ?? []) {
    check(publicationPolicy?.isApprovedPhone(phone), 'A phone number outside the approved demo fixture was detected.');
  }
}

export function scanJson(value, onObject = () => {}) {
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

// Public PDFs must match the reviewed uncompressed document profile and drawing operators.
function validateReviewedPdf(bytes, profile) {
  const pdf = bytes.toString('latin1');
  const staticPdf = pdf.replace(/^\/OpenAction \[\d+ 0 R \/FitH null\]\r?$/gm, '');
  check(!/\/(?:JavaScript|JS|OpenAction|AA|Launch|RichMedia|EmbeddedFile|Filespec|URI|SubmitForm|ImportData|XFA)\b/.test(staticPdf),
    'Active content is not permitted in public PDF attachments.');
  const match = /^(.*?\bstream\n)([\s\S]+?)(\nendstream[\s\S]+)$/s.exec(pdf);
  check(match && /^%PDF-1\.3\n/.test(pdf), 'Unrecognized reviewed PDF document.');
  const [, prefix, stream, suffix] = match;
  const structural = (prefix + '{stream}' + suffix)
    .replace(/\/Length \d+/g, '/Length {n}')
    .replace(/\/CreationDate \(D:\d{14}[+-]\d{2}'\d{2}'\)/g, '/CreationDate {date}')
    .replace(/\/ID \[ <[A-F0-9]{32}> <[A-F0-9]{32}> \]/gi, '/ID {id}')
    .replace(/^\d{10}( \d{5} [fn] )$/gm, '{offset}$1')
    .replace(/startxref\n\d+/g, 'startxref\n{offset}');
  check(sha(Buffer.from(structural, 'latin1')) === profile.fingerprint,
    'Unrecognized reviewed PDF structure or metadata.');
  check(Number(/\/Length (\d+)/.exec(prefix)?.[1]) === stream.length, 'Invalid reviewed PDF stream length.');

  const text = [];
  for (const line of stream.split('\n')) {
    const literal = /^\((.*)\) Tj$/.exec(line);
    if (literal) text.push(literal[1]);
    else check(!line || /^(?:(?:-?\d+(?:\.\d*)?|\.\d+|\/F[12]) )*(?:w|G|rg|re|f|BT|Tf|TL|g|Td|ET|m|l|c|h|RG|S)$/.test(line.trim()),
      'Unsupported content in the reviewed PDF.');
  }

  const expected = profile.text;
  check(text.length === expected.length && expected.every((pattern, i) =>
    typeof pattern === 'string' ? text[i] === pattern : pattern.test(text[i])),
  'PDF text differs from the approved profile.');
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
    || !Object.keys(metadata).every(key => ['framework', 'environment', 'actualWorkers', 'ci',
      'frameworkVersion', 'configurationSchemaVersion'].includes(key))) {
    return false;
  }
  if ((Object.hasOwn(metadata, 'frameworkVersion') || Object.hasOwn(metadata, 'configurationSchemaVersion')) &&
      !recordedFrameworkVersion(metadata).frameworkVersion) return false;
  if (!Object.hasOwn(metadata, 'ci')) return true;

  const ci = metadata.ci;
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_SERVER_URL !== 'https://github.com'
    || !project.policyPath() || env.GITHUB_REPOSITORY?.toLowerCase() !== project.settings.repository.toLowerCase()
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
          check(attachment?.contentType === 'application/pdf' && !('body' in attachment) && playwrightPdf.test(attachment.path) &&
            (!publicationPolicy.pdfProfile || attachment.name === publicationPolicy.pdfProfile.attachmentName),
          'An unsupported Playwright attachment was detected.');
          attachments.add(attachment.path);
          if (!publicationPolicy.pdfProfile) {
            scanJson(attachment);
            object.attachments[index] = { name: 'PDF attachment omitted', contentType: 'text/plain', body: 'PDF withheld.' };
          }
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
    if (publicationPolicy.pdfProfile) validateReviewedPdf(bytes, publicationPolicy.pdfProfile);
  }
  check([...attachments].every(name => files.has(name)), 'A Playwright PDF attachment is missing.');
  if (!publicationPolicy.pdfProfile) for (const name of attachments) files.delete(name);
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
  const pdfs = new Set();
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
        pdfs.add(name.slice('data/attachments/'.length));
        if (!publicationPolicy.pdfProfile) continue;
        validateReviewedPdf(bytes, publicationPolicy.pdfProfile);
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
              check(attachment?.type === 'application/pdf' && allurePdf.test(attachment.source) &&
                (!publicationPolicy.pdfProfile || attachment.name === publicationPolicy.pdfProfile.attachmentName), 'An unsupported Allure attachment was detected.');
              attachments.add(attachment.source);
              if (!publicationPolicy.pdfProfile) scanJson(attachment);
              return Boolean(publicationPolicy.pdfProfile);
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
  check(attachments.size === pdfs.size && [...attachments].every(name => pdfs.has(name)),
    'Allure PDF attachments are missing or unreferenced.');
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
  const authorized = publicationPolicy && project.isHostedPublication(env) && env.PRIVATE_DIAGNOSTICS !== 'true' &&
    !Object.hasOwn(report?.config?.metadata ?? {}, 'application');
  if (!authorized || env.PUBLIC_DEMO_APPROVED !== 'true' || (summary.dataStatus !== 'complete' && !summary.reportIntegrity)) {
    const reason = !authorized ? 'No approved application publication policy for this run.' : env.PUBLIC_DEMO_APPROVED !== 'true' ? 'Application inputs were not approved.' : 'Execution evidence could not be reconciled.';
    for (const name of ['playwright', 'allure']) diagnostic(name, 'blocked-policy', reason);
    console.warn('Full public reports require reconcilable execution evidence and approved synthetic inputs.');
    return exports;
  }
  if (publicationPolicy.pdfProfile) {
    try {
      scanText(project.settings.reporting?.publicPdfLabel ?? '');
    } catch {
      for (const name of ['playwright', 'allure']) diagnostic(name, 'blocked-policy', 'The configured PDF label failed security validation.');
      return exports;
    }
  }

  let expectedAttempts;
  try {
    expectedAttempts = executionAttempts(report);
  } catch {
    for (const name of ['playwright', 'allure']) diagnostic(name, 'failed-validation', 'Execution attempts could not be verified.');
    console.warn('Full public reports require usable Playwright execution identities.');
    return exports;
  }

  const folders = project.companionReports(reportRoot);
  for (const [name, folder, prepare] of [
    ['playwright', folders.playwright, root => preparePlaywright(root, summary, env, expectedAttempts)],
    ['allure', folders.allure, root => prepareAllure(root, summary, expectedAttempts)],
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
