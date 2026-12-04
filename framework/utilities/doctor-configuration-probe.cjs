const { writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');

const requireProject = createRequire(join(process.cwd(), 'package.json'));

function readConfiguration() {
  let project;
  try {
    project = requireProject('./framework/configuration/project.cjs');
  } catch (error) {
    if (error.code !== 'CONFIG_SCHEMA_UNSUPPORTED') throw error;
    return { unsupportedSchema: true };
  }

  const { name, execution, browser, applications } = project.settings;
  const suites = Object.keys(execution.suites);
  const result = {
    name,
    suites,
    browsers: execution.browsers,
    headless: browser.headless,
    schema: project.configurationSchemaVersion,
    applications: Object.keys(applications ?? {}).length,
    environment: false,
  };
  try {
    project.loadLocalEnvironment();
    project.resolveEnvironment();
    result.environment = true;
  } catch {
    return result;
  }

  try {
    const preflight = requireProject('./framework/configuration/suite-preflight.cjs').loadSuitePreflight();
    if (preflight) {
      result.credentials = suites.map(suite => {
        try {
          preflight.validate(suite);
          return true;
        } catch {
          return false;
        }
      });
    }
  } catch {
    result.invalidPreflight = true;
  }
  return result;
}

writeFileSync(3, JSON.stringify(readConfiguration()));
