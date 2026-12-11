import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { TestInfo } from '@playwright/test';

export type RuntimeAttempt = {
  runId: string;
  identity: string;
  testTitle: string;
  project: string;
  environment: string;
  retry: number;
  repeatIndex: number;
  executedAt: string;
};

export type RuntimeData<T extends object> = Omit<RuntimeAttempt, 'identity'> & {
  schemaVersion: 1;
  testId: string;
  status: 'passed';
  data: T;
};

type Payload = Record<string, unknown>;

function isObject(value: unknown): value is Payload {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isRunId(value: unknown): value is string {
  return typeof value === 'string' && /^run-\d{8}T\d{9}Z-[a-f0-9]{32}$/.test(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}

export function createRuntimeRunId(): string {
  return 'run-' + new Date().toISOString().replace(/[-:.]/g, '') + '-' + randomUUID().replaceAll('-', '');
}

function runDirectory(root: string, runId: string): string {
  if (!isRunId(runId)) throw new Error('Invalid runtime data execution identifier.');
  return join(root, runId);
}

function attemptKey(attempt: Pick<RuntimeAttempt, 'identity' | 'project' | 'retry' | 'repeatIndex'>): string {
  if (!isText(attempt.identity) || !isText(attempt.project) || !isIndex(attempt.retry) || !isIndex(attempt.repeatIndex)) {
    throw new Error('Invalid runtime data attempt identity.');
  }
  return createHash('sha256').update(JSON.stringify([
    attempt.identity, attempt.project, attempt.repeatIndex, attempt.retry,
  ])).digest('hex');
}

function slug(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 32) || 'test';
}

export async function stageRuntimeData<T extends object>(
  testInfo: TestInfo, data: T, testId = testInfo.testId,
): Promise<string> {
  const root = process.env.QA_CORTEX_RUNTIME_ROOT;
  if (!root) throw new Error('Runtime data setup did not initialize the export directory.');
  const runId = process.env.QA_CORTEX_RUNTIME_RUN_ID;
  if (!runId || process.env.QA_CORTEX_RUNTIME_REPORTER_RUN_ID !== runId) {
    throw new Error('Runtime data export requires the configured runtime reporter. Remove the CLI reporter override and use the configured reporter list.');
  }
  return stageRuntimeAttempt(root, runId, {
    identity: testInfo.testId,
    project: testInfo.project.name || 'default',
    retry: testInfo.retry,
    repeatIndex: testInfo.repeatEachIndex,
  }, { testId, data });
}

export async function stageRuntimeAttempt(
  root: string, runId: string, attempt: Pick<RuntimeAttempt, 'identity' | 'project' | 'retry' | 'repeatIndex'>,
  payload: { testId: string; data: object },
): Promise<string> {
  const directory = join(runDirectory(root, runId), '.staging');
  const receipt = join(directory, attemptKey(attempt));
  const filePath = join(receipt, 'payload.json');
  if (!isText(payload.testId) || !isObject(payload.data)) throw new Error('Expected a test ID and a JSON object payload.');
  assertJsonValue(payload.data);
  const json = JSON.stringify(payload);
  try {
    await mkdir(directory, { recursive: true });
    // An exclusive directory records that this attempt requires an export.
    await mkdir(receipt, { mode: 0o700 });
    await writeFile(filePath, json, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    return filePath;
  } catch (cause) {
    throw new Error('Could not stage runtime data: ' + errorCode(cause), { cause });
  }
}

export async function readStagedRuntimeData<T extends object>(
  filePath: string, testId: string, validateData: (value: unknown) => value is T,
): Promise<T> {
  const value = parseJson(await readFile(filePath, 'utf8'));
  if (value.testId !== testId || !validateData(value.data)) {
    throw new Error('Staged runtime JSON does not match the expected test or data structure.');
  }
  return value.data;
}

function assertJsonValue(value: unknown, ancestors = new Set<object>()): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0))) return;

  if (typeof value !== 'object' || ancestors.has(value)) {
    throw new Error('Runtime data payload must contain only JSON values without circular references.');
  }
  const array = Array.isArray(value);
  const prototype: unknown = Object.getPrototypeOf(value);
  if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
    throw new Error('Runtime data payload supports plain objects and arrays only.');
  }
  const keys = Reflect.ownKeys(value).filter(key => !array || key !== 'length');
  if (array && keys.length !== value.length) throw new Error('Runtime data arrays must be dense.');
  ancestors.add(value);
  for (const [index, key] of keys.entries()) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || (array && key !== String(index)) || !property?.enumerable || !('value' in property)) {
      throw new Error('Runtime data payload supports enumerable string-keyed data properties only.');
    }
    assertJsonValue(property.value, ancestors);
  }
  ancestors.delete(value);
}

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException | undefined)?.code ?? 'invalid data';
}

function parseJson(json: string): Payload {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('Runtime data contains malformed JSON.');
  }
  if (!isObject(value)) throw new Error('Runtime data must contain a JSON object.');
  return value;
}

export async function persistRuntimeData(
  root: string, attempt: RuntimeAttempt, outcome: { status: string; expectedStatus: string },
): Promise<string | undefined> {
  if (outcome.status !== 'passed' || outcome.expectedStatus !== 'passed') return;
  const directory = runDirectory(root, attempt.runId);
  const key = attemptKey(attempt);
  const receipt = join(directory, '.staging', key);
  try {
    await stat(receipt);
  } catch (cause) {
    if (errorCode(cause) === 'ENOENT') return;
    throw new Error('Could not inspect runtime data staging: ' + errorCode(cause), { cause });
  }
  let json: string;
  try {
    json = await readFile(join(receipt, 'payload.json'), 'utf8');
  } catch (cause) {
    throw new Error('Could not read staged runtime data: ' + errorCode(cause), { cause });
  }

  const { testId, data } = parseJson(json);
  const { identity: _identity, ...metadata } = attempt;
  const envelope = { schemaVersion: 1, ...metadata, testId, status: 'passed', data };
  validateEnvelope(envelope);
  const name = [slug(envelope.testId), slug(attempt.project), 'repeat' + attempt.repeatIndex, 'retry' + attempt.retry, key.slice(0, 24)].join('-');
  const path = join(directory, name + '.json');
  const temp = join(directory, '.staging', randomUUID() + '.tmp');
  try {
    await writeFile(temp, JSON.stringify(envelope, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    // Linking is atomic and fails if the final filename already exists.
    await link(temp, path);
    return path;
  } catch (cause) {
    throw new Error('Could not persist runtime data: ' + errorCode(cause), { cause });
  } finally {
    await rm(temp, { force: true });
  }
}

export async function cleanRuntimeStaging(root: string, runId: string): Promise<void> {
  await rm(join(runDirectory(root, runId), '.staging'), { recursive: true, force: true });
}

function validateEnvelope(value: Payload): asserts value is RuntimeData<Payload> {
  if (!Object.hasOwn(value, 'schemaVersion')) throw new Error('Invalid runtime data metadata.');
  if (value.schemaVersion !== 1) throw new Error('Unsupported runtime data schema version.');
  if (!isRunId(value.runId) || !isText(value.testId) || !isText(value.testTitle) ||
      !isText(value.project) || !isText(value.environment) || !isTimestamp(value.executedAt) ||
      !isIndex(value.retry) || !isIndex(value.repeatIndex) || value.status !== 'passed') {
    throw new Error('Invalid runtime data metadata.');
  }
  if (!isObject(value.data)) throw new Error('Invalid runtime data payload.');
  assertJsonValue(value.data);
}

export function parseRuntimeData(json: string): RuntimeData<Payload> {
  const value = parseJson(json);
  validateEnvelope(value);
  return value;
}

export async function readRuntimeData(filePath: string): Promise<RuntimeData<Payload>>;
export async function readRuntimeData<T extends object>(
  filePath: string, validateData: (value: unknown) => value is T,
): Promise<RuntimeData<T>>;
export async function readRuntimeData(
  filePath: string, validateData?: (value: unknown) => boolean,
): Promise<RuntimeData<object>> {
  if (!filePath.endsWith('.json') || resolve(filePath).split(/[\\/]/).includes('.staging')) {
    throw new Error('Select a finalized runtime JSON file.');
  }
  let json: string;
  try {
    json = await readFile(filePath, 'utf8');
  } catch (cause) {
    throw new Error('Could not read runtime data file: ' + errorCode(cause), { cause });
  }
  const value = parseRuntimeData(json);
  if (validateData && !validateData(value.data)) throw new Error('Unexpected runtime business data structure.');
  return value;
}
