export function recordRunOutcome(
  runId: string, outcome: 'passed' | 'failed' | 'timedout' | 'interrupted', browsers: string[],
  postTestFailure?: 'runtime-export',
): void;
