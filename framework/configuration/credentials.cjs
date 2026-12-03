const project = require('./project.cjs');

function credentialPrefix(environment) {
  // Escape both separators so punctuation and account suffixes cannot create aliases.
  return environment.toUpperCase().replace(/[-_]/g, separator => separator === '-' ? '_H' : '_U');
}

function resolveCredentials(suffixes, env = process.env) {
  const { name: environment } = project.resolveEnvironment(env);
  const prefix = credentialPrefix(environment);
  const fields = Object.fromEntries(Object.entries(suffixes).map(([field, suffix]) => {
    const name = `${prefix}_${suffix}`;
    return [field, { name, value: env[name] }];
  }));
  return { environment, fields };
}

module.exports = { resolveCredentials, credentialPrefix };
