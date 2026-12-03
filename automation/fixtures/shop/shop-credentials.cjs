const { resolveCredentials } = require('../../../framework/configuration/credentials.cjs');

const suffixes = {
  username: 'USERNAME',
  password: 'PASSWORD',
  registrationEmail: 'REGISTRATION_EMAIL',
  registrationPassword: 'REGISTRATION_PASSWORD',
};

function readShopCredentials(env = process.env) {
  return resolveCredentials(suffixes, env);
}

function assertPresent(fields, selection) {
  const missing = fields.filter(field => !field.value?.trim()).map(field => field.name);
  if (missing.length) throw new Error(`Missing Shop credentials for ${selection}: ${missing.join(', ')}. Set them in the shell, .env, or CI secrets.`);
}

function assertDistinct(username, registrationEmail) {
  if (username.value?.trim().toLowerCase() === registrationEmail.value.trim().toLowerCase()) {
    throw new Error(`Use distinct Shop accounts: ${username.name} and ${registrationEmail.name} must differ.`);
  }
}

function validateShopSuiteCredentials(suite, env = process.env, application) {
  if (application && application !== 'shop') return;
  if (suite !== 'sanity' && suite !== 'regression' && suite !== 'all') return;
  const { fields: { username, password, registrationEmail, registrationPassword } } = readShopCredentials(env);
  const needsRegistration = suite !== 'sanity';
  assertPresent(needsRegistration ? [username, password, registrationEmail, registrationPassword] : [username, password], suite);
  if (needsRegistration) assertDistinct(username, registrationEmail);
}

function requireShopCredentials(account, env = process.env) {
  const { fields: { username, password, registrationEmail, registrationPassword } } = readShopCredentials(env);
  if (account === 'registration') {
    assertPresent([registrationEmail, registrationPassword], 'TC-03');
    assertDistinct(username, registrationEmail);
    return { email: registrationEmail.value, password: registrationPassword.value };
  }
  assertPresent([username, password], 'TC-02');
  return { email: username.value, password: password.value };
}

function unusedCredentialKeys(suite, env) {
  const { fields } = readShopCredentials(env);
  const unused = [];
  if (suite === 'smoke') unused.push(fields.username.name, fields.password.name);
  if (suite === 'smoke' || suite === 'sanity') unused.push(fields.registrationEmail.name, fields.registrationPassword.name);
  return unused;
}

module.exports = { validate: validateShopSuiteCredentials, unusedCredentialKeys, readShopCredentials, validateShopSuiteCredentials, requireShopCredentials };
