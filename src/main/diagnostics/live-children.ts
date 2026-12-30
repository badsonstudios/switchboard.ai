// #719 — how many processes the app itself has running, by who started them.
//
// The laptop showed 122 `node.exe` at idle and nobody could say whose they
// were. The process census (`process-census.ts`) counts the whole machine;
// this counts OUR share, and it needs no enumeration because we were there at
// every spawn. Read together, the two lines of the log: if our count is small and
// the machine's is huge, someone else is doing the spawning.
//
// Counted per child we HOLD. On Windows that is often a launcher (see
// `transport/kill-tree.ts`), so this is "invocations alive", not "images
// alive". A launcher that died while its child lives on is exactly what this
// cannot see, and it is the census's job.
//
// Deliberately electron-free and logger-free, like the transport services that
// call it: `lifecycle-check` and friends load those under plain Node.
import type { ChildProcess } from 'child_process';

export type ChildKind = 'stream' | 'git' | 'oneshot';

const live: Record<ChildKind, number> = { stream: 0, git: 0, oneshot: 0 };

/**
 * Count `child` as alive until it exits. Call it right after a spawn that
 * returned, and never for one that threw: that child does not exist.
 *
 * Released on the FIRST of `exit` or `error`, once. `error` can arrive instead
 * of `exit` (spawn failed) or after it (a kill that failed), and counting either
 * twice would drift the number below zero for the life of the process.
 */
export function trackChild(kind: ChildKind, child: ChildProcess): void {
  live[kind]++;
  if (kind === 'git') gitMost = Math.max(gitMost, live.git);
  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    live[kind]--;
  };
  child.once('exit', release);
  child.once('error', release);
}

/** A snapshot, so a caller cannot write through to the live counts. */
export function liveChildren(): Record<ChildKind, number> {
  return { ...live };
}

/**
 * What starting git cost since the heartbeat last asked (issue 2376). `children`
 * is one look a minute, and says nothing about the hundred that came and went in
 * between, nor how long starting them held the main thread, which is what a
 * person feels. Numbers and nothing else: no path, no name, no argument.
 */
export interface GitStarts {
  /** processes started */
  started: number;
  /** ms the main thread spent starting them, all together */
  startMs: number;
  /** ...and the longest one: what ONE start costs on this computer */
  startMaxMs: number;
  /** the most alive at one moment */
  mostAlive: number;
}

let gitStarted = 0;
let gitStartMs = 0;
let gitStartMaxMs = 0;
let gitMost = 0;

/** One git was started, and starting it took `ms`. */
export function noteGitStart(ms: number): void {
  gitStarted++;
  gitStartMs += ms;
  gitStartMaxMs = Math.max(gitStartMaxMs, ms);
}

/** The figures since the last call, which begins them again: each heartbeat line is about its own minute. */
export function takeGitStarts(): GitStarts {
  const out = {
    started: gitStarted,
    startMs: Math.round(gitStartMs),
    startMaxMs: Math.round(gitStartMaxMs),
    mostAlive: gitMost,
  };
  gitStarted = 0;
  gitStartMs = 0;
  gitStartMaxMs = 0;
  // the ones still running are in the next minute too
  gitMost = live.git;
  return out;
}
