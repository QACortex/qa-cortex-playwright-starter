import { saveLegacyGate } from '../security/validation-fixture.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { repository, syntheticProject } from '../security/validation-fixture.mjs';
import { isFrameworkVersion, loadFrameworkVersion, resolveConfigurationSchema } from './version.mjs';

test('loads the authoritative manifest and supports SemVer prerelease and build metadata', () => {
  const installed = loadFrameworkVersion();
  assert.match(installed.name, /QA Cortex/);
  assert.ok(isFrameworkVersion(installed.version));
  assert.ok(Number.isSafeInteger(installed.configurationSchemaVersion));
  for (const version of ['0.0.0', '1.2.3-alpha.2', '1.2.3-beta.2+build.001', '1.2.3+0']) {
    assert.equal(isFrameworkVersion(version), true, version);
  }
  for (const version of ['v1.2.3', '1.2', '01.2.3', '1.2.3-01', '1.2.3+', '1.2.3-rc..2', '1.2.3+bad_value', '1.2.3\n', null]) {
    assert.equal(isFrameworkVersion(version), false, version);
  }
});

test('invalid, incomplete, malformed and missing manifests fail safely', () => {
  const fixture = syntheticProject();
  const file = join(fixture.root, 'framework/version.json');
  const valid = loadFrameworkVersion();
  for (const change of [{ name: '' }, { version: '1.2' }, { configurationSchemaVersion: 0 },
    { configurationSchemaVersion: 1.5 }, { repository: 'https://example.invalid/' }]) {
    writeFileSync(file, JSON.stringify({ ...valid, ...change }));
    assert.throws(() => loadFrameworkVersion(file), /Invalid framework\/version.json/);
  }
  writeFileSync(file, '{private-synthetic-value');
  assert.throws(() => loadFrameworkVersion(file), error =>
    /missing or unreadable/.test(error.message) && !error.message.includes('private-synthetic-value'));
  unlinkSync(file);
  assert.throws(() => loadFrameworkVersion(file), /missing or unreadable/);
});

test('configuration without a schema remains baseline and unsupported schemas fail clearly', async () => {
  const baseline = syntheticProject({ configurationSchemaVersion: undefined });
  const { default: config } = await baseline.load('configuration/project.cjs');
  assert.equal(config.configurationSchemaVersion, 1);
  assert.equal(resolveConfigurationSchema(1, 1), 1);
  for (const version of [2, null, '1']) {
    const invalid = syntheticProject({ configurationSchemaVersion: version });
    await assert.rejects(invalid.load('configuration/project.cjs'), error =>
      error.code === 'CONFIG_SCHEMA_UNSUPPORTED' && /supports schema 1/.test(error.message));
  }
  assert.throws(() => resolveConfigurationSchema(undefined, 2), /supports schema 2/);
});

test('version command works for a differently named consumer with a separate package version', () => {
  const fixture = syntheticProject({ name: 'Field Records', configurationSchemaVersion: undefined, publication: undefined });
  writeFileSync(join(fixture.root, 'package.json'), JSON.stringify({ name: 'field-records', version: '7.4.1' }));
  const result = spawnSync(process.execPath, ['framework/utilities/version.mjs'], {
    cwd: fixture.root, encoding: 'utf8', timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  const installed = loadFrameworkVersion();
  assert.ok(result.stdout.includes('Installed framework version · ' + installed.version));
  assert.match(result.stdout, /Consumer project · Field Records/);
  assert.match(result.stdout, /Consumer package version · 7\.4\.1/);
  assert.match(result.stdout, /Consumer configuration schema · 1/);
  assert.match(result.stdout, /Configuration compatibility · compatible/);
});

test('independent and gate dashboard versions come from historical records in every mode', async t => {
  const fixture = syntheticProject();
  const { createSummary, buildGateDashboard } = await fixture.load('dashboard/build-dashboard.mjs');
  const historical = { frameworkVersion: '0.9.4-rc.1+ci.007', configurationSchemaVersion: 3 };
  const github = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch', SELECTED_APPLICATION: 'all', QA_TEST_APPLICATION: '' };
  const before = Object.fromEntries(Object.keys(github).map(key => [key, process.env[key]]));
  Object.assign(process.env, github);
  t.after(() => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  for (const [index, mode] of ['local', 'internal', 'public'].entries()) {
    assert.equal(createSummary({ config: { metadata: historical } }, { REPORT_MODE: mode }).frameworkVersion, historical.frameworkVersion);
    assert.equal(createSummary({}, { REPORT_MODE: mode }).frameworkVersion, null);
    const gate = { ...historical, runId: 'gate-' + String(index).repeat(32), strategy: 'quick', environment: 'qa', stages: [] };
    const output = await buildGateDashboard(saveLegacyGate(fixture.root, gate), mode, new Map());
    const summary = JSON.parse(readFileSync(join(output, 'data/execution-summary.json'), 'utf8'));
    assert.equal(summary.frameworkVersion, historical.frameworkVersion);
    assert.equal(summary.configurationSchemaVersion, historical.configurationSchemaVersion);
    assert.match(readFileSync(join(output, 'index.html'), 'utf8'), /id="framework-version">Unavailable/);
  }
  const legacy = await buildGateDashboard(saveLegacyGate(fixture.root, { runId: 'gate-' + 'a'.repeat(32) }), 'local', new Map());
  assert.equal(JSON.parse(readFileSync(join(legacy, 'data/execution-summary.json'), 'utf8')).frameworkVersion, null);
});

test('public report validation accepts legacy and valid version pairs without widening its allowlist', async () => {
  const fixture = syntheticProject();
  const { isPlaywrightRunMetadataApproved } = await fixture.load('security/public-reports.mjs');
  assert.equal(isPlaywrightRunMetadataApproved({ framework: 'Synthetic' }, {}), true);
  const valid = { frameworkVersion: '1.2.3-rc.1+asset.002', configurationSchemaVersion: 1 };
  assert.equal(isPlaywrightRunMetadataApproved(valid, {}), true);
  assert.equal(isPlaywrightRunMetadataApproved({ ...valid, configurationSchemaVersion: '1' }, {}), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...valid, frameworkVersion: '1.0.0\nunsafe' }, {}), false);
  assert.equal(isPlaywrightRunMetadataApproved({ frameworkVersion: valid.frameworkVersion }, {}), false);
  assert.equal(isPlaywrightRunMetadataApproved({ ...valid, privateValue: 'unsafe' }, {}), false);
});
