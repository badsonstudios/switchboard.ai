# Issue 2041 — where a session switch's time goes

**Probes:** `spike/probes/2041/session-switch.spec.ts` (the switch, on the #740 /
#1035 harness) and `spike/probes/2041/hidden-frame.cjs` (the instrument, in
plain Electron).
**Machine:** the dev desktop, Windows 11, 12 logical cores. Whole-machine CPU
busy before each launch read **15.6–27.2%** (background load; logged per launch
as `P2041LOAD`).
**Conditions:** fake `stream` CLI (no real Claude turn), 4x CPU throttle via CDP
`Emulation.setCPUThrottlingRate` standing in for the laptop, the default layout
(every card a tab in one place, one on screen). Cards filled with five
`!bulk 200` turns each, i.e. at the 1,000-block feed cap. A switch is a real
click on a Sessions-list row, dispatched in-page and timed the way the app times
it: click, the next `requestAnimationFrame`, one task after it.
**Builds:** `main` at 34202b7d, and the same plus this item's fix. Before/after
runs swap `out/` per launch, alternating which build goes first.

---

## Verdict

The reported numbers are two different things.

1. **The worst case (103 s) is not work. It is time the window spent hidden.**
   The app's own `session-switch` sample could not tell the two apart. Fixed.
2. **The switch itself costs 190–280 ms at 4x** with full cards, about a
   quarter of that unthrottled, and it grows with the number of open cards.
   The part that grew with cards was cheap to remove and is removed (−18% at
   eight full cards). The rest is spread over three costs, none cheap; two
   issues are filed.

Issue 1007's p95 of 3.2 s is not reproduced by switch work on an idle app: the
slowest of 576 measured switches here (both sweeps) was 363 ms at 4x. What is left to explain
it is the hidden-window artifact (now dropped) and a renderer already saturated
by streaming replies, which is issue 1013's ground, not a switch cost.

---

## 1. The instrument: hidden time filed as a switch (fixed)

`measureToPaint` dropped a sample only when the window was hidden *at the moment
it resolved*. But Chromium runs no `requestAnimationFrame` callback while a
window is minimised or covered, so the frame being waited for arrives only once
the window is back, and by then it is visible. The check could almost never
fire.

`hidden-frame.cjs`, Electron 43.1.1, the app's measuring pattern armed in each
state, window restored after 5 s:

| Case | Visibility when armed | Frame arrived after | Visibility when resolved |
|---|---|---|---|
| visible | visible | 1 ms | visible |
| minimised | hidden | **5,012 ms** | visible |
| covered by another window (a raised popout) | hidden | **5,050 ms** | visible |
| armed, then minimised in the same tick | visible | 1 ms | visible |

So a switch asked for while the window was minimised or covered (a toast, a
mention link, the attention jump, a session raised in a popout) recorded the
whole time away. 103 s has exactly that shape.

**Fix:** the sample is dropped if the window was hidden when it began or went
hidden before the paint (`lib/perf.ts`); the tier-2 keystroke sampler has
followed the same rule since #923. `perf.paint.test.ts`, 5 tests, 3 of them red
on the old code.

**The e2e harness cannot see this.** Under Playwright the page never goes hidden
(minimised: `visibilityState` stayed `visible`, no `visibilitychange`, frames
kept coming), which is why the plain-Electron script exists.

## 2. The switch, measured

Baseline, `main`, 2 launches x 24 switches per row (48 switches):

| Cards x feed | Blocks shown | Frame p50 | Script p50 | **Paint p50** | Paint p90 | Paint max |
|---|---|---|---|---|---|---|
| 2 x empty | 0 | 37.9 | 70.5 | **107.0** | 122.6 | 158.0 |
| 2 x full | 1,000 | 87.3 | 102.3 | **188.9** | 224.3 | 317.2 |
| 4 x full | 1,000 | 101.1 | 119.2 | **217.2** | 247.7 | 263.7 |
| 8 x full | 1,000 | 121.4 | 146.3 | **267.6** | 305.8 | 317.2 |

All ms, 4x throttle. *Script* is click to the frame's rAF (the click handler,
React's render and commit, dockview attaching the card). *Frame* is rAF to the
task after it (that frame's style, layout and paint). *Paint* is click to
painted, the app's own `session-switch` number.

Two things move: a full feed roughly doubles the frame (38 → 87 ms), and every
extra open card adds script and frame time (paint 189 → 268 ms from two cards to
eight), although only one card is ever shown.

## 3. Where it goes, ranked (eight full cards, 4x)

From a CDP sampling profile (`P2041_PROFILE=1`, 8 switches) and a CDP trace
(8 switches per launch), per switch. Rows 1 and 3 are read off `main`; rows 2
and 4 off the fixed build's profile, where row 3 no longer hides inside them:

| # | Cost | ms per switch | What it is | Status |
|---|---|---|---|---|
| 1 | The shown card's first frame | ~120 (frame p50) | style ~30, layout ~40, paint ~26, pre-paint ~12, ResizeObserver delivery ~16, on a feed re-attached to the document | **filed: issue 2076** |
| 2 | React render after the switch | ~57 incl. + ~16 effects | two store changes (active card, card list) re-render the app; i18next `t()` is ~18 of it, `FeedView` ~10, `SessionRow` ~7 | **filed: issue 2077** |
| 3 | Session-store listeners, one per feed block | **~45** | every block of every open feed subscribed to the session store; 8,000 listeners ran on each of the switch's two store changes (`notifyListeners` 14 self, the hook's snapshot read 19 self, React's snapshot check 12 self) | **fixed** |
| 4 | dockview's tab strip | ~34 | `TabsContainer.setActivePanel` reads `clientWidth` of every tab before the commit (forced style and layout, ~16 self) and swaps the two cards' DOM (~16) | in issue 2076 |

Row 3 is the cost that grew with open cards: detached cards stay mounted, so
their blocks kept listening. It is also paid on every status move while a turn
streams (one store change each), which this probe does not measure.

**Fix for row 3:** the hook now listens through one shared store subscription
that recomputes the session-list signature once per store change and tells the
blocks only when it moved; a block that is not a finished AI reply does not
listen at all (`lib/use-feed-session-links.ts`). `use-feed-session-links.test.tsx`,
7 tests, the two that count listeners red on the old code.

## 4. Before and after (row 3's fix)

Interleaved: 4 launches per build per config, build swapped per launch, order
alternating per rep; 96 switches per row.

| Cards x feed | Build | Frame p50 | Script p50 | **Paint p50** | Paint p90 | Paint max |
|---|---|---|---|---|---|---|
| 2 x full | before | 99.4 | 122.1 | **222.7** | 280.6 | 363.1 |
| 2 x full | after | 87.2 | 101.5 | **188.4** | 220.3 | 254.4 |
| 8 x full | before | 123.4 | 154.0 | **279.0** | 300.1 | 312.3 |
| 8 x full | after | 106.2 | 120.1 | **227.5** | 252.2 | 270.5 |

Trace medians per switch, same runs (ms):

| Cards x feed | Build | Layout | Style | Paint | Forced style+layout | Script (FunctionCall) |
|---|---|---|---|---|---|---|
| 2 x full | before | 36.5 | 28.2 | 26.3 | 30.3 | 152.2 |
| 2 x full | after | 32.0 | 27.4 | 24.7 | 27.0 | 131.5 |
| 8 x full | before | 40.2 | 30.4 | 26.4 | 33.2 | 200.9 |
| 8 x full | after | 39.0 | 28.9 | 27.8 | 31.2 | 159.1 |

Layout and style barely move, as expected: the fix removes script. Script falls
by 21–42 ms per switch, and paint p50 by 34 ms (−15%) at two cards and 52 ms
(−18%) at eight. The frame column also fell, which this fix does not explain on
its own; read it as noise until a second sweep says otherwise. The 2 x full
`before` row here reads higher than the baseline run of the same build (222.7
vs 188.9): that run-to-run spread is why only the interleaved table is compared.

## Limits

- **The throttle is a proxy.** It slows script and layout alike; the laptop's
  real mix is not known. Unthrottled, divide by roughly four.
- **Idle app only.** No reply was streaming during a switch. A switch made while
  several replies stream competes with them for the renderer's one thread; that
  is issue 1013's measurement and the likeliest home of a seconds-long p95.
- **The default layout only.** Grid, Focus and Queue were not measured; in the
  grid preset up to four cards are already on screen and a switch attaches
  nothing.
- **Trace event totals overlap.** `FunctionCall`, `TimerFire` and
  `EventDispatch` nest (the probe clicks from inside a timer task), so they are
  compared between builds, never summed.
