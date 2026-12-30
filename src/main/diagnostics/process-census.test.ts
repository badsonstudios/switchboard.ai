// #719, issue 2448 — the machine-wide process count: when it is taken, and by whom.
import { describe, it, expect, vi, afterEach } from 'vitest';
import path from 'path';
import {
  ProcessCensus,
  firstOf,
  namesFromQprocess,
  namesFromTasklist,
  namesFromPs,
  summarize,
  systemEnumerate,
  viaQprocess,
  viaTasklist,
  CENSUS_BACKOFF_STEP,
  CENSUS_FRESH_MS,
  CENSUS_MAX_PAUSE_MS,
  CENSUS_PAUSE_MS,
  CENSUS_REPORT_WAIT_MS,
  CENSUS_SLOW_MS,
  CENSUS_TIMEOUT_MS,
  QPROCESS_NAME_CHARS,
  type Enumerate,
  type Listed,
  type Run,
} from './process-census';

afterEach(() => {
  vi.useRealTimers();
});

describe('parsing the platform listers', () => {
  // The columns and the dots are as the real one prints them (Windows 11); the names are made up.
  const row = (user: string, session: string, id: number, pid: number, image: string, mark = ' '): string =>
    `${mark}${user.padEnd(20)}  ${session.padEnd(16)}  ${String(id).padStart(4)}  ${String(pid).padStart(5)}  ${image}`;
  const HEADER = ' USERNAME              SESSIONNAME         ID    PID  IMAGE';

  it('reads the image name out of each `qprocess *` row', () => {
    const out = [
      HEADER,
      row('(unknown)', 'services', 0, 0, ''),
      row('(unknown)', 'services', 0, 432, 'secure system'),
      row('sam', 'console', 1, 12345, 'node.exe', '>'),
      row('sam', 'console', 1, 1200, 'runtimebroke...'),
      row('sam', 'rdp-tcp#12', 2, 123456, '7z 24.exe'),
      '',
    ].join('\r\n');
    expect(out).toContain(' (unknown)             services             0    432  secure system'); // a real row
    expect(namesFromQprocess(out)).toEqual(['system idle process', 'secure system', 'node.exe', 'runtimebroke...', '7z 24.exe']);
  });

  it('⭐ takes nothing of a user name for a program, whatever it looks like', () => {
    const users = ['sam 2', '7', '1  2  sam', 'sam 1  1200  x', 'a  0      0  b.exe', 'sam.exe', '12345  7z.exe'];
    for (const user of users) {
      for (const session of ['', 'console', 'rdp-tcp#12']) {
        for (const pid of [4, 1200, 12345, 123456]) {
          expect(namesFromQprocess(row(user, session, 2, pid, '7z.exe')), `${user} | ${session} | ${pid}`).toEqual(['7z.exe']);
          // wider than its column, as a name can be in another alphabet
          expect(namesFromQprocess(row(user.padEnd(33, '.'), session, 2, pid, '7z.exe'))).toEqual(['7z.exe']);
        }
        expect(namesFromQprocess(row(user, session, 0, 0, ''))).toEqual(['system idle process']);
        // a program whose name is a number looks like the pid of one with no name
        for (const image of ['360', '0']) expect(namesFromQprocess(row(user, session, 2, 1200, image))).toEqual([image]);
      }
    }
  });

  it('reads the image name out of each `tasklist /fo csv /nh` row', () => {
    const out = [
      '"System Idle Process","0","Services","0","8 K"',
      '"node.exe","1234","Console","1","45,000 K"',
      '"node.exe","5678","Console","1","41,000 K"',
      '',
      'INFO: some banner that is not a row',
    ].join('\r\n');
    expect(namesFromTasklist(out)).toEqual(['System Idle Process', 'node.exe', 'node.exe']);
  });

  it('reads `ps -A -o comm=`, reducing a full path to its image name', () => {
    expect(namesFromPs('  launchd\n/usr/bin/node\nnode\n\n')).toEqual(['launchd', 'node', 'node']);
  });
});

describe('summarize', () => {
  it('counts every process, and names the most common first', () => {
    const names = ['node.exe', 'Node.exe', 'node.exe', 'git.exe', 'git.exe', 'svchost.exe'];
    expect(summarize(names, 83.6, 2)).toEqual({
      sysProcs: 6,
      sysEnumMs: 84,
      // case-folded: `Node.exe` is the same population as `node.exe`
      sysTop: { 'node.exe': 3, 'git.exe': 2 },
    });
  });
});

/** A lister the test answers by hand, on a clock the test moves. */
function harness() {
  let t = 5_000;
  let pending: Parameters<Enumerate>[0] | null = null;
  const enumerate = vi.fn<Enumerate>((cb) => {
    pending = cb;
  });
  const info = vi.fn<(msg: string, fields?: Record<string, unknown>) => void>();
  const warn = vi.fn<(msg: string, fields?: Record<string, unknown>) => void>();
  const log = { debug: vi.fn(), info, warn, error: vi.fn(), child: vi.fn() };
  const census = new ProcessCensus({ log, enumerate, now: () => t });
  const answer = (names: string[] | Error, tookMs = 200): void => {
    t += tookMs;
    const cb = pending;
    pending = null;
    cb?.(names instanceof Error ? names : null, { names: names instanceof Error ? [] : names, tool: 'qprocess' });
  };
  return { census, enumerate, info, warn, answer, wait: (ms: number) => void (t += ms) };
}

describe('ProcessCensus: a list only when there is a reason (issue 2448)', () => {
  it('⭐ takes none on its own, however long the app runs', () => {
    vi.useFakeTimers();
    const h = harness();
    vi.advanceTimersByTime(6 * 3_600_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(h.enumerate).not.toHaveBeenCalled();
  });

  it('takes one when the app was slow, and writes the number and the names to the log', () => {
    const h = harness();
    h.census.noteSlow();
    h.answer(['node.exe', 'git.exe', 'node.exe'], 180);
    expect(h.info.mock.calls).toEqual([
      ['running programs', { why: 'slow', sysProcs: 3, sysEnumMs: 180, sysTop: { 'node.exe': 2, 'git.exe': 1 }, tool: 'qprocess' }],
    ]);
  });

  it('⭐ an app that stays slow gets one every ten minutes, not one a minute', () => {
    const h = harness();
    for (let minute = 0; minute < 60; minute += 1) {
      h.census.noteSlow();
      h.answer(['a'], 0);
      h.wait(60_000);
    }
    expect(h.enumerate).toHaveBeenCalledTimes(3_600_000 / CENSUS_PAUSE_MS);
  });

  it('waits longer after a slow one, up to an hour, and is back to ten minutes after a fast one', () => {
    const h = harness();
    const pause = (): number => {
      const before = h.enumerate.mock.calls.length;
      let ms = 0;
      for (h.census.noteSlow(); h.enumerate.mock.calls.length === before; h.census.noteSlow()) {
        h.wait(60_000);
        ms += 60_000;
      }
      return ms;
    };
    h.census.noteSlow();
    h.answer(['a'], CENSUS_SLOW_MS); // exactly at the threshold counts as slow
    expect(pause()).toBe(CENSUS_PAUSE_MS * CENSUS_BACKOFF_STEP);
    // a failed one is slow whatever it says: the timeout is the failure that matters
    h.answer(new Error('Command failed: qprocess *'), 10);
    expect(pause()).toBe(CENSUS_PAUSE_MS * CENSUS_BACKOFF_STEP ** 2);
    h.answer(new Error('Command failed: qprocess *'), CENSUS_TIMEOUT_MS);
    expect(pause()).toBe(CENSUS_MAX_PAUSE_MS);
    h.answer(['a'], CENSUS_SLOW_MS * 3);
    expect(pause()).toBe(CENSUS_MAX_PAUSE_MS);
    h.answer(['a'], 50);
    expect(pause()).toBe(CENSUS_PAUSE_MS);
  });

  it('never starts a second one beside one that is still running', () => {
    const h = harness();
    h.census.noteSlow();
    h.wait(CENSUS_MAX_PAUSE_MS * 2);
    h.census.noteSlow();
    void h.census.forReport();
    expect(h.enumerate).toHaveBeenCalledTimes(1);
    h.answer(['a']);
  });

  it('writes a failed one to the log as a warning, and one that throws too', () => {
    const h = harness();
    h.census.noteSlow();
    h.answer(new Error('spawn qprocess ENOENT'), 7);
    expect(h.warn.mock.calls).toEqual([
      ['running programs', { why: 'slow', sysEnumError: expect.stringContaining('ENOENT') as string, sysEnumMs: 7 }],
    ]);
    h.enumerate.mockImplementation(() => {
      throw new Error('spawn ENOMEM');
    });
    h.wait(CENSUS_MAX_PAUSE_MS);
    expect(() => h.census.noteSlow()).not.toThrow();
    expect(h.warn.mock.calls[1][1]?.sysEnumError).toContain('ENOMEM');
  });

  it('does nothing once stopped, and a late answer is not written', async () => {
    const h = harness();
    h.census.noteSlow();
    h.census.stop();
    h.answer(['a']);
    h.wait(CENSUS_MAX_PAUSE_MS);
    h.census.noteSlow();
    expect(await h.census.forReport()).toHaveProperty('sysEnumError');
    expect(h.enumerate).toHaveBeenCalledTimes(1);
    expect(h.info).not.toHaveBeenCalled();
  });
});

describe('ProcessCensus: the list for a problem report', () => {
  it('takes a fresh one, also in the pause after a slow one', async () => {
    const h = harness();
    h.census.noteSlow();
    h.answer(['old'], CENSUS_SLOW_MS);
    h.wait(CENSUS_FRESH_MS);
    const report = h.census.forReport();
    h.answer(['node.exe', 'node.exe'], 210);
    expect(await report).toMatchObject({ sysProcs: 2, sysEnumMs: 210, sysTop: { 'node.exe': 2 } });
    expect(h.info.mock.calls.at(-1)?.[1]).toMatchObject({ why: 'report', sysProcs: 2 });
  });

  it('uses one that is less than a minute old: Send pressed twice asks once', async () => {
    const h = harness();
    const first = h.census.forReport();
    h.answer(['a', 'b']);
    await first;
    h.wait(CENSUS_FRESH_MS - 1);
    expect(await h.census.forReport()).toEqual(await first);
    expect(h.enumerate).toHaveBeenCalledTimes(1);
  });

  it('⭐ does not hang on a slow one: it answers at the limit, and says so in the log', async () => {
    vi.useFakeTimers();
    const h = harness();
    const report = h.census.forReport();
    h.wait(CENSUS_REPORT_WAIT_MS);
    await vi.advanceTimersByTimeAsync(CENSUS_REPORT_WAIT_MS);
    expect(await report).toEqual({ sysEnumPendingMs: CENSUS_REPORT_WAIT_MS });
    expect(h.warn).toHaveBeenCalledWith(expect.stringContaining('no list in time'), { sysEnumPendingMs: CENSUS_REPORT_WAIT_MS });
    // the list itself still reaches the log when it comes
    h.answer(['a'], 9_000);
    expect(h.warn.mock.calls.at(-1)?.[1]).toMatchObject({ why: 'report', sysProcs: 1, sysEnumMs: 19_000 });
  });

  it('leaves no timer behind when the list came in time', async () => {
    vi.useFakeTimers();
    const h = harness();
    const report = h.census.forReport();
    h.answer(['a']);
    await report;
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('which lister is asked', () => {
  const says = (err: Error | null, names: string[], tool: string) => vi.fn<Enumerate>((cb) => cb(err, { names, tool }));
  const run = (e: Enumerate): { err: Error | null; listed: Listed } => {
    let got: { err: Error | null; listed: Listed } | undefined;
    e((err, listed) => (got = { err, listed }));
    if (!got) throw new Error('no answer');
    return got;
  };

  it('asks only the first when that answers', () => {
    const second = says(null, ['b'], 'tasklist');
    expect(run(firstOf(says(null, ['a'], 'qprocess'), second)).listed).toEqual({ names: ['a'], tool: 'qprocess' });
    expect(second).not.toHaveBeenCalled();
  });

  it('asks the second when the first is not there, says nothing readable, or throws', () => {
    const missing = Object.assign(new Error('spawn qprocess ENOENT'), { code: 'ENOENT' });
    const throws: Enumerate = () => {
      throw missing;
    };
    for (const first of [says(missing, [], 'qprocess'), says(null, [], 'qprocess'), throws]) {
      expect(run(firstOf(first, says(null, ['b'], 'tasklist')))).toEqual({ err: null, listed: { names: ['b'], tool: 'tasklist' } });
    }
    expect(run(firstOf(says(missing, [], 'qprocess'), throws)).err).toBe(missing);
  });

  it('⭐ never asks the second after the first was too slow', () => {
    const second = says(null, ['b'], 'tasklist');
    const tooSlow = Object.assign(new Error('Command failed: qprocess *'), { killed: true });
    expect(run(firstOf(says(tooSlow, [], 'qprocess'), second)).err).toBe(tooSlow);
    expect(second).not.toHaveBeenCalled();
  });
});

describe('starting a lister', () => {
  const HOME = process.env.SystemRoot;
  afterEach(() => {
    if (HOME === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = HOME;
  });
  const LIST = ' (unknown)             services             0    432  secure system\r\n';
  const ended = (code: number | string | null, more = {}): Error => Object.assign(new Error('Command failed'), { code, ...more });
  const start = (via: typeof viaQprocess, err: Error | null, out: string) => {
    const run = vi.fn<Run>((_file, _args, _options, done) => done(err, out));
    let got: [Error | null, Listed] | undefined;
    via(CENSUS_TIMEOUT_MS, run)((e, l) => (got = [e, l]));
    return { file: run.mock.calls[0][0], got };
  };

  it('starts the copy in the folder of Windows itself, never one from PATH', () => {
    process.env.SystemRoot = 'D:\\Win\\';
    expect(start(viaQprocess, null, LIST).file).toBe('D:\\Win\\System32\\qprocess.exe');
    expect(start(viaTasklist, null, '').file).toBe('D:\\Win\\System32\\tasklist.exe');
    delete process.env.SystemRoot;
    expect(start(viaQprocess, null, LIST).file).toBe('C:\\Windows\\System32\\qprocess.exe');
  });

  it('uses a list it can read, whatever number the program ended with', () => {
    expect(start(viaQprocess, ended(1), LIST).got).toEqual([null, { names: ['secure system'], tool: 'qprocess' }]);
    const said = ended(1);
    expect(start(viaQprocess, said, 'No Process exists for *').got).toEqual([said, { names: [], tool: 'qprocess' }]);
  });

  it('uses no half list of a program that was ended for taking too long', () => {
    const late = ended(null, { killed: true });
    expect(start(viaQprocess, late, LIST).got).toEqual([late, { names: [], tool: 'qprocess' }]);
  });
});

describe('the real listers', () => {
  // The real listers, so a platform whose output the parser misreads
  // fails here rather than as a silent zero on the owner's laptop.
  //
  // ⏱ Its budget comes from measurement, not from the app (issue 1917). On
  // the dev desktop with other workers' unit suites running, 82 `tasklist`
  // samples over 42 minutes had a median of 3.7 s; 15 ran past 30 s and the
  // slowest finished in 86 s (a quiet machine answers in about 1 s). The app
  // abandons a count at `CENSUS_TIMEOUT_MS` (30 s) and reports it as a failed
  // field, which is right for a diagnostic and wrong for this check: a timeout
  // says the machine was busy, not that the parser misread anything. So the
  // test runs the SAME listers with a longer leash. A lister that truly hangs is
  // still ended, at `LISTER_MS`.
  //
  // When Windows will not list processes at all, the check has nothing to
  // judge, so it reports itself SKIPPED with the reason (issue 2059): it
  // neither passes nor fails. One sample ran past 120 s, and four in a row
  // answered `ERROR: Call cancelled` within three minutes at peak load (issue
  // 1917); the same two failed four full unit runs on the dev desktop at about
  // 290 node processes (issue 2059) and passed alone. A longer budget or a
  // retry does not outlast a window that long, and counting the error as a
  // pass would let this check pass without parsing anything. Only those two
  // named refusals skip: any other lister error, and any output the parser
  // gets wrong, still fails below.
  const LISTER_MS = 120_000;
  const listers: [string, () => Enumerate][] = [['the one the app asks', () => systemEnumerate(LISTER_MS)]];
  if (process.platform === 'win32') listers.push(['tasklist, the second choice', () => viaTasklist(LISTER_MS)]);

  for (const [name, real] of listers) {
    it(`counts this machine for real: ${name}`, async (ctx) => {
      const { err, listed } = await new Promise<{ err: Error | null; listed: Listed }>((resolve) =>
        real()((e, l) => resolve({ err: e, listed: l }))
      );
      const refused = refusedByTheMachine(err, LISTER_MS);
      if (refused) ctx.skip(`Windows did not list processes (${refused}); nothing to parse`);
      expect(err).toBeNull();
      expect(listed.names.length).toBeGreaterThan(3);
      // This very process is one of them. Not asked elsewhere: vitest renames
      // its workers, and `ps` prints the new name.
      if (process.platform !== 'win32') return;
      const own = path.basename(process.execPath).toLowerCase().slice(0, QPROCESS_NAME_CHARS);
      expect(listed.names.map((n) => n.toLowerCase().slice(0, QPROCESS_NAME_CHARS))).toContain(own);
    }, LISTER_MS + 15_000);
  }

  // The skip above must stay that narrow, or it becomes a way for a broken
  // lister to go quiet.
  it('skips the real count only for the machine refusing, never for a lister fault', () => {
    const timedOut = Object.assign(new Error('Command failed: tasklist /fo csv /nh'), { killed: true });
    expect(refusedByTheMachine(timedOut, 120_000)).toMatch(/120s/);
    const cancelled = new Error('Command failed: tasklist /fo csv /nh\nERROR: Call cancelled\r\n');
    expect(refusedByTheMachine(cancelled, 120_000)).toMatch(/Call cancelled/);
    // a bad flag, a missing binary, a non-zero exit: the lister's fault, so it fails
    const badFlag = new Error("Command failed: tasklist /fo csv /nh\nERROR: Invalid argument/option - '/x'.");
    expect(refusedByTheMachine(badFlag, 120_000)).toBeUndefined();
    const missing = Object.assign(new Error('spawn tasklist ENOENT'), { code: 'ENOENT' });
    expect(refusedByTheMachine(missing, 120_000)).toBeUndefined();
    expect(refusedByTheMachine(null, 120_000)).toBeUndefined();
  });
});

/** Why the real lister produced nothing to parse, when the reason is the
 *  machine declining to list processes rather than anything this code does:
 *  `execFile` ending it at the budget, or tasklist's own "Call cancelled". */
function refusedByTheMachine(err: Error | null, budgetMs: number): string | undefined {
  if (!err) return undefined;
  if ((err as { killed?: boolean }).killed) return `still running at ${budgetMs / 1000}s, and ended`;
  if (/ERROR: Call cancelled/.test(err.message)) return 'tasklist said "ERROR: Call cancelled"';
  return undefined;
}
