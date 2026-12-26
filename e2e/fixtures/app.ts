// Launch the built Electron app under Playwright, fully isolated: a temp HOME
// so it never touches the real ~/.claude.json or workspace, the fake provider
// (shell-in-a-PTY, no claude login), and the S-01 env landmines scrubbed.
import {
  _electron as electron,
  ElectronApplication,
  expect,
  Locator,
  Page,
  test,
} from '@playwright/test';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFileSync, spawn } from 'child_process';
import {
  E2E_MONITOR_ENV,
  E2E_NO_ACTIVATE_ENV,
  E2E_SETTINGS_FILE,
  noActivateOn,
  pickTestDisplay,
  translateToDisplay,
  readSettingsKey,
  type Box,
  type Point,
} from '../../src/shared/test-display';

/**
 * Kill an entire process tree.
 *
 * A popped-out Electron window is a child process and node-pty spawns its own
 * children; `app.process().kill()` only reaps the main pid, leaving
 * grandchildren that keep the Playwright worker alive (the "Worker teardown
 * timeout" seen on CI). Take out the whole tree — on BOTH platforms, which
 * until #235 this said but only Windows did:
 *
 * - **win32:** `taskkill /T` walks the child table. A real tree kill, unchanged.
 * - **POSIX:** a NEGATIVE pid signals the whole process GROUP, where plain
 *   `kill -9 <pid>` reached only the leader and left every child behind.
 *
 * The group kill works because the pid we hold is a group LEADER, and that is
 * not our doing: `_electron.launch()` exposes no spawn options at all (no
 * `detached`, no `stdio` — see its `LaunchOptions`), so we could not ask for one
 * even if we wanted to. Playwright asks for us. Its `launchProcess()` spawns
 * with `detached: process.platform !== 'win32'`, commented in its own source as
 * "makes child process a leader of a new process group, making it possible to
 * kill child process tree with `.kill(-pid)`", and reaps with exactly
 * `process.kill(-pid, 'SIGKILL')` / `taskkill /pid X /T /F` — i.e. this function
 * is now the same two calls Playwright itself would make on the handle it gave
 * us. (playwright-core 1.61.1, `lib/coreBundle.js`; verified in the installed
 * copy, not from memory.)
 *
 * `process.kill` rather than spawning `/bin/kill`: no subprocess per teardown
 * (~160 specs' worth), no dependency on a binary being on PATH, and no shell
 * quoting to get the leading `-` past.
 *
 * The bare-pid FALLBACK catches ESRCH from the group kill, and note which case
 * that mostly is: `close()` calls this AFTER `gracefulClose()`, so the usual
 * teardown has already reaped the tree and "no such group" and "already dead"
 * are the same errno to us. The fallback costs one no-op syscall there. What it
 * BUYS is the other reading: if Playwright ever drops `detached`, `-pid` would
 * name nothing and a single-call version would silently reap NOTHING — strictly
 * worse than the bug this replaces. The fallback makes the old behaviour the
 * floor. It is errno-blind on purpose (EPERM lands there too); fail-open test
 * infra should not be parsing errnos to decide whether to try harder.
 *
 * Never throws: by the time teardown runs the tree is usually already gone, and
 * a throw here would fail a test that has already passed.
 *
 * Exported for `app.test.ts`, which asserts BOTH branches on EVERY CI leg —
 * hence `platform` as an argument, the `launchSpec()` shape and #127's lesson:
 * read the ambient platform inside and the win32 case passes vacuously on the
 * ubuntu runner, and the POSIX case on the Windows one, which is precisely how
 * this function's POSIX half stayed wrong from the day it was written.
 */
export function killTree(
  pid: number | undefined,
  platform: NodeJS.Platform = process.platform
): void {
  if (!pid) return;
  if (platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

/**
 * `app.close()` bounded by a timeout, never throwing. `killTree` is the backstop
 * for whatever it did not manage, so every failure here is survivable.
 *
 * Two callers, two budgets: 12s for a healthy teardown (it closes in well under
 * a second; the headroom is for a slow popout child) and much less for a launch
 * that has already failed.
 *
 * The timer is CLEARED on the winning path — a dangling 12s handle keeps Node's
 * event loop alive that long after the race is decided, which on the last test
 * of a worker is 12s of nothing.
 *
 * Not to be confused with `quit-confirm.spec.ts`'s own `closeWithin`, which
 * reports whether a modal blocked the close and never kills anything.
 */
async function gracefulClose(app: ElectronApplication, budgetMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      app.close(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('close timeout')), budgetMs);
      }),
    ]);
  } catch {
    /* fall through to the tree kill */
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

// electron's main export is the path to its binary when require()d in Node.
// LAZY: `app.test.ts` imports this module under vitest, where the binary is
// neither needed nor necessarily downloaded — at module scope this throws
// "Electron failed to install correctly" and takes the unit suite with it.
function electronPath(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('electron') as string;
}

const ROOT = path.resolve(__dirname, '..', '..');

/* ---- temp directories ------------------------------------------------------
 *
 * Every folder this fixture makes — the isolated homes and the project folders
 * `tempProjectFolder()` hands out — is registered here and deleted by
 * `cleanup()`. Until #213 NEITHER was reliably removed: `tempProjectFolder()`
 * had no teardown at all across its ~127 call sites (20,593 orphaned
 * `sb-e2e-proj-*` directories counted in one developer's %TEMP%, still growing
 * ~190 per full run), and the home's `rmSync` swallowed every failure without
 * ever retrying (2,062 orphaned `sb-e2e-*` homes — Electron userData trees, so
 * they dominate the disk cost).
 *
 * Register-what-you-make, rather than an rm at the end of a test, because the
 * end of a test is exactly what a failing assertion skips.
 */

/** Made and not yet deleted. Per Playwright WORKER — module state, one process. */
const pendingDirs = new Set<string>();

/**
 * Apps launched and not yet closed.
 *
 * The sweep waits for this to reach zero, and that guard is the reason it is
 * safe to delete folders this app did not itself create: a live app has a
 * session whose cwd IS one of these folders, and on Linux (no mandatory
 * locking) an rm would quietly succeed and pull the ground out from under a
 * running test. No spec in the suite currently holds two apps at once, so in
 * practice this never defers anything — it is here so that the first one that
 * does is not broken by this file.
 */
let liveApps = 0;

/** Track a directory the caller made, so `cleanup()` will remove it. */
export function registerTempDir(dir: string): string {
  pendingDirs.add(dir);
  return dir;
}

/**
 * Delete every registered directory. Never throws; requeues what would not go.
 *
 * The requeue is the part that matters on Windows, and it is worth writing down
 * because the obvious alternative does not work (measured for #180, PR #212):
 * `maxRetries` does NOT cover a lock on the directory itself. Node's recursive
 * rm only enters its retry loop after the not-empty recursion, so an `EBUSY`
 * off the very first `rmdir` — precisely what a process still holding the
 * folder as its cwd produces — is rethrown untouched. A folder that will not go
 * therefore stays pending and is retried by the next `cleanup()`, by which time
 * the process that held it is long gone. `maxRetries` still earns its place: it
 * covers the ENOTEMPTY/EPERM path a scanner holding one file inside the tree
 * produces.
 *
 * Async `fs.promises.rm`, not `rmSync`: that retry ladder sleeps ~5s, and a
 * synchronous one would spend it blocking the worker inside Playwright's hook
 * budget.
 *
 * And it never throws — a throw here would fail a test that has already passed.
 * Fail-open applies to test infrastructure too: a directory that will not go is
 * a housekeeping problem, not a broken run.
 */
export async function sweepTempDirs(): Promise<void> {
  if (liveApps > 0) {
    // Say so. A handle that is launched and never closed wedges this counter
    // above zero for the rest of the worker, and every later sweep silently
    // becomes a no-op — the whole run reverts to leaking with nothing in the
    // log to say it did, which is precisely the invisible failure #213 exists
    // to remove. One line beats a silent return.
    if (pendingDirs.size > 0) {
      console.warn(`[fixture] temp-dir sweep skipped: ${liveApps} app(s) still open`);
    }
    return;
  }
  for (const dir of [...pendingDirs]) {
    try {
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      pendingDirs.delete(dir);
    } catch {
      /* stays pending — the next cleanup() tries again */
    }
  }
}

// The last net, for everything no `cleanup()` got to: a folder requeued by the
// FINAL cleanup of the run, anything registered while an app was still open,
// and the whole pending set when Playwright discards a worker after a failure.
// One listener per worker process — this module is loaded once. Synchronous by
// necessity (nothing async runs during 'exit') and best-effort by design: at
// this point every app in this worker is gone, so a folder that still will not
// go is a leak nobody can do anything about.
process.on('exit', () => {
  for (const dir of pendingDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
    } catch {
      /* best-effort */
    }
  }
});

export interface LaunchedApp {
  app: ElectronApplication;
  window: Page;
  home: string;
  /**
   * How far this app's windows were shifted off the primary display (#479).
   * `{ x: 0, y: 0 }` unless `SWITCHBOARD_E2E_MONITOR` moved them — see
   * `onTestDisplay`, which is how a spec writes an absolute screen box.
   */
  displayOffset: Point;
  /** close the app but KEEP the home (for relaunch/persistence tests) */
  close: () => Promise<void>;
  /** close the app AND delete the home */
  cleanup: () => Promise<void>;
}

export interface LaunchOptions {
  /** auto-create one fake session in this folder at boot */
  seedFolder?: string;
  /**
   * Open one §5.30 document viewer on this path at boot (P2-E16-02).
   *
   * The seam grants NOTHING: the path still has to be inside the read scope,
   * so a spec pairs it with `seedFolder` and puts the file in that folder.
   */
  seedDocument?: string;
  /** reuse an existing home dir (to relaunch and test persistence) */
  home?: string;
  /** extra env for the main process */
  env?: Record<string, string>;
  /**
   * Run the REAL claude CLI instead of the fake provider: copies the
   * machine's claude credentials (~/.claude.json + ~/.claude/.credentials.json)
   * into the isolated home. Local-only — CI has no login; gate specs with
   * SWITCHBOARD_REAL_E2E=1.
   */
  realClaude?: boolean;
}

/* ---- which monitor the suite runs on (#479) --------------------------------
 *
 * Local e2e runs pop ~160 app windows onto whatever screen the developer is
 * working on. Electron has no headless mode, and a minimized or occluded window
 * throttles rAF — which would break the specs anchored on paint and focus — so
 * the answer is a DIFFERENT screen, not a hidden one: the window stays visible,
 * painting and focusable, just not in the way.
 *
 * `SWITCHBOARD_E2E_MONITOR=<n>` turns it on. **Monitor 1 is always the PRIMARY
 * display**, and 2..N are the rest in the order Electron reports them, so `=2`
 * is guaranteed to be a screen that is not the primary one — `getAllDisplays()`
 * has no documented order, and an index straight into it could land back on the
 * working screen, which is the one outcome that makes the switch pointless.
 * An index past the end (`=2` on a single-display machine, i.e. CI) moves
 * nothing, and unset does not even ask the app a question.
 *
 * `=left` / `=right` / `=above` / `=below` name the screen by WHERE IT SITS
 * relative to the primary (the nearest one in that direction), which survives
 * a monitor detaching: with three screens, `=3` quietly names a different
 * screen the day the second one powers down, while `=left` still means the
 * left one — and falls back to the primary only when there IS no left one.
 *
 * `=id:<n>` names it by Electron's `display.id` (kept across reboots on Windows while the
 * screen stays on the same connector), which is
 * what Settings → Advanced → Testing writes when no direction word is
 * unambiguous (#1331). An id that is not attached moves nothing, like the rest.
 *
 * THE PER-MACHINE FILE (2026-10-17). An env var has to be exported by every
 * shell that runs the suite, and the shells this suite is mostly run from —
 * agent workers in sibling worktrees — do not inherit the developer's. So when
 * the var is ABSENT, the fixture reads the same key from `~/.switchboard-e2e.env`
 * (one `KEY=VALUE` per line, `#` comments). Set once, every checkout on the
 * machine honours it. The env var, when present, always wins — including when
 * it is present and EMPTY, which is how a shell (or a unit test) says "off,
 * whatever the file says". CI has no such file and is byte-identical.
 * Settings → Advanced → Testing writes this file (#1331): it lists the attached
 * screens and saves the one picked, keeping every other line as it was.
 *
 * A quiet SCREEN is half of it. The other half is the keyboard: activating a
 * window steals the foreground globally on Windows however far away the screen
 * is — see `SWITCHBOARD_E2E_NO_ACTIVATE` below (#1332), which is the fix.
 */

// The resolver itself — the value forms, the per-machine file's parser, and
// which screen a value means — lives in `src/shared/test-display.ts` since
// #1331, because Settings → Advanced → Testing has to agree with it to the
// screen. Re-exported from here so specs and `app.test.ts` keep one import.
export {
  E2E_MONITOR_ENV,
  E2E_NO_ACTIVATE_ENV,
  E2E_SETTINGS_FILE,
  pickTestDisplay,
  readSettingsKey,
  type Box,
  type DisplayInfo,
  type Point,
} from '../../src/shared/test-display';

/* ---- launch without taking the foreground (#1332) ---------------------------
 *
 * `SWITCHBOARD_E2E_NO_ACTIVATE=1` (env var, else the same per-machine file as
 * the monitor key) launches every app QUIET: the main process shows its windows
 * with `showInactive()` and turns every raise it issues on its own initiative
 * into a show-without-activating (`src/main/window-activation.ts`; non-packaged
 * builds only). So a developer typing in an editor keeps the keyboard while the
 * suite's ~160 windows come and go.
 *
 * WHY THE SUITE DOES NOT CARE, mostly: keyboard and mouse go to the page over
 * CDP, not through the OS, and Playwright's focus emulation pins
 * `document.hasFocus()` true whatever the desktop is doing (measured —
 * `tabFromFeedToComposer`'s header). What DOES change is the OS's own answer,
 * `BrowserWindow.isFocused()`: false from launch to close. The app reads the
 * OS's own answer for "is the user looking at us" (`visibilityAcross`, the
 * WHEN_AWAY rules — via `src/main/foreground.ts` since #1468, because
 * `isFocused()` lies after a refused raise), and the app is NEVER told
 * otherwise — a spec that needs the user to be present says so in its header:
 * `pretendForeground(a)` for the rules' "focused" (#1468), `bringToFront(a)`
 * where the precondition is an activated OS window. The measured list is in
 * those helpers' comments.
 *
 * Accepted values: `1` / `true` / `on` / `yes` (any case). Anything else, empty,
 * or absent is off — and off is the CI path: the child's environment never
 * carries the variable at all, so the main process takes exactly the code path
 * it took before this existed.
 *
 * The constant and the parse (`noActivateOn`) live in `src/shared/test-display.ts`
 * since #1335, because Settings → Advanced → Testing ticks a checkbox from the
 * same line and must read it the way this does.
 */

// Frozen: one object is handed to every switch-off launch as its
// `displayOffset`, and a shared mutable default is a question nobody should
// have to ask.
const NO_OFFSET: Point = Object.freeze({ x: 0, y: 0 });

/**
 * One per-machine e2e setting as the developer meant it: the env var if PRESENT
 * (empty included — that is the explicit "off"), else the per-machine file,
 * else nothing. Fail-open on the file: unreadable is the same as absent.
 *
 * Every key in `~/.switchboard-e2e.env` is read through here; a new one is a
 * constant and a one-line accessor.
 */
export function e2eSetting(key: string): string | undefined {
  const fromEnv = process.env[key];
  if (fromEnv !== undefined) return fromEnv;
  try {
    const file = path.join(os.homedir(), E2E_SETTINGS_FILE);
    if (!fs.existsSync(file)) return undefined;
    return readSettingsKey(fs.readFileSync(file, 'utf8'), key);
  } catch {
    return undefined;
  }
}

/** `SWITCHBOARD_E2E_MONITOR`, env var first, then the file (#479). */
export function monitorSetting(): string | undefined {
  return e2eSetting(E2E_MONITOR_ENV);
}

/** Whether to launch quiet — `SWITCHBOARD_E2E_NO_ACTIVATE` (#1332). */
export function noActivateSetting(): boolean {
  return noActivateOn(e2eSetting(E2E_NO_ACTIVATE_ENV));
}

/**
 * Normalise the quiet-launch variable in a child's environment: exactly `'1'`
 * when on, ABSENT when off. Absent rather than `''` so the CI path's
 * environment is the one it always was. Runs BEFORE `opts.env`, so a spec can
 * still turn it off for itself by passing `[E2E_NO_ACTIVATE_ENV]: ''`.
 */
function applyActivationMode(env: Record<string, string>): void {
  if (noActivateSetting()) env[E2E_NO_ACTIVATE_ENV] = '1';
  else delete env[E2E_NO_ACTIVATE_ENV];
}

/**
 * Hand the test-screen setting to the app (#1353), so main creates its first
 * window ALREADY on that screen and it never shows on the developer's working
 * one, not even for a frame. The app cannot read `~/.switchboard-e2e.env`
 * itself: its HOME is the isolated profile. Absent when off, so the CI path's
 * environment is the one it always was. The fixture's own move still runs
 * after launch, and finds nothing to do.
 */
function applyMonitorSetting(env: Record<string, string>): void {
  const monitor = monitorSetting()?.trim();
  if (monitor) env[E2E_MONITOR_ENV] = monitor;
  else delete env[E2E_MONITOR_ENV];
}

// `translateToDisplay` lives in `src/shared/test-display.ts` since #1353: main
// places the first window with it too. Re-exported for the specs that use it.
export { translateToDisplay };

/**
 * Run an IDEMPOTENT main-process call, re-issuing it if Playwright loses the
 * reply (#1332).
 *
 * MEASURED, on this machine, in BOTH launch modes: an `app.evaluate` issued
 * within about a second of the main window's geometry changing — the fixture's
 * own cross-screen move, or a spec's `setBounds` — sometimes comes back as
 * `Runtime.callFunctionOn` → `{"error":{"message":"Promise was collected"}}`.
 * Playwright rewrites every protocol error from that channel into "Execution
 * context was destroyed, most likely because of a navigation", which the main
 * process cannot have: it never navigates. A probe of 4 x 3 launches saw it in
 * every variant (quiet or not, window active or not); the quiet launch makes
 * the FIRST resize after launch hit it more often, which turned `files-tab`
 * from a rare flake into a 5-of-5 failure. The next call a moment later works.
 *
 * Only for calls that are safe to run twice — a read, a `setBounds` — because
 * a lost reply does not mean the function did not run. Anything else is
 * rethrown untouched, and so is the last lost reply.
 *
 * #1343 found the cause, and it is not the geometry change: it is garbage
 * collection. See `keepRepliesAlive` below, which every launch now goes
 * through.
 *
 * FIXTURE-INTERNAL since #1355. A spec never needs it: every `a.app.evaluate`
 * already recovers a lost reply through `keepRepliesAlive`, and the spec-level
 * wrappers were removed. It has exactly two jobs left, both here: the display
 * move's two calls, which run BEFORE `keepRepliesAlive` is installed, and the
 * idempotent `FETCH_ANSWER` read inside it. Exported only for its unit tests.
 */
export async function retryLostReply<T>(call: () => Promise<T>, attempts = 8): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await call();
    } catch (err) {
      if (i >= attempts || !/Execution context was destroyed/.test(String(err))) throw err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

/* ---- a main-process reply that cannot be collected (#1343) ------------------
 *
 * THE SYMPTOM. `electronApplication.evaluate: Execution context was destroyed,
 * most likely because of a navigation`, on a spec's first main-process call
 * after `launchApp`. The main process never navigates. The real reply, in the
 * protocol log (`DEBUG=pw:protocol`), is `Runtime.callFunctionOn` →
 * `{"error":{"message":"Promise was collected"}}`, and Playwright rewrites
 * every protocol error from that channel into the navigation message
 * (`rewriteError` in playwright-core's `crExecutionContext`).
 *
 * THE CAUSE, MEASURED (#1343, this desktop, 2026-10-18):
 *   • Playwright always asks for `awaitPromise: true`, and "Promise was
 *     collected" is V8's inspector saying that the promise it was waiting on
 *     for that reply was garbage-collected first. THE FUNCTION ALREADY RAN;
 *     only its answer was lost. (Which promise, exactly, was not pinned down:
 *     keeping the function's own answer in a global did not prevent it.)
 *   • The main process runs a burst of minor GCs at about 500–590 ms of its
 *     life, which is exactly when `launchApp` returns. A `perf_hooks` GC
 *     observer put every lost call inside that burst. A dense probe (a call
 *     every ~5 ms for 1.5 s, at least 94 calls per launch, 10 launches in
 *     each of the four combinations of quiet launch on/off and monitor move
 *     on/off) lost at most ONE reply per launch, always within 66 ms of
 *     `launchApp` returning, and none after that.
 *   • That dense probe lost replies in all four combinations. What the quiet
 *     launch plus the cross-screen move (#1332, #479) does is line a spec's
 *     FIRST call up with the burst: 6 of 20 first calls were lost, in each of
 *     two runs, against 0 of 20 in each of the other three combinations.
 *   • Answering with a PROMISE narrows the gap but does not close it. In one
 *     dense run, plain `() => 1` lost a reply in 6 of 12 launches and
 *     `() => Promise.resolve(1)` in 0 of 12. But with every spec call wrapped
 *     to answer with a promise, the first-call repro still lost 2 of 20 in one
 *     run (0 of 20 in the next). So a reply can still be lost, and the fix has
 *     to RECOVER from that, not only make it rarer.
 *
 * WHY NOT A RETRY. A retry would run the function TWICE. A spec's main-process
 * call is often not safe to repeat: it stubs a dialog, or fires a menu item.
 *
 * THE FIX: every `app.evaluate` on a launched app runs EXACTLY ONCE.
 * `RUN_ONCE` runs the spec's function in the main process and keeps its answer
 * there, under a call id, for a short while. When the reply is lost, the
 * fixture asks for that stored answer by id (`FETCH_ANSWER`). That is a read,
 * so it is safe to repeat under `retryLostReply`. The function still runs once,
 * in the same global scope Playwright would have used, with the same argument,
 * and its result or its error comes back as before.
 *
 * AND IN A TURN OF ITS OWN (#2302). An evaluate is a debugger call, and Node runs
 * one as soon as it can, also IN THE MIDDLE of main's code. Main changes a
 * session's record by reading it and writing it back in one go, which nothing in
 * the app can get in between of. A test could: `makePm` set its mark there, and
 * the write that was half way put back the record without it. So `RUN_ONCE` runs
 * the function in `setImmediate`, after whatever main was doing.
 */

/**
 * The text Playwright would send for `fn`, as an expression that can be
 * `eval`ed. This mirrors `normalizeEvaluationExpression` in playwright-core
 * 1.61.1, so a method-shorthand function such as `foo() {}` is turned into an
 * expression the same way here as it is there.
 */
export function functionExpression(src: string): string {
  const parses = (s: string): boolean => {
    try {
      // a parse check only, the one Playwright makes: the result is never called
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      new Function(`(${s})`);
      return true;
    } catch {
      return false;
    }
  };
  let s = src.trim();
  if (!parses(s)) {
    s = s.startsWith('async ') ? `async function ${s.slice('async '.length)}` : `function ${s}`;
    if (!parses(s)) throw new Error('Passed function is not well-serializable!');
  }
  return `(${s})`;
}

/** One spec call, as `RUN_ONCE` receives it. */
interface OnceCall {
  id: string;
  src: string;
  arg: unknown;
}

/**
 * Runs IN THE MAIN PROCESS: `eval` the spec's function, call it ONCE, and keep
 * the answer (a promise, settled or not) under `call.id` for 30 s, which is
 * far longer than any recovery takes. Holding it does NOT stop the reply from
 * being lost: the protocol log showed lost replies from this very function.
 * The stored answer is there to be read back.
 *
 * It must stay self-contained, because Playwright sends this function's source
 * text, not a closure. The `eval` is indirect, so it runs in the global scope,
 * where Playwright's own `global.eval` would have run it.
 */
const RUN_ONCE = async (electron: unknown, call: OnceCall): Promise<unknown> => {
  const g = globalThis as unknown as { __sbE2eAnswers?: Map<string, Promise<unknown>> };
  const answers = (g.__sbE2eAnswers ??= new Map<string, Promise<unknown>>());
  const fn = (0, eval)(call.src) as (electronModule: unknown, arg: unknown) => unknown;
  // Never here, in the debugger call itself: see "a turn of its own" above. A
  // throw becomes a rejection, and the answer is stored before the function runs.
  const answer = new Promise<unknown>((resolve, reject) => {
    setImmediate(() => {
      try {
        resolve(fn(electron, call.arg));
      } catch (err) {
        reject(err);
      }
    });
  });
  answers.set(call.id, answer);
  const forget = (): void => {
    setTimeout(() => answers.delete(call.id), 30_000).unref();
  };
  answer.then(forget, forget);
  return await answer;
};

/**
 * Runs IN THE MAIN PROCESS: the stored answer of an earlier `RUN_ONCE`, or
 * `found: false` if there is none. It never runs the spec's function. A
 * rejected answer rejects here too, so the spec sees the same error.
 */
const FETCH_ANSWER = (_electron: unknown, id: string): Promise<{ found: boolean; value?: unknown }> => {
  const g = globalThis as unknown as { __sbE2eAnswers?: Map<string, Promise<unknown>> };
  const answer = g.__sbE2eAnswers?.get(id);
  return answer
    ? answer.then((value) => ({ found: true, value }))
    : Promise.resolve({ found: false });
};

/** Ids only have to be unique within one main process. */
let onceSeq = 0;

/**
 * The start of the error a refused main-process call throws (#1355). Says what
 * to do instead, because the reader is a spec author who just hit it.
 */
export const UNCOVERED_CALL =
  'e2e fixture: only a FUNCTION passed to app.evaluate is protected against a lost main-process ' +
  'reply (keepRepliesAlive, #1343), so string expressions and app.evaluateHandle are refused (#1355). ' +
  'Pass a function that returns a serializable answer instead.';

/**
 * Route this app's `evaluate` through `RUN_ONCE` (#1343).
 *
 * Installed on the instance, so it covers every caller of `a.app.evaluate`,
 * including the fixture's own helpers (`bringToFront`, `blurApp`, ...), without
 * one edit to the ~170 spec call sites.
 *
 * WHAT IT CANNOT COVER, IT REFUSES (#1355). A string expression and
 * `app.evaluateHandle` would both be open to the same lost reply, and neither
 * can be recovered the way a function can: a string's value is not a call (and
 * Playwright's rules for a string that evaluates to a function would have to be
 * copied exactly), and a handle is a live main-process object, not an answer
 * that can be stored and read back. No spec or helper uses either, so both
 * throw `UNCOVERED_CALL` at once rather than being exposed in silence. Refused
 * here, on the instance, rather than by a scan of `e2e/`, because this catches
 * every route to them, an aliased `const app = a.app` or a variable holding the
 * expression included, which a text scan cannot. `Page.evaluateHandle` (the
 * renderer, used by the drag specs) is a different object and is not touched.
 *
 * The real method is called through a property named `evaluate` on purpose.
 * Playwright names a failing call after the frame it was entered from. Called
 * through a variable, an error read `electronApplication.original: ...`.
 */
export function keepRepliesAlive(app: ElectronApplication): void {
  const real = { evaluate: app.evaluate.bind(app) as (fn: unknown, arg?: unknown) => Promise<unknown> };
  const wrapped = async (fn: unknown, arg?: unknown): Promise<unknown> => {
    if (typeof fn !== 'function') throw new Error(`${UNCOVERED_CALL} app.evaluate was passed a ${typeof fn}.`);
    const call: OnceCall = { id: String(++onceSeq), src: functionExpression(String(fn)), arg };
    try {
      return await real.evaluate(RUN_ONCE, call);
    } catch (err) {
      if (!/Execution context was destroyed/.test(String(err))) throw err;
      // The function RAN, and only its answer was lost. Ask for the answer.
      const stored = (await retryLostReply(() => real.evaluate(FETCH_ANSWER, call.id))) as
        | { found: boolean; value?: unknown }
        | undefined;
      // `?.`: an answer Playwright cannot serialize comes back as `undefined`,
      // wrapper and all, where plain Playwright would have returned `undefined`
      if (stored?.found) return stored.value;
      // Nothing was stored, so this is not the lost reply this recovers from.
      throw err;
    }
  };
  app.evaluate = wrapped as ElectronApplication['evaluate'];
  app.evaluateHandle = (() =>
    Promise.reject(new Error(`${UNCOVERED_CALL} app.evaluateHandle was called.`))) as ElectronApplication['evaluateHandle'];
}

/** Say which display we landed on ONCE per worker, not once per launch. */
let announcedDisplay = false;

/**
 * Move a freshly launched app's window onto the requested display.
 *
 * Returns the DISPLAY's offset from the primary — which is deliberately NOT
 * "how far this window moved". A relaunch finds the window already over there
 * and moves it nowhere, and `onTestDisplay` still has to answer the same both
 * times or a spec's absolute box would land somewhere different on the second
 * launch. `{0,0}` means "there is no other display in play", nothing else.
 *
 * FAIL-OPEN, like everything else in this fixture: a display query that throws
 * warns and leaves the window where it was. A developer-comfort switch must
 * never be the reason a suite goes red.
 *
 * Popouts need no handling of their own — dockview opens one at
 * `opener.screenX + position.left` (`renderer/src/lib/dock-slot.ts`), so a
 * popout spawned from a moved main window is already on the same screen. What
 * does need handling is a spec that sets an ABSOLUTE box; `onTestDisplay` is
 * for those. `launchSecondInstance` opens no window at all, so it is not in
 * scope here.
 *
 * NO SPEC IS EXEMPT, and that was measured rather than assumed: the audit's one
 * real candidate was `reconnect.spec.ts`, whose margin turns out to be five
 * figures on every monitor of this machine because Windows clamps a refused
 * window position to a fixed ceiling and not to the desktop's edge (the numbers
 * are in that file's header). An opt-out option existed here until that run;
 * nothing needed it, so it is not here. Re-adding one is five lines.
 */
async function moveToTestDisplay(app: ElectronApplication): Promise<Point> {
  const monitor = monitorSetting();
  // The default and the CI path: not one question asked of the app.
  if (!monitor?.trim()) return NO_OFFSET;
  try {
    // Both calls are idempotent and both have been seen to lose their reply
    // (`retryLostReply`) — the second one, mid-move, most of all. They run
    // BEFORE `keepRepliesAlive` is installed, so `retryLostReply` is what
    // recovers them, which is safe only because both are idempotent. Both also
    // answer with a promise, which makes a lost reply rarer (#1343).
    const info = await retryLostReply(() => app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const bounds = win?.getBounds() ?? null;
      return Promise.resolve({
        displays: screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea })),
        primaryId: screen.getPrimaryDisplay().id,
        // the only window in existence this early, but identify it by id rather
        // than by index so the second evaluate cannot address a different one
        winId: win?.id ?? null,
        bounds,
        // WHERE IT ALREADY IS — see the idempotence note below
        onId: bounds ? screen.getDisplayMatching(bounds).id : null,
      });
    }));
    const picked = pickTestDisplay(info.displays, info.primaryId, monitor);
    if (!picked) {
      if (!announcedDisplay) {
        announcedDisplay = true;
        console.warn(
          `[fixture] ${E2E_MONITOR_ENV}=${monitor} matched no secondary display ` +
            `(${info.displays.length} display(s); monitor 1 is the primary) — not moving anything`
        );
      }
      return NO_OFFSET;
    }
    const offset = {
      x: picked.target.workArea.x - picked.primary.workArea.x,
      y: picked.target.workArea.y - picked.primary.workArea.y,
    };
    // No window, or no bounds to reason from: nothing moved, so the offset must
    // be zero and not the display's. Reporting the real offset here would be
    // fail-CLOSED in a helper that promises the opposite — `onTestDisplay`
    // would shift every spec box a screen sideways while the window it belongs
    // to sat on the primary, and popout-geometry would fail by a display width
    // instead of degrading to today's behaviour.
    if (info.winId === null || !info.bounds) return NO_OFFSET;
    // IDEMPOTENCE, and it is load-bearing (caught by session.spec's E8-02 case
    // during this item's own gate run). The app PERSISTS window geometry, so
    // the second launch of a relaunch spec restores a window that is already on
    // the target display — translating that from the PRIMARY again shifted it
    // another screen to the right, where the clamp pulled it back to the edge
    // and left it 640px from where launch 1 had it. The popout it then restores
    // is positioned opener-relative, so it inherited the whole error and the
    // spec failed by exactly that 640. Translating from the display the window
    // is ON makes a second application a no-op, whatever the window did in
    // between.
    const from = info.displays.find((d) => d.id === info.onId)?.workArea;
    if (!from) return NO_OFFSET; // same reasoning as the branch above
    if (info.onId !== picked.target.id) {
      // Since #1353 main creates the window ON the test screen, so reaching
      // here means it did not: said on EVERY launch, not once per worker, so
      // "it showed on my main screen again" is one grep of the run's output.
      console.warn(
        `[fixture] ${E2E_MONITOR_ENV}=${monitor}: the window was born on display ${String(info.onId)}, ` +
          `not the test screen ${picked.target.id}; moving it now`
      );
      const box = translateToDisplay(info.bounds, from, picked.target.workArea);
      await retryLostReply(() =>
        app.evaluate(
          ({ BrowserWindow }, arg) => Promise.resolve(BrowserWindow.fromId(arg.id)?.setBounds(arg.box)),
          { id: info.winId, box }
        )
      );
    }
    if (!announcedDisplay) {
      announcedDisplay = true;
      console.log(
        `[fixture] ${E2E_MONITOR_ENV}=${monitor}: running on the display at ` +
          `${picked.target.workArea.x},${picked.target.workArea.y}`
      );
    }
    return offset;
  } catch (err) {
    console.warn(`[fixture] ${E2E_MONITOR_ENV}: could not move the window — ${String(err)}`);
    return NO_OFFSET;
  }
}

/**
 * An absolute screen box, written for the primary display, moved onto the one
 * this app is actually running on (#479).
 *
 * A spec that parks a window at `{ x: 160, y: 240 }` means "somewhere on the
 * screen this app lives on", not "160px from the primary monitor's corner" —
 * and left untranslated, the box drags the window back onto the developer's
 * working screen, which is the whole thing this switch exists to stop.
 *
 * Deliberately NOT clamped (`translateToDisplay` is): a spec's box is the
 * spec's business, and reconnect.spec's deliberately-off-desktop coordinates
 * must stay deliberately off the desktop.
 *
 * With the switch off — every CI run — the offset is `{0,0}` and this returns
 * its argument's own numbers, so the specs below are byte-identical there.
 */
export function onTestDisplay<T extends Box>(a: LaunchedApp, box: T): T {
  return { ...box, x: box.x + a.displayOffset.x, y: box.y + a.displayOffset.y };
}

/**
 * Point every path the app derives from the profile at `home`, creating the
 * two Windows profile directories the app expects to already exist.
 *
 * Extracted from `launchApp` so a SECOND process can be aimed at the same
 * userData (`launchSecondInstance`) — the single-instance lock is scoped to
 * that directory, so a spec about the lock is only testing anything if both
 * processes resolve it identically. One definition, no drift.
 */
export function applyIsolatedPaths(env: Record<string, string>, home: string): void {
  env.HOME = home;
  env.USERPROFILE = home;
  env.APPDATA = path.join(home, 'AppData', 'Roaming');
  env.LOCALAPPDATA = path.join(home, 'AppData', 'Local');
  fs.mkdirSync(env.APPDATA, { recursive: true });
  fs.mkdirSync(env.LOCALAPPDATA, { recursive: true });
  // Linux: Electron resolves userData via XDG, NOT $HOME — without these the
  // whole CI worker shares one real profile and state leaks across tests
  // (caught by E12's fresh-profile assertions)
  env.XDG_CONFIG_HOME = path.join(home, '.config');
  env.XDG_CACHE_HOME = path.join(home, '.cache');
  env.XDG_DATA_HOME = path.join(home, '.local', 'share');
}

export interface SecondInstanceResult {
  /** exit code, or null if it had to be killed */
  code: number | null;
  /** how long it took to exit, ms */
  ms: number;
  /** true if it outlived the budget and was killed */
  timedOut: boolean;
  stderr: string;
}

/**
 * Launch a SECOND app process on an existing home and wait for it to exit
 * (#289). What a user does when they double-click the icon again.
 *
 * NOT `launchApp`: Playwright's `_electron.launch()` attaches a debugging
 * connection and then waits for a window, so a process that correctly refuses
 * to open one looks to it like a failed launch — a 30s timeout and an exception
 * instead of the exit code this needs to assert.
 *
 * The env is built the same way `launchApp` builds it (same isolation, same
 * landmine scrub) so both processes resolve the SAME userData. If that ever
 * drifts, the second process takes its own lock, becomes a primary, and never
 * exits — the spec fails on the budget rather than passing vacuously.
 *
 * Deliberately NOT counted in `liveApps`: this resolves only once the process
 * is gone (killed, at the latest), so it cannot be alive while a temp-dir sweep
 * runs — every caller has awaited it by then.
 */
export async function launchSecondInstance(
  home: string,
  budgetMs = 20_000
): Promise<SecondInstanceResult> {
  const env = { ...process.env } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE; // would run the main script as plain node — no lock, no app
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  delete env.NoDefaultCurrentDirectoryInExePath;
  delete env.SWITCHBOARD_AUTOCLOSE;
  delete env.SWITCHBOARD_TRANSPORT; // the same scrub `launchApp` does (#381)
  env.SWITCHBOARD_NO_QUIT_CONFIRM = '1';
  env.SWITCHBOARD_NO_NAME_PROMPT = '1'; // the same as `launchApp` (#1282)
  env.SWITCHBOARD_NO_AUTO_REMOTE_CONTROL = '1'; // the same as `launchApp` (issue 1847)
  env.SWITCHBOARD_MUTE_AUDIO = '1'; // the same scrub `launchApp` does (P2-E14-05a)
  env.SWITCHBOARD_MUTE_TOASTS = '1'; // the same as `launchApp` (#1338)
  env.SWITCHBOARD_FAKE_POWER = 'ac'; // the same as `launchApp` (issue 1935)
  env.SWITCHBOARD_FAKE_PROVIDER = '1';
  applyActivationMode(env); // the same as `launchApp`, so the env matches (#1332)
  applyMonitorSetting(env); // and the same screen (#1353)
  applyIsolatedPaths(env, home);

  // `--no-sandbox` on Linux, because that is what every OTHER app in this suite
  // is launched with and this one has to match: Playwright unshifts the flag
  // itself for Electron on linux unless `chromiumSandbox` was asked for
  // (playwright-core 1.61.1 `lib/coreBundle.js`, in `launch()` — read in the
  // installed copy). Without it, CI's Electron aborts before it runs a line of
  // our JS: "The SUID sandbox helper binary was found, but is not configured
  // correctly", because nothing in the workflow chowns `chrome-sandbox` to
  // root. That abort is not this app refusing to start twice, but it looks
  // exactly like one from the exit code.
  const args = process.platform === 'linux' ? ['--no-sandbox', ROOT] : [ROOT];
  const started = Date.now();
  const child = spawn(electronPath(), args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr?.on('data', (b: Buffer) => {
    stderr += b.toString();
  });
  child.stdout?.resume(); // drain: a full pipe would block the child

  return await new Promise<SecondInstanceResult>((resolve) => {
    const done = (code: number | null, timedOut: boolean): void => {
      clearTimeout(timer);
      resolve({ code, ms: Date.now() - started, timedOut, stderr });
    };
    const timer = setTimeout(() => {
      // it did not leave on its own — reap the tree so the temp home can still
      // be deleted, and let the caller assert on `timedOut`
      killTree(child.pid);
      done(null, true);
    }, budgetMs);
    child.on('exit', (code) => done(code, false));
    child.on('error', () => done(null, false)); // spawn failed; `code: null` fails the spec
  });
}

/**
 * Launch the app on an isolated home, with the PTY-only fake CLI.
 *
 * THE `[pty]` TAG (P2-E18-18, #404; the rule sharpened by #639) — the one place
 * it is defined.
 *
 * WHAT IT MEANS, in one sentence: **a `[pty]` test's green says nothing about
 * the transport a real user is on.** Direct has been the shipped default since
 * #381, so a test that could only ever have run on a terminal is not evidence
 * about the default — and because the tag is what a reader (and `--grep`) sees
 * before anything else, the title is where that has to be said.
 *
 * Unless `env.SWITCHBOARD_FAKE_PROVIDER` says otherwise, this sets it to `'1'`:
 * the terminal-only fake. Since #381 the host ASKS every session for `stream`
 * (Direct is the default transport), and that fake answers with a PTY recipe —
 * an adapter that cannot speak stream-json is honoured, so `session-manager.ts`
 * falls back. **Every session launched through here therefore runs on the PTY,
 * which is no longer the configuration most users are in.** The refusal itself
 * is pinned by `stream-transport.spec.ts` → "[pty] a PTY session still gets a
 * real terminal" and by `providers/fake.test.ts`, so it cannot change meaning
 * silently.
 *
 * Most specs do not care: a rail reorder or a palette row behaves the same on
 * either transport, and running them on the PTY is an implementation detail.
 * Some specs DO care — they assert a live `.xterm`, or they drive a subsystem
 * the stream path switches off (the hook-hold permission path,
 * `hooks/hook-listener.ts`; the transcript-derive feed, `deriveFeed:
 * record.transport !== 'stream'` in `sessions/ipc.ts`). Those cannot pass as
 * written on the app's default transport, so their green must not be read as
 * default-mode coverage.
 *
 * **Those carry a literal `[pty]` prefix in their `describe`/`test` title**, and
 * their file header carries a `TRANSPORT SCOPE` note saying what is
 * PTY-by-construction and where the Direct counterpart lives — the
 * `stream*.spec.ts` family: `stream.spec.ts` (the turn loop),
 * `stream-transport.spec.ts`, `stream-resume.spec.ts`,
 * `stream-permissions.spec.ts`, `stream-trust.spec.ts`,
 * `stream-approval.spec.ts`, `stream-attention.spec.ts`, `stream-feed.spec.ts`.
 * Two files hold BOTH halves themselves, one `describe` each, and their headers
 * say so: `ask-user-question.spec.ts` and `real-claude.spec.ts`.
 *
 * ⛳ THE `[pty]` TAGGING CONVENTION IS RETIRED (#952). There is one transport, so
 * no test can be "PTY-by-construction" and the tag names nothing. Every tagged
 * block was either RETAGGED — it ran on Direct and always could, which is the
 * "#418 assertion back" clause of E18-16's done-when — or deleted with the
 * behaviour it was about. Its history is worth three lines, because two of them
 * are about test design rather than about transports:
 *
 *   • #639 found FOUR titles wrong because the question "is this test really
 *     about the terminal?" had never been written down. Tagging by what a test
 *     REACHES is not the same as tagging by what it ASSERTS, and the four had
 *     confused the two. A test that starts somewhere in order to assert
 *     something else is not "about" where it started.
 *   • #873 then took the tag's own evidence away: the witnesses were a live
 *     `.xterm` and the Terminal tab's notice, so after it a test could still
 *     SELECT the terminal but could not read its answer off the screen. Several
 *     tags stayed green for a year on a claim nothing could check.
 *
 * Both are the same lesson: **a label on a test is a claim, and a claim nothing
 * verifies rots silently.** If a future adapter brings a second transport back,
 * tag by the ASSERTION and give the tag a witness.
 */
export async function launchApp(opts: LaunchOptions = {}): Promise<LaunchedApp> {
  const home = opts.home ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-'));
  const env: Record<string, string> = { ...process.env } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  delete env.NoDefaultCurrentDirectoryInExePath;
  // A timed self-quit inherited from the shell would kill the app mid-test for
  // reasons no failure message would ever mention. Same family as the landmines
  // above: scrub it, and let a spec that wants it pass it in `opts.env`.
  delete env.SWITCHBOARD_AUTOCLOSE;
  // `SWITCHBOARD_TRANSPORT` is scrubbed even though #952 deleted the variable.
  //
  // Not superstition: a developer with it exported from muscle memory now sets an
  // env var the app ignores, and an ignored var in a launch environment is the
  // kind of thing someone later "fixes" by wiring it back up. Removing it here
  // keeps the launch environment a statement of what the app actually reads.
  delete env.SWITCHBOARD_TRANSPORT;
  // Teardown must never meet a modal (#185). Quitting with a session in
  // `working` / `needs-input` / `needs-permission` raises the busy-sessions
  // confirmation — a main-process `showMessageBoxSync`, which blocks the close
  // path with no page for Playwright to click. Nothing reached a busy status
  // before, so nothing hit it; the first spec that quits mid-work would have
  // hung the whole suite. Set on every launch, deliberately BEFORE `opts.env`
  // so the one spec that exercises the dialog can turn it back off by passing
  // `SWITCHBOARD_NO_QUIT_CONFIRM: ''` (see quit-confirm.spec.ts).
  env.SWITCHBOARD_NO_QUIT_CONFIRM = '1';
  // No naming dialog in front of every new session (#1282). Dozens of specs
  // start sessions through `+ session` and the folder drop, and each would
  // otherwise have to answer a dialog that has nothing to do with what it
  // tests. Same shape as the quit confirm above: set BEFORE `opts.env`, so
  // `session-name.spec.ts` turns it back off with `SWITCHBOARD_NO_NAME_PROMPT: ''`.
  env.SWITCHBOARD_NO_NAME_PROMPT = '1';
  // No Remote Control switched on by the setting (issue 1847). It is on by
  // default in the app, which would put a phone badge and two extra frames on
  // every stream session of every spec. Same shape as the two above: set
  // BEFORE `opts.env`, so `remote-control.spec.ts` turns the setting's effect
  // back on with `SWITCHBOARD_NO_AUTO_REMOTE_CONTROL: ''`.
  env.SWITCHBOARD_NO_AUTO_REMOTE_CONTROL = '1';
  // No spec may make a NOISE (P2-E14-05a). Per-session cues and spoken
  // announcements reach a real speaker through the renderer, and this suite
  // runs on the machine its owner is working at — a run that chimed eight
  // times and read four sentences out loud is a run nobody starts twice.
  // Muted, the sink still LOGS, so `sounds.spec.ts` proves the whole chain
  // (right rule, right card, right cue) and only the last inch is silent. Set
  // on every launch and BEFORE `opts.env`, like the two above, so a spec that
  // genuinely wants audio can still ask for it.
  env.SWITCHBOARD_MUTE_AUDIO = '1';
  // No spec may put a TOAST on the desktop either (#1338) — the audio mute's
  // twin. A quiet launch (`SWITCHBOARD_E2E_NO_ACTIVATE`, #1332) leaves the app
  // genuinely "away", so the WHEN_AWAY toast rules fire for real, and a full
  // run used to stack silent Windows notifications in the corner of the
  // owner's screen. Muted, main still builds, tracks and LOGS every toast
  // (`events/os-toast.ts`), so the toast specs prove the whole chain and only
  // `Notification.show()` is skipped. BEFORE `opts.env`, so a spec that needs a
  // real toast passes `SWITCHBOARD_MUTE_TOASTS: ''` — `permission-toast.spec.ts`
  // does, on CI only, to keep proving Windows accepts the actionable one.
  env.SWITCHBOARD_MUTE_TOASTS = '1';
  // No test may talk to the real release feed (P2-E19-03). `off` disables the
  // update check entirely, so nothing in the suite makes a live call to
  // github.com or reaches for this machine's real `gh` credentials — and no
  // spec grows a surprise dialog the day a release exists. `update.spec.ts`
  // overrides this with its own local stub feed; set BEFORE `opts.env`, like
  // the quit-confirm line above, so it can.
  env.SWITCHBOARD_UPDATE_FEED = 'off';
  // Same rule for the provider status page (P2-E14-07): `off` means the poller
  // never runs, so no spec in this suite reaches status.anthropic.com and no
  // window grows a dot whose colour depends on somebody else's afternoon.
  // `service-health.spec.ts` points it at its own local stub; set BEFORE
  // `opts.env` so it can.
  env.SWITCHBOARD_STATUS_FEED = 'off';
  // No spec may take a real OS sleep blocker either (issue 1935). Any working
  // session asks keep-awake (#1670) to hold `powerSaveBlocker` for as long as
  // the app lives, so a full local run kept the developer's machine awake and
  // made a real OS call no spec needs. `ac` swaps in a power source that always
  // says "on mains" and a blocker that only counts
  // (`src/main/power/keep-awake-wiring.ts`): the indicator behaves as it does
  // on a desktop or a CI runner, and the OS is never asked. BEFORE `opts.env`,
  // so `keep-awake.spec.ts` can pass `battery`, and a spec that genuinely wants
  // the real source and blocker passes `SWITCHBOARD_FAKE_POWER: ''`.
  env.SWITCHBOARD_FAKE_POWER = 'ac';
  if (opts.realClaude) {
    // The one env var that would make "realClaude" a lie (#384). It is set in
    // the `else` branch below and never here, so nothing in this file turns the
    // fake on for a real launch — but a developer with `SWITCHBOARD_FAKE_PROVIDER`
    // exported in their shell inherits it through the `...process.env` spread
    // above, and every assertion in `real-claude.spec.ts` would then be made
    // against the fake. The fake's reply QUOTES THE PROMPT BACK, so a spec that
    // asks for a token and looks for it would still pass. Same family as the
    // `SWITCHBOARD_TRANSPORT` scrub (#381), and the same reason: a spec whose
    // whole point is which provider answered must not be decidable by the shell.
    delete env.SWITCHBOARD_FAKE_PROVIDER;
    // Claude Code SKIPS writing conversation transcripts when it detects a
    // test environment (persistence guard found via GH research 2026-07-23;
    // escape hatch below). Also scrub the Playwright worker markers it may
    // sniff — they'd leak into the hosted CLI through the app's env.
    env.TEST_ENABLE_SESSION_PERSISTENCE = '1';
    delete env.PLAYWRIGHT_TEST; // the test-detection smoking gun (env diff 2026-07-23)
    delete env.TEST_WORKER_INDEX;
    delete env.TEST_PARALLEL_INDEX;
    delete env.PLAYWRIGHT_TEST_BASE_URL;
    delete env.PWDEBUG;
    // real CLI in the isolated home: bring the credentials over (copies —
    // the temp home is deleted afterwards, the real profile is untouched)
    const realHome = process.env.USERPROFILE ?? process.env.HOME ?? os.homedir();
    for (const rel of ['.claude.json', path.join('.claude', '.credentials.json')]) {
      const src = path.join(realHome, rel);
      const dst = path.join(home, rel);
      if (fs.existsSync(src) && !fs.existsSync(dst)) {
        // pre-seeded homes win — lets tests supply a minimal config
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
      }
    }
  } else {
    env.SWITCHBOARD_FAKE_PROVIDER = '1';
  }
  applyActivationMode(env);
  applyMonitorSetting(env); // born on the test screen (#1353)
  applyIsolatedPaths(env, home);
  if (opts.seedFolder) env.SWITCHBOARD_SEED_SESSION = opts.seedFolder;
  if (opts.seedDocument) env.SWITCHBOARD_SEED_DOCUMENT = opts.seedDocument;
  Object.assign(env, opts.env);

  let app: ElectronApplication;
  let window: Page;
  // The same handle as the CATCH sees it — where it is honestly optional,
  // because the throw may have come from `launch()` itself.
  let launched: ElectronApplication | undefined;
  // Captured HERE, the instant `launch()` returns, and NOT inside `close()`.
  // `app.process()` throws ("Cannot read properties of undefined") once
  // Playwright has torn its connection down, so reading it during teardown
  // breaks any spec that closed the app itself — e.g. one timing the close to
  // prove a modal is not blocking it (#185), whose afterEach then died on the
  // way to deleting the home. Reading it eagerly also keeps the tree kill
  // working in exactly that case, which a try/catch around the late read would
  // have given up on — and it is what lets the FAILURE path below kill a
  // half-started Electron at all (#230): by the time `firstWindow()` has
  // rejected, `app.process()` is exactly the thing that may no longer answer.
  let pid: number | undefined;
  try {
    launched = await electron.launch({
      executablePath: electronPath(),
      args: [ROOT],
      cwd: ROOT,
      env,
    });
    app = launched;
    pid = app.process()?.pid;
    window = await app.firstWindow();
    await window.waitForLoadState('domcontentloaded');
  } catch (err) {
    // #230: reap the half-started Electron before anything else in here.
    //
    // `electron.launch()` can succeed and `firstWindow()` still time out — a
    // main process that came up far enough for Playwright to attach and then
    // never opened a window. Nothing used to kill that process: no handle was
    // returned, so no `close()`/`cleanup()` ever ran for it, and it outlived the
    // whole suite holding its temp home open (one source of the un-deletable
    // `sb-e2e-` orphans #213 counted).
    //
    // THE HAMMER GOES FIRST, unlike `close()`. Two reasons, both specific to
    // failing here: an `await` on this path can be ABANDONED — a launch that
    // throws usually fails the test, Playwright restarts the worker, and a
    // teardown parked in `app.close()` when that happens never reaches the kill,
    // in exactly the wedged-main-process case that burns the whole budget. And
    // killing promptly keeps the pid-recycle window (`fixtures/stream-session.ts`)
    // short
    // rather than waiting out a graceful close that may already have reaped it.
    // Killing before the `rmSync` below is also what lets that removal succeed
    // on Windows, where the live process holds the folder open.
    //
    // The graceful half still runs, and is not redundant: it is the ONLY reaper
    // when `app.process()` gave us no pid, and it lets Playwright drop its own
    // driver-side registration rather than discover the death. A launch that
    // failed inside `electron.launch()` itself leaves neither handle nor pid —
    // Playwright reaps that one, it owns the spawn.
    killTree(pid);
    if (launched) await gracefulClose(launched, 5_000);
    // launch failed BEFORE a handle was returned — afterEach cleanup() never
    // runs, so scrub here or the copied real credentials outlive the test on
    // disk (review P1-test #17; credentials-never-in-files rule). While the
    // app runs, the copy is a deliberate, documented exception: cleanup()
    // deletes the whole home afterwards.
    if (opts.realClaude) {
      for (const rel of ['.claude.json', path.join('.claude', '.credentials.json')]) {
        try {
          fs.rmSync(path.join(home, rel), { force: true });
        } catch {
          /* best-effort */
        }
      }
    }
    if (!opts.home) {
      // the temp home is ours — remove it wholesale, and put it on the pending
      // list first so a half-started Electron still holding it is retried by
      // the next cleanup() rather than leaked (#213)
      registerTempDir(home);
      try {
        fs.rmSync(home, { recursive: true, force: true });
        pendingDirs.delete(home);
      } catch {
        /* best-effort — stays pending */
      }
    }
    throw err;
  }

  // Off the working screen, if this developer asked for that (#479). After the
  // launch try/catch and never inside it: this cannot throw (it swallows its
  // own failures), so it must not be able to route a launch into the reaping
  // path either.
  const displayOffset = await moveToTestDisplay(app);
  // AFTER the move, so the move's two calls reach the stubs in `app.test.ts`
  // as they are written. They are covered by `retryLostReply` instead.
  keepRepliesAlive(app);

  liveApps++;
  let counted = true; // close() is called twice by any spec that also cleans up

  const close = async () => {
    // app.close() can hang if the process (or a popout child) is slow to exit;
    // race it with a timeout so one slow teardown never stalls the worker.
    await gracefulClose(app, 12_000);
    // Always reap the whole tree afterwards: a popped-out window and node-pty
    // children can outlive app.close() and hold the Playwright worker open.
    killTree(pid);
    if (counted) {
      counted = false;
      liveApps--;
    }
  };

  return {
    app,
    window,
    home,
    displayOffset,
    close,
    cleanup: async () => {
      try {
        await close();
      } finally {
        // Registered HERE and not at launch: `close()` deliberately keeps the
        // home (relaunch/persistence specs reuse it), and a home on the pending
        // list could be swept between the two launches. `cleanup()` is the call
        // that means "done with this home" — the same moment the old `rmSync`
        // fired. Deleted with retries and requeued if Windows still holds it,
        // which the old one did neither of (#213).
        keepAppLogIfFailed(home);
        registerTempDir(home);
        await sweepTempDirs();
      }
    },
  };
}

/**
 * A failed test keeps its app's own log (`switchboard.log`) in its
 * test-results folder, next to the trace. `cleanup()` is about to delete the
 * home it lives in.
 *
 * Why (issue 1437): twice a seeded session's row never appeared, for 25 s,
 * while the tests on either side came up in 2 s. Once was in a full run and
 * once in a repro under load in another spec. The page showed nothing and the
 * trace has no main-process side, so there was nothing left to say why. The
 * renderer's console is forwarded into this log (#165), so the next time it
 * happens, whatever main or the grid said is kept.
 *
 * Fail-open, like the rest of teardown: outside a test, on a pass, or with no
 * log to copy, it does nothing and never throws. Not covered: a `serial` group
 * that shares one app and calls `cleanup()` from `afterAll`. There
 * `test.info()` is the hook's own, which reads as passed.
 */
function keepAppLogIfFailed(home: string): void {
  try {
    const info = test.info();
    if (info.status === info.expectedStatus) return;
    const log = findFile(home, 'switchboard.log');
    if (!log) return;
    const dest = info.outputPath('switchboard.log');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(log, dest);
    info.attachments.push({ name: 'switchboard.log', path: dest, contentType: 'text/plain' });
  } catch {
    /* best-effort: a missing log never fails a teardown */
  }
}

/**
 * Replace a text box's contents the way a user does: select all, then type.
 *
 * NOT `fill('')` followed by typing. MEASURED on this app's composer (#145), by
 * reading React's own fiber next to the DOM value:
 *
 *   box.fill('')                  -> react="/compact "  dom=""   (still diverged
 *                                    after a 500ms settle — not a flush race)
 *   box.fill('some prompt text')  -> react="some prompt text" dom=same
 *
 * So an EMPTY fill leaves the component's state stale indefinitely, while a
 * non-empty one does not — which is why the suite's other `fill(...)` call sites
 * are fine and only CLEARING has to be keystrokes.
 *
 * The internal reason is NOT pinned down, and the obvious story is wrong: for a
 * textarea, Playwright's `fill` does not assign `.value` at all (it selects the
 * text and then issues `insertText`, or `press('Delete')` when the value is
 * empty), so "React's value tracker swallowed a property assignment" does not
 * explain it. Recorded as behaviour, not as theory.
 *
 * What it costs is a window in which the component's idea of the draft is stale
 * while the box looks empty. The next keystroke heals it — so the pattern
 * usually works, and therefore usually hides — but anything that re-renders or
 * restores the controlled value first puts the old text back, with the caret
 * after it, so the "replacement" is appended to the old draft instead. Typing
 * over a selection never opens that window.
 */
export async function retype(box: Locator, text: string): Promise<void> {
  await box.press('ControlOrMeta+a');
  await box.pressSequentially(text);
}

/**
 * Tab out of the focused conversation region and land on the composer — past
 * the ONE control that is allowed to sit between them (#524).
 *
 * WHY THIS EXISTS. `#174` says the conversation is a single tab stop and the
 * composer is the next one, so a long transcript can never bury it. `#442` then
 * put the "↓ Jump to latest" control in exactly that gap, on purpose:
 * `FeedView.tsx` — "the conversation is one tab stop and the composer is the
 * next; a control between them is reached with one Tab from the feed and one
 * Shift+Tab from the composer". It renders only while the feed is unpinned AND
 * overflowing, so whether it is in the tab order is a function of the WINDOW
 * SIZE — and the #174 walks were written before it existed.
 *
 * That is the whole of #524, measured in this worktree on 2026-08-15:
 *
 *   * window 1024x686 (the windows-latest desktop, 1024x768 less its taskbar —
 *     the geometry `feed-tail-pin.spec.ts` states to the pixel): the `!tools`
 *     turn is 337px in a 254px feed, the walk's `Home` leaves it off-tail, the
 *     control renders, and the final Tab lands on it. `toBeFocused()` on the
 *     composer then reports the CI failure verbatim — "Received: inactive".
 *   * the same walk at 1024x768 (feed 336px, nothing overflows): no control, no
 *     extra stop, green. Which is why one machine saw it and the other did not.
 *
 * So the walk has to know which order it is in. It does NOT get to relax the
 * destination: callers still assert `toBeFocused()` on the composer themselves,
 * and anything other than the jump control landing in the gap throws here
 * rather than being tabbed past — a NEW stop between the conversation and the
 * composer is the #174 regression this helper must never hide.
 *
 * NOT A WINDOW-ACTIVATION GUARD, and #524 was dispatched as one — the reading
 * being that "inactive" meant the runner had stolen OS focus. It cannot mean
 * that: Playwright sends `Emulation.setFocusEmulationEnabled` to every main
 * frame it attaches to, including Electron's (it only skips it for
 * `connectOverCDP({ noDefaults })`, which `electron.launch()` does not use), so
 * `document.hasFocus()` — the second half of its `toBeFocused` — is pinned true
 * whatever the desktop is doing. Measured the same day: with the window
 * MINIMIZED, `BrowserWindow.isFocused()` is false and `document.hasFocus()` is
 * still true. Re-activating the window before a focus assertion would therefore
 * be dead code; please do not add it back.
 *
 * @returns which order this run was in — for a caller that wants to say so.
 */
export async function tabFromFeedToComposer(w: Page): Promise<'direct' | 'past-jump'> {
  await w.keyboard.press('Tab');
  const landed = await w.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el?.hasAttribute('data-feed-jump-latest')) return 'jump';
    if (el instanceof HTMLTextAreaElement && /^Message .+…$/.test(el.placeholder))
      return 'composer';
    return `${el?.tagName ?? 'NONE'} "${(el?.textContent ?? '').trim().slice(0, 40)}"`;
  });
  if (landed === 'composer') return 'direct';
  if (landed !== 'jump')
    throw new Error(
      `Tab out of the conversation region landed on ${landed} — expected the composer, or ` +
        `#442's "↓ Jump to latest" control and then the composer. A new tab stop between the ` +
        `conversation and the composer is the #174 regression this helper exists NOT to hide.`
    );
  await w.keyboard.press('Tab');
  return 'past-jump';
}

/**
 * Bring a control inside a conversation feed wholly on screen the way a person
 * does: a real mouse wheel over that feed, until the control sits inside the
 * feed's viewport (issue 1983).
 *
 * ⚠️ A PLAIN `click()` OR `hover()` ON SOMETHING ABOVE THE FOLD OF A FEED THAT
 * IS FOLLOWING ITS TAIL IS NOT THAT, AND IT FLAKES. Playwright brings an
 * off-screen target into view with a programmatic scroll, which has no gesture
 * behind it. The feed's pin rule reads a gesture-less scroll as the layout
 * moving the view and puts a pinned feed back on its last line
 * (`src/renderer/src/lib/feed-pin.ts`, issue 112). The action then lands on
 * whatever the feed scrolled back under the pointer, or Playwright retries
 * "element is outside of the viewport" until it happens to beat the restore.
 * Measured on issue 1959: 5 of 10 runs failed that way. The feed is right: a
 * person always scrolls with a gesture.
 *
 * A wheel over the feed IS a gesture, and a wheel toward the top is one that
 * can scroll up, so the feed takes it as the reader's and lets go of the tail.
 * The wheel goes by the measured distance to the target (up or down), so a
 * control in the middle of a long history is reached as well as one at the top,
 * and lands about a quarter of the way into the viewport, clear of anything
 * floating at either edge (the find bar on top, "Jump to latest" at the
 * bottom).
 *
 * Does nothing when the target is already wholly on screen: then Playwright
 * does not scroll either, and the feed keeps following its tail, which a test
 * may go on to rely on.
 *
 * ⚠️ EVERY MEASUREMENT WAITS FOR THE FEED TO HOLD STILL FIRST: its scroll
 * position, its content's height and its own height, for five frames. A feed
 * that is still laying out (a resize, a box that just opened) can show the
 * target for a moment and then, still following its tail, scroll it away.
 * Measured: a window resized just before the hover let a "no wheel needed"
 * reading through, and the feed then went back to its bottom, 3 of 3 runs.
 * The same wait covers smooth scrolling, which animates a wheel's distance
 * over several frames.
 *
 * The pointer is put on the feed near its top-left corner rather than its
 * centre: the centre can sit over a block with its own scroller (a code block,
 * a diff), which would take the wheel instead of the conversation.
 *
 * Fails if the target is not inside a `[data-feed-region]`: this helper is for
 * the feed, and a caller that thinks otherwise should hear about it.
 */
export async function bringIntoFeedView(target: Locator, timeout = 15_000): Promise<void> {
  const w = target.page();
  const region = target.locator('xpath=ancestor::*[@data-feed-region][1]');
  await expect(region, 'bringIntoFeedView: the target is not inside a conversation feed').toHaveCount(1, {
    timeout,
  });
  await expect
    .poll(
      async () => {
        await target.evaluate(feedHeldStill);
        const wheel = await target.evaluate(feedWheelTo);
        if (wheel === 0) return 'on screen';
        await region.hover({ position: { x: 12, y: 12 } });
        await w.mouse.wheel(0, wheel);
        return `wheeled ${wheel}px`;
      },
      { timeout, message: 'bringIntoFeedView: the target never came wholly inside its feed' }
    )
    .toBe('on screen');
}

/** `bringIntoFeedView`, then a click (issue 1983) */
export async function clickInFeed(target: Locator, options?: Parameters<Locator['click']>[0]): Promise<void> {
  await bringIntoFeedView(target);
  await target.click(options);
}

/** `bringIntoFeedView`, then a hover (issue 1983) */
export async function hoverInFeed(target: Locator, options?: Parameters<Locator['hover']>[0]): Promise<void> {
  await bringIntoFeedView(target);
  await target.hover(options);
}

/**
 * In the page: how far to wheel the target's feed (negative is up) to bring
 * the target wholly inside it, or 0 when it already is. A target taller than
 * the feed counts as on screen once its top is in the feed with at least 40px
 * of it showing.
 */
function feedWheelTo(el: Element): number {
  const feed = el.closest('[data-feed-region]') as HTMLElement;
  const r = el.getBoundingClientRect();
  const top = feed.getBoundingClientRect().top + feed.clientTop;
  const bottom = top + feed.clientHeight;
  const settle = Math.round(feed.clientHeight / 4);
  if (r.height >= feed.clientHeight)
    return r.top >= top && r.top <= bottom - 40 ? 0 : Math.round(r.top - (top + settle));
  if (r.top >= top && r.bottom <= bottom) return 0;
  if (r.top < top) return Math.floor(r.top - (top + settle));
  return Math.ceil(r.bottom - (bottom - settle));
}

/**
 * In the page: resolve once the target's feed has held still for five frames
 * (its scroll position, its content's height, its own height, and where the
 * target sits), or after two seconds whatever it is doing (a feed still
 * receiving blocks).
 */
function feedHeldStill(el: Element): Promise<void> {
  const feed = el.closest('[data-feed-region]') as HTMLElement;
  const reading = (): string =>
    `${feed.scrollTop}|${feed.scrollHeight}|${feed.clientHeight}|${el.getBoundingClientRect().top}`;
  return new Promise<void>((resolve) => {
    const cap = setTimeout(resolve, 2_000);
    let last = reading();
    let still = 0;
    const tick = (): void => {
      const now = reading();
      if (now === last) still++;
      else {
        still = 0;
        last = now;
      }
      if (still >= 5) {
        clearTimeout(cap);
        resolve();
      } else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * How many popped-out groups the app would PERSIST right now.
 *
 * Not the same thing as `app.windows().length`, and a test that quits without
 * settling needs this one. A popout's OS window exists the moment `window.open`
 * returns, but dockview only appends the group to the serialized layout once the
 * child window has finished LOADING — and the main process's quit-time geometry
 * flush can only PATCH popout entries the renderer already sent it, never invent
 * one. Quit in between and a layout with no popout in it is what gets saved, so
 * the window never comes back.
 *
 * MEASURED (#165): the gap is small. Polling this straight after the window
 * count reached 2 found it already registered in 10/10 runs, including 8 with
 * every core saturated, so this closes a real hole but is NOT known to be the
 * cause of that issue's flake. Waiting on the durable thing instead of the
 * visible one is right regardless of which race bites.
 *
 * Reads main's own copy over IPC (`workspace:getLayout`), i.e. exactly the
 * object that would be written to disk — not the file, which the store debounces
 * by 500 ms and would make this poll answer "not yet" for reasons that have
 * nothing to do with registration.
 */
export async function registeredPopouts(a: LaunchedApp): Promise<number> {
  const layout = (await a.window.evaluate(() => window.switchboard.workspace.getLayout())) as {
    popoutGroups?: unknown;
  } | null;
  return Array.isArray(layout?.popoutGroups) ? layout.popoutGroups.length : 0;
}

/**
 * Raw session statuses as MAIN holds them, keyed by card title.
 *
 * Not interchangeable with what the DOM shows. The presentation layer folds
 * `starting` into the same `working` ramp the urgency lamp and the rail rows
 * paint, so `data-status="working"` cannot tell "about to start" from
 * "mid-task" — and only the second is in the busy set the quit confirmation
 * asks about (#185). This reads `sessions.list()`: the same record list
 * main's own `busySessions()` filters.
 */
export async function sessionStatuses(a: LaunchedApp): Promise<Map<string, string>> {
  const records = (await a.window.evaluate(() => window.switchboard.sessions.list())) as Array<{
    identity: { title: string };
    status: string;
  }>;
  return new Map(records.map((r) => [r.identity.title, r.status]));
}

/**
 * Which rung of §5.8's ladder a session's card is on: `expanded`, `collapsed`,
 * `tabbed` or `hidden`.
 *
 * Since #1164 the screen no longer tells collapsed from hidden. Both used to
 * differ by whether the Collapsed strip had a row for the session; that strip
 * is gone, and the Sessions list marks both the same way (a dashed edge:
 * "folded away"). A spec whose point is WHICH of the two a session went to —
 * a manual hide versus auto-collapse, say — asks the app, through the same ui blob
 * the relaunch tests read off disk. Poll it: the write is debounced.
 */
export async function rungOf(w: Page, title: string): Promise<string> {
  return w.evaluate(async (t) => {
    const cards = (await window.switchboard.sessions.cards()) as Array<{
      cardId: string;
      title: string;
    }>;
    const card = cards.find((c) => c.title === t);
    if (!card) return `no card titled ${t}`;
    const ui = (await window.switchboard.workspace.getUi()) as {
      presentation?: Record<string, { ladder?: string }>;
    } | null;
    return ui?.presentation?.[card.cardId]?.ladder ?? 'expanded';
  }, title);
}

/**
 * Put the app AWAY — no window of ours focused — and PROVE it stuck (#538).
 *
 * Every `WHEN_AWAY` rule (the toast, the voice, push) is gated on the user not
 * looking at us, so five specs opened with a bare
 * `BrowserWindow.getAllWindows()[0].blur()` and then waited for `isFocused()`
 * to go false. That is a fire-and-forget command with a passive wait behind it,
 * and on Windows the command can simply not take: deactivating a window means
 * handing the foreground to the next window in the Z-order, and when that
 * neighbour is itself mid-destruction — routine on a machine running several
 * Electron suites at once — the request is dropped. Nothing re-sent it, so the
 * spec then sat out its whole timeout waiting for a state change that had
 * already been lost.
 *
 * MEASURED (#538, under ~4x load): the blur normally lands in **1-5 ms**, and
 * in the one repeat that failed it never landed at all — `isFocused()` was
 * still true 15 s later. So the failure is a DROPPED command, not a slow one,
 * which is exactly why this re-issues the blur on every attempt instead of
 * waiting longer. A longer timeout cannot deliver a message nobody re-sent.
 *
 * EVERY window, not `[0]`: the rules ask `visibilityAcross(...)`, so a single
 * focused popout is enough to keep the whole app "in front of the user" and
 * hold every away-rule back.
 *
 * Throws — with the state it could not reach — rather than returning a boolean:
 * a spec that carried on from here would go on to prove its rule fired for a
 * reason it did not have.
 *
 * PROVED AGAINST WHAT THE RULES READ (#1468), not against Electron's
 * `isFocused()`: since #1468 the rules ask the OS which window is in front
 * (`src/main/foreground.ts`), because `isFocused()` reads true after a refused
 * raise. The poll waits for `appVisibility(a)` to stop saying `focused`. A
 * `pretendForeground` pin from earlier in the spec is dropped first: "the user
 * went away" ends any pretence that they were in a window.
 */
export async function blurApp(a: LaunchedApp, timeoutMs = 15_000): Promise<void> {
  await pollAsync(
    async () => {
      const seen = await a.app.evaluate(({ BrowserWindow }) => {
        const seam = (globalThis as { __switchboardForeground?: ForegroundSeam }).__switchboardForeground;
        seam?.setOverride(undefined);
        for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.blur();
        return seam ? seam.visibility() : 'no seam';
      });
      return seen !== 'focused' && seen !== 'no seam' ? true : null;
    },
    `the app never went away: the rules still see the app as focused after repeatedly asking every window to blur (${timeoutMs}ms)`,
    timeoutMs
  );
}

/** `index.ts`'s e2e seam onto the rules' "is the user in switchboard" (#1468). */
interface ForegroundSeam {
  visibility: () => 'focused' | 'visible' | 'hidden';
  setOverride: (id: number | null | undefined) => void;
}

/**
 * What the rules engine sees right now — `focused`, `visible` or `hidden` — read
 * from the app (#1468). The same function the engine calls, so a spec can
 * assert its precondition rather than infer it from Electron.
 */
export async function appVisibility(a: LaunchedApp): Promise<string> {
  return a.app.evaluate(() => {
    const seam = (globalThis as { __switchboardForeground?: ForegroundSeam }).__switchboardForeground;
    return seam ? seam.visibility() : 'no seam';
  });
}

/**
 * State "the user is IN this window" to the app (#1468): pin the OS-foreground
 * answer the rules, the flash guard and the attention raise read
 * (`ForegroundTracker.setOverride`, non-packaged builds only).
 *
 * WHY A PIN, NOT A REAL ACTIVATION: since #1468 the rules ask the OS which
 * window holds the desktop foreground, and a Playwright run cannot honestly
 * get that — Windows refuses a background `focus()` while the developer types
 * elsewhere (#756), and on a quiet launch nothing ever activates a window.
 * `bringToFront` used to be enough only because Electron's `isFocused()` says
 * true after the refused call, which is the very lie #1379 measured. A spec
 * that calls this says so in its header; the tracker itself is unit-tested
 * against the recorded Windows message sequences (`foreground.test.ts`).
 *
 * `which` picks the window as `bringToFront` does. Lasts until `blurApp`.
 */
export async function pretendForeground(a: LaunchedApp, which: 'main' | 'popout' = 'main'): Promise<void> {
  const ok = await a.app.evaluate(({ BrowserWindow }, pick) => {
    const seam = (globalThis as { __switchboardForeground?: ForegroundSeam }).__switchboardForeground;
    if (!seam) return 'no seam';
    const wins = BrowserWindow.getAllWindows()
      .filter((w) => !w.isDestroyed())
      .sort((x, y) => x.id - y.id);
    const isPopout = (w: (typeof wins)[number]): boolean => w.webContents.getURL().includes('popout.html');
    const target = pick === 'main' ? wins.find((w) => !isPopout(w)) : wins.filter(isPopout).at(-1);
    if (!target) return `no ${pick} window`;
    seam.setOverride(target.id);
    return seam.visibility();
  }, which);
  if (ok !== 'focused')
    throw new Error(`pretendForeground(${which}): the rules still do not see the app as focused (${ok})`);
}

/**
 * Make one of the app's windows the one the user is in — REALLY activate it,
 * through `BrowserWindow.focus()` — and prove it stuck (#1332). The mirror of
 * `blurApp`, with its shape: re-issue the command on every attempt, because on
 * Windows an activation request can be dropped, and a longer wait cannot
 * deliver a message nobody re-sent.
 *
 * For the specs whose PRECONDITION is "the user is in this window"
 * (`BrowserWindow.isFocused()` true): in a quiet launch
 * (`SWITCHBOARD_E2E_NO_ACTIVATE`) nothing else ever activates a window. On a
 * normal launch it is usually a no-op — the window is already in front. It is
 * the one place in the suite that activates a window on purpose, and a spec
 * that calls it says why in its header.
 *
 * WHAT IT COSTS THE DEVELOPER, measured on Windows 11 (#1332): usually nothing.
 * `isFocused()` is Chromium's `GetActiveWindow() == hwnd` — per-THREAD
 * activation — and `focus()` gets that even when Windows' foreground lock
 * refuses to hand over the desktop foreground, which it does while the
 * developer is actively using another app. A watcher polling
 * `GetForegroundWindow` every 50 ms saw no Electron window take the foreground
 * across a whole quiet run in which this was called, and one short (~80 ms)
 * steal in a run where the developer had been idle. So "the app believes it is
 * in front" is reachable without moving the developer's keyboard most of the
 * time — not guaranteed.
 *
 * WHICH WINDOW (the measured list of callers, #1332):
 *   - `'main'` (default) — the lowest-id window that is not a popout.
 *     `popout-raise.spec.ts`: rule 2's starting state is "the main window is in
 *     front".
 *   - `'popout'` — the most recently opened popout, made focusable first (a
 *     quiet launch creates popouts with `focusable: false`).
 *     `popout-new-session.spec.ts` (Mod+N): the keyboard route infers its target
 *     from the OS-focused window.
 */
export async function bringToFront(
  a: LaunchedApp,
  which: 'main' | 'popout' = 'main',
  timeoutMs = 15_000
): Promise<void> {
  await pollAsync(
    async () => {
      const focused = await a.app.evaluate(({ BrowserWindow }, pick) => {
        const wins = BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed())
          .sort((x, y) => x.id - y.id);
        const isPopout = (w: (typeof wins)[number]): boolean =>
          w.webContents.getURL().includes('popout.html');
        const target = pick === 'main' ? wins.find((w) => !isPopout(w)) : wins.filter(isPopout).at(-1);
        if (!target) return false;
        if (target.isFocused()) return true;
        // a quiet launch creates popouts unfocusable (`childWindowOptions`) —
        // a spec that needs one focused gets a window that CAN be, first
        if (!target.isFocusable()) target.setFocusable(true);
        target.focus();
        return target.isFocused();
      }, which);
      return focused ? true : null;
    },
    `the app never came to the front: the ${which} window still reports isFocused() false after repeatedly asking it to focus (${timeoutMs}ms)`,
    timeoutMs
  );
}

/**
 * Skip a test that needs a REAL second OS window (#462, hoisted).
 *
 * dockview's pop-out is `window.open` -> a second BrowserWindow, which is
 * reliable on Windows and macOS and flaky under the headless xvfb display Linux
 * CI runs: second-window creation intermittently never completes (the E8 specs
 * carried this skip from the day they were written). Coverage is preserved on
 * the two platforms where multi-window works — including Windows, Dan's primary
 * target.
 *
 * Lived as FOUR copy-pasted local helpers (`session`, `urgency`, `diff`,
 * `document-peek`) with three different skip messages, so a CI report could not
 * be searched for one of them. One place, one wording; each spec imports it.
 */
export function skipPopoutOnLinux(): void {
  test.skip(
    process.platform === 'linux',
    'dockview popout opens a 2nd OS window — unreliable under headless xvfb; covered on Windows + macOS'
  );
}

/**
 * Click a control that CLOSES THE WINDOW IT IS IN — a popout's dock-back
 * (#1592; #1394 and #1465 were this).
 *
 * dockview's dock-back moves the group home and closes the popout from inside
 * the click's own handler. Playwright's click is not over when the mouse comes
 * up: it still waits on the page for the input to be acknowledged. When the
 * window is gone first — which load makes more likely, and nothing orders — the
 * click rejects with "Target page, context or browser has been closed", even
 * though it did exactly what it was for.
 *
 * So the one error that IS the expected outcome is not a failure: the click
 * stands if the window it was in has closed. Anything else still throws, and
 * the window closing is still REQUIRED — this waits for it, and a dock-back
 * that leaves its window open fails here as it did before.
 */
export async function clickClosingItsWindow(target: Locator, timeoutMs = 15_000): Promise<void> {
  const page = target.page();
  const closed = page.isClosed() ? Promise.resolve() : page.waitForEvent('close', { timeout: timeoutMs });
  // a rejection here is judged below, by whether the window went
  closed.catch(() => undefined);
  try {
    await target.click();
  } catch (err) {
    // the rejection can arrive a beat before Playwright marks the page closed
    await closed.catch(() => undefined);
    if (!page.isClosed()) throw err;
  }
  await closed;
}

// `showTerminal` lived here: one click on the Terminal tab, which every spec
// that needed an xterm went through. The tab was removed (#873) and no surface
// renders a PTY any more, so there is nothing for it to switch to and it has no
// callers left. The PTY transport itself is unchanged and still reachable with
// `SWITCHBOARD_TRANSPORT=pty`; what is gone is the way to LOOK at one.

/**
 * Open the events drawer (P2-E14-01, Shape B).
 *
 * The Events panel is no longer a permanent column: it is a drawer, collapsed
 * by default to a tab on the workspace's right edge. So every spec that asserts
 * anything about the queue's ROWS has to open it first — and, importantly, has
 * to keep doing so for the assertions that count rows DOWN. `toHaveCount(0)`
 * against a shut drawer passes for the wrong reason: there is nothing in the
 * DOM to count, whatever the feed thinks.
 *
 * Idempotent, because several specs open it inside a helper that a test may
 * have already called. Clicking a second time would shut it again.
 */
/**
 * "The turn completed" — the state machine reporting a `result` message off the
 * stream, i.e. the CLI closed the turn rather than the text merely arriving.
 *
 * This used to be read as the word **"Done."** on the Events panel's row, in
 * both the fake-stream specs and the real-CLI lane. The word is still there,
 * but the panel is a drawer now and shut by default (P2-E14-01), so a page-text
 * match for it fails in the positive case and passes vacuously in the negative
 * one. The same fact is on the collapsed tab, which is always on screen: a
 * `done` event is the only thing a one-session turn queues, so it is both the
 * whole count and the hottest kind.
 *
 * Opening the drawer instead would be worse — these tests go on to type into
 * the composer, and the drawer overlays the workspace.
 *
 * Shared out of `stream.spec.ts` rather than copied because the copy is exactly
 * what went wrong: `real-claude.spec.ts` is opt-in behind `SWITCHBOARD_REAL_E2E`
 * and its two assertions were missed by the first sweep, so nothing caught them.
 */
export async function expectTurnCompleted(window: Page, timeout = 30_000): Promise<void> {
  // ASKED OF THE FEED ITSELF since #1219, not read off the tab's count. A turn
  // that finishes on the card in front of someone who is using the window is
  // SEEN at once: its `done` becomes `ready` and is never queued, so the tab
  // would say 0. These tests have always just typed the prompt, which is
  // exactly that. The fact wanted here is "the turn closed", and both kinds
  // say it; a session that is still running has neither.
  await expect
    .poll(
      () => eventKinds(window),
      { timeout }
    )
    .toEqual([expect.stringMatching(/^(done|ready)$/)]);
}

/** the kinds main's feed is holding, in its own order */
function eventKinds(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const list = (await window.switchboard.events.list()) as Array<{ kind: string }>;
    return list.map((e) => e.kind);
  });
}

/** ...and its negative: nothing has been queued at all, so no turn has ended */
export async function expectTurnStillRunning(window: Page): Promise<void> {
  // The FEED, like its sibling above, and for the same reason (#1219): a turn
  // that wrongly completed in front of someone typing would be seen at once
  // and the tab's count would read 0 either way. A running turn has no row.
  expect(await eventKinds(window)).toEqual([]);
}

export async function openEventsDrawer(window: Page): Promise<void> {
  const tab = window.getByTestId('events-tab');
  await tab.waitFor({ state: 'visible', timeout: 25_000 });
  if ((await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
  await window.getByTestId('events-drawer').waitFor({ state: 'visible', timeout: 15_000 });
}

/**
 * Open the settings modal (#885) and wait for it.
 *
 * `Ctrl+,` rather than the palette: it is one keystroke, it is the path most
 * people will use, and a spec that only wants to change the theme should not
 * have to know that Settings has a palette command as well. `openViaPalette`
 * in `quiet-hours.spec.ts` covers the other door on purpose.
 */
export async function openSettings(window: Page): Promise<Locator> {
  const dialog = window.getByRole('dialog', { name: 'Settings' });
  if (!(await dialog.isVisible().catch(() => false))) {
    // Blur whatever holds focus FIRST, and do it without the mouse. `Mod+,` is
    // scope 'app', so it is ignored while focus is in a composer or a terminal
    // — which is exactly where a spec that just typed a prompt left it. Using a
    // click to move focus would also move the POINTER, and several specs
    // measure hover state.
    await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
    // `Mod` is Meta on macOS. Hard-coding Control here would press a chord
    // bound to nothing and then time out 15s later in the wait below — and
    // `setTheme` is called from eight specs, so that is the whole suite.
    await window.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+,`);
  }
  await dialog.waitFor({ state: 'visible', timeout: 15_000 });
  return dialog;
}

/** …and close it, returning focus to whatever opened it. */
export async function closeSettings(window: Page): Promise<void> {
  await window.keyboard.press('Escape');
  await window.getByRole('dialog', { name: 'Settings' }).waitFor({ state: 'hidden', timeout: 15_000 });
  await parkPointer(window);
}

/**
 * Move the mouse somewhere harmless.
 *
 * The settings modal sits over the MIDDLE of the window, so a click inside it
 * leaves the pointer over whatever the modal was covering — a session card, a
 * lamp, a tab. Before #885 the same click landed on a title-bar chip in the top
 * right, which was hovering nothing anybody measures. `urgency.spec.ts` audits
 * lamp colours "off the pointer" and would read a hover as a bug in the theme.
 */
async function parkPointer(window: Page): Promise<void> {
  await window.mouse.move(2, 2);
}

/**
 * Pick a theme (#885 moved the buttons off the title bar and into Settings).
 *
 * ONE helper rather than fifteen hand-edits. Nine specs clicked a theme chip
 * directly in the title bar, and the next time a control moves, this is the one
 * place that has to change — which is the whole reason the edit was worth doing
 * as a helper.
 *
 * The button's ACCESSIBLE NAME is unchanged ('daylight', 'high contrast', …):
 * it is the same `Chip` rendering the same `theme.*` string. Only where you
 * find it moved, which is what this hides.
 */
export async function setTheme(window: Page, name: string): Promise<void> {
  // by name, not by luck: Settings reopens on the tab last used (#1199)
  const dialog = await openSettingsTab(window, 'appearance');
  await dialog.getByRole('button', { name, exact: true }).click();
  await closeSettings(window);
}

/**
 * Turn CSS transitions off in this window, so `getComputedStyle` reads the
 * colour a change is heading to and not a frame on the way there.
 *
 * Use it before a spec compares computed paint. Several surfaces ease their
 * fill (`.rail-row` has `transition: background 0.11s`, chips ease colour and
 * border), so a single read can land mid-fade. On a loaded machine that
 * happens often enough to fail runs: issue 1444 read a row's fill at alpha
 * 0.00002 to 0.09 on its way to transparent. And while an ease is running,
 * even its END colour comes back in another form (`oklab(...)` rather than the
 * settled `color(srgb ...)`), so a string compare of two identical colours
 * fails. That was issue 1416. Transitions are animation, not state, so turning
 * them off changes no end value. `theme.spec.ts` inlines this same style tag
 * for its colour sweeps, for the same reason.
 *
 * It does NOT wait for state to arrive. A spec still has to poll for a change
 * that comes over IPC or through a React render. This only removes the eased
 * frames in between.
 */
export async function disableTransitions(window: Page): Promise<void> {
  await window.addStyleTag({
    content: '*, *::before, *::after { transition: none !important; }',
  });
}

/**
 * Open Settings on one of its tabs (#1199): 'appearance', 'general', 'ais'
 * (#1292), 'attention' (labelled Notifications), 'sessions', 'diagnostics', 'advanced'.
 *
 * By the tab's id and not its words, so it still works in the pseudo locale
 * where every label is mangled.
 */
export async function openSettingsTab(window: Page, tab: string): Promise<Locator> {
  const dialog = await openSettings(window);
  await dialog.locator(`[data-settings-tab="${tab}"]`).click();
  await dialog.locator(`[data-settings-section="${tab}"]`).waitFor({ state: 'visible' });
  return dialog;
}

/** The same, for the language buttons — 'en' or 'pseudo'. */
export async function setUiLanguage(window: Page, name: string): Promise<void> {
  // the language is on the General tab since #1199. ⚠️ Not through
  // `openSettingsTab`: `openSettings` finds the dialog by the word "Settings",
  // which a session already in pseudo no longer says.
  await window.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await window.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+,`);
  // the dialog that HAS the tabs: exact, and the same in any language
  const dialog = window.locator('[role="dialog"]:has([data-settings-tab])');
  await dialog.waitFor({ state: 'visible', timeout: 15_000 });
  await dialog.locator('[data-settings-tab="general"]').click();
  await dialog.getByRole('button', { name, exact: true }).click();
  // ⚠️ NOT `closeSettings`, which waits for a dialog named 'Settings': in
  // pseudo every string is mangled, so the accessible name is no longer that
  // word. Escape and wait for the ROLE to go instead.
  await window.keyboard.press('Escape');
  await window.getByRole('dialog').waitFor({ state: 'hidden', timeout: 15_000 });
  await parkPointer(window);
}

/**
 * The workspace store inside a launched app's isolated home.
 *
 * Electron puts userData somewhere different on each OS, and hard-coding the
 * Windows path is a real trap: it does not throw until a spec that reads the
 * file runs on Linux, and the specs that read it were all Windows-only until
 * `split.spec.ts` (which cost one red CI job to learn). One definition here.
 */
export function workspaceJsonPath(home: string): string {
  const base =
    process.platform === 'win32'
      ? path.join(home, 'AppData', 'Roaming')
      : process.platform === 'darwin'
        ? path.join(home, 'Library', 'Application Support')
        : path.join(home, '.config');
  return path.join(base, 'switchboard', 'workspace.json');
}

/* ---- the workspace file, as the specs read it ------------------------------
 *
 * Main treats `layout` and `ui` as OPAQUE blobs — literally `unknown` in
 * `workspace/store.ts`, because they belong to the renderer and main only
 * round-trips them. So there is no shared type to import, and these interfaces
 * are the SPECS' own view of the bytes on disk. That is the right place for
 * them: asserting that shape from the outside is what these tests are for.
 *
 * They are structural SUBSETS on purpose — every field a spec has ever reached
 * for, and nothing else. A field that appears in the file but not here is not a
 * bug; a field here that the app stops writing breaks a spec, which is the
 * point.
 *
 * Why they exist at all: `JSON.parse` returns `any`, and #245 put `e2e/` on the
 * type-checked eslint preset, where an `any` spreading through a spec is an
 * error. It has to stop somewhere. It stops HERE, in one assertion, instead of
 * in the six specs that used to each re-describe a corner of this file inline.
 */

/** A serialized dockview grid node — children on a branch, panels on a leaf. */
export type PersistedGridNode = PersistedGridBranch | PersistedGridLeaf;

export interface PersistedGridBranch {
  type: 'branch';
  size?: number;
  data: PersistedGridNode[];
}

export interface PersistedGridLeaf {
  type: 'leaf';
  size?: number;
  data: { views: string[]; activeView?: string; id?: string };
}

export interface PersistedLayout {
  /** dockview wraps even a single panel, so the ROOT is always a branch */
  grid: { width: number; height?: number; orientation?: string; root: PersistedGridBranch };
  popoutGroups?: PersistedPopoutGroup[];
  /**
   * Panel records by id, each with the `params` blob `addPanel` was given.
   *
   * Reached for by specs that need to doctor a saved panel's params into a
   * shape THIS version of the app would never write — `document-peek.spec`
   * plants a `pinned: true` on a viewer, which is what a layout saved before
   * #530 looks like. `params` is deliberately open (`unknown` values): the
   * whole point of these tests is fields the current code does not have.
   */
  panels?: Record<string, { id?: string; params?: Record<string, unknown> }>;
}

export interface PersistedPopoutGroup {
  position?: { left: number; top: number; width?: number; height?: number } | null;
  /** the panels the popped-out group holds — dockview's own serialized group */
  data?: { views?: string[] };
}

export interface PersistedUi {
  layoutMode?: { mode?: string };
  presentation?: Record<string, { ladder?: string }>;
  /** RETIRED (#1485): the removed "on submit" setting. Kept only so
   *  no-fold-on-submit.spec can seed an old workspace and see it wiped. */
  presentationPolicy?: {
    global?: string;
    cards?: Record<string, string>;
    groups?: Record<string, string>;
  };
  /** §5.8's focus-stealing policy (P2-E9-10) — global + per-session overrides */
  focusPolicy?: { global?: string; cards?: Record<string, string> };
  /** §5.30's outline switch (#1010) — absent means shown, which is the default */
  documentOutline?: boolean;
  /** §5.30's reading width (#1404) — absent means 'full', which is the default */
  documentMeasure?: string;
}

/**
 * The whole file. `layout`/`ui` sit at the top level; `state` is the older
 * nesting, and the specs have always tolerated both by writing `x ?? state?.x`.
 */
export interface PersistedWorkspaceFile {
  layout?: PersistedLayout;
  ui?: PersistedUi;
  state?: { layout?: PersistedLayout; ui?: PersistedUi };
  /** the persistent groups, in rail order (`moveGroup` reorders this array) */
  groups?: Array<{ id?: string; name?: string }>;
  /** the cards; `nativeSessionId` is the `--resume` identity #404 pins, and
   *  `taskLabel` is the card's name — absent once its conversation is gone
   *  (#886), which is the whole assertion in `stream-resume.spec.ts` */
  sessions?: Array<{
    id?: string;
    nativeSessionId?: string;
    /** the ids before it, newest first (#484; #1664 pins it after a `/clear`) */
    nativeSessionLineage?: string[];
    transport?: string;
    taskLabel?: string;
    /** the persistent group the card belongs to (E12), absent when ungrouped */
    groupId?: string;
    /** the AI the card is on, and the conversations it parked with others (#1294) */
    identity?: { providerId?: string };
    conversations?: Record<string, { nativeSessionId?: string }>;
    aiSwitches?: Array<{
      from?: { providerId?: string };
      to?: { providerId?: string };
      // #1295: what the arrival was
      briefed?: boolean;
      turnsSummarised?: number;
      briefingRef?: string;
      resumed?: boolean;
    }>;
  }>;
  /** the project cards, in list order (`moveProject` reorders this array, #1714) */
  projects?: Array<{ id?: string; name?: string; worktreeOrder?: string[] }>;
}

/** The workspace file for a launched app's home, parsed. */
export function readWorkspaceFile(home: string): PersistedWorkspaceFile {
  return JSON.parse(fs.readFileSync(workspaceJsonPath(home), 'utf8')) as PersistedWorkspaceFile;
}

/** Write a (usually doctored) workspace file back, for the relaunch to read. */
export function writeWorkspaceFile(home: string, ws: PersistedWorkspaceFile): void {
  fs.writeFileSync(workspaceJsonPath(home), JSON.stringify(ws));
}

/**
 * The persisted layout, from whichever nesting this file uses.
 *
 * Throws when there is none, which is what the callers already did one line
 * later — `json.layout ?? json.state.layout` then `.grid` gave a TypeError, so
 * this only changes the message, never whether the test passes.
 */
export function persistedLayout(ws: PersistedWorkspaceFile): PersistedLayout {
  const layout = ws.layout ?? ws.state?.layout;
  if (!layout) throw new Error('the workspace file has no layout');
  return layout;
}

/** The persisted UI blob, from whichever nesting this file uses. See above. */
export function persistedUi(ws: PersistedWorkspaceFile): PersistedUi {
  const ui = ws.ui ?? ws.state?.ui;
  if (!ui) throw new Error('the workspace file has no ui blob');
  return ui;
}

/**
 * The panel ids a serialized grid LEAF holds.
 *
 * The node is a discriminated union — `data` is child nodes on a branch and the
 * panel record on a leaf — so `node.data.views` does not typecheck on an
 * arbitrary node. Untyped, the specs read it anyway and got `undefined` (then a
 * TypeError on the next line) whenever the tree was not the shape assumed.
 */
export function gridLeafViews(node: PersistedGridNode): string[] {
  if (node.type !== 'leaf') throw new Error(`expected a grid leaf, got a ${node.type}`);
  return node.data.views;
}

/**
 * Wait until the workspace file ON DISK says what the next step relies on —
 * the condition a relaunch or a file read is about to depend on — instead of a
 * fixed "let it reach disk" sleep (issue 1677).
 *
 * The renderer hands its layout and ui blob to main at once (`setLayout` /
 * `setUi`); main writes them on a 500 ms debounce, and again when the window
 * closes. So the save normally lands in about half a second and the old fixed
 * waits (0.8–2 s) were spent mostly doing nothing. A file that is missing or
 * caught mid-write reads as "not yet", never as a failure.
 */
export async function expectSaved(
  home: string,
  check: (ws: PersistedWorkspaceFile) => boolean,
  what: string
): Promise<void> {
  await expect
    .poll(
      () => {
        try {
          return check(readWorkspaceFile(home));
        } catch {
          return false;
        }
      },
      { message: `the workspace file never showed: ${what}`, timeout: 10_000 }
    )
    .toBe(true);
}

/** One key of the saved ui blob, untyped — for a spec that waits on a
 *  preference this file's `PersistedUi` subset does not describe. */
export function uiValue(ws: PersistedWorkspaceFile, key: string): unknown {
  return (persistedUi(ws) as Record<string, unknown>)[key];
}

/** How many leaves (dock groups) a serialized grid holds, at any depth. */
export function gridLeafCount(node: PersistedGridNode): number {
  return node.type === 'leaf' ? 1 : node.data.reduce((n, child) => n + gridLeafCount(child), 0);
}

/** How many panels the saved layout's FIRST grid leaf holds — the shape the
 *  "split the saved layout into two groups" recipe reads before rewriting it. */
export function firstLeafViewCount(ws: PersistedWorkspaceFile): number {
  return gridLeafViews(persistedLayout(ws).grid.root.data[0]).length;
}

/**
 * A throwaway folder to point a session at (git-repo optional).
 *
 * Registered for deletion as of #213 — the next `cleanup()` removes it, and
 * every spec that uses this calls `cleanup()` in its `afterEach`. Same
 * signature, same return value: the ~127 call sites need no change.
 *
 * ONE constraint that came with that: call it inside a TEST (or a `beforeEach`),
 * never in `beforeAll` or at module scope. A folder made once and shared by a
 * whole file would be swept by the FIRST test's `cleanup()` and be missing for
 * the second. No spec does this today; a spec that wants a shared fixture
 * directory should make its own and not register it.
 */
export function tempProjectFolder(): string {
  const dir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-proj-')));
  fs.writeFileSync(path.join(dir, 'README.md'), '# e2e\n');
  return dir;
}

/* ---- driving a DIRECT (stream) session -------------------------------------
 *
 * The stream twin of `hookPoster` below, and it exists for the same reason:
 * a spec needs a session in a particular state, and the honest way to get one
 * is to make the CLI produce it rather than to fake the signal.
 *
 * `hookPoster` cannot serve on this transport. A Direct session's permissions
 * ride `can_use_tool` on the control channel, and its permission-classified
 * hook `Notification` is deliberately DROPPED (#313) — so the POST that puts a
 * PTY session into `needs-permission` does nothing at all here. The stimulus
 * that works is a PROMPT: `!perm`, `!tools`, `!bulk` and friends are scripted
 * into the fake CLI (`providers/fake-stream-protocol.ts`), and everything after
 * the prompt is the shipped article.
 */

/** What `launchDirectToolTurn` hands back. The caller owns all three. */
export interface DirectToolTurn {
  /** the launched app, with one seeded Direct session that has run `!tools` */
  app: LaunchedApp;
  /** the project folder — deliberately NOT registered with the sweep yet */
  folder: string;
  /** `path.basename(folder)`, which is the seeded card's title */
  title: string;
}

/**
 * Launch a Direct session and drive a turn of tool calls through it.
 *
 * The setup dance a Direct-lane spec opens with, extracted from the two copies
 * that had it (`stream-feed.spec.ts`, `find.spec.ts`) before a third arrived
 * (#497). Four parts, each of which is load-bearing:
 *
 * 1. **`mkdtemp`, NOT `tempProjectFolder()`** — that one REGISTERS the folder
 *    with the sweep, and a registered folder is deleted by the first
 *    `cleanup()`. For the `serial` groups that share one app across several
 *    tests, that pulls the ground out from under every test after the first.
 *    The caller registers it in `afterAll` instead, the moment it is safe to
 *    sweep — see the closing move below.
 * 2. **No `SWITCHBOARD_TRANSPORT` anywhere** — Direct is the default since
 *    #381, and a spec about the default must not name it.
 *    `SWITCHBOARD_FAKE_PROVIDER: 'stream'` asks for the dual-capable fake and
 *    nothing else.
 * 3. **The Terminal-tab probe** — it really IS Direct. Without it a group could
 *    quietly become a second transcript test that happens to pass.
 * 4. **The `!tools` turn** — real tool calls in the shape the CLI emits them
 *    (`providers/fake-stream-protocol.ts`), and the fake writes the same turn
 *    to a JSONL transcript as the real CLI does in stream mode (S-10). Those
 *    are the two sides anything joining stream to file has to line up.
 *
 * `prefix` is the `mkdtemp` prefix, so name it after the spec: it is what
 * identifies a temp folder that outlived a crashed run.
 *
 * Raises the CALLING hook's timeout to 120s — launching an app and driving a
 * tool turn is most of the runtime of any spec that starts here, and every
 * caller wanted it. Call it first in the hook; a caller that wants a different
 * budget can set its own afterwards.
 *
 * The closing move belongs to the caller, and is exactly:
 *
 * ```ts
 * test.afterAll(async () => {
 *   if (folder) registerTempDir(folder);  // safe to sweep only now
 *   await a?.cleanup();                   // closes the app first, then sweeps
 * });
 * ```
 *
 * …with one exception this function handles itself: if the launch or any probe
 * THROWS, nothing is assigned, so there is no app handle for that `afterAll` to
 * close — and a leaked one wedges `liveApps` above zero, which makes every
 * later sweep in the worker silently no-op. So the failure path does the same
 * two calls here and rethrows. The guards in the caller are for that path: the
 * `afterAll` still runs, with both bindings unset.
 */
export async function launchDirectToolTurn(prefix: string): Promise<DirectToolTurn> {
  test.setTimeout(120_000);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.writeFileSync(path.join(folder, 'README.md'), '# e2e\n');
  const title = path.basename(folder);
  const app = await launchApp({ seedFolder: folder, env: { SWITCHBOARD_FAKE_PROVIDER: 'stream' } });
  try {
    const w = app.window;
    await expect(w.getByText(title).first()).toBeVisible({ timeout: 25_000 });

    // The "it really is Direct" probe was a Terminal-tab round trip: click the
    // tab, read "No terminal for this session", click back. Both the tab and
    // that notice are gone (#873). The claim is not weakened — it is carried by
    // `SWITCHBOARD_FAKE_PROVIDER: 'stream'` above, which is what SELECTS the
    // transport rather than merely observing it, and by the stream-only feed
    // assertion below.
    const box = w.getByPlaceholder(/^Message .+…$/);
    await box.click();
    await box.fill('!tools');
    await box.press('Enter');
    await expect(w.locator('[data-feed-box="bash"]')).toBeVisible({ timeout: 30_000 });
  } catch (err) {
    registerTempDir(folder);
    await app.cleanup();
    throw err;
  }
  return { app, folder, title };
}

/**
 * Submit a prompt to a card BY TITLE, on that card's own transport (P2-E18-14).
 *
 * The SAME IPC the composer uses (`sessions:submitPrompt`), not a test-only
 * channel — so everything from the CLI's stdin onwards is what a user typing
 * into the box drives. The one thing it skips is what the composer does BEFORE
 * that call: §5.8's auto-minimize (`renderer/src/lib/composer.ts`). Deliberate,
 * and it is the point — a spec about a session you are not looking at must not
 * rearrange the screen on the way in.
 *
 * Why it exists rather than typing into the composer: the composer belongs to
 * the card dockview currently has MOUNTED, and half the behaviours worth
 * testing are about a session you are NOT looking at (a hidden card raising the
 * lamp, a focus policy that must not steal the screen, a second session joining
 * a grouped prompt). Typing is still the right stimulus where the card is on
 * screen, and the specs use it there.
 *
 * The live id is resolved per CALL, not snapshotted: a restart mints a new one,
 * and a prompter that had cached the old one would submit into a corpse and
 * report success (`submitPrompt` answers false for an unknown session — hence
 * the throw, which turns that into a named failure instead of a locator
 * timeout thirty seconds later).
 */
/**
 * Stop a stimulus prompt from RENAMING the card (#952).
 *
 * ⚠️ READ THIS BEFORE ADDING ANOTHER PROMPT-DRIVEN FIXTURE. A session's first
 * prompt fills a blank task label with itself (#883's provisional label: the owner's
 * own prompt, cleaned, so a card is not empty through the whole first turn), and a
 * card's §5.11 IDENTITY is its label when it has one. So a fixture that raises a
 * permission with `!perm held.sh` renames the card to `!perm held.sh`, and every
 * spec that asserts a toast, a digest row, an Events row or a rail row NAMES the
 * session — by its folder — starts reading the verb back. It cost a red CI run:
 * `quiet-hours.spec.ts` got `"!perm held.sh — needs permission"` where it wanted the
 * folder.
 *
 * Pinning the label to the folder name first makes the expectation TRUE BY
 * CONSTRUCTION rather than incidentally: it is what an unlabelled card already
 * displays, so nothing on screen changes, and the provisional pass then finds a
 * label present and leaves it alone (it only ever fills a blank).
 *
 * Only the `permissionHolder*` family needs this — they are the fixtures whose
 * prompt is pure stimulus. A spec whose prompt is its SUBJECT wants the real
 * behaviour and must not call this.
 */
async function pinLabelToFolder(a: LaunchedApp, title: string): Promise<void> {
  await a.window.evaluate(async (t) => {
    const cards = await window.switchboard.sessions.cards();
    const card = cards.find((c) => c.title === t);
    if (card) await window.switchboard.sessions.setTaskLabel(card.cardId, t);
  }, title);
}

export function streamPrompter(
  a: LaunchedApp
): (title: string, text: string) => Promise<void> {
  return async (title, text) => {
    const send = await preparedStreamPrompt(a, title);
    await send(text);
  };
}

/**
 * `streamPrompter` with the session lookup done AHEAD of time (#1079).
 *
 * For the spec whose prompt has to land inside a time window. `streamPrompter`
 * spends a round trip finding the card's live session before it sends anything;
 * a caller racing a 500ms window resolves that first, and what is left is ONE
 * round trip between its stimulus and the prompt reaching main.
 */
export async function preparedStreamPrompt(
  a: LaunchedApp,
  title: string
): Promise<(text: string) => Promise<void>> {
  const liveId = await pollAsync(async () => {
    const cards = (await a.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{
      title: string;
      liveId?: string;
    }>;
    return cards.find((c) => c.title === title)?.liveId ?? null;
  }, `no live session for card "${title}"`);
  return async (text) => {
    const accepted = await a.window.evaluate(
      ([id, t]) => window.switchboard.sessions.submitPrompt(id, t),
      [liveId, text]
    );
    if (!accepted) {
      throw new Error(
        `submitPrompt was refused for "${title}" — main declined it, so this card has ` +
          `no live session with a control channel`
      );
    }
  };
}

/**
 * Put a session into `needs-permission` with a REAL held request (#952).
 *
 * ⚠️ THE ONE WAY TO PROVOKE A PERMISSION, and the reason it is a fixture rather
 * than three lines repeated in twenty specs.
 *
 * Until #952 the suite did this by POSTing a `PreToolUse` hook through
 * `hookPoster` and letting the hold path park it. That worked only because the
 * shell-in-a-PTY fake declared no transport, so every test session came up as a
 * PTY — which is not how a real session has worked since #381 made Direct the
 * default. `PreToolUse` is no longer registered at all, and a permission
 * `Notification` is dropped before it can move a badge (#313), so neither hook
 * route can raise this state any more.
 *
 * `!perm` makes the fake CLI issue a real `can_use_tool` control request, which
 * is what a permission IS on this transport: it carries a `decision_reason`, it
 * is held by `StreamPermissions`, and answering it goes back to the CLI.
 *
 * WHAT CALLERS MUST KNOW, because it differs from the nudge it replaces: this
 * request is genuinely HELD. It does not clear itself when the next status
 * arrives — it has to be ANSWERED (click Allow/Deny, or `sessions:decidePermission`).
 * A spec that used the Notification's transience to get back to a calm state
 * needs to answer first. `hookPoster` is still the right tool for every OTHER
 * status event: the hook listener remains the status channel, and `Stop` is still
 * the done authority (S-06).
 */
export function permissionHolder(
  a: LaunchedApp
): (title: string, marker?: string) => Promise<void> {
  const prompt = streamPrompter(a);
  return async (title, marker = 'held.sh') => {
    await pinLabelToFolder(a, title);
    await prompt(title, `!perm ${marker}`);
  };
}

/**
 * `permissionHolder`, for a CLI that KEEPS STREAMING after it asks (#1258).
 *
 * The real one does: a message can carry several tool calls, and the request
 * for the first arrives while the rest is still streaming. `!perm` asks and
 * goes quiet, which is why every count of "a held approval" was green against
 * a build that showed nothing. See `!permstream` in `fake-stream-protocol.ts`.
 */
export function streamingPermissionHolder(
  a: LaunchedApp
): (title: string, marker?: string) => Promise<void> {
  const prompt = streamPrompter(a);
  return async (title, marker = 'held.sh') => {
    await pinLabelToFolder(a, title);
    await prompt(title, `!permstream ${marker}`);
  };
}

/** The same for a QUESTION: `!askstream` asks, and the stream goes on (#1258). */
export function streamingQuestionHolder(a: LaunchedApp): (title: string) => Promise<void> {
  const prompt = streamPrompter(a);
  return async (title) => {
    await pinLabelToFolder(a, title);
    await prompt(title, '!askstream');
  };
}

/**
 * Raise a BASH permission carrying `command` verbatim.
 *
 * For the claims that need a real command string in the held request: the OS
 * toast's body is built from what main is holding, and batching groups two
 * sessions that asked for the SAME thing. See `!permbash` in
 * `fake-stream-protocol.ts`.
 */
export function permissionHolderBash(
  a: LaunchedApp
): (title: string, command: string) => Promise<void> {
  const prompt = streamPrompter(a);
  return async (title, command) => {
    await pinLabelToFolder(a, title);
    await prompt(title, `!permbash ${command}`);
  };
}

/**
 * Raise an EDIT permission, whose input has the old/new pair the bar diffs.
 *
 * `permissionHolder`'s sibling. `!perm` raises a `Write` — one `content` field,
 * one pane — which is the right shape for "is a permission being held"; this is
 * for the tests whose subject is what the bar SHOWS you before you approve it.
 * See `!permedit` in `fake-stream-protocol.ts` for why the fake needed a second
 * verb rather than a wider first one.
 */
export function permissionHolderEdit(
  a: LaunchedApp
): (title: string, marker?: string) => Promise<void> {
  const prompt = streamPrompter(a);
  return async (title, marker = 'one') => {
    await pinLabelToFolder(a, title);
    await prompt(title, `!permedit ${marker}`);
  };
}

/**
 * Answer every permission this app is holding, without going through the bar.
 *
 * The companion to `permissionHolder`, and needed because a held request does NOT
 * clear itself: a spec that raises one and then asserts a CALM state has to
 * answer it. Clicking Allow is the right thing when the bar is what is under
 * test — but many specs raise a permission on a card that is not the focused
 * one, where no bar is on screen to click, and their subject is a lamp, a count
 * or a toast rather than the bar itself.
 *
 * Goes through `sessions:decidePermission`, which is the SAME path the bar's own
 * button takes (`sessions/ipc.ts` hoists it so the bar, the batch band, the
 * Events row and the OS toast all share one decision path) — so this is not a
 * back door, it is the same door without the pixels.
 *
 * Returns how many it answered, so a caller can assert it really had something
 * to answer rather than passing on an empty list.
 */
export async function answerHeldPermissions(
  a: LaunchedApp,
  decision: 'allow' | 'deny' = 'allow'
): Promise<number> {
  return a.window.evaluate(async (d) => {
    const held = (await window.switchboard.sessions.pendingPermissions()) as Array<{
      requestId: string;
    }>;
    for (const r of held) await window.switchboard.sessions.decidePermission(r.requestId, d);
    return held.length;
  }, decision);
}

/** `poll`, for a check that has to await something. */
export async function pollAsync<T>(
  fn: () => Promise<T | null>,
  what = 'poll timed out',
  timeoutMs = 25_000
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(what);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/* ---- driving the REAL hook listener ---------------------------------------
 * Specs that need a session in a particular attention state play the CLI's
 * part: POST the hook event the CLI would have sent, with that session's own
 * token. Nothing is mocked between the state machine and the UI. */

export function findFile(root: string, name: string, depth = 6): string | null {
  if (depth < 0) return null;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    const full = path.join(root, e.name);
    if (e.isFile() && e.name === name) return full;
    if (e.isDirectory()) {
      const hit = findFile(full, name, depth - 1);
      if (hit) return hit;
    }
  }
  return null;
}

/** every session's token file, keyed by the session id its directory is named for */
export function findTokens(root: string, depth = 6): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string, left: number): void => {
    if (left < 0) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isFile() && e.name === 'hook-token') {
        out.set(path.basename(dir), fs.readFileSync(full, 'utf8').trim());
      } else if (e.isDirectory()) {
        walk(full, left - 1);
      }
    }
  };
  walk(root, depth);
  return out;
}

/**
 * Retry a SYNCHRONOUS check until it answers truthily. `pollAsync`'s twin, and
 * implemented in terms of it rather than beside it: two ten-line copies of the
 * same loop in one file is how the argument orders drift apart, and a caller
 * who passed the timeout to the wrong parameter would get a 25-second wait with
 * a nonsense message instead of a type error.
 */
export async function poll<T>(fn: () => T | null, timeoutMs = 25_000): Promise<T> {
  return pollAsync(() => Promise.resolve(fn()), 'poll timed out', timeoutMs);
}

/**
 * A poster that sends hook events to a card BY TITLE. Waits for the listener
 * to come up and for `expectSessions` tokens to appear, then resolves the
 * live-session-id -> card-title mapping the same way the Events panel does.
 */
export async function hookPoster(
  a: LaunchedApp,
  expectSessions = 1
): Promise<(title: string, body: Record<string, unknown>) => Promise<string>> {
  const logFile = await poll(() => {
    const f = findFile(a.home, 'switchboard.log');
    return f && fs.readFileSync(f, 'utf8').includes('hook listener up') ? f : null;
  });
  // The LAST listener, not the first. The log is appended to across launches
  // and a spec that relaunches into the same home (twoGroups, every persistence
  // test) leaves a dead port at the top of the file — posting to it fails with
  // ECONNREFUSED and looks like a product bug rather than a stale read.
  const ports = [...fs.readFileSync(logFile, 'utf8').matchAll(/"msg":"hook listener up".*?"port":(\d+)/g)];
  const port = Number(ports[ports.length - 1][1]);
  const tokens = await poll(() => {
    const t = findTokens(a.home);
    return t.size >= expectSessions ? t : null;
  });
  const cards = (await a.window.evaluate(() => window.switchboard.sessions.cards())) as Array<{
    title: string;
    liveId?: string;
  }>;
  const titleFor = new Map<string, string>();
  for (const c of cards) if (c.liveId) titleFor.set(c.liveId, c.title);

  return async (title, body) => {
    const sid = [...tokens.keys()].find((k) => titleFor.get(k) === title);
    if (!sid) throw new Error(`no live session for card "${title}"`);
    const r = await fetch(`http://127.0.0.1:${port}/hook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-switchboard-token': tokens.get(sid)! },
      body: JSON.stringify(body),
    });
    return r.text();
  };
}

/**
 * Set one of the two per-session settings on the "…" menu of the card that is
 * in front: `card-policy` (on submit) or `card-focus-policy` (when it needs
 * you). `value` is the setting's own name, or `default`.
 *
 * They were ticked lists on the left list's right-click menu until #1168
 * moved them to the session's own card, so a spec that sets one has to bring
 * that session to the front first (click its row) and then call this.
 */
export async function setOnFrontCard(
  w: Page,
  which: 'card-focus-policy',
  value: string
): Promise<void> {
  await w.locator('.dv-active-group').getByTestId('card-menu-button').click();
  await w.getByTestId(which).selectOption(value);
  await expect(w.getByTestId(which)).toHaveValue(value);
  // the menu stays open on a change (the choice is shown where it was made),
  // so it is closed here, the way a person would
  await w.getByTestId(which).focus();
  await w.keyboard.press('Escape');
  await expect(w.getByTestId('card-menu')).toHaveCount(0);
}

/** What the front card's "…" menu says the setting is. Leaves the menu
 *  closed. (It held two until #1485 removed "On submit".) */
export async function readOnFrontCard(
  w: Page,
  which: 'card-focus-policy'
): Promise<string> {
  await w.locator('.dv-active-group').getByTestId('card-menu-button').click();
  const value = await w.getByTestId(which).inputValue();
  await w.getByTestId(which).focus();
  await w.keyboard.press('Escape');
  await expect(w.getByTestId('card-menu')).toHaveCount(0);
  return value;
}
