import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import project from '../configuration/project.cjs';
import executionOwner from '../configuration/execution-owner.cjs';
import { isRunId } from '../utilities/data-export.mts';

const gatePattern = /^gate-[a-f0-9]{32}$/;
const usage = 'Use --run=<run-id>, --gate=<gate-id> or <gate-id>.';

// An expected user-facing failure: the CLI prints only its message.
export class DashboardCliError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'DashboardCliError';
  }
}

const fail = message => { throw new DashboardCliError(message); };
const shown = value => JSON.stringify(value.length > 80 ? value.slice(0, 80) + '…' : value);

// Parses dashboard build and preview selections. Returns { run } , { gate }, { report } (build only) or {} for the
// default selection. A positional gate-* argument is always a gate ID and never a report path.
export function parseDashboardArguments(args, { reports = false } = {}) {
  const options = {};
  const positionals = [];
  let terminated = false;
  for (const argument of args) {
    if (!terminated && argument === '--') {
      terminated = true;
    } else if (!terminated && argument.startsWith('-')) {
      const [, name, value] = /^--(run|gate)(?:=(.*))?$/s.exec(argument) ?? [];
      if (!name) fail('Unsupported option ' + shown(argument) + '. ' + usage);
      if (!value) fail(`Missing value for --${name}. Use --${name}=<${name}-id>.`);
      if (options[name] !== undefined) fail(`Specify --${name} only once.`);
      options[name] = value;
    } else {
      positionals.push(argument);
    }
  }
  if (options.run !== undefined && options.gate !== undefined) fail('Select either --run=<run-id> or --gate=<gate-id>, not both.');
  if (positionals.length > 1 || (positionals.length && (options.run !== undefined || options.gate !== undefined))) {
    fail('Select only one execution' + (reports ? ' or JSON report' : '') + '. ' + usage);
  }
  const [positional] = positionals;
  if (options.run !== undefined) {
    if (!isRunId(options.run)) fail('Malformed run ID ' + shown(options.run) + '. Expected run-<UTC timestamp>-<32 hexadecimal characters>.');
    return { run: options.run };
  }
  const gate = options.gate ?? (/^gate-/i.test(positional ?? '') ? positional : undefined);
  if (gate !== undefined) {
    if (!gatePattern.test(gate)) fail('Malformed gate ID ' + shown(gate) + '. Expected gate- followed by 32 lowercase hexadecimal characters.');
    return { gate };
  }
  if (positional === undefined) return {};
  if (/^run-/i.test(positional)) fail('Use --run=' + positional + ' to select an independent run.');
  if (!reports) fail('Unsupported argument ' + shown(positional) + '. ' + usage);
  const report = resolve(positional);
  if (!lstatSync(report, { throwIfNoEntry: false })?.isFile()) fail('JSON report not found: ' + positional + '.');
  return { report };
}

export function recoveryCommands(kind, id) {
  const option = (kind === 'gate' ? '--gate=' : '--run=') + id;
  return ['node framework/dashboard/build-dashboard.mjs ' + option, 'npm run dashboard -- ' + option];
}

export function recoveryGuidance(kind, id) {
  const [build, preview] = recoveryCommands(kind, id);
  return `Rebuild the dashboard, then open it:\n  ${build}\n  ${preview}`;
}

// Confirms that a selected run or gate exists and has finalised, so its dashboard may be built or served.
export function assertDashboardEligible(kind, id) {
  const status = executionOwner.executionState(project.artifactPath(), kind, id);
  if (status.state === 'missing') {
    fail(`Unknown ${kind === 'gate' ? 'gate' : 'run'} ${id}. No saved ${kind === 'gate' ? 'quality gate' : 'independent run'} has this ID in artifacts/${kind === 'gate' ? 'quality-gates' : 'runs'}. Check the ID.`);
  }
  if (status.state !== 'finalised') fail(executionOwner.unfinalisedMessage(kind, id, status));
}

// A failure to generate an eligible execution's dashboard. Expected causes keep a concise message; unexpected ones
// keep their stack as the cause for troubleshooting.
export function generationFailure(kind, id, error) {
  return new DashboardCliError(`Dashboard for ${kind} ${id} was not generated: ${error.message}\n` +
    `Retry when the cause is resolved. ${recoveryGuidance(kind, id)}`, { cause: error });
}

// Framework validation errors and filesystem errors are expected; programming errors keep their stack.
function expected(error) {
  return error instanceof DashboardCliError || (error instanceof Error && (error.constructor === Error || typeof error.code === 'string'));
}

export function reportCliError(error) {
  if (error instanceof SyntaxError) console.error('Invalid report metadata JSON.');
  else if (!expected(error)) console.error(error);
  else {
    console.error(error.message);
    if (error.cause && !expected(error.cause) && !(error.cause instanceof SyntaxError)) console.error(error.cause);
  }
  process.exitCode = 1;
}
