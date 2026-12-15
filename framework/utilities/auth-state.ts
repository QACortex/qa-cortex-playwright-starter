import { createHash, randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, open, readdir, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { BrowserContext } from '@playwright/test';
import project from '../configuration/project.cjs';

export type AuthState = Awaited<ReturnType<BrowserContext['storageState']>>;
export type AuthScope = {
  runId: string;
  application: string;
  account: string;
  browserProject: string;
  parallelIndex?: number;
};

type AuthCallbacks = {
  login(): Promise<AuthState>;
  isAuthenticated(state: AuthState): Promise<boolean>;
};

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const alias = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;
const maxBytes = 8 * 1024 * 1024;
// On Windows a file just written can report a modification time a few milliseconds later than Date.now().
// State dated up to one second ahead is current; anything later is rejected. Expiry is unchanged.
const futureToleranceMs = 1000;

function runDirectory(runId: string): string {
  if (typeof runId !== 'string' || !uuid.test(runId)) throw new Error('Authentication requires a UUID v4 run ID.');
  return project.artifactPath('auth', runId);
}

function stateShape(value: unknown): value is AuthState {
  if (!value || typeof value !== 'object') return false;
  const { cookies, origins } = value as Partial<AuthState>;
  return Array.isArray(cookies) && cookies.every(cookie => cookie &&
    ['name', 'value', 'domain', 'path'].every(key => typeof cookie[key as keyof typeof cookie] === 'string') &&
    Number.isFinite(cookie.expires) && typeof cookie.httpOnly === 'boolean' && typeof cookie.secure === 'boolean' &&
    ['Strict', 'Lax', 'None'].includes(cookie.sameSite)) &&
    Array.isArray(origins) && origins.every(origin => origin && typeof origin.origin === 'string' &&
      Array.isArray(origin.localStorage) && origin.localStorage.every(entry =>
        entry && typeof entry.name === 'string' && typeof entry.value === 'string') &&
      (!('indexedDB' in origin) || Array.isArray(origin.indexedDB)));
}

async function fileStat(path: string) {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Unsafe authentication state file.');
    return stat;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function readState(path: string, maxAgeMs: number): Promise<AuthState | undefined> {
  const stat = await fileStat(path);
  const now = Date.now();
  if (!stat || stat.size > maxBytes || stat.mtimeMs - now > futureToleranceMs || now - stat.mtimeMs >= maxAgeMs) return;
  const handle = await open(path, 'r');
  try {
    const opened = await handle.stat();
    if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.nlink !== 1 || opened.size > maxBytes) {
      throw new Error('Unsafe authentication state file.');
    }
    let state: unknown;
    try {
      state = JSON.parse(await handle.readFile('utf8'));
    } catch (error) {
      if (error instanceof SyntaxError) return;
      throw error;
    }
    if (stateShape(state)) return state;
  } finally {
    await handle.close();
  }
}

async function acquire(lock: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  do {
    project.assertArtifactPath(lock);
    try {
      await mkdir(lock, { mode: 0o700 });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      await delay(100);
    }
  } while (Date.now() < deadline);
  throw new Error('Authentication state is locked. Check for an interrupted run or use a new run ID.');
}

async function replaceState(temporary: string, path: string): Promise<void> {
  const delays = [50, 100, 200, 400];
  for (let attempt = 0; ; attempt++) {
    project.assertArtifactPath(dirname(path));
    await fileStat(path);
    await fileStat(temporary);
    try {
      await rename(temporary, path);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EBUSY') || attempt >= delays.length) throw error;
      await delay(delays[attempt]);
    }
  }
}

export async function getAuthState(scope: AuthScope, callbacks: AuthCallbacks): Promise<AuthState | undefined> {
  const policy = project.settings.authentication;
  if (!policy?.enabled) return undefined;
  const { runId, application, account, browserProject, parallelIndex } = scope;
  if (![application, account, browserProject].every(value => typeof value === 'string' && alias.test(value)) ||
      (policy.reuse === 'worker' && (!Number.isSafeInteger(parallelIndex) || (parallelIndex ?? -1) < 0))) {
    throw new Error('Authentication requires safe application, account and browser aliases and a parallel index in worker mode.');
  }
  const directory = runDirectory(runId);
  const { name: environment } = project.resolveEnvironment();
  const key = createHash('sha256').update(JSON.stringify([
    environment, application, account, browserProject, policy.reuse, policy.reuse === 'worker' ? parallelIndex : null,
  ])).digest('hex');
  const path = join(directory, key + '.json');
  const lock = join(directory, key + '.lock');
  let locked = false;
  let failed = false;
  try {
    project.assertArtifactPath(directory);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    project.assertArtifactPath(directory);
    if (process.platform !== 'win32') {
      await chmod(project.artifactPath('auth'), 0o700);
      await chmod(directory, 0o700);
    }
    await acquire(lock);
    locked = true;
    const cached = await readState(path, policy.maxAgeMinutes * 60_000);
    if (cached && await callbacks.isAuthenticated(cached) === true) return cached;

    const state = await callbacks.login();
    if (!stateShape(state) || await callbacks.isAuthenticated(state) !== true) throw new Error();
    const serialized = JSON.stringify(state);
    if (Buffer.byteLength(serialized) > maxBytes) throw new Error();
    const temporary = join(directory, randomUUID() + '.tmp');
    const handle = await open(temporary, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(serialized);
      } finally {
        await handle.close();
      }
      await replaceState(temporary, path);
    } catch (error) {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
    return state;
  } catch {
    failed = true;
    throw new Error('Authentication state unavailable. Check the private cache, account setup and session validation.');
  } finally {
    if (locked) {
      await rmdir(lock).catch(() => {
        if (!failed) throw new Error('Could not release the private authentication state lock.');
      });
    }
  }
}

// Call after all workers for this run have stopped.
export async function cleanAuthRun(runId: string): Promise<void> {
  const directory = runDirectory(runId);
  try {
    project.assertArtifactPath(directory);
    const files = await readdir(directory).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    });
    if (!files) return;
    if (files.some(file => !/^[a-f0-9]{64}\.json$/.test(file))) throw new Error();
    for (const file of files) {
      const path = join(directory, file);
      if (await fileStat(path)) await unlink(path);
    }
    await rmdir(directory);
  } catch {
    throw new Error('Could not clean the private authentication run. Ensure all workers have stopped.');
  }
}
