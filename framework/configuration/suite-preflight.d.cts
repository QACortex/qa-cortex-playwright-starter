type Suite = keyof import('./project.types').ProjectConfig['execution']['suites'];

export interface SuitePreflight {
  validate(suite: Suite, env: Readonly<NodeJS.ProcessEnv>, application?: string): void;
  unusedCredentialKeys?(suite: Suite, env: Readonly<NodeJS.ProcessEnv>): string[];
}

export function loadSuitePreflight(): {
  validate(suite?: string, env?: NodeJS.ProcessEnv, application?: string): void;
  clearUnusedCredentials(suite: Suite, env: NodeJS.ProcessEnv): void;
} | null;

export function applyCredentialInputs(env: NodeJS.ProcessEnv, inputs: Record<string, string>): void;
