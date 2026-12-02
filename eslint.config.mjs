import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import playwright from 'eslint-plugin-playwright';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    'artifacts/', 'reports/', 'allure-results/', 'allure-report/',
    'playwright-report/', 'blob-report/', 'test-results/', 'site/', 'runtime-data/',
    'diagnostics/', 'screenshots/', 'videos/', 'traces/', 'docs/',
    'playwright/.auth/', 'playwright/.cache/',
  ]),
  {
    files: ['**/*.{js,cjs,mjs,ts,cts,mts}'],
    extends: [js.configs.recommended],
  },
  {
    files: ['**/*.{js,cjs,mjs}'],
    ignores: ['framework/dashboard/assets/**/*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['**/*.{ts,cts,mts}'],
    extends: [tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { ignoreRestSiblings: true }],
    },
  },
  {
    files: ['framework/dashboard/assets/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['automation/tests/**/*.{spec,test}.{ts,js,mts,mjs,cts,cjs}'],
    extends: [playwright.configs['flat/recommended']],
    rules: {
      'playwright/expect-expect': ['warn', { assertFunctionNames: ['expect', 'runShoppingJourney'] }],
      'playwright/missing-playwright-await': 'error',
      'playwright/no-focused-test': 'error',
      'playwright/no-wait-for-timeout': 'error',
    },
  },
);
