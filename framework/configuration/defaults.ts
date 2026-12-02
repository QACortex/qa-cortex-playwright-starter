const reports = 'reports';

const defaults = {
  browserDevices: {
    chromium: 'Desktop Chrome',
    firefox: 'Desktop Firefox',
    webkit: 'Desktop Safari',
  },
  reporting: {
    // Paths are relative to artifacts/ and shared with npm and CI.
    paths: {
      reports,
      html: `${reports}/playwright`,
      junit: `${reports}/junit/results.xml`,
      json: `${reports}/json/results.json`,
      runtimeDiagnostics: `${reports}/runtime-diagnostics.json`,
      allureResults: 'allure-results',
      testResults: 'test-results',
      runtimeExports: 'runtime-exports',
    },
    html: { open: 'never' },
    allure: { detail: false, suiteTitle: true },
  },
} as const;

export type FrameworkDefaults = typeof defaults;
module.exports = defaults;
