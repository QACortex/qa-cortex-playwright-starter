import type { FrameworkDefaults } from './defaults';

type BrowserName = keyof FrameworkDefaults['browserDevices'];
type SuiteName = 'smoke' | 'sanity' | 'regression' | 'all';
type Suite = { browsers: readonly BrowserName[]; workers: number };

export type EnvironmentTargets = { baseURL: string; labBaseURL: string };

export type ProjectConfig = {
  name: string;
  brand: string;
  brandMark: string;
  titleLines: readonly [string, string];
  description: string;
  homeUrl: string;
  repository: string;
  previewPath: string;
  links: readonly { label: string; url: string }[];
  defaultEnvironment: string;
  environments: Readonly<Record<string, EnvironmentTargets>>;
  publication?: { policy: string; repository: string; environment: string };
  execution: {
    browsers: readonly BrowserName[];
    workers: number;
    suites: Record<SuiteName, Suite>;
    timeout: number;
    assertionTimeout: number;
    ciRetries: number;
  };
};
