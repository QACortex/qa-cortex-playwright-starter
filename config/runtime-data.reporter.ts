import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { cleanRuntimeStaging, persistRuntimeData, type RuntimeAttempt } from '../utils/runtime-data.utils.mjs';

export default class RuntimeDataReporter implements Reporter {
  private readonly passedAttempts: RuntimeAttempt[] = [];

  constructor(private readonly options: { environment: string }) {}

  onBegin(): void {
    const runId = process.env.QA_CORTEX_RUNTIME_RUN_ID;
    if (runId) process.env.QA_CORTEX_RUNTIME_REPORTER_RUN_ID = runId;
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const runId = process.env.QA_CORTEX_RUNTIME_RUN_ID;
    if (!runId || result.status !== 'passed' || test.expectedStatus !== 'passed') return;
    this.passedAttempts.push({
      runId,
      identity: test.id,
      testTitle: test.title,
      project: test.parent.project()?.name || 'default',
      environment: this.options.environment,
      retry: result.retry,
      repeatIndex: test.repeatEachIndex,
      executedAt: result.startTime.toISOString(),
    });
  }

  async onEnd(result: FullResult): Promise<{ status: 'failed' } | void> {
    const runId = process.env.QA_CORTEX_RUNTIME_RUN_ID;
    const root = process.env.QA_CORTEX_RUNTIME_ROOT;
    if (!runId || !root) return;
    let failed = false;
    try {
      if (result.status !== 'interrupted' && result.status !== 'timedout') {
        for (const attempt of this.passedAttempts) {
          try {
            await persistRuntimeData(root, attempt, { status: 'passed', expectedStatus: 'passed' });
          } catch (error) {
            failed = true;
            console.error('Runtime data export failed:', error instanceof Error ? error.message : 'unknown error');
          }
        }
      }
    } finally {
      try {
        await cleanRuntimeStaging(root, runId);
      } catch {
        failed = true;
        console.error('Could not clean the runtime data staging directory.');
      }
    }
    if (failed) return { status: 'failed' };
  }
}
