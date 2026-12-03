import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkNodeVersion } from './setup.mjs';
import { validateFrameworkVersion } from './version.mjs';

const installedRoot = fileURLToPath(new URL('../../', import.meta.url));
const maxFileBytes = 4 * 1024 * 1024;
const maxTreeBytes = 64 * 1024 * 1024;
const maxEntries = 2_000;
const integrations = ['.env.example', '.gitignore', '.nvmrc', 'eslint.config.mjs', 'package-lock.json',
  'package.json', 'playwright.config.ts', 'tsconfig.json'];
const excluded = new Set(['node_modules', '.git', 'artifacts', '.auth', '.secrets', 'playwright-report',
  'test-results', 'allure-results', 'allure-report', 'reports', 'blob-report', 'runtime-data']);
const protectedPaths = 'automation/, config/, local environment files, artifacts/, README.md, docs/, authentication state and generated reports';
const own = (object, key) => Object.hasOwn(object, key);
const entryName = /^[A-Za-z0-9_.-][A-Za-z0-9_ .-]{0,127}$/;

class PreviewError extends Error {}

function fail(message) {
  throw new PreviewError(message);
}

function checkEntry(stat) {
  if (stat?.isSymbolicLink() || (stat && !stat.isDirectory() && !stat.isFile())) {
    fail('A compared path contains a symbolic link, junction or unsupported filesystem entry.');
  }
  return stat;
}

// Check all directory segments before reading the final entry, including ancestors of a user-supplied root.
function checkedPath(path) {
  const anchor = parse(path).root;
  let current = anchor;
  let stat = checkEntry(lstatSync(anchor));
  for (const part of path.slice(anchor.length).split(sep).filter(Boolean)) {
    if (!stat?.isDirectory()) return undefined;
    current = join(current, part);
    stat = checkEntry(lstatSync(current, { throwIfNoEntry: false }));
  }
  return stat;
}

function checkout(path) {
  if (typeof path !== 'string' || !path.trim() || /^[\\/]{2}/.test(path) || /^[A-Za-z]:[^\\/]/.test(path) ||
      path.split(/[\\/]/).includes('..') || /\p{Cc}/u.test(path)) {
    fail('Supply a separate local release directory without parent traversal or network paths.');
  }
  const root = resolve(path);
  const entry = checkedPath(root);
  if (!entry?.isDirectory()) fail('Each comparison input must be an existing local directory.');
  const canonical = realpathSync(root);
  const verified = checkedPath(canonical);
  if (!verified?.isDirectory() || verified.dev !== entry.dev || verified.ino !== entry.ino) {
    fail('A comparison input changed while its path was being validated.');
  }
  return canonical;
}

function overlaps(a, b) {
  const rel = relative(a.toLowerCase(), b.toLowerCase());
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
}

function inspect(root) {
  const framework = new Map();
  const integration = new Map();
  let bytes = 0;
  let entries = 0;
  const seen = new Set();
  const countEntry = () => {
    if (++entries > maxEntries) fail('The comparison exceeds the filesystem entry limit.');
  };

  function read(path, stat) {
    if (!stat.isFile() || stat.nlink !== 1) fail('A compared file is not a private regular file.');
    if (stat.size > maxFileBytes || bytes + stat.size > maxTreeBytes) fail('The comparison exceeds the file-size limit.');
    const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const opened = fstatSync(descriptor);
      if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== stat.dev || opened.ino !== stat.ino ||
          opened.size !== stat.size || opened.mtimeMs !== stat.mtimeMs) fail('A compared file changed during the preview.');
      const data = Buffer.alloc(opened.size + 1);
      let length = 0;
      while (length < data.length) {
        const count = readSync(descriptor, data, length, data.length - length, null);
        if (!count) break;
        length += count;
      }
      if (length !== opened.size || fstatSync(descriptor).mtimeMs !== opened.mtimeMs) {
        fail('A compared file changed during the preview.');
      }
      bytes += length;
      return data.subarray(0, length);
    } finally {
      closeSync(descriptor);
    }
  }

  const hash = data => createHash('sha256').update(data).digest('hex');
  let manifest;
  function walk(path, prefix, target, depth = 0) {
    if (depth > 24) fail('The comparison exceeds the directory depth limit.');
    if (!checkedPath(path)?.isDirectory()) fail('A compared directory is unavailable.');
    const directory = opendirSync(path);
    try {
      let entry;
      while ((entry = directory.readSync())) {
        countEntry();
        const { name } = entry;
        const lower = name.toLowerCase();
        if (excluded.has(lower) || /^\.env(?:[.-]|$)/.test(lower) || /\.(?:pem|key|pfx|p12)$/.test(lower) ||
            /^(?:\.npmrc|auth\.json|state\.json|storage-?state.*\.json)$/.test(lower)) continue;
        if (!entryName.test(name) || /[ .]$/.test(name) ||
            /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) fail('A compared path contains an unsafe filename.');
        const file = join(path, name);
        const key = prefix + '/' + name;
        if (seen.has(key.toLowerCase())) fail('Compared paths differ only by letter case.');
        seen.add(key.toLowerCase());
        const stat = checkedPath(file);
        if (!stat) fail('A compared file disappeared during the preview.');
        if (stat.isDirectory()) walk(file, key, target, depth + 1);
        else {
          const data = read(file, stat);
          target.set(key, hash(data));
          if (key === 'framework/version.json') manifest = data;
        }
      }
    } finally {
      directory.closeSync();
    }
  }

  walk(join(root, 'framework'), 'framework', framework);
  let pkg;
  let pin;
  for (const name of integrations) {
    const path = join(root, name);
    const stat = checkedPath(path);
    if (!stat) continue;
    const data = read(path, stat);
    integration.set(name, hash(data));
    if (name === 'package.json') pkg = data;
    if (name === '.nvmrc') pin = data.toString('utf8').trim();
  }
  const workflow = join(root, '.github/workflows');
  if (checkedPath(workflow)) walk(workflow, '.github/workflows', integration);

  let version;
  try {
    version = validateFrameworkVersion(JSON.parse(manifest?.toString('utf8') ?? 'null'));
  } catch {
    fail('A framework/version.json manifest is missing or invalid.');
  }
  let packageMetadata;
  try {
    packageMetadata = JSON.parse(pkg?.toString('utf8') ?? 'null');
  } catch {
    fail('A compared package.json is missing or invalid.');
  }
  const requirement = packageMetadata?.engines?.node;
  if (typeof requirement !== 'string' || typeof pin !== 'string') fail('Node.js metadata is missing from package.json or .nvmrc.');
  let recommended;
  try {
    recommended = checkNodeVersion(pin, requirement, pin);
  } catch {
    fail('A Node.js requirement or .nvmrc pin is invalid. This preview supports the starter’s bounded Node.js engine range.');
  }
  let currentNode = true;
  try { checkNodeVersion(process.versions.node, requirement, pin); } catch { currentNode = false; }
  return { framework, integration, version, packageMetadata, requirement: requirement.trim().replace(/\s+/g, ' '), recommended, currentNode };
}

function versionParts(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([^+]+))?/.exec(version);
  return { core: match.slice(1, 4).map(BigInt), prerelease: match[4]?.split('.') ?? [] };
}

function precedence(left, right) {
  for (let index = 0; index < left.core.length; index++) {
    if (left.core[index] !== right.core[index]) return left.core[index] < right.core[index] ? -1 : 1;
  }
  const a = left.prerelease;
  const b = right.prerelease;
  if (!a.length || !b.length) return Number(b.length > 0) - Number(a.length > 0);
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    if (a[index] === b[index]) continue;
    const aNumber = /^\d+$/.test(a[index]);
    const bNumber = /^\d+$/.test(b[index]);
    if (aNumber && bNumber) return BigInt(a[index]) < BigInt(b[index]) ? -1 : 1;
    if (aNumber !== bNumber) return aNumber ? -1 : 1;
    return a[index] < b[index] ? -1 : 1;
  }
  return Math.sign(a.length - b.length);
}

function compareVersions(installed, candidate) {
  const before = versionParts(installed);
  const after = versionParts(candidate);
  const change = precedence(before, after);
  const index = before.core.findIndex((value, position) => value !== after.core[position]);
  return {
    classification: change === 0 ? 'Same version' : change > 0 ? 'Downgrade' :
      ['Major upgrade', 'Minor upgrade', 'Patch upgrade'][index] ?? 'Prerelease upgrade',
    prerelease: Boolean(before.prerelease.length || after.prerelease.length),
    buildOnly: change === 0 && installed !== candidate,
  };
}

function changes(local, candidate, baseline) {
  const keys = [...new Set([...local.keys(), ...candidate.keys(), ...(baseline?.keys() ?? [])])].sort();
  return keys.map(path => {
    const before = local.get(path);
    const after = candidate.get(path);
    const original = baseline?.get(path);
    const kind = before === after ? before === undefined ? 'Absent on both sides' : 'Unchanged'
      : before === undefined ? 'Added' : after === undefined ? 'Removed' : 'Modified';
    let ownership;
    if (baseline) {
      if (before === original && after !== original) ownership = 'Upstream only';
      else if (before !== original && after === original) ownership = 'Consumer only';
      else if (before !== original && after !== original) ownership = before === after ? 'Identical changes' : 'Potential conflict';
    }
    return { path, before, after, kind, ownership };
  });
}

function packageEntries(pkg, key) {
  const section = own(pkg, key) ? pkg[key] : {};
  if (!section || typeof section !== 'object' || Array.isArray(section)) fail('A compared package.json section is invalid.');
  if (Object.keys(section).length > maxEntries || Object.values(section).some(value => typeof value !== 'string')) {
    fail('A compared package.json section has invalid entries or exceeds the comparison limit.');
  }
  return new Map(Object.entries(section));
}

function safeRequirement(value) {
  if (value === undefined) return '—';
  if (['latest', 'next'].includes(value)) return value;
  const version = '(?:v?(?:[0-9]{1,6}|[xX*])(?:\\.(?:[0-9]{1,6}|[xX*])){0,2})';
  const comparator = `(?:[~^=]|<=?|>=?)?[ ]*${version}`;
  const range = `(?:${version} +-[ ]+${version}|${comparator}(?: +${comparator})*)`;
  const safe = new RegExp(`^${range}(?: *\\|\\| *${range})*$`);
  return value.length <= 80 && safe.test(value) ? value : '[redacted requirement]';
}

function packageName(key) {
  return /^(?:@[a-z0-9_.-]+\/)?[a-z0-9_.:-]{1,100}$/i.test(key) ? key : '[redacted name]';
}

function preview(local, candidate, baseline) {
  const identity = x => [x.version.name, x.version.repository.toLowerCase()].join('\0');
  if (identity(local) !== identity(candidate) || (baseline && identity(local) !== identity(baseline))) {
    fail('Framework manifest identities or upstream repositories do not match.');
  }
  if (baseline && local.version.version !== baseline.version.version) fail('The baseline framework version must exactly match the installed manifest.');
  const assessment = compareVersions(local.version.version, candidate.version.version);
  const migration = local.version.configurationSchemaVersion !== candidate.version.configurationSchemaVersion;
  const files = changes(local.framework, candidate.framework, baseline?.framework);
  const integrations = changes(local.integration, candidate.integration, baseline?.integration);
  const packages = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'scripts'].map(key => ({
    key, rows: changes(packageEntries(local.packageMetadata, key), packageEntries(candidate.packageMetadata, key),
      baseline && packageEntries(baseline.packageMetadata, key)),
  }));
  const conflicts = [...files, ...integrations, ...packages.flatMap(section => section.rows)]
    .filter(row => row.ownership === 'Potential conflict').length;
  const changed = [...files, ...integrations].some(row => row.before !== row.after);
  const status = migration || !candidate.currentNode ? 'Compatibility issue detected' :
    conflicts ? 'Potential conflicts detected' : changed ? 'Manual review required' : 'No changes detected';

  const lines = [
    'Framework Upgrade Preview',
    `Installed framework · ${local.version.version}`,
    `Candidate framework · ${candidate.version.version}`,
    `Upgrade classification · ${assessment.classification}${assessment.buildOnly ? ' (build metadata differs)' : ''}`,
    ...(assessment.prerelease ? ['Prerelease transition · Review release notes and stability.'] : []),
    `Configuration schema · ${local.version.configurationSchemaVersion} → ${candidate.version.configurationSchemaVersion} · ${migration ? 'Migration review required' : 'Schema versions match'}`,
    `Node.js engine · ${local.requirement} → ${candidate.requirement}`,
    `Recommended Node.js · ${local.recommended} → ${candidate.recommended}`,
    `Installed Node.js check · Current runtime ${local.currentNode ? 'is within' : 'is outside'} the declared range.`,
    `Candidate Node.js check · Current runtime ${candidate.currentNode ? 'is within' : 'is outside'} the declared range.`,
    baseline ? `Comparison · Three-way against baseline ${baseline.version.version}.` :
      'Comparison · Two-way. Local customisations cannot reliably be distinguished from upstream changes.',
    '', 'Framework files',
  ];
  for (const group of ['Added', 'Modified', 'Removed', 'Unchanged']) {
    const matches = files.filter(row => row.kind === group);
    lines.push(`${group} · ${matches.length}`);
    for (const row of matches) lines.push(`  ${row.path}${row.ownership ? ' · ' + row.ownership : ''}`);
  }
  const absent = files.filter(row => row.kind === 'Absent on both sides');
  if (absent.length) {
    lines.push(`Absent on both sides · ${absent.length}`);
    for (const row of absent) lines.push(`  ${row.path} · ${row.ownership}`);
  }
  lines.push('', 'Shared integration files · Review manually');
  for (const row of integrations) lines.push(`  ${row.path} · ${row.kind}${row.ownership ? ' · ' + row.ownership : ''}`);
  if (integrations.some(row => row.path === 'package-lock.json' && row.kind !== 'Unchanged')) {
    lines.push('  Lockfile differs. Review dependency changes.');
  }
  lines.push('', 'Dependency requirements and npm scripts');
  let packageChanges = 0;
  for (const { key, rows } of packages) {
    for (const row of rows.filter(item => item.kind !== 'Unchanged' || item.ownership)) {
      packageChanges++;
      const description = row.kind === 'Removed' ? 'Installed only' : row.kind;
      const values = key === 'scripts' ? '' : ` · ${safeRequirement(row.before)} → ${safeRequirement(row.after)}`;
      lines.push(`  ${key} · ${packageName(row.path)} · ${description}${values}${row.ownership ? ' · ' + row.ownership : ''}`);
    }
  }
  if (!packageChanges) lines.push('  No dependency or script differences.');
  lines.push('', `Potential conflicts · ${conflicts}`, `Protected paths · ${protectedPaths}.`,
    `Assessment · ${status}.`,
    'Next steps · Verify release provenance, preserve consumer changes, and review integration files before applying anything manually.',
    'Matching versions or schemas do not establish runtime compatibility or release authenticity.');
  return lines.join('\n');
}

export function runPreview(args, root = installedRoot) {
  if (args.length === 1 && args[0] === '--help') {
    return 'Usage: npm run framework:upgrade:preview -- --source=<local-release-directory> [--baseline=<original-release-directory>].';
  }
  let parsed;
  try {
    parsed = parseArgs({ args, tokens: true, options: { source: { type: 'string' }, baseline: { type: 'string' } } });
  } catch {
    fail('Use --source=<local-release-directory> and optionally --baseline=<original-release-directory>. Use --help for usage.');
  }
  const { values, tokens } = parsed;
  if (!values.source || tokens.length !== (values.baseline === undefined ? 1 : 2)) {
    fail('Supply exactly one --source and at most one --baseline. Use --help for usage.');
  }
  const roots = [checkout(root), checkout(values.source), ...(values.baseline === undefined ? [] : [checkout(values.baseline)])];
  if (roots.slice(1).some(dir => dir.split(sep).some(part => excluded.has(part.toLowerCase())))) {
    fail('Release directories must be outside dependency, Git, authentication and generated artifact directories.');
  }
  for (const [index, dir] of roots.entries()) {
    if (roots.slice(index + 1).some(other => overlaps(dir, other) || overlaps(other, dir))) {
      fail('Installed, candidate and baseline directories must be separate and must not overlap.');
    }
  }
  const [local, candidate, baseline] = roots.map(inspect);
  return preview(local, candidate, baseline);
}

if (import.meta.main) {
  try {
    console.log(runPreview(process.argv.slice(2)));
  } catch (error) {
    console.error(`Preview could not be completed. ${error instanceof PreviewError ? error.message :
      'A compared path could not be read safely. Check permissions and retry with intact release directories.'}`);
    process.exitCode = 1;
  }
}
