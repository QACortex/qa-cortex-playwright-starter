const { spawnSync } = require('node:child_process');
const { realpathSync } = require('node:fs');
const { relative } = require('node:path');
const { hostedIdentity } = require('./run-selection.cjs');

const isCommit = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);

function checkoutGit(root, env, expectedCommit) {
  // Ignore Git overrides inherited from another checkout or from an invoking hook.
  const gitEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !/^GIT_/i.test(key)));
  const git = (...args) => spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd: root, env: gitEnv, encoding: 'utf8', timeout: 2000, windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const top = git('rev-parse', '--show-toplevel');
  if (top.status !== 0) return null;
  try {
    if (relative(realpathSync(root), realpathSync(top.stdout.trimEnd()))) return null;
  } catch {
    return null;
  }
  const head = git('rev-parse', '--verify', 'HEAD^{commit}');
  const commit = head.stdout?.trim();
  if (head.status !== 0 || !isCommit(commit) || (expectedCommit && commit !== expectedCommit)) return null;
  const status = git('status', '--porcelain=v1', '-z', '--untracked-files=normal', '--ignore-submodules=none');
  return { commit, dirty: status.status === 0 ? status.stdout.length > 0 : null };
}

function captureExecutionGit(root, env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return checkoutGit(root, env);
  let commit;
  try {
    ({ commit } = hostedIdentity(env));
  } catch {
    return null;
  }
  return checkoutGit(root, env, commit) ?? { commit, dirty: null };
}

function recordedExecutionGit(execution) {
  const saved = execution?.git;
  // Older managed hosted summaries already recorded the full workflow SHA.
  const hosted = execution?.hosted?.commit;
  const commit = typeof hosted === 'string' && /^[a-f0-9]{40}$/.test(hosted) ? hosted : saved?.commit;
  if (!isCommit(commit)) return null;
  return { commit, dirty: saved?.commit === commit && typeof saved.dirty === 'boolean' ? saved.dirty : null };
}

module.exports = { captureExecutionGit, recordedExecutionGit };
