import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validationConcurrency } from './run-validation.mjs';

test('framework validation retains the lower Node default and caps test files at four', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 16].map(validationConcurrency), [1, 1, 2, 3, 4, 4]);
});
