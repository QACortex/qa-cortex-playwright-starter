const project = require('./project.cjs');
const { credentialPrefix } = require('./credentials.cjs');
const { types } = require('node:util');

const suites = ['smoke', 'sanity', 'regression', 'all'];

function applyCredentialInputs(env, inputs) {
  if (!inputs || ![Object.prototype, null].includes(Object.getPrototypeOf(inputs))) {
    throw new Error('Invalid application credential inputs.');
  }
  const prefix = credentialPrefix(project.resolveEnvironment(env).name) + '_';
  const entries = Object.entries(inputs);
  if (entries.some(([key, value]) => !key.startsWith(prefix) || !/^[A-Z][A-Z0-9_]+$/.test(key) ||
    /^(?:QA_(?:TEST|CORTEX|CI)_|NODE_|PLAYWRIGHT_|GITHUB_|RUNNER_)/.test(key) ||
    typeof value !== 'string' || value.includes('\0'))) {
    throw new Error('Invalid application credential inputs.');
  }
  for (const [key, value] of entries) env[key] = value;
}

function loadSuitePreflight() {
  if (project.settings.suitePreflight === undefined) return null;
  try {
    const path = project.resolveAutomationModule(project.settings.suitePreflight, '.cjs');
    const integration = path && require(path);
    if (typeof integration?.validate !== 'function' || types.isAsyncFunction(integration.validate) ||
        (integration.unusedCredentialKeys !== undefined &&
          (typeof integration.unusedCredentialKeys !== 'function' || types.isAsyncFunction(integration.unusedCredentialKeys)))) {
      throw new Error();
    }
    return {
      validate(suite, env = process.env, application) {
        if (!suites.includes(suite)) return;
        try {
          const result = integration.validate(suite, { ...env }, application);
          if (result !== undefined) {
            if (types.isPromise(result)) void result.catch(() => {});
            throw new Error();
          }
        } catch {
          throw new Error(`Credential validation failed for ${suite}.`);
        }
      },
      clearUnusedCredentials(suite, env) {
        if (!integration.unusedCredentialKeys) return;
        const keys = integration.unusedCredentialKeys(suite, { ...env });
        if (types.isPromise(keys)) void keys.catch(() => {});
        if (!Array.isArray(keys) || !keys.every(key => typeof key === 'string')) {
          throw new Error('Invalid unused credential keys.');
        }
        applyCredentialInputs(env, Object.fromEntries(keys.map(key => [key, ''])));
      },
    };
  } catch {
    throw new Error('Invalid configuration in config/project.config.ts: suitePreflight must export a synchronous validate(suite, env) function and may export unusedCredentialKeys(suite, env).');
  }
}

module.exports = { loadSuitePreflight, applyCredentialInputs };
