import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../site', import.meta.url));
const prefix = '/qa-cortex-playwright-starter/';
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
};

const server = createServer(async (request, response) => {
  try {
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
    const data = await readFile(filename);
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(data);
  } catch {
    response.writeHead(404).end();
  }
});

await readFile(resolve(root, 'index.html'));
server.listen(8000, '127.0.0.1', () => {
  console.log('Dashboard preview: http://127.0.0.1:8000' + prefix);
});
