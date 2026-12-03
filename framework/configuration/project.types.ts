import type {
  PlaywrightTestConfig, PlaywrightTestOptions, PlaywrightWorkerOptions, ScreenshotMode, TraceMode, VideoMode,
} from '@playwright/test';
import type { FrameworkDefaults } from './defaults';

type BrowserName = keyof FrameworkDefaults['browserDevices'];
type SuiteName = 'smoke' | 'sanity' | 'regression' | 'all';
type Suite = { browsers: readonly BrowserName[]; workers: number };

export type EnvironmentTargets = { baseURL: string; targets?: Readonly<Record<string, string>> };

export type ProjectConfig = {
  configurationSchemaVersion?: number;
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
    suites: Record<SuiteName, Suite>;
    timeout: number;
    assertionTimeout: number;
    localRetries: number;
    ciRetries: number;
  };
  browser: Pick<PlaywrightWorkerOptions, 'headless'> &
    Pick<PlaywrightTestOptions, 'testIdAttribute' | 'actionTimeout' | 'navigationTimeout'>;
  evidence: { screenshot: ScreenshotMode; video: VideoMode; trace: TraceMode };
  qualityGates: { quick: readonly SuiteName[]; release: readonly SuiteName[]; failOnFlaky: boolean; failOnSkipped: boolean };
};
