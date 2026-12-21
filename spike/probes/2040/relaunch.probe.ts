// Issue 2040: what a relaunch of many visible sessions costs, before and after
// restored sessions start a few at a time.
//
// One run = one relaunch of a tiled workspace of PROBE_CARDS session cards,
// every one on screen, against the fake CLI (direct transport, no real turns).
// The build under test is whatever is in `out/`; `run.sh` swaps it per run so
// before and after interleave (a sequential before-batch then after-batch lies
// on this desktop: background load drifts between the two).
//
// Env:
//   PROBE_LABEL     before | after — written into the result line
//   PROBE_TEMPLATE  a home made by the first run and copied for every run
//   PROBE_RESULTS   a JSON-lines file the result is appended to
//   PROBE_CARDS     how many tiled cards (default 12)
//
// Measured, all in the renderer's clock (ms since its document began loading)
// unless named otherwise:
//   focusedLiveMs   the focused card (first group) shows its prompt box: the
//                   first USABLE frame — the session you are looking at is up
//   allLiveMs       every card shows its prompt box
//   frames          rAF gaps from the moment the probe got in until allLive + 3s:
//                   max gap, and how many gaps were over 50 / 200 ms
//   longTasks       every long task since the document began (buffered):
//                   count, total ms, the longest
//   mainLag         main's event-loop drift on a 50 ms tick, same window:
//                   max and p95 — the app heartbeat's lag gauge, finer grained
import { test, expect } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, persistedLayout, expectSaved } from '../../../e2e/fixtures/app';
import { tileWorkspace } from '../../../e2e/fixtures/tile-workspace';

const DIRECT = { SWITCHBOARD_FAKE_PROVIDER: 'stream' };
const CARDS = Number(process.env.PROBE_CARDS ?? 12);
const LABEL = process.env.PROBE_LABEL ?? 'unlabelled';
const TEMPLATE = process.env.PROBE_TEMPLATE ?? path.join(os.tmpdir(), 'sb-2040-template');
const RESULTS = process.env.PROBE_RESULTS ?? path.join(os.tmpdir(), 'sb-2040-results.jsonl');
const COMPOSER = 'textarea[placeholder^="Message "]';

function copyDir(from: string, to: string): void {
  fs.cpSync(from, to, { recursive: true });
}

/** the first run makes the template: one real card, booted, quit, then tiled */
async function ensureTemplate(): Promise<void> {
  if (fs.existsSync(path.join(TEMPLATE, 'done'))) return;
  fs.rmSync(TEMPLATE, { recursive: true, force: true });
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2040-project-'));
  fs.writeFileSync(path.join(project, 'README.md'), '# probe\n');
  const first = await launchApp({ seedFolder: project, env: DIRECT });
  await expect(first.window.locator(COMPOSER)).toBeVisible({ timeout: 30_000 });
  await expectSaved(
    first.home,
    (ws) => Object.keys(persistedLayout(ws).panels ?? {}).some((k) => k.startsWith('session-')),
    'the card in the layout'
  );
  await first.close();
  tileWorkspace(first.home, CARDS);
  copyDir(first.home, TEMPLATE);
  fs.writeFileSync(path.join(TEMPLATE, 'done'), project);
}

test('relaunch a tiled workspace and measure it', async () => {
  await ensureTemplate();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2040-run-'));
  copyDir(TEMPLATE, home);
  fs.rmSync(path.join(home, 'done'), { force: true });

  const a = await launchApp({ home, env: DIRECT });
  try {
    // main's event-loop drift, from as early as the probe can reach it
    await a.app.evaluate(() => {
      const g = globalThis as unknown as { __probeLag?: number[] };
      const lag: number[] = [];
      g.__probeLag = lag;
      let expected = Date.now() + 50;
      const timer = setInterval(() => {
        const now = Date.now();
        lag.push(Math.max(0, now - expected));
        expected = now + 50;
      }, 50);
      setTimeout(() => clearInterval(timer), 120_000);
    });

    const result = await a.window.evaluate(
      async ({ cards, composer }) => {
        const injectedAt = performance.now();
        const longTasks: Array<{ at: number; ms: number }> = [];
        const ob = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) longTasks.push({ at: e.startTime, ms: e.duration });
        });
        try {
          ob.observe({ type: 'longtask', buffered: true });
        } catch {
          /* unsupported: reported as empty */
        }
        const focusedLive = (): boolean =>
          !!document.querySelector('.dv-groupview')?.querySelector(composer);
        const liveCount = (): number => document.querySelectorAll(composer).length;
        let focusedLiveMs: number | null = focusedLive() ? injectedAt : null;
        const focusedAlready = focusedLiveMs !== null;
        let allLiveMs: number | null = liveCount() >= cards ? injectedAt : null;
        const gaps: number[] = [];
        let last = performance.now();
        await new Promise<void>((resolve) => {
          const deadline = injectedAt + 90_000;
          const frame = (): void => {
            const now = performance.now();
            gaps.push(now - last);
            last = now;
            if (focusedLiveMs === null && focusedLive()) focusedLiveMs = now;
            if (allLiveMs === null && liveCount() >= cards) allLiveMs = now;
            if ((allLiveMs !== null && now > allLiveMs + 3_000) || now > deadline) return resolve();
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        });
        ob.disconnect();
        const sorted = [...gaps].sort((x, y) => x - y);
        return {
          injectedAt: Math.round(injectedAt),
          focusedLiveMs: focusedLiveMs === null ? null : Math.round(focusedLiveMs),
          focusedAlready,
          allLiveMs: allLiveMs === null ? null : Math.round(allLiveMs),
          live: liveCount(),
          frames: {
            count: gaps.length,
            maxGapMs: Math.round(sorted[sorted.length - 1] ?? 0),
            p95GapMs: Math.round(sorted[Math.floor(sorted.length * 0.95)] ?? 0),
            over50: gaps.filter((g) => g > 50).length,
            over200: gaps.filter((g) => g > 200).length,
          },
          longTasks: {
            count: longTasks.length,
            totalMs: Math.round(longTasks.reduce((n, t) => n + t.ms, 0)),
            maxMs: Math.round(longTasks.reduce((n, t) => Math.max(n, t.ms), 0)),
          },
        };
      },
      { cards: CARDS, composer: COMPOSER }
    );

    const lag = await a.app.evaluate(() => {
      const l = [...((globalThis as unknown as { __probeLag?: number[] }).__probeLag ?? [])];
      l.sort((x, y) => x - y);
      return {
        samples: l.length,
        maxMs: Math.round(l[l.length - 1] ?? 0),
        p95Ms: Math.round(l[Math.floor(l.length * 0.95)] ?? 0),
        over100: l.filter((x) => x > 100).length,
      };
    });

    const line = { label: LABEL, cards: CARDS, at: new Date().toISOString(), ...result, mainLag: lag };
    fs.appendFileSync(RESULTS, JSON.stringify(line) + '\n');
    console.log(JSON.stringify(line));
    expect(result.live, 'every card started').toBe(CARDS);
  } finally {
    await a.cleanup();
  }
});
