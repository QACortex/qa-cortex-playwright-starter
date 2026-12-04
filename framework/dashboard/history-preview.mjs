import { resolve } from 'node:path';
import project from '../configuration/project.cjs';
import selection from '../configuration/run-selection.cjs';
import { isRunId } from '../utilities/data-export.mts';
import { collectExecutionHistory, collectHistoryOptions } from '../reporting/execution-history.mjs';

const { assertArtifactFile, readArtifactJson, readRun } = selection;
const selector = /^[a-z][a-z0-9_-]{0,79}$/;
const route = /^_executions\/(independent|gate)\/([^/]+)\/(.*)$/;
const validId = (kind, id) => kind === 'independent' ? isRunId(id) : /^gate-[a-f0-9]{32}$/.test(id);

function query(search) {
  if (search.length > 1024) return null;
  const params = new URLSearchParams(search);
  const allowed = ['kind', 'options', 'limit', 'suite', 'environment', 'application', 'browsers', 'strategy'];
  if ([...params.keys()].some(key => !allowed.includes(key) || params.getAll(key).length !== 1)) return null;
  const kind = params.get('kind') ?? 'independent';
  if (!['independent', 'gate'].includes(kind)) return null;
  if (params.has('options')) {
    return params.get('options') === '1' && [...params.keys()].every(key => ['kind', 'options'].includes(key))
      ? { kind, options: true } : null;
  }
  const range = params.get('limit') ?? '10';
  if (!['5', '10', '30', 'all'].includes(range)) return null;
  const filters = { kind };
  for (const key of ['suite', 'environment', 'application', 'strategy']) {
    if (!params.has(key)) continue;
    const value = params.get(key);
    if (!selector.test(value) || (key === 'suite' && !Object.hasOwn(project.settings.execution.suites, value)) ||
        (key === 'strategy' && !['quick', 'release'].includes(value))) return null;
    if ((key === 'strategy' && kind !== 'gate') || (['suite', 'application'].includes(key) && kind !== 'independent')) return null;
    filters[key] = key === 'application' && value === 'all' ? null : value;
  }
  if (params.has('browsers')) {
    const browsers = params.get('browsers').split(',');
    if (kind !== 'independent' || !browsers.every(value => selector.test(value) && Object.hasOwn(project.defaults.browserDevices, value)) ||
        new Set(browsers).size !== browsers.length) return null;
    filters.browsers = browsers;
  }
  return { kind, filters, limit: range === 'all' ? range : Number(range) };
}

function send(response, method, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' });
  response.end(method === 'HEAD' ? undefined : JSON.stringify(body));
}

export function createHistoryPreview({ mode, prefix, context }) {
  let busy = false;
  const authorizedExecutions = context ? [context] : undefined;
  function allowed(kind, id) {
    return mode === 'local' || (context?.kind === kind && context.id === id);
  }
  return {
    resolve(relative) {
      const match = route.exec(relative);
      if (!match) return null;
      const [, kind, id, path] = match;
      if (!validId(kind, id) || !allowed(kind, id)) return null;
      const root = kind === 'independent' ? project.runPath(id, 'dashboard', mode) : project.gatePath(id, 'dashboard', mode);
      if (kind === 'independent') {
        if (readRun(id, { maxBytes: 128 * 1024 }).status === 'running') return null;
      } else {
        const gate = readArtifactJson(project.gatePath(id, 'summary.json'), { maxBytes: 128 * 1024 });
        if (gate?.runId !== id || gate.schemaVersion !== 1 || !['passed', 'blocked', 'interrupted'].includes(gate.status)) return null;
      }
      assertArtifactFile(resolve(root, 'index.html'));
      return { root, path };
    },
    async serve(request, response, search) {
      if (mode === 'internal' && !context) {
        send(response, request.method, 403, { error: 'History requires an explicitly selected Internal execution.' });
        return;
      }
      const options = query(search);
      if (!options) {
        send(response, request.method, 400, { error: 'Invalid execution history filters or range.' });
        return;
      }
      if (busy) {
        send(response, request.method, 429, { error: 'History is busy. Try again shortly.' });
        return;
      }
      busy = true;
      try {
        await new Promise(resolve => setImmediate(resolve));
        if (response.destroyed) return;
        const scope = { mode, authorizedExecutions };
        if (options.options) {
          send(response, request.method, 200, { schemaVersion: 1, options: collectHistoryOptions({ ...scope, kind: options.kind }) });
          return;
        }
        const history = collectExecutionHistory({ ...scope, filters: options.filters, limit: options.limit });
        for (const record of history.records) {
          record.dashboardHref = record.dashboardAvailable && allowed(record.kind, record.id)
            ? prefix + '_executions/' + record.kind + '/' + record.id + '/' : null;
        }
        send(response, request.method, 200, history);
      } catch {
        send(response, request.method, 503, { error: 'Execution history is unavailable.' });
      } finally {
        busy = false;
      }
    },
  };
}
