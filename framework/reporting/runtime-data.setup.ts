import { resolve } from 'node:path';
import { createRuntimeRunId } from '../utilities/data-export.mjs';

export default function setupRuntimeData(): void {
  delete process.env.QA_CORTEX_RUNTIME_REPORTER_RUN_ID;
  process.env.QA_CORTEX_RUNTIME_ROOT = resolve(__dirname, '../..', 'artifacts/runtime-exports');
  process.env.QA_CORTEX_RUNTIME_RUN_ID = createRuntimeRunId();
}
