import assert from 'node:assert/strict';
import { test } from 'node:test';
import project from './project.cjs';
import { repository, syntheticProject } from '../security/validation-fixture.mjs';

test('defaults to QA and resolves an explicit UAT selector', () => {
  assert.deepEqual(Object.keys(project.settings.environments), ['qa', 'uat']);
  assert.deepEqual(project.resolveEnvironment({}), { ...project.settings.environments.qa, name: 'qa' });
  assert.deepEqual(project.resolveEnvironment({ ENV: ' UAT ' }), { ...project.settings.environments.uat, name: 'uat' });
});

test('rejects removed, unknown, and empty selectors without defaulting to QA', () => {
  for (const ENV of ['dev', 'staging', 'prod', 'production', 'unknown', '', 'constructor']) {
    assert.throws(() => project.resolveEnvironment({ ENV }), /Unsupported ENV value/);
  }
});

test('supports configured non-production targets', async () => {
  const targets = { baseURL: 'https://preview.example.invalid/shop/', targets: { tools: 'http://localhost/tools/' } };
  const fixture = syntheticProject({
    environments: { ...project.settings.environments, preview: targets },
  });
  const { default: configured } = await fixture.load('configuration/project.cjs');
  assert.deepEqual(configured.resolveEnvironment({ ENV: 'preview' }), { ...targets, name: 'preview' });
});

test('rejects configured production aliases at load time', async () => {
  for (const name of ['production', 'prod-eu']) {
    const fixture = syntheticProject({
      environments: { ...project.settings.environments, [name]: project.settings.environments.qa },
    });
    await assert.rejects(fixture.load('configuration/project.cjs'), /environments\[profile #3\] name: expected a lowercase non-production selector/);
  }
});

test('keeps hosted publication bound to the approved repository and QA', async () => {
  const fixture = syntheticProject();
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
