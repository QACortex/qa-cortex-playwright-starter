import type { FrameworkDefaults } from './defaults';
import type { EnvironmentTargets, ProjectConfig } from './project.types';

export const settings: ProjectConfig;
export const frameworkVersion: { name: string; version: string; configurationSchemaVersion: number; repository: string };
export const configurationSchemaVersion: number;
export const defaults: FrameworkDefaults;
export const root: string;
export function artifactPath(...parts: string[]): string;
export function assertArtifactPath(path: string): void;
export function executionArtifactPath(...parts: string[]): string;
export function gateStage(): { run: string; stage: string; path: string } | null;
export function loadLocalEnvironment(): void;
export function resolveEnvironment(env?: { ENV?: string }): EnvironmentTargets & { name: string };
export function resolveApplication(id?: string): { id: string; name: string; testDir: string; target?: string } | undefined;
export function applicationBaseURL(id: string, env?: { ENV?: string }): string;
