const {defineConfig} = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'e2e',
  timeout: 30000,
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  expect: {timeout: 10000},
  // Visual diffs stay in the CI failure artifact. Baselines are Linux-only.
  outputDir: 'test-results',
  snapshotPathTemplate: '{testDir}/{testFileName}-snapshots/{arg}-linux{ext}',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  reporter: [
    ['list'],
    ['html', {open: 'never'}],
    ['json', {outputFile: 'test-results/results.json'}]
  ]
});
