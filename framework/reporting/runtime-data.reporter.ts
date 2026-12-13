import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import project from '../configuration/project.cjs';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';
import { recordRunOutcome } from '../configuration/independent-run.cjs';
import { cleanRuntimeStaging, persistRuntimeData, type RuntimeAttempt } from '../utilities/data-export.mjs';

export default class RuntimeDataReporter implements Reporter {
  private readonly passedAttempts: RuntimeAttempt[] = [];
  private browsers: string[] = [];

  constructor(private readonly options: { environment: string }) {}

  onBegin(_config: FullConfig, suite: Suite): void {
    const runId = process.env.QA_CORTEX_RUNTIME_RUN_ID;
    if (runId) process.env.QA_CORTEX_RUNTIME_REPORTER_RUN_ID = runId;
    this.browsers = suite.suites.map(projectSuite => projectSuite.title);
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

  private async writeDiagnostics(
    status: 'completed' | 'failed' | 'not-finalized' | 'unavailable',
    attempts: Record<string, 'persisted' | 'not-staged' | 'failed' | 'not-finalized'> = {},
  ): Promise<void> {
    if (process.env.QA_CI_RUNTIME_DIAGNOSTICS !== '1') return;

    try {
      const path = project.executionArtifactPath(project.defaults.reporting.paths.runtimeDiagnostics);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, JSON.stringify({ status, attempts }));
    } catch {
      console.warn('Runtime persistence diagnostics could not be written.');
    }
  }

  async onEnd(result: FullResult): Promise<{ status: 'failed' } | void> {
    const runId = process.env.QA_CORTEX_RUNTIME_RUN_ID;
    const root = process.env.QA_CORTEX_RUNTIME_ROOT;
    if (!runId || !root) {
      await this.writeDiagnostics('unavailable');
      return;
    }

    let failed = false;
    const finalized = result.status !== 'interrupted' && result.status !== 'timedout';
    const attempts: Record<string, 'persisted' | 'not-staged' | 'failed' | 'not-finalized'> = {};
    try {
      for (const attempt of this.passedAttempts) {
        const key = attempt.identity + ':' + attempt.retry;
        if (!finalized) {
          attempts[key] = 'not-finalized';
          continue;
        }

        try {
          const path = await persistRuntimeData(root, attempt, { status: 'passed', expectedStatus: 'passed' });
          attempts[key] = path ? 'persisted' : 'not-staged';
        } catch (error) {
          attempts[key] = 'failed';
          failed = true;
          console.error('Runtime data export failed:', error instanceof Error ? error.message : 'unknown error');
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
    await this.writeDiagnostics(failed ? 'failed' : finalized ? 'completed' : 'not-finalized', attempts);
    if (this.browsers.length && !project.gateStage() && process.env.QA_CORTEX_RUN_ID === runId) {
      const postTestFailure = failed && result.status === 'passed' ? 'runtime-export' : undefined;
      try {
        recordRunOutcome(runId, postTestFailure ? 'failed' : result.status, this.browsers, postTestFailure);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        console.error('Independent outcome save failed (' + (code ?? 'I/O') + '). Check run storage and locks.');
        return { status: 'failed' };
      }
    }
    if (failed) return { status: 'failed' };
  }
}
