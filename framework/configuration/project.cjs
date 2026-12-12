const { existsSync, lstatSync, realpathSync, rmSync } = require('node:fs');
const { resolve, sep } = require('node:path');
const defaults = require('./defaults.ts');
const { loadFrameworkVersion, resolveConfigurationSchema } = require('../utilities/version-metadata.cjs');
const frameworkVersion = loadFrameworkVersion();

const root = resolve(__dirname, '../..');
const configFile = 'config/project.config.ts';
let settings;
try {
  settings = require('../../config/project.config.ts');
} catch {
  // Parser and module errors can include source text or arbitrary thrown values.
  throw new Error(`Could not load ${configFile}. Check TypeScript syntax and the module.exports assignment.`);
}
const repositoryPattern = /^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i;
const segment = '[a-z0-9][a-z0-9_.-]*';
const automationPattern = new RegExp('^automation/(?:' + segment + '/)*' + segment + '\\.(?:cjs|mjs)$');
const environmentSelector = /^[a-z][a-z0-9_-]*$/;
const applicationDirectory = /^automation\/tests(?:\/[a-zA-Z0-9][a-zA-Z0-9_-]*)+$/;
const publicationEnvironmentSelector = /^[a-z][a-z0-9-]{0,19}$/;
const reservedProductionSelector = /^prod(?:uction)?(?:$|[-_])/;
const legacySuiteNames = ['smoke', 'sanity', 'regression', 'all'];
const suiteIdPattern = /^[a-z][a-z0-9-]{0,39}$/;
const reservedSuiteId = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|constructor|prototype)$/;
const suiteTagPattern = /^@[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const browserNames = Object.keys(defaults.browserDevices);
const screenshotModes = ['off', 'on', 'only-on-failure', 'on-first-failure'];
const recordingModes = [
  'off', 'on', 'retain-on-failure', 'on-first-retry', 'on-all-retries',
  'retain-on-first-failure', 'retain-on-failure-and-retries',
];
const nonEmpty = value => typeof value === 'string' && value.trim().length > 0;
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const objectRecord = value => value !== null && typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));
const isSuiteId = value => matches(value, suiteIdPattern) && !reservedSuiteId.test(value);

function usesLegacySuites(execution) {
  const { suites, defaultSuite } = execution;
  return defaultSuite === undefined && Object.keys(suites).length === legacySuiteNames.length &&
    legacySuiteNames.every(id => Object.hasOwn(suites, id) && objectRecord(suites[id]) &&
      !Object.hasOwn(suites[id], 'tag') && !Object.hasOwn(suites[id], 'matchAll'));
}

function validUrl(value) {
  const url = typeof value === 'string' ? URL.parse(value) : null;
  if (!url || url.username || url.password) return false;
  return ['https:', 'http:'].includes(url.protocol);
}

function dashboardUrl(value) {
  if (!nonEmpty(value)) return null;
  const text = value.trim();
  if (!/^https:\/\//i.test(text) || /[\\?#]/.test(text) ||
      [...text].some(character => character < ' ' || character === '\x7f') || !validUrl(text)) return null;
  return URL.parse(text).href;
}

function allowedEnvironmentName(name) {
  return matches(name, environmentSelector) && !reservedProductionSelector.test(name);
}

function isSupportedEnvironment(name) {
  return allowedEnvironmentName(name) && objectRecord(settings.environments) &&
    Object.hasOwn(settings.environments, name);
}

function describe(value) {
  if (value === undefined) return 'missing';
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.length ? 'an array' : 'an empty array';
  if (typeof value === 'string') return value.trim() ? 'a string' : 'a blank string';
  return `type ${typeof value}`;
}

function validateProject() {
  const errors = [];
  function expect(path, value, valid, expected) {
    if (!valid) errors.push(`${path}: expected ${expected}; received ${describe(value)}.`);
    return valid;
  }
  function record(path, value, keys) {
    if (!expect(path, value, objectRecord(value), 'an object')) return false;
    if (keys && Object.keys(value).some(key => !keys.includes(key))) {
      // Unknown key names are user-supplied and may themselves contain sensitive data.
      errors.push(`${path}: contains an unknown property; allowed properties: ${keys.join(', ')}.`);
    }
    return true;
  }
  function integer(path, value, minimum) {
    expect(path, value, Number.isSafeInteger(value) && value >= minimum,
      minimum === 0 ? 'a non-negative integer' : 'a positive integer');
  }
  function browsers(path, value, allowed) {
    if (!expect(path, value, Array.isArray(value) && value.length > 0, 'a non-empty browser array')) return;
    for (const [index, browser] of value.entries()) {
      expect(`${path}[${index}]`, browser, allowed.includes(browser), `one of ${allowed.join(', ')}`);
    }
    if (new Set(value).size !== value.length) errors.push(`${path}: browser names must be unique.`);
  }

  const identity = ['name', 'brand', 'brandMark', 'description'];
  if (record('project', settings, [...identity, 'titleLines', 'homeUrl', 'repository', 'repositoryUrl', 'actionsUrl', 'previewPath',
    'links', 'configurationSchemaVersion', 'defaultEnvironment', 'environments', 'applications', 'suitePreflight', 'authentication', 'reporting', 'publication', 'execution', 'browser', 'evidence', 'qualityGates'])) {
    for (const key of identity) expect(key, settings[key], nonEmpty(settings[key]), 'a non-empty string');
    const { titleLines, repository, previewPath, links, defaultEnvironment, environments, execution,
      publication, browser, evidence, qualityGates } = settings;
    expect('titleLines', titleLines, Array.isArray(titleLines) && titleLines.length === 2 &&
      nonEmpty(titleLines[0]) && nonEmpty(titleLines[1]), 'two non-empty strings');
    for (const key of ['homeUrl', 'repositoryUrl', 'actionsUrl']) {
      if (settings[key] !== undefined) expect(key, settings[key], typeof settings[key] === 'string', 'a URL string');
    }
    if (repository !== undefined) expect('repository', repository, matches(repository, repositoryPattern), 'a GitHub owner/repository');
    expect('previewPath', previewPath, matches(previewPath, /^\/[a-z0-9_-]+\/$/), 'a path like /my-project/');
    if (links !== undefined && expect('links', links, Array.isArray(links), 'an array of dashboard links')) {
      for (const [index, link] of links.entries()) {
        const path = `links[${index}]`;
        if (!record(path, link, ['label', 'url'])) continue;
        expect(`${path}.label`, link.label, nonEmpty(link.label), 'a non-empty string');
        if (link.url !== undefined) expect(`${path}.url`, link.url, typeof link.url === 'string', 'a URL string');
      }
    }
    if (record('environments', environments)) {
      expect('environments', environments, Object.keys(environments).length > 0, 'at least one environment profile');
      for (const [index, [name, targets]] of Object.entries(environments).entries()) {
        const path = `environments[profile #${index + 1}]`;
        expect(`${path} name`, name, allowedEnvironmentName(name), 'a lowercase non-production selector using letters, digits, hyphens or underscores');
        if (!record(path, targets, ['baseURL', 'targets', 'label'])) continue;
        if (targets.label !== undefined) expect(`${path}.label`, targets.label, validDisplayLabel(targets.label), 'a display label of 1–80 characters');
        const urlExpectation = 'an absolute HTTP or HTTPS URL without embedded credentials';
        expect(`${path}.baseURL`, targets.baseURL, validUrl(targets.baseURL), urlExpectation);
        if (targets.targets !== undefined && record(`${path}.targets`, targets.targets)) {
          for (const [position, [target, url]] of Object.entries(targets.targets).entries()) {
            const targetPath = `${path}.targets[target #${position + 1}]`;
            expect(`${targetPath} name`, target, matches(target, environmentSelector), 'a lowercase target name using letters, digits, hyphens or underscores');
            expect(targetPath, url, validUrl(url), urlExpectation);
          }
        }
      }
    }
    const applications = settings.applications;
    if (applications !== undefined && record('applications', applications)) {
      const directories = [];
      for (const [index, [id, application]] of Object.entries(applications).entries()) {
        const path = `applications[entry #${index + 1}]`;
        expect(`${path} id`, id, matches(id, environmentSelector) && id !== 'all', 'a lowercase application ID other than all');
        if (!record(path, application, ['name', 'testDir', 'target'])) continue;
        expect(`${path}.name`, application.name, nonEmpty(application.name) && /^[^\r\n\t]{1,80}$/.test(application.name),
          'a non-empty single-line display name of up to 80 characters');
        if (expect(`${path}.testDir`, application.testDir, isApplicationDirectory(application.testDir),
          'an existing directory below automation/tests/ without symbolic links')) {
          const directory = application.testDir.toLowerCase();
          if (directories.some(other => directory === other || directory.startsWith(other + '/') || other.startsWith(directory + '/'))) {
            errors.push(`${path}.testDir: application directories must not overlap.`);
          }
          directories.push(directory);
        }
        if (application.target !== undefined) {
          expect(`${path}.target`, application.target, matches(application.target, environmentSelector) &&
            objectRecord(environments) && Object.values(environments).every(profile =>
              objectRecord(profile?.targets) && Object.hasOwn(profile.targets, application.target)),
          'a named target configured in every environment');
        }
      }
    }
    expect('defaultEnvironment', defaultEnvironment, isSupportedEnvironment(defaultEnvironment), 'a configured non-production environment');
    if (record('execution', execution, ['fullyParallel', 'browsers', 'workers', 'suites', 'defaultSuite', 'timeout', 'assertionTimeout', 'localRetries', 'ciRetries'])) {
      expect('execution.fullyParallel', execution.fullyParallel, typeof execution.fullyParallel === 'boolean', 'a boolean');
      browsers('execution.browsers', execution.browsers, browserNames);
      integer('execution.workers', execution.workers, 1);
      integer('execution.timeout', execution.timeout, 1);
      integer('execution.assertionTimeout', execution.assertionTimeout, 1);
      integer('execution.localRetries', execution.localRetries, 0);
      integer('execution.ciRetries', execution.ciRetries, 0);
      if (record('execution.suites', execution.suites)) {
        const entries = Object.entries(execution.suites);
        expect('execution.suites', entries, entries.length > 0, 'at least one configured suite');
        const legacy = usesLegacySuites(execution);
        if (!legacy) expect('execution.defaultSuite', execution.defaultSuite, isSuiteId(execution.defaultSuite) &&
          Object.hasOwn(execution.suites, execution.defaultSuite), 'an ID defined in execution.suites');
        const selected = browserNames.filter(name => Array.isArray(execution.browsers) && execution.browsers.includes(name));
        for (const [index, [name, suite]] of entries.entries()) {
          if (!expect(`execution.suites[entry #${index + 1}] ID`, name, isSuiteId(name),
            'a safe lowercase suite ID using letters, digits or hyphens')) continue;
          const path = `execution.suites.${name}`;
          if (!record(path, suite, ['browsers', 'workers', 'tag', 'matchAll'])) continue;
          browsers(`${path}.browsers`, suite.browsers, selected.length ? selected : browserNames);
          integer(`${path}.workers`, suite.workers, 1);
          if (!legacy) {
            const hasTag = Object.hasOwn(suite, 'tag');
            const hasMatchAll = Object.hasOwn(suite, 'matchAll');
            expect(path, suite, hasTag !== hasMatchAll, 'exactly one of tag or matchAll');
            if (hasTag) expect(`${path}.tag`, suite.tag, matches(suite.tag, suiteTagPattern), 'an exact @tag using letters, digits, hyphens or underscores');
            if (hasMatchAll) expect(`${path}.matchAll`, suite.matchAll, suite.matchAll === true, 'true');
          }
        }
      }
    }
    if (record('browser', browser, ['headless', 'testIdAttribute', 'actionTimeout', 'navigationTimeout'])) {
      expect('browser.headless', browser.headless, typeof browser.headless === 'boolean', 'a boolean');
      if (browser.testIdAttribute !== undefined) {
        expect('browser.testIdAttribute', browser.testIdAttribute, typeof browser.testIdAttribute === 'string' &&
          browser.testIdAttribute.split(',').every(name => /^[^\s"'<>/=\p{Cc}]+$/u.test(name.trim())),
        'an HTML attribute name such as data-testid or a comma-separated list of names');
      }
      integer('browser.actionTimeout', browser.actionTimeout, 0);
      integer('browser.navigationTimeout', browser.navigationTimeout, 0);
    }
    if (record('evidence', evidence, ['screenshot', 'video', 'trace'])) {
      for (const [name, modes] of Object.entries({ screenshot: screenshotModes, video: recordingModes, trace: recordingModes })) {
        expect(`evidence.${name}`, evidence[name], modes.includes(evidence[name]), `one of ${modes.join(', ')}`);
      }
    }
    const namedGates = objectRecord(qualityGates) && Object.hasOwn(qualityGates, 'gates');
    const gateKeys = namedGates ? ['gates'] : ['quick', 'release'];
    if (qualityGates !== undefined && record('qualityGates', qualityGates, [...gateKeys, 'failOnFlaky', 'failOnSkipped', 'skipPolicy'])) {
      const definitions = namedGates ? qualityGates.gates : Object.fromEntries(gateKeys.map(id => [id, qualityGates[id]]));
      const base = namedGates ? 'qualityGates.gates' : 'qualityGates';
      if (expect(base, definitions, objectRecord(definitions) && Object.keys(definitions).length > 0, 'a non-empty map of gate definitions')) {
        for (const [index, [id, stages]] of Object.entries(definitions).entries()) {
          if (!expect(`${base}[entry #${index + 1}] ID`, id, isSuiteId(id), 'a safe lowercase gate ID')) continue;
          expect(`${base}.${id}`, stages, Array.isArray(stages) && stages.length > 0 &&
            stages.every(stage => isSuiteId(stage) && Object.hasOwn(execution?.suites ?? {}, stage)) && new Set(stages).size === stages.length,
          'a non-empty sequence of distinct IDs defined in execution.suites');
        }
      }
      const { skipPolicies } = require('./gate-policy.cjs');
      const { failOnFlaky, failOnSkipped, skipPolicy } = qualityGates;
      if (failOnFlaky !== undefined) expect('qualityGates.failOnFlaky', failOnFlaky, typeof failOnFlaky === 'boolean', 'a boolean');
      if (failOnSkipped !== undefined) {
        expect('qualityGates.failOnSkipped', failOnSkipped, typeof failOnSkipped === 'boolean', 'a boolean');
      }
      if (skipPolicy !== undefined) {
        expect('qualityGates.skipPolicy', skipPolicy, skipPolicies.includes(skipPolicy), 'none, unexpected-only or all');
        if (skipPolicies.includes(skipPolicy) && typeof failOnSkipped === 'boolean') {
          expect('qualityGates.skipPolicy', skipPolicy, skipPolicy === (failOnSkipped ? 'unexpected-only' : 'none'),
            'a value consistent with failOnSkipped, or remove the legacy setting');
        }
      }
    }
    if (settings.suitePreflight !== undefined) {
      expect('suitePreflight', settings.suitePreflight, Boolean(resolveAutomationModule(settings.suitePreflight, '.cjs')),
        'an existing .cjs file under automation/ with no symbolic links');
    }
    const authentication = settings.authentication;
    if (authentication !== undefined && record('authentication', authentication, ['enabled', 'reuse', 'maxAgeMinutes'])) {
      expect('authentication.enabled', authentication.enabled, typeof authentication.enabled === 'boolean', 'a boolean');
      expect('authentication.reuse', authentication.reuse, ['shared', 'worker'].includes(authentication.reuse), 'shared or worker');
      expect('authentication.maxAgeMinutes', authentication.maxAgeMinutes,
        Number.isSafeInteger(authentication.maxAgeMinutes) && authentication.maxAgeMinutes > 0 &&
        authentication.maxAgeMinutes <= Math.floor(Number.MAX_SAFE_INTEGER / 60_000),
        'a positive integer representable in milliseconds');
    }
    const reporting = settings.reporting;
    const validLabel = label => nonEmpty(label) && /^[a-z0-9][a-z0-9 ._()-]{0,79}$/i.test(label);
    if (reporting !== undefined && record('reporting', reporting, ['pdfLabel', 'publicPdfLabel', 'privatePdfName', 'runtimeLabels'])) {
      for (const key of ['pdfLabel', 'publicPdfLabel']) {
        if (reporting[key] !== undefined) expect(`reporting.${key}`, reporting[key], validLabel(reporting[key]), 'a short display label');
      }
      if (reporting.privatePdfName !== undefined) expect('reporting.privatePdfName', reporting.privatePdfName,
        reporting.privatePdfName instanceof RegExp && !reporting.privatePdfName.global && !reporting.privatePdfName.sticky,
        'a regular expression without global or sticky flags');
      if (reporting.runtimeLabels !== undefined && record('reporting.runtimeLabels', reporting.runtimeLabels)) {
        for (const [index, [id, label]] of Object.entries(reporting.runtimeLabels).entries()) {
          const path = `reporting.runtimeLabels[entry #${index + 1}]`;
          expect(`${path} key`, id, matches(id, /^[a-z0-9_-]{1,80}$/i), 'a test ID using letters, digits, hyphens or underscores');
          expect(path, label, validLabel(label), 'a short display label');
        }
      }
    }
    if (publication !== undefined && record('publication', publication, ['repository', 'environment', 'policy'])) {
      expect('publication.repository', publication.repository, matches(publication.repository, repositoryPattern), 'an approved GitHub owner/repository');
      expect('publication.environment', publication.environment,
        matches(publication.environment, publicationEnvironmentSelector) && isSupportedEnvironment(publication.environment),
        'a configured non-production environment using up to 20 lowercase letters, digits or hyphens');
      expect('publication.policy', publication.policy, Boolean(resolveAutomationModule(publication.policy, '.mjs')),
        'an existing .mjs file under automation/ with no symbolic links');
    }
  }
  if (errors.length) throw new Error(`Invalid configuration in ${configFile}:\n- ${errors.join('\n- ')}`);
}

const configurationSchemaVersion = resolveConfigurationSchema(settings?.configurationSchemaVersion, frameworkVersion.configurationSchemaVersion);
validateProject();
const legacySuites = usesLegacySuites(settings.execution);
const defaultSuite = settings.execution.defaultSuite ?? 'all';
const gateSettings = settings.qualityGates;
const qualityGates = gateSettings && {
  gates: gateSettings.gates ?? { quick: gateSettings.quick, release: gateSettings.release },
  failOnFlaky: gateSettings.failOnFlaky ?? false,
  skipPolicy: gateSettings.skipPolicy ?? (gateSettings.failOnSkipped === false ? 'none' : 'unexpected-only'),
};

function resolveGate(id) {
  const gates = qualityGates?.gates ?? {};
  if (!isSuiteId(id) || !Object.hasOwn(gates, id)) {
    throw new Error('Choose a configured gate with npm run gate -- <gate>. Available gates: ' +
      (Object.keys(gates).join(', ') || 'none; configure qualityGates.gates') + '.');
  }
  return gates[id];
}

function resolveSuite(id) {
  if (id === undefined || id === '') return undefined;
  if (!isSuiteId(id) || !Object.hasOwn(settings.execution.suites, id)) {
    throw new Error('Choose a configured suite with npm run test:suite -- <suite>. Available suites: ' +
      Object.keys(settings.execution.suites).join(', ') + '.');
  }
  const suite = settings.execution.suites[id];
  // Keep the original tag boundary and implicit All for pre-existing schema 1 configs.
  const grep = legacySuites
    ? (id === 'all' ? undefined : new RegExp('@' + id + '\\b'))
    : (suite.matchAll ? undefined : new RegExp('(?:^|\\s)' + suite.tag + '(?=\\s|$)'));
  return { ...suite, grep };
}

const repositoryUrl = settings.repository ? 'https://github.com/' + settings.repository : null;
const artifactRoot = resolve(root, 'artifacts');
const artifactPath = (...parts) => {
  const path = resolve(artifactRoot, ...parts);
  if (path !== artifactRoot && !path.startsWith(artifactRoot + sep)) throw new Error('Artifact path escapes its root.');
  return path;
};

function validDisplayLabel(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 80 && [...value].every(character => character >= ' ' && character !== '\x7f');
}

function resolveEnvironment(env = process.env) {
  const { defaultEnvironment, environments } = settings;
  const selected = env.ENV === undefined ? defaultEnvironment : env.ENV;
  const name = typeof selected === 'string' ? selected.trim().toLowerCase() : null;
  if (!isSupportedEnvironment(name)) {
    throw new Error(`Invalid configuration in ${configFile}: Unsupported ENV value. ` +
      'Set ENV to a profile defined in environments, or unset ENV to use defaultEnvironment.');
  }
  return { ...environments[name], name };
}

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

function resolveAutomationModule(file, extension) {
  if (!matches(file, automationPattern) || !file.endsWith(extension)) return null;
  const path = resolve(root, file);
  try {
    checkedPath(resolve(root, 'automation'), path, false);
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}

function isApplicationDirectory(directory) {
  if (!matches(directory, applicationDirectory)) return false;
  const path = resolve(root, directory);
  try {
    checkedPath(root, path);
    return existsSync(path);
  } catch {
    return false;
  }
}

function resolveApplication(id) {
  if (id === undefined || id === '' || id === 'all') return undefined;
  if (!Object.hasOwn(settings.applications ?? {}, id)) {
    throw new Error('Unknown application selection. Choose an ID defined in config/project.config.ts or use all.');
  }
  return { id, ...settings.applications[id] };
}

function applicationBaseURL(id, env = process.env) {
  const application = resolveApplication(id);
  const profile = resolveEnvironment(env);
  return application?.target ? profile.targets[application.target] : profile.baseURL;
}

function applicationForTestFile(file, applications = settings.applications) {
  if (typeof file !== 'string' || !/^(?:[\w.-]+\/)*[\w.-]+$/.test(file) ||
      file.split('/').some(part => part === '.' || part === '..')) return undefined;
  return Object.entries(applications ?? {}).find(([, application]) =>
    ('automation/tests/' + file).startsWith(application.testDir + '/'))?.[0];
}

function policyPath() {
  const { policy, repository, environment } = settings.publication ?? {};
  if (!matches(environment, publicationEnvironmentSelector) ||
    !isSupportedEnvironment(environment) || repository !== settings.repository) return null;
  return resolveAutomationModule(policy, '.mjs');
}

function isHostedPublication(env) {
  return Boolean(policyPath()) && env.GITHUB_ACTIONS === 'true' &&
    ![env.SELECTED_APPLICATION, env.QA_TEST_APPLICATION].some(id => id && id !== 'all') &&
    env.GITHUB_REPOSITORY === settings.repository && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.ENV === settings.publication.environment;
}

function assertArtifactPath(path, isDirectory = true) {
  checkedPath(artifactRoot, path, isDirectory);
}

function gatePath(runId, ...parts) {
  if (!/^gate-[0-9a-f]{32}$/.test(runId ?? '')) throw new Error('Invalid quality gate run ID.');
  const gate = artifactPath('quality-gates', runId);
  const path = resolve(gate, ...parts);
  if (path !== gate && !path.startsWith(gate + sep)) throw new Error('Quality gate path escapes its run.');
  return path;
}

function gateStage(env = process.env) {
  const { QA_CORTEX_GATE_RUN: run, QA_CORTEX_GATE_STAGE: stage } = env;
  if (run === undefined && stage === undefined) return null;
  if (!isSuiteId(stage) || !Object.hasOwn(settings.execution.suites, stage)) throw new Error('Invalid quality gate stage.');
  const path = gatePath(run, stage);
  assertArtifactPath(path);
  return { run, stage, path };
}

function executionArtifactPath(...parts) {
  const gate = gateStage();
  if (gate) return gatePath(gate.run, gate.stage, ...parts);
  const runId = process.env.QA_CORTEX_RUN_ID;
  return runId ? runPath(runId, ...parts) : artifactPath(...parts);
}

function runPath(runId, ...parts) {
  const { isRunId } = require('../utilities/data-export.mts');
  if (!isRunId(runId)) throw new Error('Invalid independent run ID.');
  const run = artifactPath('runs', runId);
  assertArtifactPath(run);
  const path = resolve(run, ...parts);
  if (path !== run && !path.startsWith(run + sep)) throw new Error('Artifact path escapes its run.');
  return path;
}

function loadLocalEnvironment() {
  try {
    process.loadEnvFile(resolve(root, '.env'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function companionReports(reportRoot) {
  const current = reportRoot === artifactPath(defaults.reporting.paths.reports) ||
    ['playwright', 'allure'].some(name => existsSync(resolve(reportRoot, name)));
  return current
    ? { playwright: 'playwright', allure: 'allure', testResults: '../test-results' }
    : { playwright: 'html', allure: 'allure-report', testResults: 'test-results' };
}

function cleanExecution() {
  const { reports, testResults, allureResults } = defaults.reporting.paths;
  for (const directory of [reports, testResults, allureResults, 'dashboard']) {
    const path = artifactPath(directory);
    assertArtifactPath(path);
    rmSync(path, { recursive: true, force: true });
  }
}

module.exports = {
  settings, defaults, root, repositoryUrl, dashboardUrl, frameworkVersion, configurationSchemaVersion, artifactPath, assertArtifactPath, resolveEnvironment,
  isSupportedEnvironment, resolveApplication, applicationBaseURL, applicationForTestFile,
  resolveAutomationModule, policyPath, isHostedPublication, companionReports, cleanExecution, runPath,
  gatePath, gateStage, executionArtifactPath, loadLocalEnvironment, defaultSuite, resolveSuite, qualityGates, resolveGate,
  isSuiteId, allowedEnvironmentName, validDisplayLabel,
};

