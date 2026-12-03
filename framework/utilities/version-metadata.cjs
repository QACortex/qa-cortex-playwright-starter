const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { stripVTControlCharacters } = require('node:util');

const manifestURL = join(__dirname, '../version.json');
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const baselineSchema = 1;

function safeProjectName(name) {
  return typeof name === 'string'
    ? stripVTControlCharacters(name).replace(/[\p{Cc}\u2028\u2029]/gu, ' ').trim().slice(0, 100)
    : '';
}

function isFrameworkVersion(value) {
  const parts = typeof value === 'string' && semver.exec(value);
  return Boolean(parts && !parts[4]?.split('.').some(part => /^0\d+$/.test(part)));
}

function isSchemaVersion(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function loadFrameworkVersion(file = manifestURL) {
  let entry;
  try {
    entry = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('Framework version manifest is missing or unreadable. Restore framework/version.json from the installed framework.');
  }
  return validateFrameworkVersion(entry);
}

function validateFrameworkVersion(entry) {
  if (!entry || typeof entry.name !== 'string' || !entry.name.trim() || safeProjectName(entry.name) !== entry.name ||
      !isFrameworkVersion(entry.version) || !isSchemaVersion(entry.configurationSchemaVersion) ||
      typeof entry.repository !== 'string' || !/^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(entry.repository)) {
    throw new Error('Invalid framework/version.json. Restore the framework name, semantic version, positive configuration schema and upstream repository.');
  }
  return { name: entry.name, version: entry.version, configurationSchemaVersion: entry.configurationSchemaVersion,
    repository: entry.repository };
}

function resolveConfigurationSchema(value, supported) {
  const schema = value === undefined ? baselineSchema : value;
  if (!isSchemaVersion(schema) || schema !== supported) {
    const error = new Error(`Unsupported configurationSchemaVersion in config/project.config.ts. This framework supports schema ${supported}. Consult the version-management guide before changing the configuration.`);
    error.code = 'CONFIG_SCHEMA_UNSUPPORTED';
    if (isSchemaVersion(schema)) error.configurationSchemaVersion = schema;
    throw error;
  }
  return schema;
}

function recordedFrameworkVersion(metadata) {
  if (!isFrameworkVersion(metadata?.frameworkVersion) || !isSchemaVersion(metadata?.configurationSchemaVersion)) {
    return { frameworkVersion: null, configurationSchemaVersion: null };
  }
  return { frameworkVersion: metadata.frameworkVersion, configurationSchemaVersion: metadata.configurationSchemaVersion };
}

module.exports = { loadFrameworkVersion, validateFrameworkVersion, isFrameworkVersion, isSchemaVersion,
  resolveConfigurationSchema, recordedFrameworkVersion, safeProjectName };
