const { spawnSync } = require('node:child_process');
const { resolve } = require('node:path');

const result = spawnSync(process.execPath, [
  require.resolve('@playwright/test/cli'),
  'test',
  'tests/shop/shopping-e2e.spec.ts',
  '--project=chromium',
  '--workers=2',
], {
  cwd: resolve(__dirname, '..'),
  env: { ...process.env, QA_REQUIRE_REGISTRATION: '1' },
  stdio: 'inherit',
});

if (result.error) {
  console.error('Could not start Playwright:', result.error.message);
}
process.exitCode = result.status ?? 1;
