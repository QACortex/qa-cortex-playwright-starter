import project from '../configuration/project.cjs';
import runSelection from '../configuration/run-selection.cjs';
import localReports from '../reporting/local-reports.cjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, extname, resolve, sep } from 'node:path';
import { dashboardFiles, gateDashboardDestination, generate, independentDashboardDestination } from './build-dashboard.mjs';
import { regularFile } from '../reporting/dashboard-artifacts.mjs';

const mode = process.env.REPORT_MODE ?? 'local';
const args = process.argv.slice(2);
const open = args[0] === '--open';
const { id, remaining } = runSelection.runArguments(open ? args.slice(1) : args, { allowPositionals: true });
if (remaining.length > 1 || (id !== undefined && remaining.length)) throw new Error('Select one independent run or quality gate.');
const run = remaining.length ? null : runSelection.selectRun(id);
const root = remaining.length ? gateDashboardDestination(mode, remaining[0]) : independentDashboardDestination(mode, run);
const explicitPort = process.env.DASHBOARD_PORT !== undefined;
const defaultPort = 8000;
const lastDefaultPort = 8010;
let port = Number(process.env.DASHBOARD_PORT ?? defaultPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid dashboard port.');
project.assertArtifactPath(root);
const prefix = project.settings.previewPath;

if (open && mode === 'local' && !remaining.length && process.env.GITHUB_ACTIONS !== 'true' &&
    process.env.QA_CORTEX_HOSTED_REPORT !== '1') {
  const { paths } = project.defaults.reporting;
  const json = runSelection.artifact(run, paths.json);
  project.assertArtifactPath(json, false);
  if (run || regularFile(json)) {
    const release = runSelection.lockArtifacts(run);
    try {
      const index = runSelection.artifact(run, paths.reports, 'allure', 'index.html');
      project.assertArtifactPath(index, false);
      const report = regularFile(index);
      if ((!report || report.mtimeMs < Date.parse(run?.startedAt)) && localReports.hasAllureResults(run)) {
        try {
          const status = localReports.execute('allure-generate', run);
          if (status !== 0) console.warn('Allure generation exited with code ' + status + '. Check that Java is available.');
        } catch (error) {
          console.warn('Allure generation failed: ' + error.message);
        }
      }
      await generate({ run });
    } finally {
      release();
    }
  }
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

const server = createServer(async (request, response) => {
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
    const reserved = historical ||
      /(?:^|\/)(?:history\.html|history-data\.json|assets\/history\.(?:js|css))(?:\/|$)/i.test(relative);
    if (reserved && !history) {
      response.writeHead(404).end();
      return;
    }
    let servingRoot = root;
    let servingPhysicalRoot = physicalRoot;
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
  } catch {
    response.writeHead(404).end();
  }
});

let starter;
try {
  runSelection.assertArtifactFile(resolve(root, 'index.html'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  if (mode !== 'local' || run || id !== undefined || remaining.length || process.env.GITHUB_ACTIONS === 'true') {
    throw new Error('Dashboard unavailable. Build it for the selected execution first.', { cause: error });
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
