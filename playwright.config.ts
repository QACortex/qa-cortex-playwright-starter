import { defineConfig } from '@playwright/test';
import { resolvePlaywrightSettings } from './framework/configuration/playwright-settings';

const {
  execution, browser, evidence, baseURL, reporter,
  metadata, captureGitInfo, outputDir, projects, workers, grep,
} = resolvePlaywrightSettings();

export default defineConfig({
  // Test discovery
  testDir: './automation/tests',
  testMatch: ['**/*.spec.ts', '**/*.test.ts'],
  respectGitIgnore: true,
  grep,

  // Execution and parallelism
  fullyParallel: execution.fullyParallel,
  workers,

  // Retries and timeouts
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? execution.ciRetries : execution.localRetries,
  timeout: execution.timeout,
  expect: { timeout: execution.assertionTimeout },

  // Reporting and artifacts
  reporter,
  metadata,
  captureGitInfo,
  outputDir,
  preserveOutput: 'always',

  // Browser options
  use: {
    baseURL,
    ...browser,
    ...evidence,
  },

  // Browser projects
  projects,

  // Global setup
  globalSetup: './framework/reporting/runtime-data.setup.ts',
});
