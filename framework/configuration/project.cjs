const { existsSync, lstatSync, realpathSync, rmSync } = require('node:fs');
const { resolve, sep } = require('node:path');
const settings = require('../../config/project.json');

const root = resolve(__dirname, '../..');
const repositoryPattern = /^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i;
const segment = '[a-z0-9][a-z0-9_.-]*';
const policyPattern = new RegExp('^automation/(?:' + segment + '/)*' + segment + '\\.mjs$');
const https = value => {
  if (typeof value !== 'string') return false;
  const url = URL.parse(value);
  return url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash;
};

if (!['name', 'brand', 'brandMark', 'description'].every(key => typeof settings[key] === 'string' && settings[key].trim())
  || !Array.isArray(settings.titleLines) || settings.titleLines.length !== 2 || !settings.titleLines.every(line => typeof line === 'string')
  || !repositoryPattern.test(settings.repository ?? '') || !https(settings.homeUrl)
  || !/^\/[a-z0-9_-]+\/$/.test(settings.previewPath ?? '') || !Array.isArray(settings.links)
  || !settings.links.every(link => typeof link?.label === 'string' && https(link.url))) {
  throw new Error('Invalid project identity, dashboard link or preview path in config/project.json.');
}

const repositoryUrl = 'https://github.com/' + settings.repository;
const artifactRoot = resolve(root, 'artifacts');
const artifactPath = (...parts) => {
  const path = resolve(artifactRoot, ...parts);
  if (path !== artifactRoot && !path.startsWith(artifactRoot + sep)) throw new Error('Artifact path escapes its root.');
  return path;
};

function checkedPath(base, target, isDirectory = true) {
  if (target !== base && !target.startsWith(base + sep)) throw new Error('Path is outside its configured root.');
  let current = base;
  const parts = target === base ? [] : target.slice(base.length + 1).split(sep);
  for (const part of ['', ...parts]) {
    if (part) current = resolve(current, part);
    try {
      const stat = lstatSync(current);
      if (stat.isSymbolicLink() || (current !== target || isDirectory ? !stat.isDirectory() : !stat.isFile())) {
        throw new Error('Configured path must use real directories and files.');
      }
      if (realpathSync(current) !== resolve(realpathSync(root), current.slice(root.length + 1))) {
        throw new Error('Configured path escapes the project checkout.');
      }
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
  }
}

function policyPath() {
  const { policy, repository, environment } = settings.publication ?? {};
  if (!/^[a-z][a-z0-9-]{0,19}$/.test(environment ?? '') || repository !== settings.repository || typeof policy !== 'string' || !policyPattern.test(policy)) return null;
  const path = resolve(root, policy);
  try {
    checkedPath(resolve(root, 'automation'), path, false);
    return path;
  } catch {
    return null;
  }
}

function isHostedPublication(env) {
  return Boolean(policyPath()) && env.GITHUB_ACTIONS === 'true' &&
    env.GITHUB_REPOSITORY === settings.repository && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.ENV === settings.publication.environment;
}

function assertArtifactPath(path) {
  checkedPath(artifactRoot, path);
}

function companionReports(reportRoot) {
  const current = reportRoot === artifactPath('reports') ||
    ['playwright', 'allure'].some(name => existsSync(resolve(reportRoot, name)));
  return current
    ? { playwright: 'playwright', allure: 'allure', testResults: '../test-results' }
    : { playwright: 'html', allure: 'allure-report', testResults: 'test-results' };
}

function cleanExecution() {
  for (const directory of ['reports', 'test-results', 'allure-results', 'dashboard']) {
    const path = artifactPath(directory);
    assertArtifactPath(path);
    rmSync(path, { recursive: true, force: true });
  }
}

module.exports = { settings, root, repositoryUrl, artifactPath, assertArtifactPath, policyPath, isHostedPublication, companionReports, cleanExecution };

