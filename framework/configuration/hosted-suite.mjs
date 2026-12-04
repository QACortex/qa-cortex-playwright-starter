import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import project from './project.cjs';
import preflight from './suite-preflight.cjs';
import runSelection from './run-selection.cjs';
import { demoCredentialsApproved, preparePublicSuiteInputs } from '../security/public-reports.mjs';

const suite = process.env.SELECTED_SUITE;
if (!project.resolveSuite(suite)) throw new Error('Choose a configured suite in the workflow inputs.');
project.resolveEnvironment();
const application = project.resolveApplication(process.env.SELECTED_APPLICATION);
const env = { ...process.env };
runSelection.hostedIdentity(env);
try {
  await preparePublicSuiteInputs(suite, env);
  preflight.loadSuitePreflight()?.validate(suite, env, application?.id);
  const approved = project.isHostedPublication(env) && env.PRIVATE_DIAGNOSTICS !== 'true' && demoCredentialsApproved(env);
  env.QA_CORTEX_HOSTED_SUITE = '1';
  env.QA_CORTEX_HOSTED_DEMO_APPROVED = String(approved);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `demo_report_approved=${approved}\n`);
} catch {
  console.error(`Credential validation or approval failed for ${suite}.`);
  process.exitCode = 1;
}

if (!process.exitCode) {
  const launcher = fileURLToPath(new URL('./test-suite.cjs', import.meta.url));
  const privateDiagnostics = env.PRIVATE_DIAGNOSTICS === 'true';
  const child = spawn(process.execPath, [launcher, suite, ...(application ? [`--app=${application.id}`] : [])], {
    cwd: project.root, env, stdio: privateDiagnostics ? 'inherit' : 'ignore',
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
  child.once('error', () => {
    console.error('Could not start Playwright execution.');
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    if (code !== 0 && !privateDiagnostics) {
      console.error('::error::Playwright execution failed. See the run summary for allowlisted diagnostics.');
    }
    process.exitCode = code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1);
  });
}
