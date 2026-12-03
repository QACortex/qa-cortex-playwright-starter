import project from '../configuration/project.cjs';
import { createRuntimeRunId } from '../utilities/data-export.mjs';

export default function setupRuntimeData(): void {
  delete process.env.QA_CORTEX_RUNTIME_REPORTER_RUN_ID;
  process.env.QA_CORTEX_RUNTIME_ROOT = project.executionArtifactPath(project.defaults.reporting.paths.runtimeExports);
  process.env.QA_CORTEX_RUNTIME_RUN_ID = (!project.gateStage() && process.env.QA_CORTEX_RUN_ID) || createRuntimeRunId();
}
