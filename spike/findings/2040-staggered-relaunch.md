# Issue 2040: restored sessions start a few at a time

**Probe:** `spike/probes/2040/` (`relaunch.probe.ts`, run by `run.sh`; raw
lines in `results-2026-12-20.jsonl`). **Date:** 2026-12-20, the desktop.
**Outcome:** the main process's event-loop lag during a 12-card relaunch drops
from a p95 of 115 ms to 15 ms (medians of 6 runs); the first usable frame is unchanged; every card
is running about 4 s later than before, by design.

## What changed

A card starts its session when it is first shown. Hidden tabs already waited,
but every card the restored layout puts on screen asked in the same tick. Now
those cards are held: at most 3 are starting at once, a slot frees 1.5 s after
main answers the start (15 s cap, answered or not), and the card being looked
at, or one the user opens, skips the line. Code:
`src/renderer/src/lib/start-queue.ts`.

## How it was measured

- Fake CLI, direct transport, no real turns. A workspace of **12 session
  cards tiled two rows of six, every one on screen**, made once
  (`e2e/fixtures/tile-workspace.ts`: one real card booted and quit, then
  cloned) and copied fresh for every run.
- **Before** = `eb0775a6` (this branch's merge-base); **after** = this branch.
  Both builds kept aside and **swapped into `out/` for every run**, the order
  flipping each round (before-after, after-before, ...): 6 rounds, 12 runs.
- Per run, in the renderer's clock (ms since its document began loading):
  - **first usable frame**: the focused card (first group) shows its prompt
    box, i.e. the session you are looking at is up;
  - **all live**: every card shows its prompt box;
  - **frames**: requestAnimationFrame gaps from the moment the probe got in
    (about 840 ms in, both builds) until all live + 3 s;
  - **long tasks** since the document began (buffered observer);
  - **main lag**: main's event-loop drift on a 50 ms tick, the app
    heartbeat's lag gauge at 20× its resolution, same window.
- **Machine load**: 32 cores; total CPU 21–28 % before the runs and 22–32 %
  after, with 28 `node` and 27 `claude` processes belonging to other workers
  in this orchestrated run. Busy but steady, and the interleave puts it on
  both sides.

## Results (medians of 6 runs each; range in brackets)

| | before | after |
|---|---|---|
| first usable frame (focused card up) | 1,075 ms (1,014–1,184) | 1,108 ms (988–1,135) |
| all 12 cards up | 1,355 ms (1,281–1,454) | 5,707 ms (5,641–5,755) |
| main lag, max | 245 ms (180–264) | 143 ms (124–202) |
| main lag, p95 | 115 ms (83–147) | 15 ms (14–17) |
| main lag ticks over 100 ms | 3 (2–3) | 1 (1–1) |
| renderer frame gaps over 50 ms | 6 (5–7) | 3.5 (3–5) |
| renderer longest frame gap | 179 ms (141–201) | 169 ms (120–200) |
| renderer long tasks, total | 608 ms (514–690) | 470 ms (447–543) |
| renderer longest long task | 196 ms (189–229) | 209 ms (185–218) |

Every run of both builds ended with all 12 cards running.

## What it means

- **The win is in main.** Twelve spawns in one tick held main's event loop
  past 100 ms for most of the restore (p95 115 ms); a few at a time keeps it at
  its idle floor (p95 15 ms) with one stall. Main is where approvals, hook
  posts and every IPC answer are served, so this is the part a user feels as
  "the app is busy".
- **The first usable frame did not move**, and it was not expected to with
  this CLI: the focused card started first in both builds. Its spawn was never
  waiting behind the others; it was sharing the moment with them.
- **The renderer improves a little** (half the janky frames, a quarter less
  long-task time). Its single worst frame is about the same in both builds
  (around 170–180 ms); what causes it was not looked into.
- **All cards up takes about 4 s longer** (four batches, three gaps). That is
  the trade the issue asks for, and each waiting card says so and starts at
  once when opened.

## What this does NOT measure

- **The real CLI.** The fake is a small Node script; a real `claude` boots a
  much larger process and starts its MCP servers, which is the cost issue
  1013 item 7 is about (MCP connect timeouts with 24 servers starting
  together). Both the before cost and the win should be larger there. Not run:
  no real turns in this orchestrated run.
- **Conversation history.** The cloned cards start fresh conversations; a real
  relaunch also replays each card's history into its feed. That cost now
  arrives in batches too, but it was not in either build's numbers.
- **The laptop.** Measured on the 32-core desktop only.

## Tuning left open

`START_BATCH` (3) and `START_GAP_MS` (1.5 s) are guesses sized for the real
CLI's MCP start-up, which this probe cannot see. If a real-CLI capture shows
MCP timeouts persisting, lower the batch or lengthen the gap; if all-up feels
slow and main lag stays at the floor, raise the batch.
