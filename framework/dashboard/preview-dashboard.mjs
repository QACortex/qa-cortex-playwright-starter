import { readGate } from '../configuration/gate-terminal.mjs';
import project from '../configuration/project.cjs';
import runSelection from '../configuration/run-selection.cjs';
import localReports from '../reporting/local-reports.cjs';
import allureGenerations from '../reporting/allure-generations.cjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, resolve, sep } from 'node:path';
import { dashboardFiles, gateDashboardDestination, generate, historyDocument, independentDashboardDestination, stageDashboardPath } from './build-dashboard.mjs';
import { regularFile } from '../reporting/dashboard-artifacts.mjs';
import { assertDashboardEligible, DashboardCliError, generationFailure, parseDashboardArguments, recoveryGuidance, reportCliError } from './dashboard-cli.mjs';

const mode = process.env.REPORT_MODE ?? 'local';
const args = process.argv.slice(2);
const open = args[0] === '--open';

// Expected selection and setup failures print a concise message. Nothing is served.
function exitWithError(error) {
  reportCliError(error);
  process.exit(1);
}

let id, remaining, run, root;
try {
  const selection = parseDashboardArguments(open ? args.slice(1) : args);
  if (selection.gate) assertDashboardEligible('gate', selection.gate);
  if (selection.run) assertDashboardEligible('run', selection.run);
  id = selection.run;
  remaining = selection.gate ? [selection.gate] : [];
  run = remaining.length ? null : runSelection.selectRun(id);
  root = remaining.length ? gateDashboardDestination(mode, remaining[0]) : independentDashboardDestination(mode, run);
  project.assertArtifactPath(root);
} catch (error) {
  exitWithError(error);
}
const explicitPort = process.env.DASHBOARD_PORT !== undefined;
const defaultPort = 8000;
const lastDefaultPort = 8010;
let port = Number(process.env.DASHBOARD_PORT ?? defaultPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  exitWithError(new DashboardCliError('Invalid dashboard port. Set DASHBOARD_PORT to a number from 1 to 65535, or unset it.'));
}
const prefix = project.settings.previewPath;

if (open && mode === 'local' && !remaining.length && process.env.GITHUB_ACTIONS !== 'true' &&
    process.env.QA_CORTEX_HOSTED_REPORT !== '1') try {
  const { paths } = project.defaults.reporting;
  const json = runSelection.artifact(run, paths.json);
  project.assertArtifactPath(json, false);
  if (run || regularFile(json)) {
    let release;
    try {
      release = runSelection.lockArtifacts(run);
    } catch (error) {
      if (error.code !== 'REPORT_LOCK_BUSY' || !regularFile(resolve(root, 'index.html'))) throw error;
      console.warn('A report command is active. Serving the existing dashboard. Reopen this preview after regeneration finishes.');
    }
    if (release) {
      try {
        try {
          const directory = allureGenerations.resolveReport(runSelection.artifact(run, paths.reports));
          const report = directory ? regularFile(resolve(directory, 'index.html')) : null;
          if ((!report || report.mtimeMs < Date.parse(run?.startedAt)) && localReports.hasAllureResults(run)) {
            const status = localReports.execute('allure-generate', run);
            if (status !== 0) console.warn('Allure generation exited with code ' + status + '. Check that Java is available.');
          }
        } catch (error) {
          console.warn('Allure generation failed: ' + error.message);
        }
        try {
          await generate({ run });
        } catch (error) {
          throw run ? generationFailure('run', run.runId, error) : error;
        }
      } finally {
        release();
      }
    }
  }
} catch (error) {
  exitWithError(error);
}

let context = null;
if (mode === 'internal' && remaining.length) context = { kind: 'gate', id: remaining[0] };
if (mode === 'internal' && id !== undefined) {
  try {
    if (process.env.GITHUB_ACTIONS === 'true') runSelection.selectHostedRun(id);
    context = { kind: 'independent', id };
  } catch { /* An unverified hosted selection cannot expose history. */ }
}
const history = mode === 'local' || mode === 'internal'
  ? (await import('./history-preview.mjs')).createHistoryPreview({ mode, prefix, context }) : null;
const navigation = mode === 'local' || (mode === 'internal' && context) ? dashboardFiles(true) : null;
const navigationAssets = new Set(['styles.css', 'history.css', 'history.js', 'icons.svg']);
const gateRoute = id => prefix + '_executions/gate/' + id + '/';
const navLink = (href, label, active) => `<a${active ? ' aria-current="page"' : ''} href="${href}">${label}</a>`;

function navigationMarkup(area, view, gateId) {
  const primary = [
    navLink(prefix + 'overview.html', 'Execution Overview', area === 'overview'),
    navLink(prefix + 'history.html', 'Execution History', area === 'history'),
    navLink(prefix + 'quality-gates.html', 'Quality Gates', area === 'gate'),
  ];
  const gateQuery = gateId ? '?gate=' + gateId : '';
  const secondary = area === 'gate' ? [
    navLink(gateId ? gateRoute(gateId) : prefix + 'quality-gates.html', 'Gate Overview', view === 'overview'),
    navLink(prefix + 'gate-history.html' + gateQuery, 'Gate History', view === 'trends'),
    navLink(prefix + 'gate-flaky.html' + gateQuery, 'Flaky Insights', view === 'flaky'),
  ] : area === 'history' ? [
    navLink(prefix + 'history.html', 'Execution Trends', view === 'trends'),
    navLink(prefix + 'execution-flaky.html', 'Flaky Tests', view === 'flaky'),
  ] : [];
  return '<nav class="history-tabs" aria-label="Execution views">' + primary.join('') + '</nav>' +
    (secondary.length ? '<nav class="history-tabs" aria-label="Section views">' + secondary.join('') + '</nav>' : '');
}

function withNavigation(html, area, view, gateId) {
  const bars = navigationMarkup(area, view, gateId);
  const content = html.replace(/<(?:nav|div) class="history-tabs" (?:role="navigation" )?aria-label="Execution views">[\s\S]*?<\/(?:nav|div)>/, '');
  const styled = content.includes('href="./assets/history.css"') ? content :
    content.replace('</head>', `<link rel="stylesheet" href="${prefix}_navigation/history.css"></head>`);
  return /<main\b/.test(styled) ? styled.replace(/(<main\b[^>]*>)/, '$1' + bars) :
    /<body\b/.test(styled) ? styled.replace(/(<body\b[^>]*>)/, '$1' + bars) : bars + styled;
}

function historyPage(area, view, gateId) {
  const title = area === 'gate' ? 'Quality Gates' : 'Execution History';
  const kind = area === 'gate' ? 'gate' : 'independent';
  const template = view === 'overview' ? historyDocument({ interactive: false }) : navigation.get('history.html');
  const html = withNavigation(template, area, view, gateId)
    .replace('<html ', `<html data-history-kind="${kind}" data-history-view="${view}" data-history-api="${prefix}history-data.json" `)
    .replaceAll('./assets/', prefix + '_navigation/')
    .replace(/· Execution History<\/title>/, '· ' + title + '</title>')
    .replace('id="history-title">Execution History', 'id="history-title">' + title);
  return kind === 'independent' ? html : html
    .replace('Run your first automation suite', 'Run your first quality gate')
    .replace('Run the configured default suite. The `--forbid-only` flag helps verify coverage for comparisons.',
      'Choose a configured gate strategy and run it from your project folder.')
    .replace('npm test -- --forbid-only', 'npm run gate -- &lt;strategy&gt;')
    .replace('Copy suite command', 'Copy gate command')
    .replace(/<p>Open Playwright HTML[\s\S]*?(?=<p>A completed run)/,
      '<p>Open Quality Gates to view the saved gate and its stage reports.</p><code id="history-report-command" hidden></code>' +
      '<button type="button" id="history-copy-report" hidden></button>');
}

function emptyPage(area, title, message) {
  return historyPage(area, 'overview')
    .replace(/<button[^>]*id="history-theme"[^>]*>[^<]*<\/button>/, '')
    .replace(/<main\b[\s\S]*?<\/main>/, '<main class="shell" id="main">' + navigationMarkup(area, 'overview') +
      `<section class="section"><h1>${title}</h1><p>${message}</p></section></main>`);
}

function page(response, method, body) {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' }).end(method === 'HEAD' ? undefined : body);
}

function redirect(response, location) {
  response.writeHead(302, { Location: location, 'Cache-Control': 'no-store' }).end();
}
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8',
  '.ico': 'image/x-icon',
  '.zip': 'application/zip',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.dat': 'application/octet-stream',
  '.pdf': 'application/pdf',
};

function attachmentName(relative, search, extension) {
  if (!/^(?:(?:stages\/)?[a-z][a-z0-9-]*\/)?(?:artifacts|runtime)\//.test(relative)) return null;
  const names = new URLSearchParams(search).getAll('download');
  if (names.length === 1 && /^[a-z0-9][a-z0-9._-]{0,240}$/i.test(names[0]) &&
      extname(names[0]).toLowerCase() === extension) return names[0];
  if (extension !== '.zip') return null;
  if (/\/evidence\/[a-f0-9]{24}\.zip$/.test(relative)) return 'trace.zip';
  const name = basename(relative);
  return /^[a-z0-9][a-z0-9._-]{0,240}$/i.test(name) ? name : 'artifact.zip';
}

async function serve(request, response, attempt = 0) {
  try {
    if (request.headers.host !== '127.0.0.1:' + port || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(403).end();
      return;
    }
    const queryIndex = request.url.indexOf('?');
    const rawPath = queryIndex === -1 ? request.url : request.url.slice(0, queryIndex);
    const search = queryIndex === -1 ? '' : request.url.slice(queryIndex + 1);
    const pathname = decodeURIComponent(rawPath);
    if (/%(?:2f|5c)/i.test(rawPath) || pathname.includes('\\') || pathname.includes('\0') ||
        pathname.split('/').some(segment => segment === '.' || segment === '..')) {
      response.writeHead(404).end();
      return;
    }
    if (pathname === '/') {
      response.writeHead(302, { Location: prefix }).end();
      return;
    }
    if (!pathname.startsWith(prefix)) {
      response.writeHead(404).end();
      return;
    }
    let relative = pathname.slice(prefix.length);
    const historical = /^_executions(?:\/|$)/i.test(relative);
    const navigationRoute = /^(?:overview\.html|quality-gates\.html|gate-history\.html|gate-flaky\.html|execution-flaky\.html|_navigation(?:\/.*)?)$/i.test(relative);
    const reserved = historical ||
      /(?:^|\/)(?:history\.html|history-data\.json|assets\/history\.(?:js|css))(?:\/|$)/i.test(relative);
    if (reserved && !history) {
      response.writeHead(404).end();
      return;
    }
    if (navigationRoute && !navigation) {
      response.writeHead(404).end();
      return;
    }
    if (navigation && relative.startsWith('_navigation/')) {
      const asset = relative.slice('_navigation/'.length);
      if (!navigationAssets.has(asset)) { response.writeHead(404).end(); return; }
      response.writeHead(200, { 'Content-Type': contentTypes[extname(asset)], 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff' }).end(request.method === 'HEAD' ? undefined : navigation.get('assets/' + asset));
      return;
    }
    if (navigation && relative === 'overview.html') {
      let latest;
      try {
        latest = mode === 'local' ? runSelection.selectRun() : context.kind === 'independent' && run;
        if (latest && history.resolve('_executions/independent/' + latest.runId + '/')) {
          redirect(response, prefix + '_executions/independent/' + latest.runId + '/');
          return;
        }
      } catch { /* The selected dashboard may be missing or unreadable. */ }
      if (mode === 'local' && !latest && !remaining.length && !run && !starter) {
        redirect(response, prefix + 'index.html');
        return;
      }
      page(response, request.method, emptyPage('overview', 'Execution Overview', mode === 'internal'
        ? 'No independent dashboard is authorised in this preview. Start an Internal preview for the desired independent run.'
        : 'The latest independent dashboard is unavailable. Run a suite and build its dashboard, or choose a saved execution in History.'));
      return;
    }
    if (navigation && relative === 'quality-gates.html') {
      const latest = history.latestGate();
      if (latest) {
        try {
          if (history.resolve('_executions/gate/' + latest.runId + '/')) {
            redirect(response, gateRoute(latest.runId));
            return;
          }
        } catch { /* Keep the latest selection explicit when its dashboard is missing. */ }
      }
      page(response, request.method, emptyPage('gate', 'Quality Gates', mode === 'internal'
        ? 'No saved gate dashboard is authorised in this preview. Start an Internal preview with the desired gate ID.'
        : latest ? 'The latest gate dashboard is unavailable. See Gate History for saved evidence.' : 'No quality gates are saved yet. Run a configured gate to populate this page.'));
      return;
    }
    if (navigation && ['history.html', 'execution-flaky.html', 'gate-history.html', 'gate-flaky.html'].includes(relative)) {
      const area = relative.startsWith('gate-') ? 'gate' : 'history';
      const view = relative.includes('flaky') ? 'flaky' : 'trends';
      const gateId = area === 'gate' ? new URLSearchParams(search).get('gate') : null;
      if (gateId !== null && (!/^gate-[a-f0-9]{32}$/.test(gateId) || !history.resolve('_executions/gate/' + gateId + '/'))) {
        response.writeHead(404).end();
        return;
      }
      page(response, request.method, historyPage(area, view, gateId));
      return;
    }
    let servingRoot = root;
    let servingPhysicalRoot = physicalRoot;
    let gateId = remaining[0];
    let gate = gateId && !historical ? readGate(gateId, { mode }) : undefined;
    if (historical) {
      if (relative.includes(':')) {
        response.writeHead(404).end();
        return;
      }
      const target = history.resolve(relative);
      if (!target) {
        response.writeHead(404).end();
        return;
      }
      servingRoot = target.root;
      servingPhysicalRoot = await realpath(servingRoot);
      relative = target.path;
      gate = target.gate;
      gateId = gate?.runId;
    }
    if (relative === 'history-data.json') {
      await history.serve(request, response, search);
      return;
    }
    if (starter && !historical) {
      if (!relative || relative === 'index.html') {
        response.writeHead(302, { Location: prefix + 'history.html' }).end();
        return;
      }
      const data = starter.get(relative);
      if (!data) { response.writeHead(404).end(); return; }
      response.writeHead(200, { 'Content-Type': contentTypes[extname(relative)], 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff' }).end(request.method === 'HEAD' ? undefined : data);
      return;
    }
    const filename = resolve(servingRoot, relative + (pathname.endsWith('/') ? 'index.html' : ''));
    const extension = extname(filename).toLowerCase();
    const type = contentTypes[extension];
    if (!filename.startsWith(servingRoot + sep) || !type) {
      response.writeHead(404).end();
      return;
    }
    if (historical) runSelection.assertArtifactFile(filename);
    const physicalFile = await realpath(filename);
    if (!physicalFile.startsWith(servingPhysicalRoot + sep)) {
      response.writeHead(404).end();
      return;
    }
    if (navigation && historical && relative === 'history.html') {
      page(response, request.method, historyPage(gateId ? 'gate' : 'history', 'trends', gateId));
      return;
    }
    const index = relative.replace(/(?:^|\/)index\.html$/, '');
    if (navigation && (!index || gate?.stages.some(({ suite }) => index.replace(/\/$/, '') === stageDashboardPath(suite)))) {
      if (!/^gate-[a-f0-9]{32}$/.test(gateId ?? '')) gateId = undefined;
      page(response, request.method, request.method === 'HEAD' ? undefined :
        withNavigation(await readFile(physicalFile, 'utf8'), gateId ? 'gate' : 'overview', 'overview', gateId));
      return;
    }
    const data = request.method === 'HEAD' ? undefined : await readFile(physicalFile);
    const headers = { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
    const attachment = attachmentName(relative, search, extension);
    if (attachment) {
      const info = data ? null : await stat(physicalFile);
      if (info && !info.isFile()) {
        response.writeHead(404).end();
        return;
      }
      headers['Content-Disposition'] = 'attachment; filename="' + attachment + '"';
      headers['Content-Length'] = data?.length ?? info.size;
    }
    response.writeHead(200, headers).end(data);
  } catch (error) {
    // The completed private tree can briefly move between the two directory renames.
    // Resolve the entire request again, including ownership and physical path checks.
    if (mode !== 'public' && error.code === 'ENOENT' && attempt < 4 && !response.headersSent && !response.destroyed) {
      await delay(10 * 2 ** attempt);
      return serve(request, response, attempt + 1);
    }
    response.writeHead(404).end();
  }
}

const server = createServer(serve);

let starter;
try {
  runSelection.assertArtifactFile(resolve(root, 'index.html'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  if (mode !== 'local' || id !== undefined || remaining.length || process.env.GITHUB_ACTIONS === 'true') {
    const kind = remaining.length ? 'gate' : 'run';
    const execution = remaining[0] ?? run?.runId;
    exitWithError(new DashboardCliError(`The ${mode} dashboard for ${execution ? kind + ' ' + execution : 'this report'} has not been generated. ` +
      (mode === 'local' && execution && process.env.GITHUB_ACTIONS !== 'true' ? recoveryGuidance(kind, execution)
        : 'Build it for the selected execution first.')));
  }
  starter = dashboardFiles(true);
  starter.delete('index.html');
  starter.delete('assets/dashboard.js');
  starter.set('history.html', starter.get('history.html').replace('      <a href="./index.html">Execution Overview</a>', ''));
}
const physicalRoot = starter ? null : await realpath(root);
function onListenError(error) {
  server.off('listening', onListening);
  const address = '127.0.0.1:' + port;
  if (error.code === 'EADDRINUSE' && !explicitPort && port < lastDefaultPort) {
    port++;
    listen();
    return;
  }
  const action = error.code !== 'EADDRINUSE' ? '' : explicitPort
    ? ' Set DASHBOARD_PORT to a free port or unset it for automatic selection.'
    : ` Ports ${defaultPort}–${lastDefaultPort} are occupied. Set DASHBOARD_PORT to a free port.`;
  console.error('Dashboard preview could not listen on ' + address + ': ' + error.message + '.' + action);
  process.exitCode = 1;
}
function listen() {
  server.once('error', onListenError);
  server.once('listening', onListening);
  server.listen(port, '127.0.0.1');
}

function onListening() {
  server.off('error', onListenError);
  const url = 'http://127.0.0.1:' + port + prefix;
  console.log('Dashboard preview: ' + url);
  if (open) {
    const command = process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
    const browser = spawn(command, args, { stdio: 'ignore' });
    const launchFailed = () => console.warn('Could not open the browser automatically. Open ' + url);
    browser.once('error', launchFailed);
    browser.once('exit', code => { if (code !== 0) launchFailed(); });
    browser.unref();
  }
}

listen();
