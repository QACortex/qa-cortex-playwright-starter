import project from '../configuration/project.cjs';
import runSelection from '../configuration/run-selection.cjs';
import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { gateDashboardDestination, independentDashboardDestination } from './build-dashboard.mjs';

const mode = process.env.REPORT_MODE ?? 'local';
const { id, remaining } = runSelection.runArguments(process.argv.slice(2), { allowPositionals: true });
if (remaining.length > 1 || (id !== undefined && remaining.length)) throw new Error('Select one independent run or quality gate.');
const run = remaining.length ? null : runSelection.selectRun(id, { legacyOnly: process.env.GITHUB_ACTIONS === 'true' });
const root = remaining.length ? gateDashboardDestination(mode, remaining[0]) : independentDashboardDestination(mode, run);
const port = Number(process.env.DASHBOARD_PORT ?? 8000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid dashboard port.');
project.assertArtifactPath(root);
const prefix = project.settings.previewPath;
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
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

const server = createServer(async (request, response) => {
  try {
    if (request.headers.host !== '127.0.0.1:' + port || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(403).end();
      return;
    }
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    if (pathname === '/') {
      response.writeHead(302, { Location: prefix }).end();
      return;
    }
    if (!pathname.startsWith(prefix)) {
      response.writeHead(404).end();
      return;
    }
    const relative = decodeURIComponent(pathname.slice(prefix.length)) + (pathname.endsWith('/') ? 'index.html' : '');
    const filename = resolve(root, relative);
    const type = contentTypes[extname(filename)];
    if (!filename.startsWith(root + sep) || !type) {
      response.writeHead(404).end();
      return;
    }
    const physicalFile = await realpath(filename);
    if (!physicalFile.startsWith(physicalRoot + sep)) {
      response.writeHead(404).end();
      return;
    }
    const data = request.method === 'HEAD' ? undefined : await readFile(physicalFile);
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(data);
  } catch {
    response.writeHead(404).end();
  }
});

try {
  runSelection.assertArtifactFile(resolve(root, 'index.html'));
} catch (error) {
  if (error.code === 'ENOENT') throw new Error('Dashboard unavailable. Build it for the selected execution first.', { cause: error });
  throw error;
}
const physicalRoot = await realpath(root);
server.listen(port, '127.0.0.1', () => {
  console.log('Dashboard preview: http://127.0.0.1:' + port + prefix);
});
