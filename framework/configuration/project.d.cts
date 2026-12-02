import type { FrameworkDefaults } from './defaults';
import type { EnvironmentTargets, ProjectConfig } from './project.types';

export const settings: ProjectConfig;
export const defaults: FrameworkDefaults;
export const root: string;
export function artifactPath(...parts: string[]): string;
export function assertArtifactPath(path: string): void;
export function resolveEnvironment(env?: { ENV?: string }): EnvironmentTargets & { name: string };
