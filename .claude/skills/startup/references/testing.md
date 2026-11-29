# Testing — switchboard.ai

**Corrected 2026-09-08:** this file opened with *"Current phase (Spike 01): no
test suite"* until then, immediately above two thousand lines describing three
test layers, a CI matrix and five check scripts. Spike 01 closed at 8/8 and
Phase 1 is long done; the suite is ~7,200 unit tests, Playwright e2e, and the
`check:*` family. The paragraph below is what survived of the original.

**Spike items are findings-driven** — a `spike/probes/<issue#>/` item's "done
when" is an observable behavior plus a written findings note, verified by
driving the real thing (spawn a real `claude` session, trigger a real hook,
watch a real transcript) and recording what happened, numbers included. That is
still how a new probe works; it is no longer how the project works.

**The three test layers (run all before calling an item done):**

1. **Unit — `npm test` (vitest).** Services and pure logic: SessionManager
   state machine, TranscriptWatcher tolerant parsing + plan/usage extraction,
   GitService output parsing, token/theme/usage utilities. No Electron, no CLI.
2. **Local live checks — `npm run check:*`.** Integration proofs that need
   something the unit job does not have — a logged-in CLI, or a BUILD. Run the
   relevant one when you touch that subsystem. **Every check is either in CI or
   recorded as local-only with a reason (#182)** — `src/main/check-scripts.test.ts`
   fails the build if a new one is neither:

   | Check | Where it runs | Why |
   |---|---|---|
   | `check:pty` (12 concurrent PTYs) | **CI**, all 3 OSes | no login, no tokens |
   | `check:fake-stream` (P2-E18-04: the compiled stream-json fake over real pipes) | **CI**, all 3 OSes | no login; needs `npm run build` first |
   | `check:adapter` (spawn + `--resume`) | local only | two real `-p` turns — **spends subscription tokens** |
   | `check:hooks` (hook-driven status) | local only | a real interactive session + a real Write tool call — **spends tokens** |
   | `check:transcripts` (usage extraction) | local only | a real `-p` turn, then parses the CLI's own transcript — **spends tokens** |

   **All five guard their bundle (#298).** A check script execs
   `out/main/<name>-check.js` directly and never builds, so it had #286's trap
   exactly: a check failing against last hour's bundle reads like a regression
   in the code you just wrote. They all run through
   `scripts/run-electron-node.js`, which calls the bundle guard (below) before
   it spawns anything under `out/` — one wiring, so a sixth check script gets it
   free and `check-scripts.test.ts` fails if one ever bypasses the runner. It
   guards **that check's bundle plus `out/main/index.js`** (where the build
   identity is baked), NOT the renderer — a half-built renderer is nothing to
   `check:pty`. **Run `npm run build` first**, or the check refuses with the
   command to paste.

   The three local-only ones can never be wired in: a runner has no
   subscription login, and the only ways to give it one (an API key, or
   spending Dan's tokens per PR) are hard constraints we do not cross. Re-run
   them by hand when you touch adapters, hooks, or transcripts — that is the
   whole safety net for those three, so it is not optional.
   *Why this layer exists for the stream work:* the unit job does not build, so
   anything asserting on a compiled entry point could only skip there — and a
   test that silently does not run is worse than none. `check:fake-stream`
   caught a real bug the unit tests structurally could not: the adapter is
   bundled into `out/main/chunks/`, so a `__dirname`-relative path to a rollup
   ENTRY resolved one directory too deep.
3. **E2E — `npm run e2e` (Playwright + Electron).** Drives the REAL app window
   headlessly — this is how we verify UI without a human ("Dan eyeball"):
   - Harness: `e2e/fixtures/app.ts` launches the built app fully isolated (temp
     HOME, so it never touches the real `~/.claude.json` or workspace) with the
     **fake provider** (`SWITCHBOARD_FAKE_PROVIDER=1`) — a shell-in-a-PTY, so
     tests need no `claude` login and run in CI.
   - **There are TWO fakes, one per transport (P2-E18-04).**
     `SWITCHBOARD_FAKE_PROVIDER=1` is the original shell-in-a-PTY and is what
     every pre-E18 spec uses. `=stream` selects the **stream-json fake**
     (`providers/fake-stream.ts` + the compiled `fake-stream-cli.js`), which
     speaks NDJSON and answers `can_use_tool` control requests. Distinct VALUES
     of one variable, not two variables, so the modes cannot both be on and race
     to register the same `claude-code` id. Stream-mode e2e arrives with
     P2-E18-08, when a stream session can first be created from the UI.
   - Seed a session with `launchApp({ seedFolder })`; assert on chrome (theme,
     pseudo-locale, autonomy), the card header (usage strip, git, plan chip),
     the live terminal (type a command → see output), pop-out (a second OS
     window opens), and the rail.
   - `npm run e2e` builds first; `npm run e2e:only` **does NOT** — it runs
     against whatever is already in `out/`; `npm run e2e:headed` (builds) /
     `e2e:ui` (does not) for debugging. **`e2e:only` is not "the full suite" —
     it is the full suite against the LAST BUILD.**
   - **The stale-bundle guard (#286, extended #298, #329).**
     `scripts/bundle-guard.js` runs ahead of everything that executes `out/`
     without building it — **every Playwright invocation** and all five
     `check:*`. It
     prints the build identity baked into `out/main/index.js` (which SHA, which
     branch, how old) and **exits 1** when any bundled source under `src/` — or
     `electron.vite.config.ts` / `package.json` / `package-lock.json` — is newer
     than `out/`. Editing a spec, a `*.test.ts` or a doc does not trip it; those
     are not bundled. It exists because testing an edit against the previous
     build fails in a way that reads exactly like a logic bug, and did (#253,
     and P2-E15-15's original hand-test). Escape hatch:
     `ALLOW_STALE_BUNDLE=1` (warns, then runs; `$env:ALLOW_STALE_BUNDLE=1` in
     PowerShell — #286's `E2E_ALLOW_STALE` still works). A missing `out/` fails
     regardless — there is nothing to test. **The failure message names the
     command you actually typed** (read off npm's `npm_lifecycle_event`), so it
     stays pasteable.
   - **For Playwright it runs from `globalSetup`, not from a package.json
     script (#329).** It used to hang off `e2e:only` and `e2e:ui`, which left
     every invocation that goes round npm — `npx playwright test`, a single
     spec, an IDE run button, the real-claude lane below — building nothing and
     guarded by nothing. #315's worker lost **nine minutes and eight confusing
     failures** to exactly that. `playwright.config.ts` now names
     `scripts/e2e-global-setup.js`, which Playwright runs once before any
     worker starts (in UI mode too, via the test server's `runGlobalSetup`), so
     a stale `out/` fails in ~2s with the guard's report and **no spec runs**.
     Those two npm scripts no longer call the guard themselves — one seam, one
     banner. `npm run e2e` is unchanged and is still the blessed path: it is
     the one that BUILDS, so there the pre-flight is a stamp (which SHA these
     tests actually tested, ~40ms) rather than a gate.
   - **It also flags a FOREIGN `out/` (#298)** — baked branch vs. the branch of
     the checkout, resolved the same way `probeBuildIdentity()` resolves it
     (including GitHub's env fallback, so CI's detached HEAD does not
     false-positive). That one is a printed **NOTE, never a failure**: mtimes
     are proof, a branch name is a hint, and `npm run build` then `git checkout
     -b` leaves a correctly-built bundle stamped with the old branch.
   - **It compares mtimes, so any git operation that rewrites files — rebase,
     `checkout`, `stash pop`, merge — trips it even when the content is
     identical.** The answer is `npm run build`, not `ALLOW_STALE_BUNDLE=1`.
     Never bake the override into a runbook or a worker prompt: a guard that is
     always overridden is a guard that is not there.
   - **Run it on another monitor: `SWITCHBOARD_E2E_MONITOR=<n>` (#479).** Local
     runs otherwise pop ~160 app windows onto the screen you are working on.
     **Monitor 1 is always the primary**; 2..N are the rest, in whatever order
     Electron reports them — so `=2` is always a screen that is not your main
     one. **Or name it by position: `=left` / `=right` / `=above` / `=below`**
     (the nearest screen that way from the primary) — this survives a monitor
     detaching, where a number quietly starts pointing at a different screen.
     **Unset, the fixture does not ask the app a question**; an index past
     the end, or a direction with no screen that way (a single-display machine,
     i.e. every CI runner), reads the display list and then moves nothing —
     the suite runs on the primary as before.
     **Set it ONCE per machine in `~/.switchboard-e2e.env`** (one
     `SWITCHBOARD_E2E_MONITOR=right` line; `#` comments allowed): the fixture
     reads that file whenever the env var is absent, so every worktree and
     every worker shell on the machine honours it without exporting anything
     (added 2026-10-17 — Dan's three-monitor desktop, where workers' shells
     never carried the var and the suite kept landing on his working screen).
     The env var, when present, wins — an exported EMPTY value is the explicit
     "off". To list your screens in the fixture's numbering, run a one-off
     Electron script that prints `screen.getPrimaryDisplay()` first and then
     `getAllDisplays()` minus it (`.claude/work_files/list-displays.js` was one). Windows a spec places itself go through
     `onTestDisplay()` from `e2e/fixtures/app.ts`, which is a no-op when the
     switch is off. **No spec is exempt** — the audit's one candidate,
     `reconnect.spec.ts`, was measured rather than assumed and is
     display-independent; the numbers are in its header. On its own it does not
     stop the focus theft — activating a window grabs the keyboard however far
     away it is. The next key does.
   - **Keep the keyboard: `SWITCHBOARD_E2E_NO_ACTIVATE=1` (#1332).** Same
     rules as the monitor key: env var if present (empty = explicit off), else
     a `SWITCHBOARD_E2E_NO_ACTIVATE=1` line in `~/.switchboard-e2e.env`;
     `1`/`true`/`on`/`yes` turn it on. The fixture passes it to the app, whose
     main process (non-packaged builds only — `src/main/window-activation.ts`)
     then shows every window with `showInactive()` and turns its own raises
     (second launch, `app:raisePopout`, `app:raiseMain`, a toast click) into
     show-without-activating; popouts are created hidden AND `focusable:
     false`, because dockview activates them from the renderer
     (`popoutWindow.focus()`), which no main-process seam sees. Off — every CI
     run — the variable is not even in the child's environment. The suite
     needs nothing from the OS for almost every spec (CDP drives keys and
     mouse; focus emulation pins `document.hasFocus()`). What does change is
     `BrowserWindow.isFocused()`: false from launch to close, so the app
     correctly reads "away". A spec whose PRECONDITION is "the user is in this
     window" calls **`bringToFront(a, 'main' | 'popout')`** — real `focus()`,
     re-issued until `isFocused()` holds — and says so in its header; a spec
     that TESTS an activation launches with `[E2E_NO_ACTIVATE_ENV]: ''`
     (`popout-raise`). Never make the app pretend to be focused.
     **Measured (2026-10-17, 50 ms `GetForegroundWindow` watcher, window class
     logged):** a normal run takes the foreground once per launch; a quiet run
     only in (a) the two specs above, and (b) the app's own `window.confirm()`
     boxes, which Electron draws as native `#32770` dialogs that activate even
     while Playwright answers them over CDP (~70 ms each, ~10 per run:
     `popout-dock-back`, `popout-surfaces`, the close/suspend confirms). There
     is no non-activating form of either, nor of `maximize()` (no spec seeds a
     maximized window). Windows' foreground lock refuses most of these while
     you are actively typing elsewhere — one whole quiet run saw none at all.
     Side effect: because the app is "away", its WHEN_AWAY rules fire —
     **silent OS toasts** appear on the primary screen during a quiet run.
   - **A lost reply from the main process is handled by the fixture (#1343).**
     An `app.evaluate` can come back as CDP "Promise was collected", which
     Playwright reports as "Execution context was destroyed, most likely
     because of a navigation". The main process never navigates. #1332 blamed
     geometry changes. #1343 measured something else: every lost reply lines
     up with a burst of main-process GCs right when `launchApp` returns. A
     dense probe saw it in all four combinations of quiet launch and monitor
     move; the quiet launch plus the monitor move just lines a spec's first
     call up with the burst. In every case logged, the function had run and
     only its answer was lost. So `launchApp` wraps `a.app.evaluate`
     (`keepRepliesAlive` in `e2e/fixtures/app.ts`): a function passed to it
     runs exactly once, the main process keeps its answer for a moment, and a
     lost reply is recovered by reading that answer back. Nothing to do in a
     spec. What it cannot protect it refuses (#1355): a string expression or
     `app.evaluateHandle` on a launched app throws at once, so always pass a
     function. (`Page.evaluateHandle` in the renderer is unaffected.)
     `retryLostReply` is fixture-internal now; never wrap a spec call in it.
   - **Going AWAY in a spec: `blurApp(a)`, never a bare `blur()` (#538).**
     Every `WHEN_AWAY` rule (toast, voice, push) is gated on no window of ours
     being focused, and `BrowserWindow.blur()` is a fire-and-forget command the
     window manager can DROP — deactivating means handing the foreground to the
     next window in the Z-order, and on a loaded machine that neighbour is often
     one mid-destruction. Measured: the blur normally lands in **1-5 ms**, and
     the one repeat that failed never landed at all, so the spec sat out its
     whole 15 s waiting for a state change already lost (this was #538, and four
     more specs carried the same idiom). `blurApp` **re-issues** the blur every
     attempt, covers **every** window (`visibilityAcross` means one focused
     popout holds the whole app), and **throws** rather than letting a spec go
     on to prove its rule fired for a reason it did not have. A longer timeout
     is never the answer here — it cannot deliver a message nobody re-sent.
   - **Add an e2e test for every new user-facing surface.** If a feature can
     only be checked by looking at the window, it needs an e2e test — not a
     PROGRESS "[Dan eyeball]" note.
   - **`e2e/` holds BOTH runners, split by extension (#230).** `*.spec.ts` is
     Playwright (`playwright.config.ts` pins `testMatch` to it — its default
     would swallow `*.test.ts` too); `*.test.ts` is **vitest**, and today means
     the fixture's own unit tests (`e2e/fixtures/app.test.ts`, which mocks
     Playwright's launcher to reach `launchApp`'s launch-FAILURE reaping — a
     branch no spec can take on purpose). Both configs have to agree, so if you
     ever move that line, move it in both. A vitest test named `*.spec.ts`, or a
     spec named `*.test.ts`, is silently ignored by the runner you meant.

**i18n in a component test: `initI18nForTests()`, and nothing else (#380).**
A test that renders anything translated calls `await initI18nForTests()` from
`src/renderer/src/i18n/test-i18n.ts` — one line, in `beforeAll`/`beforeEach`.
It calls the app's OWN `configureI18n`, so the harness cannot be configured
almost-like the app. **Hand-rolling `i18next.use(...).init(...)` in a test is
now a test FAILURE** (`i18n/test-i18n.test.ts` scans `src/` and `e2e/` for it,
three ways). Why it is worth a ban: the app installs `i18next-icu`, and an
`i18nFormat` plugin REPLACES i18next's own `{{…}}` interpolator rather than
adding to it. One harness had quietly dropped ICU, where mustache still works
— so #207's `{{file}}` passed its component test and would have shown a user
the literal braces. `i18n/locales.test.ts` guards the other half (no `{{` may
appear in `en.json`; write ICU's `{file}`). Renders-but-never-initialises is
the same defect wearing a hat: every label comes back as its own key, and an
assertion written against what it saw then pins the key
(`feed-blocks.a11y.test.tsx` had one).

**Temp directories: make them through the registry, and know that the test run
now DELETES (#213, #354, #360).** Tests and e2e fixtures scratch in the OS temp
dir, and a `rmSync` at the end of a test body is skipped by the assertion that
throws above it — which is exactly when the leak happens. So register what you
make: `tempDir('sb-<slug>-')` from `src/test-temp-dirs.ts` (unit) or
`registerTempDir(...)` from `e2e/fixtures/app.ts` (e2e), and teardown takes it
even when the test failed. **An UNREGISTERED `fs.mkdtempSync` plus your own
teardown is not the same thing** — it works right up until the hook that cleans
it up is skipped, and then it leaks silently — so there is no reason to write
one; #360 moved the last unit-test files (`src/**` and `scripts/**`) onto the
registry. In e2e the blessed form is `registerTempDir(fs.mkdtempSync(...))`:
the call stays, the result goes on the registry. That stopped the flow; it left
~115,000 `sb-*` directories on the machines that ran the older builds.

- **`npm test` and `npm run e2e` both sweep before they run a test** (#354,
  #360). `vitest.config.ts` → `globalSetup` → `scripts/vitest-global-setup.js`,
  and `playwright.config.ts` → `globalSetup` → `scripts/e2e-global-setup.js`,
  which runs the stale-bundle guard first and sweeps only if the run is going
  ahead. Both call the same `sweepBeforeTests` in
  `scripts/sweep-temp-orphans.js`: time-budgeted to ~2 s
  (~2,500 directories), silent when there is nothing to do. It only ever
  removes direct children of the temp dir whose names have `mkdtemp`'s shape
  (`sb-<slug>-XXXXXX`), that are real directories, and that are **more than
  24 h old** — that age floor is the entire concurrency story, so nothing a
  live suite, an e2e run or a `check:*` probe made is ever in range.
- **`npm run sweep:temp`** is the same code with no budget, for a backlog.
  `npm run sweep:temp -- --dry-run` counts without deleting (note the `--`).
- **`SB_SKIP_TEMP_SWEEP=1 npm test`** turns it off, for `npm run e2e` too
  (house `isOn` semantics —
  `true`/`yes`/anything non-empty that is not `0`/`false`/`no`/`off`). Use it
  when you deliberately need old `sb-*` directories to survive a run.
- **A new prefix needs nothing** — the sweeper matches by shape, not by a list.
  A scratch directory made WITHOUT `mkdtemp`'s random suffix is never swept,
  and never cleaned up either.
- The sweep is **test infrastructure on purpose**. Nothing that ships makes an
  `sb-*` directory, so putting it in the app would mean the shipped product
  deleting folders it never created on a user's machine. Full reasoning in
  `scripts/sweep-temp-orphans.js`'s header.

**Fake timers: install them freely — the run hands the clock back for you
(#439, #441).** `vi.useFakeTimers()` is a **no-op when a clock is already
installed**, so a `beforeEach` that only installs re-uses the previous test's
clock *and its pending queue* — those timers then fire inside the next test.
That is #439: `composer.test.ts` armed its 75 ms CR, ended before flushing, and
the stray PTY write landed in an unrelated case (measured on the guardless
file: **7** timers carried across one boundary). Since #441 an `afterEach` in
`src/test-setup.ts` clears the queue and uninstalls the clock after **every**
test in the run — it also undoes a lone `vi.setSystemTime`, which mocks `Date`
without faking timers.

- **You do not need to hand the clock back for the next test's sake.** Restore
  inside a test only when *that* test wants real time again (e.g.
  `transcripts/watcher.test.ts` freezes `Date` for the first half of a case,
  then runs the second half on the real clock). Existing `try { … } finally {
  vi.useRealTimers(); }` blocks are fine — the net is a backstop, not a reason
  to strip explicit teardown.
- The net runs **after** a file's own `afterEach` hooks (`sequence.hooks`
  defaults to `"stack"`, and a setup file registers first), so teardown that
  needs the fake clock still has it.
- `src/test-fake-timers.test.ts` pins the invariant with two deliberately
  order-dependent cases: one arms a timer and walks away, the next proves it
  starts on a real clock, with an empty queue, and that the stray never fires.

**CI (GitHub Actions), every PR:** `build` job = lint + typecheck + unit +
build + check:fake-stream + check:bus on Windows/Linux (macOS dropped 2026-11-29, #1676); e2e =
Playwright on Windows + Linux (xvfb), as **two shards per OS** (#1675):
`e2e shard N/2 <os>` runs `playwright test --shard=N/2` (Playwright cuts the
files, in order and kept whole, into ranges of roughly equal test count), and
the required `e2e <os>` check is a gate that passes only when both of that OS's
shards succeeded. A red gate means: open the red shard check for the failure;
its failure artifact is named `playwright-report-<os>-shard-<n>`. To reproduce
one shard locally: `npm run build && npx playwright test --shard=1/2`.
Non-code PRs skip the heavy steps (see `changes` in `ci.yml`). Red CI blocks
merge.

**Opt-in REAL-claude e2e lane (local only, 2026-07-22):**
`npm run build && SWITCHBOARD_REAL_E2E=1 npx playwright test e2e/real-claude.spec.ts`
— it builds nothing of its own, and since #329 the pre-flight will stop you
rather than let you debug a real model turn against last hour's bundle. Copies
the machine's claude credentials into the isolated temp home and drives a
real model turn through the Session tab (composer → response blocks). Skipped
everywhere else; CI stays fake-provider.

**The local pre-commit gate MUST mirror the CI matrix:** `npm run lint &&
npm run typecheck && npm test && npm run build && npm run e2e`. Skipping
`typecheck` locally shipped 6 TS errors to CI on 2026-07-21 — electron-vite's
build does not run tsc strict checks; only `npm run typecheck` does.

**`npm run typecheck` is THREE tsc projects, and every TypeScript source file
must be in one of them (#234):**

| Project | Covers |
|---|---|
| `tsconfig.node.json` | `src/main`, `src/preload`, `src/shared`, `src/build`, `electron.vite.config.ts`, `vitest.config.ts`, `src/test-setup.ts`, `src/test-fake-timers.test.ts` |
| `tsconfig.web.json` | `src/renderer`, `src/shared`, `src/preload/index.ts` |
| `tsconfig.e2e.json` | `e2e/**` (BOTH runners' files), `playwright.config.ts`, `src/renderer/src/env.d.ts` |

(`scripts/**/*.js` is JavaScript and checked by no `tsc` — that would need
`allowJs`. Its vitest tests are the safety net there.)

A file in no project is checked by NOTHING — eslint's default preset is not
type-aware, so a type error there reaches `main` silently. That was `e2e/`'s
state until #234: switching it on surfaced **16 standing errors** — 14 from
`Window.switchboard` being undeclared (13 `page.evaluate` bodies plus the
implicit-`any` callback that followed), and 2 real ones (a closure that lost a
narrowing, an `HTMLElement` annotation that could not hold Playwright's
`SVGElement | HTMLElement`). Adding a new top-level source directory means
adding it to a project (or adding a project and appending it to the `typecheck`
script **and** `tsconfig.json`'s `references`). The e2e project pulls in
`src/renderer/src/env.d.ts` for the `Window.switchboard` global, since every
`page.evaluate` body is checked as renderer code; it also needs the `DOM` lib
alongside `node` types for the same reason.

**eslint has two tiers, and `e2e/` is the only tree on the upper one (#245).**
Everything else gets `tseslint.configs.recommended`, which is NOT type-aware.
`e2e/**/*.ts` and `playwright.config.ts` additionally extend
`recommendedTypeChecked`, pointed at `tsconfig.e2e.json` — the same project
`typecheck` uses, so lint and tsc see one program. A spec's assertion is only as
good as the types under it: an `any` leaking out of a boundary makes
`expect(x.foo).toBe(...)` compile no matter what `foo` is.

Turning it on surfaced **83 errors across 21 files** (32
`no-unsafe-member-access`, 29 `require-await`, 16 `no-unsafe-assignment`, 6
stragglers), all fixed with **zero disables**. Two lessons worth keeping:

- The `any` came from **`JSON.parse`**, not `page.evaluate` as #234 assumed —
  six specs each re-describing a corner of `workspace.json` inline. It now has
  one typed reader in `e2e/fixtures/app.ts` (`readWorkspaceFile` /
  `persistedLayout` / `persistedUi` / `gridLeafViews`, plus the
  `Persisted*` interfaces). Read the workspace file through those; do not
  re-parse it in a spec. The one other `any` source is Electron's
  `webContents.executeJavaScript`, typed `Promise<any>` and not generic —
  narrow it at runtime (`String(...)`), don't cast.
- 25 of the 29 `require-await` were the same stub,
  `dialog.showOpenDialog = async () => ({...})`. Write
  `() => Promise.resolve({...})`: identical at runtime, and `async` with no
  `await` in it is a lie about the function.

If a rule ever genuinely cannot be satisfied, an inline disable needs a comment
saying why — `e2e/` currently has exactly one (`no-require-imports`, predating
this), and `grep -rn "eslint-disable" e2e/` is the check.

**Rules:**
- Never report half-working code as done — record blockers in PROGRESS.md with
  failing output.
- When there's a runtime surface, run the app and see the change work; tests
  alone don't count as verification.
- The tolerant-parser tests must include garbage/unknown-schema lines — the
  transcript format is an unofficial contract that WILL drift (OQ #3).
