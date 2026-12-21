// Issue 2040's measurement probe. Run through `run.sh` beside this file, which
// swaps the before/after builds into `out/` between runs.
//
// NO `globalSetup`: the e2e suite's stale-bundle guard (#329) would refuse the
// "before" build, which is deliberately not the source tree's.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'relaunch.probe.ts',
  timeout: 180_000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
});
