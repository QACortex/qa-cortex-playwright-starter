import assert from 'node:assert/strict';
import { test } from 'node:test';
import { repository, syntheticProject } from '../security/validation-fixture.mjs';

const qa = { baseURL: 'https://qa.example.invalid/' };
const uat = { baseURL: 'https://uat.example.invalid/' };

test('defaults to QA and resolves an explicit UAT selector', async () => {
  const fixture = syntheticProject({ defaultEnvironment: 'qa', environments: { qa, uat } });
  const { default: configured } = await fixture.load('configuration/project.cjs');
  assert.deepEqual(Object.keys(configured.settings.environments), ['qa', 'uat']);
  assert.deepEqual(configured.resolveEnvironment({}), { ...qa, name: 'qa' });
  assert.deepEqual(configured.resolveEnvironment({ ENV: ' UAT ' }), { ...uat, name: 'uat' });
});

test('rejects removed, unknown, and empty selectors without defaulting to QA', async () => {
  const fixture = syntheticProject({ defaultEnvironment: 'qa', environments: { qa } });
  const { default: configured } = await fixture.load('configuration/project.cjs');
  assert.deepEqual(configured.resolveEnvironment({}), { ...qa, name: 'qa' });
  for (const ENV of ['dev', 'staging', 'prod', 'production', 'unknown', '', 'constructor']) {
    assert.throws(() => configured.resolveEnvironment({ ENV }), /Unsupported ENV value/);
  }
});

test('supports configured non-production targets', async () => {
  const targets = { label: 'System Integration (SIT)', baseURL: 'https://preview.example.invalid/', targets: { tools: 'http://localhost/tools/' } };
  const fixture = syntheticProject({
    defaultEnvironment: 'qa', environments: { qa, preview: targets },
  });
  const { default: configured } = await fixture.load('configuration/project.cjs');
  assert.deepEqual(configured.resolveEnvironment({ ENV: 'preview' }), { ...targets, name: 'preview' });
});

test('rejects configured production aliases at load time', async () => {
  for (const name of ['production', 'prod-eu']) {
    const fixture = syntheticProject({
      defaultEnvironment: 'qa', environments: { qa, [name]: { baseURL: 'https://reserved.example.invalid/' } },
    });
    await assert.rejects(fixture.load('configuration/project.cjs'), /environments\[profile #\d+\] name: expected a lowercase non-production selector/);
  }
});

test('keeps hosted publication bound to the approved repository and QA', async () => {
  const fixture = syntheticProject({ defaultEnvironment: 'qa', environments: { qa, uat } });
  const { default: configured } = await fixture.load('configuration/project.cjs');
  const env = {
    ENV: 'qa', GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository,
    GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
  };
  assert.equal(configured.isHostedPublication(env), true);
  assert.equal(configured.isHostedPublication({ ...env, ENV: 'uat' }), false);
  assert.equal(configured.isHostedPublication({ ...env, GITHUB_REPOSITORY: 'example/different-project' }), false);
  configured.settings.repository = 'example/different-project';
  assert.equal(configured.policyPath(), null);
});
