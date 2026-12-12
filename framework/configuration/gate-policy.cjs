const skipPolicies = ['none', 'unexpected-only', 'all'];

function recordedGatePolicy(policy) {
  if (typeof policy?.failOnFlaky !== 'boolean') return null;
  const legacy = typeof policy.failOnSkipped === 'boolean' ? (policy.failOnSkipped ? 'unexpected-only' : 'none') : null;
  const skipPolicy = policy.skipPolicy === undefined ? legacy : policy.skipPolicy;
  if (!skipPolicies.includes(skipPolicy) ||
      (policy.failOnSkipped !== undefined && legacy !== skipPolicy)) return null;
  return { failOnFlaky: policy.failOnFlaky, skipPolicy };
}

function skipViolation(policy, skipped, unexpectedSkipped) {
  const mode = recordedGatePolicy(policy)?.skipPolicy;
  if (mode === 'all' && skipped > 0) return 'skipped-tests';
  if (mode === 'unexpected-only' && unexpectedSkipped > 0) return 'unexpected-skips';
  return null;
}

const reasons = new Set(['interrupted', 'discovery-error', 'no-tests-discovered', 'credential-error',
  'missing-or-invalid-result', 'failed-tests', 'execution-error', 'flaky-tests', 'skipped-tests',
  'unexpected-skips', 'no-tests-executed']);

const recordedGateReason = reason => reasons.has(reason) ? reason : null;

module.exports = { recordedGatePolicy, recordedGateReason, skipPolicies, skipViolation };
