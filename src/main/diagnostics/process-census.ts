// #719, issue 2448: count every process on the machine, when there is a reason to.
//
// Owner directive, 2026-09-22. The laptop incident that day ended with 122
// `node.exe` at idle (53 of them stranded copies of one MCP server), and the
// census that found them had to be typed by hand into a terminal the machine
// would barely open. The app takes it on its own, and writes one line:
//
//   - `sysProcs`: how many processes, machine-wide.
//   - `sysTop`: the most common image names. "node.exe: 122" is what named the
//     leak, so the line carries that shape rather than a bare total.
//   - `sysEnumMs`: how long the count took. That is itself a measurement: the
//     spawn-and-AV tax shows up here directly.
//
// THERE IS NO TIMER (issue 2448). It used to count once a minute with `tasklist`,
// which gets its answer from WMI: 2.5 to 2.9 s of WMI Provider Host's processor
// time each on the dev desktop, all day long, while nothing was wrong. Two
// things ask now: the app itself did not answer for a while (`noteSlow`, told by
// the heartbeat's lag gauge), and somebody reports a problem (`forReport`).
//
// Async, and never more than one in flight: stacking spawns is how an incident
// feeds itself. Every failure is logged and swallowed: this is a diagnostic, and
// a diagnostic must never be why the app misbehaves (P6).
import { errorText } from '../../shared/error-text';
import { execFile } from 'child_process';
import path from 'path';
import type { Logger } from '../log/logger';

/**
 * The least time between a finished count and the next one a slow app may ask
 * for. An app that stays slow for hours must not turn into a count a minute.
 */
export const CENSUS_PAUSE_MS = 600_000;

/** How far that pause may stretch while counts stay slow (#1031), and its step. */
export const CENSUS_MAX_PAUSE_MS = 3_600_000;
export const CENSUS_BACKOFF_STEP = 2;

/** A count that has not finished by now is abandoned and reported as failed. */
export const CENSUS_TIMEOUT_MS = 30_000;

/**
 * A count slower than this means the machine is struggling to spawn at all, and
 * the next one is deferred (#1031). In #1007 a laptop with an endpoint-security
 * agent that taxes every spawn took 3.5 to 30 s.
 */
export const CENSUS_SLOW_MS = 4_000;

/** How long a problem report waits for its count. It goes out without one after that. */
export const CENSUS_REPORT_WAIT_MS = 10_000;

/** A count this recent is good enough for a report: a second press of Send asks nothing. */
export const CENSUS_FRESH_MS = 60_000;

/** how many image names `sysTop` carries, most common first */
export const CENSUS_TOP = 5;

export type CensusFields = Record<string, unknown>;

/** What a lister found, and which program was asked. */
export interface Listed {
  names: string[];
  tool: string;
}

/** Runs the platform's process lister. `listed` means nothing beside an error. */
export type Enumerate = (cb: (err: Error | null, listed: Listed) => void) => void;

/**
 * `qprocess` prints at most this many characters of an image name. A longer one
 * keeps its first twelve and gets three dots: `runtimebroker.exe` is printed as
 * `runtimebroke...` (seen on Windows 11, 2026-12-30).
 */
export const QPROCESS_NAME_CHARS = 15;

/**
 * Image names out of `qprocess *`: user, session, session id, pid, image, in
 * columns, under a header in the language of Windows. Only pid 0 of session 0
 * has no name; any other two numbers at the end are a pid and a program called,
 * for example, `360`.
 *
 * READ FROM THE RIGHT, because the user name comes first and can hold anything:
 * `sam 2` with no session name and a five-digit pid reads as id 2, pid 2 and a
 * program called `12345  7z.exe`. What stands after the LAST id and pid is the
 * program, so nothing of a user name can be taken for one. The id is never more
 * than a few blanks away from the pid; the session name's column is wider.
 */
export function namesFromQprocess(out: string): string[] {
  const names: string[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^.*\s(\d+) {2,6}(\d+)(?: {2}(\S.*))?$/.exec(line.trimEnd());
    if (!m) continue;
    const [, id, pid, image] = m;
    names.push(image ?? (id === '0' && pid === '0' ? 'system idle process' : pid));
  }
  return names;
}

/**
 * Image names out of `tasklist /fo csv /nh`: one row per process, with the
 * image name as the first quoted field. `"node.exe","1234","Console",...`
 */
export function namesFromTasklist(out: string): string[] {
  const names: string[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^"([^"]*)"/.exec(line.trim());
    if (m) names.push(m[1]);
  }
  return names;
}

/** Image names out of `ps -A -o comm=`: one per line, sometimes a full path. */
export function namesFromPs(out: string): string[] {
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.slice(l.lastIndexOf('/') + 1));
}

/** The line's fields for one finished count. */
export function summarize(names: string[], enumMs: number, top = CENSUS_TOP): CensusFields {
  const byName = new Map<string, number>();
  for (const n of names) {
    // Windows image names are case-insensitive, and `Node.exe` and `node.exe`
    // are one population, not two.
    const k = n.toLowerCase();
    byName.set(k, (byName.get(k) ?? 0) + 1);
  }
  const ranked = [...byName.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    sysProcs: names.length,
    sysEnumMs: Math.round(enumMs),
    sysTop: Object.fromEntries(ranked.slice(0, top)),
  };
}

/** `execFile`, or what a test puts in its place. */
export type Run = (
  file: string,
  args: string[],
  options: { windowsHide: boolean; timeout: number; maxBuffer: number; encoding: 'utf8' },
  done: (err: (Error & { code?: unknown }) | null, stdout: string) => void
) => unknown;

/** Windows' own copy: a program of that name in a folder on PATH must not run instead (see `win-cmd.ts`). */
const system32 = (tool: string): string => path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', `${tool}.exe`);

/** One lister's answer as names, or the error. */
function ask(tool: string, file: string, args: string[], timeout: number, parse: (out: string) => string[], run: Run): Enumerate {
  // Real binaries, not launchers, so execFile's own timeout genuinely ends them.
  // `killTree` exists for launchers (see `transport/kill-tree.ts`).
  return (cb) =>
    run(file, args, { windowsHide: true, timeout, maxBuffer: 8 << 20, encoding: 'utf8' }, (err, stdout) => {
      // A list we can read is a list, whatever number the program ended with. A
      // program that was ended, or never started, has no number.
      const names = err === null || typeof err.code === 'number' ? parse(stdout) : [];
      cb(names.length > 0 ? null : err, { names, tool });
    });
}

/**
 * The platform's real process lister, abandoned after `timeoutMs`.
 *
 * WHY `qprocess` ON WINDOWS (issue 2448, measured on the dev desktop with about
 * 810 processes): it asks the session manager, not WMI, and answers in 0.2 s
 * where `tasklist` took 3 to 4 s and as much processor time in WMI Provider
 * Host. Its price is that long names are shortened. Some editions of Windows
 * come without it, so `tasklist` stays as the second choice: when `qprocess` is
 * not there or says nothing we can read, never when it was too slow. A computer
 * that could not run one lister in 30 s is not asked to run another.
 *
 * The app always uses the default timeout. It is a parameter only so the test
 * that runs the real listers can wait longer than the app does (issue 1917): on
 * the dev desktop with several unit suites running, `tasklist` ran past 30 s in
 * 15 of 82 samples, and that test is about how the output is read.
 */
export function systemEnumerate(timeoutMs = CENSUS_TIMEOUT_MS): Enumerate {
  if (process.platform !== 'win32') return ask('ps', 'ps', ['-A', '-o', 'comm='], timeoutMs, namesFromPs, execFile);
  return firstOf(viaQprocess(timeoutMs), viaTasklist(timeoutMs));
}

// Each on its own, so the tests can run the real ones and stand in for them.
export const viaQprocess = (timeoutMs = CENSUS_TIMEOUT_MS, run: Run = execFile): Enumerate =>
  ask('qprocess', system32('qprocess'), ['*'], timeoutMs, namesFromQprocess, run);
export const viaTasklist = (timeoutMs = CENSUS_TIMEOUT_MS, run: Run = execFile): Enumerate =>
  ask('tasklist', system32('tasklist'), ['/fo', 'csv', '/nh'], timeoutMs, namesFromTasklist, run);

/** `first`'s answer; `second`'s when `first` cannot answer at all. */
export function firstOf(first: Enumerate, second: Enumerate): Enumerate {
  return (cb) => {
    const instead = (): void => {
      try {
        second(cb);
      } catch (e) {
        // inside a child's callback there is nobody above to catch this
        cb(e instanceof Error ? e : new Error(errorText(e)), { names: [], tool: '' });
      }
    };
    try {
      first((err, listed) => {
        const tooSlow = (err as { killed?: boolean } | null)?.killed === true;
        if (tooSlow || (err === null && listed.names.length > 0)) cb(err, listed);
        else instead();
      });
    } catch {
      instead(); // execFile throws some failures instead of calling back (#785)
    }
  };
}

export interface ProcessCensusDeps {
  log: Logger;
  enumerate?: Enumerate;
  /** monotonic: a pause measured on a clock somebody can set is no pause */
  now?: () => number;
}

export class ProcessCensus {
  private stopped = false;
  private inFlightSince: number | null = null;
  private last: { at: number; fields: CensusFields } | null = null;
  /** grows while counts are slow, straight back when one is fast */
  private pauseMs = CENSUS_PAUSE_MS;
  private waiting: ((fields: CensusFields) => void)[] = [];
  private readonly enumerate: Enumerate;
  private readonly now: () => number;

  constructor(private readonly deps: ProcessCensusDeps) {
    this.enumerate = deps.enumerate ?? systemEnumerate();
    this.now = deps.now ?? (() => performance.now());
  }

  stop(): void {
    this.stopped = true;
  }

  /** The app did not answer for a while: count, unless we did so not long ago. */
  noteSlow(): void {
    if (this.last !== null && this.now() - this.last.at < this.pauseMs) return;
    this.count('slow');
  }

  /**
   * The count for a problem report: a fresh one, or the one already on its way.
   * A person asked, so no pause applies. Never rejects, and never takes longer
   * than `limitMs`: then the answer is `sysEnumPendingMs`, how long the count has
   * been running, and the count's own line reaches the log when it is done.
   */
  async forReport(limitMs = CENSUS_REPORT_WAIT_MS): Promise<CensusFields> {
    if (this.stopped) return { sysEnumError: 'the app is closing' };
    if (this.last !== null && this.now() - this.last.at < CENSUS_FRESH_MS) return this.last.fields;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<CensusFields>((resolve) => {
      timer = setTimeout(() => {
        const fields = { sysEnumPendingMs: Math.round(this.now() - (this.inFlightSince ?? this.now())) };
        this.deps.log.warn('running programs: no list in time for the report', fields);
        resolve(fields);
      }, limitMs);
    });
    const landed = new Promise<CensusFields>((resolve) => this.waiting.push(resolve));
    this.count('report');
    try {
      return await Promise.race([landed, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Start one count, unless one is already running. Never throws. */
  private count(why: 'slow' | 'report'): void {
    if (this.stopped || this.inFlightSince !== null) return;
    const t0 = this.now();
    this.inFlightSince = t0;
    let landed = false;
    const land = (err: unknown, listed?: Listed): void => {
      if (landed) return;
      landed = true;
      const at = this.now();
      const fields: CensusFields =
        listed && !err
          ? { ...summarize(listed.names, at - t0), tool: listed.tool }
          : { sysEnumError: errorText(err).slice(0, 200), sysEnumMs: Math.round(at - t0) };
      this.inFlightSince = null;
      this.last = { at, fields };
      // RECOVERY IS IMMEDIATE AND BACKOFF IS GRADUAL (#1031). A failure counts as
      // slow whatever it says: the one this guards against IS the timeout.
      const slow = 'sysEnumError' in fields || at - t0 >= CENSUS_SLOW_MS;
      this.pauseMs = slow ? Math.min(this.pauseMs * CENSUS_BACKOFF_STEP, CENSUS_MAX_PAUSE_MS) : CENSUS_PAUSE_MS;
      // Before anybody waiting hears of it: the report reads the log next.
      if (!this.stopped) this.deps.log[slow ? 'warn' : 'info']('running programs', { why, ...fields });
      for (const tell of this.waiting.splice(0)) tell(fields);
    };
    try {
      this.enumerate(land);
    } catch (e) {
      land(e);
    }
  }
}
