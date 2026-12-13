import { resolve } from 'node:path';
import project from '../configuration/project.cjs';
import selection from '../configuration/run-selection.cjs';
import { isRunId } from '../utilities/data-export.mts';
import { collectExecutionHistory, collectHistoryOptions, hasRecordedExecutions, latestRecordedGate, readGate } from '../reporting/execution-history.mjs';
import { collectFlakyAnalytics } from '../reporting/flaky-analytics.mjs';
import { scanText } from '../security/public-content-validation.mjs';

const { assertArtifactFile, readRun, isRecordedApplication } = selection;
const selector = /^[a-z][a-z0-9_-]{0,79}$/;
const route = /^_executions\/(independent|gate)\/([^/]+)\/(.*)$/;
const validId = (kind, id) => kind === 'independent' ? isRunId(id) : /^gate-[a-f0-9]{32}$/.test(id);

function query(search) {
  if (search.length > 1024) return null;
  const params = new URLSearchParams(search);
  const allowed = ['kind', 'options', 'limit', 'suite', 'environment', 'application', 'browsers', 'strategy', 'view', 'policy'];
  if ([...params.keys()].some(key => !allowed.includes(key) || params.getAll(key).length !== 1)) return null;
  const kind = params.get('kind') ?? 'independent';
  if (!['independent', 'gate'].includes(kind)) return null;
  const view = params.get('view') ?? 'trends';
  if (!['trends', 'flaky'].includes(view)) return null;
  if (params.has('options')) {
    return params.get('options') === '1' && [...params.keys()].every(key => ['kind', 'options', 'view'].includes(key))
      ? { kind, view, options: true } : null;
  }
  const range = params.get('limit') ?? '10';
  if (!['5', '10', '30', 'all'].includes(range)) return null;
  const filters = { kind };
  if (params.has('policy')) {
    const policy = params.get('policy');
    if (kind !== 'gate' || !['tolerant', 'strict', 'unavailable'].includes(policy)) return null;
    filters.policy = policy;
  }
  for (const key of ['suite', 'environment', 'application', 'strategy']) {
    if (!params.has(key)) continue;
    const value = params.get(key);
    if ((key === 'suite' || key === 'strategy') && !project.isSuiteId(value)) return null;
    if (key === 'environment' && !project.allowedEnvironmentName(value)) return null;
    if (key === 'application' && value !== 'all' && !isRecordedApplication(value)) return null;
    if ((key === 'strategy' && kind !== 'gate') || (['suite', 'application'].includes(key) && kind !== 'independent')) return null;
    filters[key] = key === 'application' && value === 'all' ? null : value;
  }
  if (params.has('browsers')) {
    const browsers = params.get('browsers').split(',');
    if ((kind === 'gate' && view !== 'flaky') || !browsers.every(value => selector.test(value) && Object.hasOwn(project.defaults.browserDevices, value)) ||
        new Set(browsers).size !== browsers.length) return null;
    filters.browsers = browsers;
  }
  return { kind, view, filters, limit: range === 'all' ? range : Number(range) };
}

function protectRanking(metrics, links) {
  const knownCredentials = Object.entries(process.env)
    .filter(([key, value]) => value?.length >= 4 && /(?:^|_)(?:PASSWORD|PASSWD|TOKEN|SECRET|API_KEY|PRIVATE_KEY|USERNAME|(?:REGISTRATION_)?EMAIL)$/i.test(key))
    .map(([, value]) => value);
  function safeLabel(value) {
    try {
      scanText(value);
      if (knownCredentials.some(secret => value.includes(secret)) ||
          /(?:^|[\s("'])\/[\w.~-]/.test(value) ||
          /\b(?:password|passwd|token|secret|api[_ -]?key|credentials?)\s*[:=]\s*\S/i.test(value)) return 'Unavailable';
      return value;
    } catch {
      return 'Unavailable';
    }
  }
  for (const { ranking } of Object.values(metrics)) {
    for (const row of ranking) {
      row.file = safeLabel(row.file);
      row.titlePath = row.titlePath.map(safeLabel);
      if (row.applicationName) row.applicationName = safeLabel(row.applicationName);
      if (row.nativeTestId) row.nativeTestId = safeLabel(row.nativeTestId);
      for (const execution of row.executions) execution.dashboardHref = links.get(execution.id) ?? null;
    }
  }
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
    return mode === 'local' || (mode === 'internal' && context?.kind === kind && context.id === id);
  }
  return {
    latestGate: () => latestRecordedGate(mode, authorizedExecutions),
    resolve(relative) {
      const match = route.exec(relative);
      if (!match) return null;
      const [, kind, id, path] = match;
      if (!validId(kind, id) || !allowed(kind, id)) return null;
      const root = kind === 'independent' ? project.runPath(id, 'dashboard', mode) : project.gatePath(id, 'dashboard', mode);
      let gate;
      if (kind === 'independent') {
        if (readRun(id, { maxBytes: 128 * 1024 }).status === 'running') return null;
      } else {
        gate = readGate(id, { mode });
      }
      assertArtifactFile(resolve(root, 'index.html'));
      return { root, path, gate };
    },
    async serve(request, response, search) {
      if (mode !== 'local' && (mode !== 'internal' || !context)) {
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
          send(response, request.method, 200, { schemaVersion: 1,
            options: collectHistoryOptions({ ...scope, kind: options.kind, testLevel: options.view === 'flaky' }) });
          return;
        }
        const collect = options.view === 'flaky' ? collectFlakyAnalytics : collectExecutionHistory;
        const history = collect({ ...scope, filters: options.filters, limit: options.limit });
        if (mode === 'local') {
          try { history.firstExecution = !hasRecordedExecutions(); } catch { /* Missing access is not first-time usage. */ }
        }
        for (const record of history.records) {
          record.dashboardHref = record.dashboardAvailable && allowed(record.kind, record.id)
            ? prefix + '_executions/' + record.kind + '/' + record.id + '/' : null;
        }
        if (options.view === 'flaky') protectRanking(history.metrics, new Map(history.records.map(record => [record.id, record.dashboardHref])));
        send(response, request.method, 200, history);
      } catch {
        send(response, request.method, 503, { error: 'Execution history is unavailable.' });
      } finally {
        busy = false;
      }
    },
  };
}
