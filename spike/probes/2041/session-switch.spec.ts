// Issue 2041 probe: where does a session switch's time go?
//
// Issue 1007's capture reported "session switch p50 238 ms, p95 3.2 s, worst
// 103 s" and nothing had ever measured a switch on purpose. This does, on the
// #740 / #1035 harness: the fake `stream` CLI (no real Claude turn), a 4x CPU
// throttle standing in for the laptop, cards filled to the feed cap.
//
// A switch here is what a person does: a real click on a Sessions-list row
// (`button.rail-row-open`), dispatched in-page so a CDP round trip per click
// does not drown the thing being timed. Timed the way the app times it
// (`measureToPaint`: click, then the next frame, then one task), and split:
//
//   script — click to the frame's `requestAnimationFrame`: the click handler,
//            React's commit, dockview attaching the card
//   frame  — rAF to the task after it: that frame's style, layout and paint
//   paint  — click to painted, the app's own `session-switch` number
//   settle — one more frame: work a switch defers to the frame after (scroll
//            restore, observers)
//
// plus, on one batch per launch, a CDP trace of the renderer's main thread,
// ms per switch by event name. Layout and frames lead; long-task totals do
// not (the standing "perf runs must alternate builds" lesson).
//
// A second test (`-g hidden`) checks the instrument itself in a real window:
// does a frame wait while the window is minimised, and does the document say
// "hidden" meanwhile? That decides whether the 103 s is work or time away.
//
// Local-only, not a CI job, like every probe in this family: a measurement
// whose result is a threshold on a shared runner is a flaky test.
//
// Run: copy to e2e/p2041-session-switch.spec.ts, `npm run build`, then
//   npx playwright test e2e/p2041-session-switch.spec.ts --reporter=list --workers=1 -g switch
// Env: P2041_CONFIGS (cards x bulks per card, default "2x5,4x5,8x5,8x0"),
//      P2041_REPS (launches per config, default 2), P2041_SWITCHES (timed
//      switches per launch, default 24), P2041_BUILDS (before/after: a list of
//      label=path-to-a-copied-out-dir, swapped into out/ before EVERY launch;
//      unset = the out/ that is there, labelled "main").
// Findings: spike/findings/2041-session-switch.md
import { test } from '@playwright/test';
import type { CDPSession, Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { launchApp, LaunchedApp, streamPrompter, tempProjectFolder } from './fixtures/app';

const THROTTLE = 4;
const CONFIGS = (process.env.P2041_CONFIGS ?? '2x5,4x5,8x5,8x0').split(',').map((c) => {
  const [n, b] = c.split('x').map(Number);
  return { n: n!, bulks: b! };
});
const REPS = Number(process.env.P2041_REPS ?? 2);
const SWITCHES = Number(process.env.P2041_SWITCHES ?? 24);
const TRACED_SWITCHES = 8;
/** the builds to alternate: `before=C:/tmp/out-a,after=C:/tmp/out-b` */
const BUILDS: { label: string; dir: string | null }[] = process.env.P2041_BUILDS
  ? process.env.P2041_BUILDS.split(',').map((x) => {
      const [label, dir] = x.split('=');
      return { label: label!, dir: dir! };
    })
  : [{ label: 'main', dir: null }];
/** the repo root: `launchApp` starts the app from here, and the app is its `out/` */
const ROOT = path.resolve(__dirname, '..');

/** put a build's `out/` in place before a launch */
function useBuild(b: { dir: string | null }): void {
  if (!b.dir) return;
  const out = path.join(ROOT, 'out');
  fs.rmSync(out, { recursive: true, force: true });
  fs.cpSync(b.dir, out, { recursive: true });
}

interface Switch {
  label: string;
  rep: number;
  n: number;
  bulks: number;
  dispatchMs: number;
  scriptMs: number;
  frameMs: number;
  paintMs: number;
  settleMs: number;
  longTasks: number;
  longTaskMs: number;
  /** blocks in the feed that became visible */
  blocks: number;
}

/** whole-machine CPU busy share over `ms`, read before a measurement — the load record */
async function machineBusy(ms = 2_000): Promise<number> {
  const snap = (): { idle: number; total: number } =>
    os.cpus().reduce(
      (acc, c) => {
        const t = c.times;
        acc.idle += t.idle;
        acc.total += t.user + t.nice + t.sys + t.idle + t.irq;
        return acc;
      },
      { idle: 0, total: 0 }
    );
  const a = snap();
  await new Promise((r) => setTimeout(r, ms));
  const b = snap();
  return Math.round((1 - (b.idle - a.idle) / (b.total - a.total)) * 1000) / 10;
}

/** open one more session, in its own folder (the #1035 helper) */
async function addSession(a: LaunchedApp): Promise<string> {
  const dir = tempProjectFolder();
  await a.app.evaluate(({ dialog }, d) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [d] });
  }, dir);
  await a.window.getByRole('button', { name: '+ session' }).click();
  const name = path.basename(dir);
  await a.window
    .locator('nav .rail-row')
    .filter({ has: a.window.locator('[data-rail-title]', { hasText: name }) })
    .first()
    .waitFor({ timeout: 25_000 });
  return name;
}

/** fill a card while it is the one on screen; five `!bulk 200` = the 1,000-block cap */
async function fill(a: LaunchedApp, title: string, k: number, bulks: number): Promise<void> {
  const prompt = streamPrompter(a);
  for (let i = 0; i < bulks; i += 1) {
    await prompt(title, `!bulk 200 S${k}_${i}_`);
    await a.window.getByText(`S${k}_${i}_200`, { exact: true }).first().waitFor({ timeout: 120_000 });
  }
}

/** `count` switches, cycling through every row, timed in-page */
async function switchRun(
  w: Page,
  count: number
): Promise<Omit<Switch, 'label' | 'rep' | 'n' | 'bulks'>[]> {
  return w.evaluate(async (count) => {
    const ids = [...document.querySelectorAll<HTMLButtonElement>('button.rail-row-open')]
      .map((b) => b.getAttribute('data-rail-open'))
      .filter((x): x is string => !!x);
    const raf = (): Promise<number> => new Promise((r) => requestAnimationFrame(() => r(performance.now())));
    const task = (): Promise<number> => new Promise((r) => setTimeout(() => r(performance.now()), 0));
    const out: {
      dispatchMs: number;
      scriptMs: number;
      frameMs: number;
      paintMs: number;
      settleMs: number;
      longTasks: number;
      longTaskMs: number;
      blocks: number;
    }[] = [];
    const tasks: number[] = [];
    const watcher = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) tasks.push(e.duration);
    });
    try {
      watcher.observe({ type: 'longtask', buffered: false });
    } catch {
      /* no longtask support */
    }
    // quiet start: two frames with nothing asked of them
    await raf();
    await task();
    await raf();
    await task();
    for (let i = 0; i < count; i += 1) {
      const id = ids[(i + 1) % ids.length]!;
      const btn = document.querySelector<HTMLButtonElement>(`button.rail-row-open[data-rail-open="${id}"]`)!;
      tasks.length = 0;
      const t0 = performance.now();
      btn.click();
      const t1 = performance.now();
      const tRaf = await raf();
      const tPaint = await task();
      await raf();
      const tSettle = await task();
      // blocks in the feeds now in the document (attribute reads only). A
      // card dockview has detached is not in the document, so this is the
      // card just switched to (plus any other on screen).
      const roots = [...document.querySelectorAll<HTMLElement>('[data-perf-blocks]')];
      const blocks = roots.reduce((n, r) => n + Number(r.getAttribute('data-perf-blocks') ?? 0), 0);
      out.push({
        dispatchMs: t1 - t0,
        scriptMs: tRaf - t0,
        frameMs: tPaint - tRaf,
        paintMs: tPaint - t0,
        settleMs: tSettle - t0,
        longTasks: tasks.length,
        longTaskMs: Math.round(tasks.reduce((n, d) => n + d, 0)),
        blocks,
      });
      // a quiet frame between switches so one switch's tail is not the next one's head
      await raf();
      await task();
    }
    watcher.disconnect();
    return out;
  }, count);
}

interface TraceEvent {
  ph: string;
  name: string;
  pid: number;
  tid: number;
  ts: number;
  dur?: number;
  args?: { name?: string; beginData?: { totalObjects?: number } };
}

/** ms per switch on the busiest renderer main thread, by event name (the #1035 reader) */
async function traced(
  cdp: CDPSession,
  per: number,
  fn: () => Promise<unknown>
): Promise<{ perSwitch: Record<string, number>; layoutObjects: number } | null> {
  const events: TraceEvent[] = [];
  const onData = (p: { value: unknown[] }): void => {
    events.push(...(p.value as TraceEvent[]));
  };
  try {
    cdp.on('Tracing.dataCollected', onData);
    await cdp.send('Tracing.start', {
      categories: 'devtools.timeline,disabled-by-default-devtools.timeline,blink',
      transferMode: 'ReportEvents',
    });
  } catch {
    cdp.off('Tracing.dataCollected', onData);
    await fn();
    return null;
  }
  await fn();
  const done = new Promise<void>((r) => cdp.once('Tracing.tracingComplete', () => r()));
  await cdp.send('Tracing.end');
  await done;
  cdp.off('Tracing.dataCollected', onData);

  const mains = new Set(
    events
      .filter((e) => e.ph === 'M' && e.name === 'thread_name' && e.args?.name === 'CrRendererMain')
      .map((e) => `${e.pid}:${e.tid}`)
  );
  const byThread = new Map<string, TraceEvent[]>();
  for (const e of events) {
    const k = `${e.pid}:${e.tid}`;
    if (!mains.has(k)) continue;
    let l = byThread.get(k);
    if (!l) byThread.set(k, (l = []));
    l.push(e);
  }
  const main = [...byThread.values()].sort((x, y) => y.length - x.length)[0] ?? [];
  const totals = new Map<string, number>();
  const objects: number[] = [];
  const add = (name: string, us: number): void => {
    totals.set(name, (totals.get(name) ?? 0) + us);
  };
  const open = new Map<string, TraceEvent[]>();
  for (const e of [...main].sort((x, y) => x.ts - y.ts)) {
    if (e.ph === 'X') {
      add(e.name, e.dur ?? 0);
      if (e.name === 'Layout' && e.args?.beginData?.totalObjects !== undefined) objects.push(e.args.beginData.totalObjects);
    } else if (e.ph === 'B') {
      let s = open.get(e.name);
      if (!s) open.set(e.name, (s = []));
      s.push(e);
      if (e.name === 'Layout' && e.args?.beginData?.totalObjects !== undefined) objects.push(e.args.beginData.totalObjects);
    } else if (e.ph === 'E') {
      const b = open.get(e.name)?.pop();
      if (b) add(e.name, e.ts - b.ts);
    }
  }
  const perSwitch: Record<string, number> = {};
  const top = [...totals.entries()].sort((x, y) => y[1] - x[1]).slice(0, 18);
  const wanted = [...totals.keys()].filter((k) =>
    /ResizeObserver|IntersectionObserver|^Layout$|^UpdateLayoutTree$|^Paint$|^PrePaint$|^Layerize$|^FunctionCall$|^EventDispatch$/.test(k)
  );
  for (const [k] of [...top, ...wanted.map((k) => [k, 0] as const)]) {
    perSwitch[k] = Math.round(((totals.get(k) ?? 0) / 1000 / per) * 100) / 100;
  }
  objects.sort((x, y) => x - y);
  return { perSwitch, layoutObjects: objects.length ? objects[objects.length - 1]! : -1 };
}

interface ProfileNode {
  id: number;
  parent?: number;
  children?: number[];
  callFrame: { functionName: string; url: string; lineNumber: number };
}

/**
 * ms per switch by function under a CDP sampling profile: inclusive (the
 * function and everything it called, each function counted once per stack)
 * and self. The renderer bundle is not minified, so the names are ours.
 */
async function profiled(
  cdp: CDPSession,
  per: number,
  fn: () => Promise<unknown>
): Promise<{ inclusive: [string, number][]; self: [string, number][] }> {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Profiler.start');
  await fn();
  const { profile } = (await cdp.send('Profiler.stop')) as unknown as {
    profile: { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] };
  };
  await cdp.send('Profiler.disable');
  const byId = new Map<number, ProfileNode>();
  for (const n of profile.nodes) byId.set(n.id, n);
  for (const n of profile.nodes) for (const c of n.children ?? []) byId.get(c)!.parent = n.id;
  const key = (n: ProfileNode): string => {
    const file = n.callFrame.url.split('/').pop() ?? '';
    return `${n.callFrame.functionName || '(anon)'} ${file}:${n.callFrame.lineNumber + 1}`;
  };
  const inc = new Map<string, number>();
  const self = new Map<string, number>();
  profile.samples.forEach((id, i) => {
    const dt = (profile.timeDeltas[i + 1] ?? 0) / 1000;
    let n = byId.get(id);
    if (!n) return;
    const k0 = key(n);
    self.set(k0, (self.get(k0) ?? 0) + dt);
    const seen = new Set<string>();
    while (n) {
      const k = key(n);
      if (!seen.has(k)) {
        seen.add(k);
        inc.set(k, (inc.get(k) ?? 0) + dt);
      }
      n = n.parent !== undefined ? byId.get(n.parent) : undefined;
    }
  });
  const top = (m: Map<string, number>, k: number): [string, number][] =>
    [...m.entries()]
      .filter(([name]) => !/^\((root|program|idle|garbage collector)\)/.test(name))
      .sort((x, y) => y[1] - x[1])
      .slice(0, k)
      .map(([name, ms]) => [name, Math.round((ms / per) * 100) / 100]);
  return { inclusive: top(inc, 60), self: top(self, 30) };
}

test('2041 — session switch with N cards', async () => {
  test.setTimeout(6 * 60 * 60_000);
  const rows: Switch[] = [];
  const traces: { label: string; rep: number; n: number; bulks: number; perSwitch: Record<string, number>; layoutObjects: number }[] = [];
  const loads: { label: string; rep: number; n: number; bulks: number; busyPct: number }[] = [];

  const oneLaunch = async (label: string, rep: number, n: number, bulks: number): Promise<void> => {
    const folder = tempProjectFolder();
    const a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
    try {
      const w = a.window;
      const first = path.basename(folder);
      await w.getByText(first).first().waitFor({ timeout: 25_000 });
      await w.locator('.composer-box').first().waitFor({ timeout: 25_000 });
      await fill(a, first, 0, bulks);
      for (let k = 1; k < n; k += 1) await fill(a, await addSession(a), k, bulks);
      await w.waitForTimeout(2_000);
      loads.push({ label, rep, n, bulks, busyPct: await machineBusy() });
      const cdp = await w.context().newCDPSession(w);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
      await switchRun(w, n); // warm-up: every card attached once
      for (const s of await switchRun(w, SWITCHES)) rows.push({ ...s, label, rep, n, bulks });
      const t = await traced(cdp, TRACED_SWITCHES, () => switchRun(w, TRACED_SWITCHES));
      if (t) traces.push({ ...t, label, rep, n, bulks });
      if (process.env.P2041_PROFILE) {
        const p = await profiled(cdp, TRACED_SWITCHES, () => switchRun(w, TRACED_SWITCHES));
        // eslint-disable-next-line no-console -- a probe's output
        console.log(`P2041PROFILE ${JSON.stringify({ label, rep, n, bulks, ...p })}`);
      }
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    } finally {
      await a.app.close();
    }
  };

  for (let rep = 0; rep < REPS; rep += 1) {
    // rotate the order each rep so no config always runs first, or last
    const order = CONFIGS.map((_, i) => CONFIGS[(i + rep) % CONFIGS.length]!);
    for (const c of order) {
      // ...and swap the build per LAUNCH, alternating which goes first: a
      // background build on this desktop can slow a whole batch, and a batched
      // before/after reports that as the change's effect
      const builds = rep % 2 === 0 ? BUILDS : [...BUILDS].reverse();
      for (const b of builds) {
        useBuild(b);
        await oneLaunch(b.label, rep, c.n, c.bulks);
        // eslint-disable-next-line no-console -- progress
        console.log(`[2041] ${b.label} rep ${rep} N=${c.n} bulks=${c.bulks} done`);
      }
    }
  }

  /* eslint-disable no-console -- a probe's entire output */
  const q = (xs: number[], p: number): number => {
    const v = [...xs].sort((x, y) => x - y);
    return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * p))]! : NaN;
  };
  console.log(`\n#2041 — ${THROTTLE}x CPU throttle, ${SWITCHES} switches per launch, ${REPS} launches per config per build\n`);
  for (const r of rows) console.log(`P2041ROW ${JSON.stringify(r)}`);
  for (const t of traces) console.log(`P2041TRACE ${JSON.stringify(t)}`);
  for (const l of loads) console.log(`P2041LOAD ${JSON.stringify(l)}`);
  console.log('');
  console.log(
    'build'.padEnd(10) +
      'cfg'.padStart(6) +
      'blocks'.padStart(8) +
      'frame p50'.padStart(11) +
      'frame p90'.padStart(11) +
      'script p50'.padStart(12) +
      'paint p50'.padStart(11) +
      'paint p90'.padStart(11) +
      'paint max'.padStart(11) +
      'settle p50'.padStart(12) +
      'longTk'.padStart(8) +
      'traceLayout'.padStart(13) +
      'traceStyle'.padStart(12) +
      'traceFn'.padStart(9)
  );
  for (const c of CONFIGS) {
    for (const b of BUILDS) {
      const rs = rows.filter((r) => r.label === b.label && r.n === c.n && r.bulks === c.bulks);
      if (!rs.length) continue;
      const ts = traces.filter((t) => t.label === b.label && t.n === c.n && t.bulks === c.bulks);
      const tm = (k: string): string => q(ts.map((t) => t.perSwitch[k] ?? 0), 0.5).toFixed(1);
      const f = (k: keyof Switch, p: number): string => q(rs.map((r) => r[k] as number), p).toFixed(1);
      console.log(
        b.label.padEnd(10) +
          `${c.n}x${c.bulks}`.padStart(6) +
          String(q(rs.map((r) => r.blocks), 0.5)).padStart(8) +
          f('frameMs', 0.5).padStart(11) +
          f('frameMs', 0.9).padStart(11) +
          f('scriptMs', 0.5).padStart(12) +
          f('paintMs', 0.5).padStart(11) +
          f('paintMs', 0.9).padStart(11) +
          f('paintMs', 1).padStart(11) +
          f('settleMs', 0.5).padStart(12) +
          String(rs.reduce((s, r) => s + r.longTasks, 0)).padStart(8) +
          tm('Layout').padStart(13) +
          tm('UpdateLayoutTree').padStart(12) +
          tm('FunctionCall').padStart(9)
      );
    }
  }
  console.log('');
  /* eslint-enable no-console */
});

test('2041 — hidden: does a frame wait for a minimised window, and does the page know?', async () => {
  test.setTimeout(120_000);
  const folder = tempProjectFolder();
  const a = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
  try {
    const w = a.window;
    await w.getByText(path.basename(folder)).first().waitFor({ timeout: 25_000 });
    // Listen first, then minimise, THEN arm the app's measuring pattern: a
    // frame armed while the window is still up resolves at once and says
    // nothing (the first draft of this test did exactly that).
    await w.evaluate(() => {
      const g = window as unknown as { __p2041: Record<string, unknown> };
      g.__p2041 = { states: [] as string[] };
      document.addEventListener('visibilitychange', () =>
        (g.__p2041.states as string[]).push(document.visibilityState)
      );
    });
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.minimize());
    await new Promise((r) => setTimeout(r, 1_000));
    await w.evaluate(() => {
      const g = window as unknown as { __p2041: Record<string, unknown> };
      g.__p2041.atArm = document.visibilityState;
      const t0 = performance.now();
      requestAnimationFrame(() =>
        setTimeout(() => {
          g.__p2041.ms = performance.now() - t0;
          g.__p2041.atResolve = document.visibilityState;
        }, 0)
      );
    });
    await new Promise((r) => setTimeout(r, 5_000));
    // what the launch looked like: Playwright's own switches can switch the
    // backgrounding off, which would make this test say nothing about the app
    const env = await a.app.evaluate(({ app, BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      return {
        minimized: win.isMinimized(),
        visible: win.isVisible(),
        throttling: win.webContents.getBackgroundThrottling(),
        switches: ['disable-renderer-backgrounding', 'disable-background-timer-throttling', 'disable-backgrounding-occluded-windows'].filter(
          (s) => app.commandLine.hasSwitch(s)
        ),
      };
    });
    const during = await w.evaluate(() => (window as unknown as { __p2041: unknown }).__p2041);
    // eslint-disable-next-line no-console -- a probe's output
    console.log(`P2041HIDDENENV ${JSON.stringify(env)} during=${JSON.stringify(during)}`);
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.restore());
    await new Promise((r) => setTimeout(r, 1_500));
    const got = await w.evaluate(() => (window as unknown as { __p2041: unknown }).__p2041);
    // eslint-disable-next-line no-console -- a probe's output
    console.log(`P2041HIDDEN ${JSON.stringify(got)}`);
  } finally {
    await a.app.close();
  }
});
