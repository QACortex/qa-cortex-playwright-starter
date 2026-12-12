import type {
  PlaywrightTestConfig, PlaywrightTestOptions, PlaywrightWorkerOptions, ScreenshotMode, TraceMode, VideoMode,
} from '@playwright/test';
import type { FrameworkDefaults } from './defaults';

type BrowserName = keyof FrameworkDefaults['browserDevices'];
export type Suite = { browsers: readonly BrowserName[]; workers: number } & (
  { tag: string; matchAll?: never } |
  { matchAll: true; tag?: never } |
  { tag?: never; matchAll?: never } // Earlier schema 1 configurations used implicit selectors.
);

export type EnvironmentTargets = { label?: string; baseURL: string; targets?: Readonly<Record<string, string>> };

export type ProjectConfig = {
  configurationSchemaVersion?: number;
  name: string;
  brand: string;
  brandMark: string;
  titleLines: readonly [string, string];
  description: string;
  homeUrl?: string;
  repository?: string;
  repositoryUrl?: string;
  actionsUrl?: string;
  previewPath: string;
  links?: readonly { label: string; url?: string }[];
  defaultEnvironment: string;
  environments: Readonly<Record<string, EnvironmentTargets>>;
  applications?: Readonly<Record<string, { name: string; testDir: string; target?: string }>>;
  suitePreflight?: string;
  authentication?: { enabled: boolean; reuse: 'shared' | 'worker'; maxAgeMinutes: number };
  reporting?: {
    pdfLabel?: string;
    publicPdfLabel?: string;
    privatePdfName?: RegExp;
    runtimeLabels?: Readonly<Record<string, string>>;
  };
  publication?: { policy: string; repository: string; environment: string };
  execution: Required<Pick<PlaywrightTestConfig, 'fullyParallel'>> & {
    browsers: readonly BrowserName[];
    workers: number;
    suites: Readonly<Record<string, Suite>>;
    defaultSuite?: string;
    timeout: number;
    assertionTimeout: number;
    localRetries: number;
    ciRetries: number;
  };
  browser: Pick<PlaywrightWorkerOptions, 'headless'> &
    Pick<PlaywrightTestOptions, 'actionTimeout' | 'navigationTimeout'> &
    Partial<Pick<PlaywrightTestOptions, 'testIdAttribute'>>;
  evidence: { screenshot: ScreenshotMode; video: VideoMode; trace: TraceMode };
  qualityGates?: { failOnFlaky?: boolean; failOnSkipped?: boolean; skipPolicy?: 'none' | 'unexpected-only' | 'all' } & (
    { gates: Readonly<Record<string, readonly string[]>>; quick?: never; release?: never } |
    { gates?: never; quick: readonly string[]; release: readonly string[] }
  );
};
