import environments from './environments.json';

export function resolveEnvironment() {
  const name = (process.env.ENV ?? 'qa').trim().toLowerCase();
  if (!Object.hasOwn(environments, name)) {
    throw new Error(`Unsupported ENV value. Choose one of: ${Object.keys(environments).join(', ')}.`);
  }

  if (name === 'prod' && process.env.ALLOW_PRODUCTION !== 'true') {
    throw new Error('Production execution is blocked. Set ALLOW_PRODUCTION=true to explicitly allow it.');
  }

  const { baseURL, labBaseURL } = environments[name as keyof typeof environments];
  for (const [key, url] of Object.entries({ baseURL, labBaseURL })) {
    if (!URL.canParse(url) || !['https:', 'http:'].includes(new URL(url).protocol)) {
      throw new Error(`Invalid ${key} for ENV=${name} in config/environments.json.`);
    }
  }
  return { name, baseURL, labBaseURL };
}
