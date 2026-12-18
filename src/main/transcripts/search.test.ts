// P2-E17-01 — the transcript search engine.
//
// The load-bearing test in this file is "finds text the view buffer has thrown
// away". Everything else guards a way the engine could quietly start lying:
// searching capped text, searching JSON escapes instead of what the user reads,
// missing the tail of a file being written, or handing E17-02 a `seq` that
// points at the wrong block.
import fs from 'fs';
import path from 'path';
import { beforeAll, describe, expect, it } from 'vitest';
import { BLOCK_CAP, DETAIL_CAP, FeedBlock, TEXT_CAP } from '../feed/blocks';
import { deriveIntents } from '../providers/claude-transcript';
import { FeedBuffer } from '../feed/buffer';
import { ClaudeFedFeed } from '../feed/fixtures/claude-fed-feed';
import { FakeStreamProtocol } from '../providers/fake-stream-protocol';
import { userMessage } from '../providers/claude-protocol';
import { tempDir } from '../../test-temp-dirs';
import {
  SESSION_TRANSCRIPT,
  SESSION_TRANSCRIPT_FACTS,
  transcriptLines,
} from './fixtures/session-transcript';
import { alignToLoaded, compileMatcher, searchTranscripts, unsafeRegexShape } from './search';

let tmp: string;

// One directory for the file, registered so the net in `test-setup.ts` takes it
// (#213) — every test here writes its own transcript into it.
beforeAll(() => {
  tmp = tempDir('sb-search-');
});

/** Write a transcript made of JSON objects, one per line. */
function transcript(name: string, entries: unknown[], trailingNewline = true): string {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join('\n') + (trailingNewline ? '\n' : ''));
  return file;
}

/** An assistant turn with one text block. */
const say = (text: string, ts?: string): unknown => ({
  type: 'assistant',
  ...(ts ? { timestamp: ts } : {}),
  message: { role: 'assistant', content: [{ type: 'text', text }] },
});

/**
 * What the FEED holds for a transcript — the watcher's own derivation, block cap
 * and tool-result stitching, run over the same file.
 *
 * Copied in shape from `TranscriptWatcher.deriveBlocks` for a non-sidechain
 * file, which is the point: the engine's `seq` claim is only worth anything if
 * it agrees with what this produces.
 */
function feedOf(lines: string[]): FeedBlock[] {
  const feed = new FeedBuffer(() => {});
  for (const line of lines) {
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    for (const intent of deriveIntents(e)) {
      if (intent.t === 'tool-result') {
        feed.attachResult(intent.toolUseId, intent.out);
        continue;
      }
      const block = feed.push(intent.block, { sidechain: false });
      if (intent.toolUseId) feed.remember(intent.toolUseId, block);
    }
  }
  return feed.list();
}

const search = searchTranscripts;

/**
 * What a TYPICAL chunk of the scan may cost the main thread.
 *
 * Sized against the thing it protects, not against a runner: the transcript
 * watcher polls on a 100 ms interval on this same loop, and a terminal reads
 * whenever the loop turns. Chunks that mostly sit under half that poll cannot
 * be the reason a PTY stalled.
 */
const MAIN_THREAD_BUDGET_MS = 50;

/**
 * What the WORST chunk may cost — the "never" in the test's name, kept as a
 * ceiling rather than a budget. Five missed watcher polls is a stall a user
 * would feel; a runner that steals the core for 40 ms is not. Nothing between
 * `MAIN_THREAD_BUDGET_MS` and this is a verdict either way, deliberately (#600).
 */
const WORST_CHUNK_CEILING_MS = 500;

describe('the captured real transcript', () => {
  it('is the shape the fixture claims — and bigger than the view buffer', () => {
    const lines = transcriptLines();
    expect(lines).toHaveLength(SESSION_TRANSCRIPT_FACTS.lines);
    let blocks = 0;
    let results = 0;
    let notices = 0;
    for (const line of lines) {
      for (const intent of deriveIntents(JSON.parse(line) as Record<string, unknown>)) {
        if (intent.t !== 'block') {
          results++;
          continue;
        }
        blocks++;
        if (intent.block.kind === 'notice') notices++;
      }
    }
    expect(blocks).toBe(SESSION_TRANSCRIPT_FACTS.blocks);
    expect(results).toBe(SESSION_TRANSCRIPT_FACTS.toolResults);
    // #704: nine of those blocks are turns the harness injected, and the TOTAL
    // is unchanged by classifying them — one line, one block, a different kind.
    // The search engine's ordinals only line up with the Feed's `seq` while
    // that holds, so this pair is the assertion, not the 9 on its own.
    expect(notices).toBe(SESSION_TRANSCRIPT_FACTS.notices);
    // The premise of the whole epic: the Feed cannot hold this session.
    expect(blocks).toBeGreaterThan(BLOCK_CAP);
    expect(feedOf(lines)).toHaveLength(BLOCK_CAP);
  });

  // THE POINT OF THE ITEM. A DOM search would answer "no results" for every one
  // of these, because the blocks they live in were dropped from the renderer's
  // buffer long before the user pressed Ctrl+F.
  it('finds hits in blocks the view buffer has evicted', async () => {
    const lines = transcriptLines();
    const loaded = feedOf(lines);
    const oldestLoadedSeq = Math.min(...loaded.map((b) => b.seq));
    expect(oldestLoadedSeq).toBeGreaterThan(1); // i.e. something WAS evicted

    const r = await search([{ sessionId: 's1', file: SESSION_TRANSCRIPT, loaded }], {
      sessionIds: ['s1'],
      query: { term: 'transcript' },
      limit: 5000,
    });

    expect(r.error).toBeUndefined();
    expect(r.groups[0].searched).toBe(true);
    expect(r.groups[0].aligned).toBe(true);

    const evicted = r.hits.filter((h) => h.blockIndex < oldestLoadedSeq);
    // Not "at least one": ~37% of this session's blocks are out of reach, so a
    // regression that quietly searched only the loaded tail would still satisfy
    // a `> 0` and is the exact failure this test exists to catch.
    expect(evicted.length).toBeGreaterThan(50);
    console.log(
      `[E17-01] "transcript": ${r.total} matches, ${evicted.length} of them in blocks ` +
        `the Feed has evicted (oldest loaded seq ${oldestLoadedSeq} of ${r.groups[0].blocks})`
    );
    for (const h of evicted) {
      // readable...
      expect(h.snippet.toLowerCase()).toContain('transcript');
      // ...but explicitly not jump-to-able: the recorded v1 boundary
      expect(h.earlierThanLoaded).toBe(true);
      expect(h.seq).toBeUndefined();
      expect(loaded.some((b) => b.seq === h.blockIndex)).toBe(false);
    }
  });

  it("resolves a still-loaded hit to the seq the Feed renders", async () => {
    const lines = transcriptLines();
    const loaded = feedOf(lines);
    const r = await search([{ sessionId: 's1', file: SESSION_TRANSCRIPT, loaded }], {
      sessionIds: ['s1'],
      query: { term: 'transcript' },
      limit: 5000,
    });
    const inView = r.hits.filter((h) => h.seq !== undefined);
    expect(inView.length).toBeGreaterThan(0);
    for (const h of inView) {
      expect(h.earlierThanLoaded).toBe(false);
      // The file ordinal and the Feed's seq are the same number for a
      // transcript-derived session, and this is what asserts it rather than
      // assuming it.
      expect(h.seq).toBe(h.blockIndex);
      const block = loaded.find((b) => b.seq === h.seq);
      expect(block).toBeDefined();
      expect(block?.kind).toBe(h.kind);
    }
  });

  // The reason the scan is chunked: this thread pumps every terminal in the
  // window. The numbers this run measures go in the item's hand-off.
  //
  // #600 — WHY THIS IS FOUR ASSERTIONS AND NOT `longestBlockMs < 50`.
  // It used to be that one line, and windows-latest failed it with "expected 53
  // to be less than 50" on a diff that touched workflow files only, green on a
  // re-run. `longestBlockMs` is a MAX over the ~30 chunks of this file, so on a
  // shared runner it reports the worst thing the OS SCHEDULER did to this
  // process — a deschedule or a GC pause the engine neither caused nor can
  // design away — and one such sample condemns the run.
  //
  // Measured here (8 runs, idle dev machine): 30 chunks, median 1.3 ms, p90
  // 1.4-1.9 ms, max 2.0-3.4 ms. So the 53 ms sighting is ~35x the median: a
  // stall, not slow code. Worse, the old budget could not tell the two apart in
  // the other direction either: with the chunking DELETED outright — the biggest
  // regression this test can suffer — the whole 7.7 MB reads as one block in
  // 41-52 ms here, so the old assertion passed it three times in five.
  //
  // CPU time instead of wall time was measured and rejected: `process.cpuUsage()`
  // on Windows quantizes to the ~15.6 ms scheduler tick, so an idle run of this
  // scan reports a "longest block" of 16-47 ms out of pure rounding.
  //
  // What replaces it: the same wall-clock promises, made about THREE independent
  // scans and asserted on the median of the three. A shared runner's scheduler
  // can ruin one scan of 7.7 MB; it does not ruin two of three, and a regression
  // in the engine ruins all three. Every number below was picked against
  // measured load, not guessed — see the hand-off for the tables.
  it('never holds the main thread for long enough to stall a PTY', async () => {
    /** One scan of the fixture, timed per chunk around the engine's yield. */
    const scan = async (): Promise<{ chunkMs: number[]; longestBlockMs: number }> => {
      const chunkMs: number[] = [];
      let resumed = performance.now();
      const r = await search(
        [{ sessionId: 's1', file: SESSION_TRANSCRIPT }],
        { sessionIds: ['s1'], query: { term: 'switchboard' }, limit: 5000 },
        {
          onChunk: async () => {
            chunkMs.push(performance.now() - resumed);
            // the same `setImmediate` the shipped `defaultYield` uses, so what is
            // measured is the engine as it ships. The DEFAULT itself is still
            // exercised — by "lets the event loop run while it scans", below.
            await new Promise<void>((res) => setImmediate(res));
            resumed = performance.now();
          },
        }
      );
      expect(r.groups[0].blocks).toBe(SESSION_TRANSCRIPT_FACTS.blocks);
      return { chunkMs, longestBlockMs: r.longestBlockMs };
    };

    const median = (xs: number[]): number =>
      [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const scans = [await scan(), await scan(), await scan()];
    /** The median across the three scans of a per-scan statistic. */
    const perScan = (f: (chunkMs: number[]) => number): number =>
      median(scans.map((s) => f(s.chunkMs)));

    // 1. IT WAS CHUNKED AT ALL — 7.7 MB at the 256 KB default is 30 reads. Not
    //    redundant with the yields test below: that one passes a 64 KB
    //    `chunkBytes`, so only this case can see the DEFAULT stop dividing the
    //    file, and (see the header) no wall-clock ceiling would have caught it.
    //    Asserted on every scan, because this one owes nothing to the clock.
    for (const s of scans) expect(s.chunkMs.length).toBeGreaterThan(20);

    // 2. THE TYPICAL CHUNK — the promise the 100 ms watcher poll needs. Asserted
    //    on the median chunk of the median scan, not on the worst sample. Every
    //    percentile short of that was tried against 13x synthetic load (32 CPU
    //    burners + a vitest loop on a 32-core box) and found wanting: the old
    //    `max < 50` read 43-63 ms across eight runs at that load — it would have
    //    failed three of the eight — and a 90th percentile failed one of eight
    //    at 74.6 ms. This statistic measured **11-26 ms over the same eight**,
    //    and 1.2 ms idle.
    const typical = perScan(median);
    expect(typical, `${typical.toFixed(2)}ms typical chunk`).toBeLessThan(MAIN_THREAD_BUDGET_MS);

    // 3. AND NO CHUNK IS CATASTROPHIC — the "never" in the name, which assertion
    //    2 alone would have quietly dropped. A budget on the max flakes; a
    //    CEILING an order of magnitude above it does not, and it still fails a
    //    data-dependent chunk (one pathological tool_result, one block kind on a
    //    slow path) that a median averages away. The worst chunk measured 2.6 ms
    //    idle and 42-56 ms under that same 13x load, against a 500 ms ceiling.
    const worst = perScan((c) => Math.max(...c));
    expect(worst, `${worst.toFixed(2)}ms worst chunk`).toBeLessThan(WORST_CHUNK_CEILING_MS);

    // 4. THE SHAPE, and the one assertion here that does not care how fast the
    //    machine is: a chunk's cost must be bounded by the CHUNK, not by how far
    //    into the file it sits. The regression is the classic streaming-scanner
    //    one — a `pending` buffer that stops being truncated (or a cursor
    //    hoisted out of the loop), so every chunk pays for everything before it
    //    — and this catches it at ANY clock speed, including on a machine fast
    //    enough to keep a quadratic scan under assertion 2.
    //
    //    Stated as a rank, not a ratio, because a rank can see a MILD slope:
    //    over every (late-third chunk, early-third chunk) pair, how often did the
    //    late one cost more? Independent of position that is 50%; growing with
    //    position it is 100%. Measured: **0-18% as it ships, 84-99% with the
    //    cursor hoisted** — where the same mutation moves the median RATIO only
    //    from ~0.85 to ~1.7, too close to the noise to threshold safely.
    //
    //    The median of three matters most here. One scan of 10-vs-10 chunks has
    //    a standard deviation of 0.13 under the null, so a lone 0.75 would be a
    //    1.9-sigma test — a ~3% false-positive rate, which is the flake this
    //    item exists to remove. Needing two scans of three to agree puts that
    //    under 0.3% while leaving the mutation red in all of them.
    //
    //    Load pushes this statistic toward the null's 50%, never past it, which
    //    is the safe direction: 10% idle, 33-49% across eight runs at 13x load.
    const grew = perScan((c) => {
      const third = Math.floor(c.length / 3);
      const early = c.slice(0, third);
      const late = c.slice(-third);
      let costlier = 0;
      for (const l of late) for (const e of early) if (l > e) costlier++;
      return costlier / (late.length * early.length);
    });
    expect(
      grew,
      `${(grew * 100).toFixed(0)}% of late/early chunk pairs got dearer — the scan's ` +
        `per-chunk cost is growing with file position`
    ).toBeLessThan(0.75);

    // The engine's own `longestBlockMs` is the number a future reader will quote,
    // so it still has to be measuring something. Its window sits INSIDE the one
    // timed above (its `chunkStart` is a microtask after `resumed`), so it cannot
    // legitimately exceed that scan's own worst chunk; the slack is deliberately
    // far wider than `Date.now` rounding, because this line is here to catch the
    // field being computed over the whole scan instead of per chunk, not to
    // referee two clocks.
    expect(scans[0].longestBlockMs).toBeLessThanOrEqual(Math.max(...scans[0].chunkMs) + 20);

    console.log(
      `[E17-01] 7.7MB / ${SESSION_TRANSCRIPT_FACTS.lines} lines x3 scans: ` +
        `chunks=${scans[0].chunkMs.length} typical=${typical.toFixed(2)}ms ` +
        `worst=${worst.toFixed(2)}ms grew=${(grew * 100).toFixed(0)}% ` +
        `longest uninterrupted=${scans[0].longestBlockMs}ms`
    );
    // An explicit ceiling, for #512's reason (PR #585): three scans of 7.7 MB is
    // ~150 ms idle but ~2.1 s under the 13x synthetic load these numbers were
    // sized against, and vitest's 5 s default is close enough to that to turn a
    // loaded runner into an opaque timeout. The ceiling sits far above every
    // assertion so the ASSERTION is always the verdict.
  }, 30_000);

  // The claim above is only worth anything if the DEFAULT yield really hands
  // the loop back — a timer firing during the scan is the closest a unit test
  // gets to "the terminal kept reading". The watcher's own poll is a 100ms
  // interval on this same loop.
  it('lets the event loop run while it scans', async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 1);
    try {
      await search([{ sessionId: 's1', file: SESSION_TRANSCRIPT }], {
        sessionIds: ['s1'],
        query: { term: 'switchboard' },
        limit: 1,
      });
    } finally {
      clearInterval(timer);
    }
    expect(ticks).toBeGreaterThanOrEqual(3);
  });

  it('yields to the event loop between chunks', async () => {
    let yields = 0;
    await search([{ sessionId: 's1', file: SESSION_TRANSCRIPT }], {
      sessionIds: ['s1'],
      query: { term: 'switchboard' },
      limit: 1,
    }, { chunkBytes: 64 * 1024, onChunk: () => { yields++; } });
    // 7.7MB at 64KB a chunk — the exact count is the file's business, that
    // there are many of them is the engine's.
    expect(yields).toBeGreaterThan(50);
  });
});

describe('what it matches', () => {
  it('is case-insensitive by default and case-sensitive on request', async () => {
    const file = transcript('case.jsonl', [say('Switchboard and switchboard and SWITCHBOARD')]);
    const t = [{ sessionId: 's', file }];
    expect((await search(t, { sessionIds: ['s'], query: { term: 'switchboard' } })).total).toBe(3);
    expect(
      (await search(t, { sessionIds: ['s'], query: { term: 'switchboard', caseSensitive: true } }))
        .total
    ).toBe(1);
  });

  it('honours whole-word, including for a term that starts with punctuation', async () => {
    const file = transcript('word.jsonl', [say('config configuration reconfigure --force enforce')]);
    const t = [{ sessionId: 's', file }];
    expect((await search(t, { sessionIds: ['s'], query: { term: 'config' } })).total).toBe(3);
    expect(
      (await search(t, { sessionIds: ['s'], query: { term: 'config', wholeWord: true } })).total
    ).toBe(1);
    // `\b` would anchor against the SPACE before the dash and refuse this;
    // lookarounds say the thing the option promises.
    expect(
      (await search(t, { sessionIds: ['s'], query: { term: '--force', wholeWord: true } })).total
    ).toBe(1);
  });

  it('treats a literal term as literal, not as a pattern', async () => {
    const file = transcript('literal.jsonl', [say('a.b and axb')]);
    const t = [{ sessionId: 's', file }];
    expect((await search(t, { sessionIds: ['s'], query: { term: 'a.b' } })).total).toBe(1);
    expect((await search(t, { sessionIds: ['s'], query: { term: 'a.b', regex: true } })).total).toBe(
      2
    );
  });

  it('reports an uncompilable regex as a bad pattern instead of throwing', async () => {
    const file = transcript('bad.jsonl', [say('anything')]);
    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: '(unclosed', regex: true },
    });
    expect(r.error?.code).toBe('bad-pattern');
    expect(r.error?.message).toBeTruthy();
    expect(r.hits).toEqual([]);
    expect(r.total).toBe(0);
  });

  // MEASURED BEFORE THIS GUARD EXISTED: `(a+)+$` against 60 characters held the
  // main thread for 146 SECONDS — every terminal, the watcher's poll and the UI
  // dead for the duration. No chunking helps; it is one `exec`. So the shape is
  // refused before it is compiled. The header says why this is a guard rail and
  // not a proof, and what the real fix is.
  it('refuses a pattern that would backtrack for minutes, in milliseconds', async () => {
    const file = transcript('redos.jsonl', [say('a'.repeat(60) + '!')]);
    const t0 = Date.now();
    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: '(a+)+$', regex: true },
    });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.error?.code).toBe('bad-pattern');
    expect(r.error?.message).toContain('repeat inside a repeat');
  });

  it('refuses the shape, not every group with a quantifier on it', () => {
    for (const bad of ['(a+)+', '(a*)*', '(\\s*)+', '([a-z]+){2,}', '(x(y+))+', '(a?)+']) {
      expect(unsafeRegexShape(bad), bad).toBe(true);
    }
    // `(foo|bar)+` is an ordinary pattern and blows up only when the branches
    // OVERLAP, which needs a real analysis. Refusing every quantified
    // alternation would reject far more working patterns than it protects.
    for (const ok of ['(foo|bar)+', '(abc)+', 'a+b+', '\\(a+\\)+', '[(]a+[)]+', '(?:err|warn)+']) {
      expect(unsafeRegexShape(ok), ok).toBe(false);
    }
  });

  it('answers partially rather than running for ever', async () => {
    const file = transcript(
      'slow.jsonl',
      Array.from({ length: 200 }, (_, i) => say(`REPEATED text ${i}`))
    );
    // A deadline of zero expires on the first check, which is the only way to
    // drive this deterministically — a real one is 3s against a 45ms scan.
    const r = await search(
      [{ sessionId: 's', file }],
      { sessionIds: ['s'], query: { term: 'REPEATED' } },
      { deadlineMs: 0, chunkBytes: 512 }
    );
    expect(r.error?.code).toBe('timed-out');
    expect(r.groups[0].blocks).toBeLessThan(200); // it really did stop early
  });

  it('does not spin on a pattern that can match nothing', async () => {
    const file = transcript('zero.jsonl', [say('yyy')]);
    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'x*', regex: true },
    });
    // Every position can match empty; none of them counts as a hit.
    expect(r.total).toBe(0);
    expect(r.error).toBeUndefined();
  });

  it('finds nothing, quietly, for an empty term', async () => {
    const file = transcript('empty-term.jsonl', [say('plenty here')]);
    const r = await search([{ sessionId: 's', file }], { sessionIds: ['s'], query: { term: '' } });
    expect(r.hits).toEqual([]);
    expect(r.error).toBeUndefined();
  });

  it('locates the match inside the snippet it returns', async () => {
    const file = transcript('snippet.jsonl', [say('x'.repeat(400) + 'NEEDLE' + 'y'.repeat(400))]);
    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });
    const hit = r.hits[0];
    expect(hit.snippet.slice(hit.matchStart, hit.matchStart + hit.matchLength)).toBe('NEEDLE');
    expect(hit.snippet.startsWith('…')).toBe(true);
    expect(hit.snippet.endsWith('…')).toBe(true);
  });
});

describe('what it searches', () => {
  // §5.31: "it searches everything, including what the view is hiding".
  // DETAIL_CAP is the sharpest case — `quiet` verbosity hides tool output, and
  // tool output is exactly where an error string lives.
  it('sees past DETAIL_CAP into tool output the Feed truncates', async () => {
    const filler = 'x'.repeat(DETAIL_CAP + 500);
    const entries = [
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'npm test' } }],
        },
      },
      {
        type: 'user',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', tool_use_id: 'tu1', content: filler + 'ENOENT-marker' }],
        },
      },
    ];
    const file = transcript('deep-out.jsonl', entries);

    // What the FEED holds does not contain it — that is the lie a DOM search
    // would tell, one layer down.
    const displayed = deriveIntents(entries[1])[0];
    expect(displayed.t).toBe('tool-result');
    expect(displayed.t === 'tool-result' && displayed.out).not.toContain('ENOENT-marker');

    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'ENOENT-marker' },
    });
    expect(r.total).toBe(1);
    expect(r.hits[0].field).toBe('tool.out');
    expect(r.hits[0].kind).toBe('tool');
    // ...and it is anchored to the TOOL block, not to the user line that
    // carried the result — the block the Feed renders that output inside.
    expect(r.hits[0].blockIndex).toBe(1);
  });

  // #704. The payload MOVED FIELDS in that change — it used to be `block.text`,
  // which this engine collects, and it is now `notice.raw`, which it had to be
  // taught. §5.31's promise is that a find searches everything the view is
  // hiding, and the collapsed row hides most of a notification by design: the
  // task id and the output-file path are only ever behind the expander.
  it('finds a term inside a background-task notification (#704)', async () => {
    const payload =
      '<task-notification>\n<task-id>bzz9marker</task-id>\n<summary>Monitor event: "CI on PR 53"</summary>\n<event>ubuntu-latest: pass</event>\n</task-notification>';
    const file = transcript('notice.jsonl', [
      { type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'watch CI' } },
      {
        type: 'user',
        origin: { kind: 'task-notification' },
        message: { role: 'user', content: payload },
      },
    ]);
    // the block really is a notice, or the assertions below prove nothing
    expect(
      deriveIntents({
        type: 'user',
        origin: { kind: 'task-notification' },
        message: { role: 'user', content: payload },
      })[0]
    ).toMatchObject({ block: { kind: 'notice' } });

    // a term the SUMMARY shows
    const shown = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'Monitor event' },
    });
    expect(shown.total).toBe(1);
    expect(shown.hits[0].field).toBe('notice');
    expect(shown.hits[0].kind).toBe('notice');

    // ...and one only the EXPANDER shows, which is the half that matters
    const hidden = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'bzz9marker' },
    });
    expect(hidden.total).toBe(1);
    expect(hidden.hits[0].field).toBe('notice');
    // block 2 of 2 — the ordinals are 1-based, and the prompt above is block 1
    expect(hidden.hits[0].blockIndex).toBe(2);
  });

  it('searches a tool call by what the user reads, not by its JSON escapes', async () => {
    const file = transcript('paths.jsonl', [
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'tu2',
              name: 'Read',
              input: { file_path: 'C:\\Projects\\switchboard\\src\\main\\index.ts' },
            },
          ],
        },
      },
    ]);
    // `tool.detail` is `JSON.stringify`d, so every one of these backslashes is
    // doubled in it. Searching the JSON would find nothing on the platform this
    // app is developed on.
    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'C:\\Projects\\switchboard' },
    });
    expect(r.total).toBe(1);
    expect(r.hits[0].field).toBe('tool.input');
  });

  // The engine skips building the text of a line whose RAW JSON cannot contain
  // the term, which is most of the file and most of the cost. A false negative
  // there would be invisible: fewer results, no error, no way to tell. Regex
  // mode takes the slow path by construction, so running the same term both
  // ways over a real transcript is a differential test of the fast one.
  it('the fast path finds exactly what the slow path finds', async () => {
    const target = [{ sessionId: 's', file: SESSION_TRANSCRIPT }];
    // Terms DRAWN FROM THE FIXTURE rather than hand-picked, so the set includes
    // the characters that decide whether the prefilter may be used at all —
    // backslashes, quotes, newlines, non-ASCII — instead of the ones a person
    // thinks to type. Deterministic, so a failure is reproducible.
    // Prose and the structured edit fields — DECODED values, which is what the
    // engine searches. Deliberately not `tool.detail`: that is the JSON text,
    // and a substring of it (`l -1",\n  "descri`) is a thing no user could ever
    // be looking for, which the first draft of this test proved by drawing one.
    const texts = feedOf(transcriptLines())
      .map((b) => b.text ?? b.tool?.newString ?? b.tool?.oldString ?? '')
      .filter((t) => t.length > 200);
    expect(texts.length).toBeGreaterThan(50);
    let seed = 20260811;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const terms = ['transcript', 'Session', 'npm run'];
    for (let i = 0; i < 16; i++) {
      const t = texts[rand(texts.length)];
      const at = rand(Math.max(1, t.length - 40));
      terms.push(t.slice(at, at + 12 + rand(20)));
    }
    for (const term of terms) {
      if (!term.trim()) continue;
      const fast = await search(target, { sessionIds: ['s'], query: { term }, limit: 1 });
      const slow = await search(target, {
        sessionIds: ['s'],
        // the slow path is the regex one, so the term has to be neutralised
        query: { term: term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), regex: true },
        limit: 1,
      });
      expect(fast.total, `term=${JSON.stringify(term)}`).toBe(slow.total);
      expect(fast.total, `term=${JSON.stringify(term)}`).toBeGreaterThan(0);
    }
  }, 60_000);

  it('finds a term that the raw-line prefilter cannot be used for', async () => {
    // A quote and a newline are both escaped in the JSONL, so the fast path
    // must switch itself off rather than miss the hit.
    const file = transcript('escapes.jsonl', [say('he said "halt" and\nthen stopped')]);
    const t = [{ sessionId: 's', file }];
    expect((await search(t, { sessionIds: ['s'], query: { term: '"halt"' } })).total).toBe(1);
    expect((await search(t, { sessionIds: ['s'], query: { term: 'and\nthen' } })).total).toBe(1);
  });

  it('searches thinking and todo blocks, which the view folds away', async () => {
    const file = transcript('hidden.jsonl', [
      {
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'the ORACLE said no' },
            {
              type: 'tool_use',
              id: 'tw',
              name: 'TodoWrite',
              input: { todos: [{ content: 'ship the ORACLE', status: 'pending' }] },
            },
          ],
        },
      },
    ]);
    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'ORACLE' },
    });
    expect(r.total).toBe(2);
    expect(r.hits.map((h) => h.kind).sort()).toEqual(['thinking', 'todos']);
  });

  // #491 made an attachment-only turn ("look at this", nothing typed) derive a
  // BLOCK where it used to derive none. That is a change to how many blocks a
  // file produces, and this engine's whole jump-to-block claim rests on its
  // count agreeing with the Feed's — so the agreement is pinned here rather
  // than assumed from the two derivations being the same function.
  it('counts an attachment-only prompt as a block, in step with the Feed', async () => {
    const attachOnly = {
      type: 'user',
      message: {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        ],
      },
    };
    const entries = [say('before'), attachOnly, say('after MARKER')];
    const file = transcript('attachment-only.jsonl', entries);

    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'MARKER' },
    });
    expect(r.groups[0].blocks).toBe(3);
    expect(r.hits[0].blockIndex).toBe(3);

    // ...and the Feed built from the same file agrees, which is the claim:
    // `blockIndex` is a jump target only while these two count alike.
    const feed = feedOf(entries.map((e) => JSON.stringify(e)));
    expect(feed.map((b) => b.kind)).toEqual(['assistant', 'user', 'assistant']);
    expect(feed[1].attachments).toEqual({ images: 1, documents: 0 });
    expect(feed[2].seq).toBe(3);
  });

  it('skips a malformed line without losing the blocks around it', async () => {
    const file = path.join(tmp, 'malformed.jsonl');
    fs.writeFileSync(
      file,
      [JSON.stringify(say('before')), '{not json at all', JSON.stringify(say('after MARKER'))].join(
        '\n'
      ) + '\n'
    );
    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'MARKER' },
    });
    expect(r.total).toBe(1);
    // two good lines, two blocks — the bad one derived none, in the file and in
    // the Feed alike, so the ordinals stay in step
    expect(r.groups[0].blocks).toBe(2);
    expect(r.hits[0].blockIndex).toBe(2);
  });
});

describe('a session with nothing to search', () => {
  it('returns empty for a session with no transcript, and does not error', async () => {
    const r = await search([{ sessionId: 's', file: null }], {
      sessionIds: ['s'],
      query: { term: 'anything' },
    });
    expect(r.hits).toEqual([]);
    expect(r.total).toBe(0);
    expect(r.error).toBeUndefined();
    expect(r.groups).toEqual([
      { sessionId: 's', hits: 0, blocks: 0, searched: false, aligned: false },
    ]);
  });

  it('returns empty for a transcript that is not there any more', async () => {
    const r = await search([{ sessionId: 's', file: path.join(tmp, 'gone.jsonl') }], {
      sessionIds: ['s'],
      query: { term: 'anything' },
    });
    expect(r.groups[0].searched).toBe(false);
    expect(r.error).toBeUndefined();
  });

  it('returns empty for an empty file', async () => {
    const file = path.join(tmp, 'blank.jsonl');
    fs.writeFileSync(file, '');
    const r = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'anything' },
    });
    expect(r.groups[0]).toMatchObject({ searched: true, blocks: 0, hits: 0 });
  });
});

describe('a transcript being written right now', () => {
  it('picks up a line appended mid-scan, exactly once', async () => {
    // Big enough to take many chunks, so the append lands well before EOF is
    // reached and the scan has to notice the file grew under it.
    const bulk = Array.from({ length: 400 }, (_, i) => say(`filler line ${i} ${'z'.repeat(200)}`));
    const file = transcript('growing.jsonl', bulk);

    let appended = false;
    const r = await search(
      [{ sessionId: 's', file }],
      { sessionIds: ['s'], query: { term: 'LATE-ARRIVAL' } },
      {
        chunkBytes: 4096,
        onChunk: () => {
          if (appended) return;
          appended = true;
          fs.appendFileSync(file, JSON.stringify(say('a LATE-ARRIVAL to the party')) + '\n');
        },
      }
    );
    expect(appended).toBe(true);
    // Not missed...
    expect(r.total).toBe(1);
    // ...and not counted twice, which is what a re-stat-and-reread would do.
    expect(r.hits).toHaveLength(1);
    expect(r.groups[0].blocks).toBe(bulk.length + 1);
  });

  it('ignores a half-written trailing line until it is complete', async () => {
    const file = path.join(tmp, 'partial.jsonl');
    const whole = JSON.stringify(say('first HALFWAY line'));
    const half = JSON.stringify(say('second HALFWAY line')).slice(0, 40);
    fs.writeFileSync(file, whole + '\n' + half);

    const before = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'HALFWAY' },
    });
    expect(before.total).toBe(1);
    expect(before.groups[0].blocks).toBe(1);

    // the writer finishes the record
    fs.appendFileSync(file, JSON.stringify(say('second HALFWAY line')).slice(40) + '\n');
    const after = await search([{ sessionId: 's', file }], {
      sessionIds: ['s'],
      query: { term: 'HALFWAY' },
    });
    expect(after.total).toBe(2);
    expect(after.groups[0].blocks).toBe(2);
  });

  it('reads a multi-byte character split across a chunk boundary', async () => {
    // A chunk boundary lands wherever the writer flushed; decoding each chunk
    // on its own turns the character straddling it into replacement characters
    // and silently changes the text being searched (#194's lesson).
    const pad = 'a'.repeat(300);
    const file = transcript('utf8.jsonl', [say(`${pad}— naïve 日本語 —${pad}`)]);
    for (const chunkBytes of [16, 17, 32, 64, 128]) {
      const r = await search(
        [{ sessionId: 's', file }],
        { sessionIds: ['s'], query: { term: 'naïve 日本語' } },
        { chunkBytes }
      );
      expect(r.total, `chunkBytes=${chunkBytes}`).toBe(1);
    }
  });
});

describe('scope is a parameter', () => {
  it('searches a list of sessions and reports them separately', async () => {
    const a = transcript('scope-a.jsonl', [say('alpha SHARED'), say('alpha SHARED again')]);
    const b = transcript('scope-b.jsonl', [say('beta SHARED')]);
    const r = await search(
      [
        { sessionId: 'a', file: a },
        { sessionId: 'b', file: b },
      ],
      { sessionIds: ['a', 'b'], query: { term: 'SHARED' } }
    );
    expect(r.total).toBe(3);
    expect(r.groups.map((g) => [g.sessionId, g.hits])).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
    expect(new Set(r.hits.map((h) => h.sessionId))).toEqual(new Set(['a', 'b']));
  });

  it('caps the hits it returns but still counts what it found', async () => {
    const file = transcript(
      'many.jsonl',
      Array.from({ length: 50 }, (_, i) => say(`REPEATED ${i}`))
    );
    const r = await search(
      [{ sessionId: 's', file }],
      { sessionIds: ['s'], query: { term: 'REPEATED' }, limit: 10 },
      { limit: 10 }
    );
    expect(r.hits).toHaveLength(10);
    expect(r.total).toBe(50);
    expect(r.truncated).toBe(true);
  });
});

describe('lining the file up with the view buffer', () => {
  it('ignores subagent blocks when aligning, since they are not in this file', () => {
    // `mainIndex` is the ordinal the alignment counts in — sidechain blocks are
    // not in this trail, so it can run ahead of nothing here and simply equals
    // the file ordinal.
    const trail = [
      { index: 8, mainIndex: 8, kind: 'assistant' as const, ts: 't8' },
      { index: 9, mainIndex: 9, kind: 'user' as const, ts: 't9' },
      { index: 10, mainIndex: 10, kind: 'assistant' as const, ts: 't10' },
    ];
    const loaded: FeedBlock[] = [
      { seq: 40, kind: 'assistant', ts: 't8', sidechain: false },
      {
        seq: 41,
        kind: 'tool',
        ts: 'tx',
        sidechain: true,
        tool: { name: 'Bash', category: 'shell', summary: '' },
      },
      { seq: 42, kind: 'user', ts: 't9', sidechain: false },
      { seq: 43, kind: 'assistant', ts: 't10', sidechain: false },
    ];
    const a = alignToLoaded(trail, loaded);
    expect(a).not.toBeNull();
    expect(a?.firstLoadedIndex).toBe(8);
    expect(a?.loadedMain.map((b) => b.seq)).toEqual([40, 42, 43]);
  });

  it('refuses to align against a Feed whose newest block is not in this file', async () => {
    const file = transcript('mine.jsonl', [say('one TARGET', 't1'), say('two TARGET', 't2')]);
    const other = feedOf([JSON.stringify(say('a wholly different conversation', 't9'))]);
    const r = await search([{ sessionId: 's', file, loaded: other }], {
      sessionIds: ['s'],
      query: { term: 'TARGET' },
    });
    expect(r.groups[0].aligned).toBe(false);
    // Snippet-only rather than a plausible-looking wrong seq: scrolling the
    // Feed to the wrong block is the same class of lie as searching the DOM.
    for (const h of r.hits) {
      expect(h.seq).toBeUndefined();
      // ...and it does NOT claim they are earlier in the session either. We do
      // not know where they are; "earlier" would be a guess with a confident
      // face on it, and the missing `seq` is already the signal E17-02 reads.
      expect(h.earlierThanLoaded).toBe(false);
    }
  });

  // THE BUG THIS FIXTURE CANNOT SEE. The bound transcript can carry its own
  // `isSidechain: true` lines (`watcher.ts` marks a block sidechain when the
  // LINE says so, or when it came from a subagent file), and the watcher gives
  // those a `seq` like any other while the Feed keeps them apart. Counting them
  // in the same ordinal the alignment arithmetic uses shifts every mapping past
  // the first one — a click that scrolls to the wrong block. The captured
  // transcript has 3,531 `isSidechain` fields and not one of them is `true`, so
  // only a hand-built file pins this.
  it('counts the bound file’s own sidechain lines apart from the main ones', async () => {
    const lines = [
      say('B1 TARGET', 't1'),
      say('B2 TARGET', 't2'),
      { ...(say('B3 TARGET', 't3') as object), isSidechain: true },
      say('B4 TARGET', 't4'),
      say('B5 TARGET', 't5'),
    ];
    const file = transcript('sidechain.jsonl', lines);

    // What the watcher would be holding: same derivation, sidechain flag and
    // all, with the last three blocks in the window.
    const feed = new FeedBuffer(() => {}, 3);
    const all = lines.map((l, i) =>
      feed.push(
        { kind: 'assistant', text: `B${i + 1} TARGET`, ts: `t${i + 1}` },
        { sidechain: (l as { isSidechain?: boolean }).isSidechain === true }
      )
    );
    expect(all.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);
    const loaded = feed.list(); // seqs 3,4,5 — one of them sidechain

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'TARGET' },
    });

    expect(r.groups[0].aligned).toBe(true);
    // Every resolved hit must point at the block that really holds its text.
    const byIndex = new Map(r.hits.map((h) => [h.blockIndex, h]));
    for (const [index, h] of byIndex) {
      if (h.seq === undefined) continue;
      const block = loaded.find((b) => b.seq === h.seq);
      expect(block?.text, `file block ${index} resolved to seq ${h.seq}`).toBe(`B${index} TARGET`);
    }
    // ...and the sidechain block itself resolves to nothing rather than to a
    // neighbour: which loaded sidechain block it is depends on subagent files
    // this scan never read.
    expect(byIndex.get(3)?.seq).toBeUndefined();
    expect(byIndex.get(4)?.seq).toBe(4);
    expect(byIndex.get(5)?.seq).toBe(5);
  });

  it('aligns when the watcher is a few lines behind the file', async () => {
    // The everyday runtime case: the scan reads to EOF, the watcher's last poll
    // did not. The loaded window is then a strict prefix-shifted subset and the
    // newest file blocks have no seq — without claiming to be old.
    const lines = Array.from({ length: 12 }, (_, i) => say(`line ${i + 1} TARGET`, `t${i + 1}`));
    const file = transcript('behind.jsonl', lines);
    const loaded = feedOf(lines.slice(0, 9).map((l) => JSON.stringify(l))).slice(-4); // blocks 6..9

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'TARGET' },
    });

    expect(r.groups[0].aligned).toBe(true);
    const seqOf = new Map(r.hits.map((h) => [h.blockIndex, h.seq]));
    expect(seqOf.get(6)).toBe(6);
    expect(seqOf.get(9)).toBe(9);
    expect(seqOf.get(5)).toBeUndefined(); // evicted...
    expect(r.hits.find((h) => h.blockIndex === 5)?.earlierThanLoaded).toBe(true);
    expect(seqOf.get(12)).toBeUndefined(); // ...and not yet drained
    expect(r.hits.find((h) => h.blockIndex === 12)?.earlierThanLoaded).toBe(false);
  });

  it('refuses when more than one block in the file could be the one on screen', async () => {
    // Two indistinguishable blocks (same kind, no timestamp) and a one-block
    // view: "it matched" carries no information, and the two answers are a
    // block apart. Untimestamped transcript lines are rare, which is exactly
    // why the ambiguity has to be refused rather than resolved by position.
    const file = transcript('twins.jsonl', [say('one TARGET'), say('two TARGET')]);
    const r = await search(
      [{ sessionId: 's', file, loaded: feedOf([JSON.stringify(say('two TARGET'))]) }],
      { sessionIds: ['s'], query: { term: 'TARGET' } }
    );
    expect(r.groups[0].aligned).toBe(false);
  });

  it('leaves every hit snippet-only when the renderer holds nothing', async () => {
    const file = transcript('unloaded.jsonl', [say('a TARGET here')]);
    const r = await search([{ sessionId: 's', file, loaded: [] }], {
      sessionIds: ['s'],
      query: { term: 'TARGET' },
    });
    expect(r.groups[0].aligned).toBe(false);
    expect(r.hits[0].seq).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// #458 — lining a DIRECT session up, where the shape match cannot.
//
// The gap this closes, in one sentence: a Direct session's Feed is built from
// the stream, whose blocks are stamped with the moment the message reached us,
// so `alignByShape` — which reads the FILE's timestamps back off the rendered
// blocks — never matched a single one of them, and §5.31's flagship gesture was
// dead on the app's default transport since #381.
//
// Every test below runs the REAL `StreamFeed` over the REAL messages, rather
// than hand-building blocks that would only prove the assertion I wrote.
// ---------------------------------------------------------------------------
describe('lining a Direct session up (#458)', () => {
  /**
   * What the FEED holds for a session the STREAM built.
   *
   * The conversion is the one the Claude Code VS Code extension performs in its
   * own transcript→stream path (read out of the bundle 2026-08-13, per the
   * standing rule): `message` is passed through VERBATIM and everything the FILE
   * wrapped it in — timestamp, uuid, cwd, isSidechain — is dropped. That is what
   * makes this a fair stand-in for the transport rather than a copy of the file
   * path with a different name.
   *
   * `isMeta` lines are skipped, which is the one ASSUMPTION here: they are the
   * CLI's own bookkeeping rather than conversation, and `deriveIntents` refuses
   * them before it looks at anything else. If a real CLI turned out to stream
   * them, the alignment would REFUSE (see `shapeAgrees`) and every hit would
   * come back snippet-only — i.e. it would fail back to the behaviour this item
   * replaced, never to a wrong jump. Measured for one of them (issue 693): the
   * `isMeta` text line the CLI writes after an attachment-only prompt did not
   * reach the stream on 2.1.352; that turn's only `user` frame was the echo.
   *
   * With `echoUuids`, a PROMPT line that has a `uuid` goes out as the echo the real CLI sends,
   * `isReplay: true` with the same uuid (issue 2027, measured on 2.1.352). A
   * tool result's line does not: no echo carries it.
   */
  function streamFeedOf(lines: string[], { echoUuids = false } = {}): FeedBlock[] {
    const sf = new ClaudeFedFeed();
    for (const line of lines) {
      let e: Record<string, unknown>;
      try {
        e = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (e.isMeta === true) continue;
      // A COMPACTION'S BOUNDARY (#1259), in the wire's spelling: the stream
      // sends it as `system:compact_boundary` with snake_case metadata, and the
      // Feed draws a divider from it, so a stream-built Feed holds a block here
      // exactly where the file's derivation counts one.
      if (e.type === 'system' && e.subtype === 'compact_boundary') {
        const m = (e.compactMetadata ?? {}) as Record<string, unknown>;
        sf.offer('s', {
          type: 'system',
          subtype: 'compact_boundary',
          compact_metadata: { trigger: m.trigger, pre_tokens: m.preTokens, post_tokens: m.postTokens },
        });
        continue;
      }
      if (e.type !== 'assistant' && e.type !== 'user') continue;
      // THE WIRE'S OWN FLAG (#1026). The CLI's converter writes one field for
      // a user message, `isSynthetic: isMeta || isVisibleInTranscriptOnly ||
      // isCompactSummary`, and this file holds one line it is true for: a
      // compaction summary. A stream that was really built from this
      // conversation carried it, so this one does.
      const synthetic = e.type === 'user' && (e.isVisibleInTranscriptOnly === true || e.isCompactSummary === true);
      const content = (e.message as { content?: unknown } | undefined)?.content;
      const toolResult =
        Array.isArray(content) && content.some((c) => (c as { type?: string } | null)?.type === 'tool_result');
      const echo = echoUuids && e.type === 'user' && typeof e.uuid === 'string' && !synthetic && !toolResult;
      sf.offer('s', {
        type: e.type,
        message: e.message,
        parent_tool_use_id: null,
        ...(synthetic ? { isSynthetic: true } : {}),
        ...(echo ? { uuid: e.uuid, isReplay: true } : {}),
      });
    }
    return sf.blocks('s');
  }

  /** An assistant turn with the id the API gives every one of them. */
  const said = (id: string, text: string, ts?: string): unknown => ({
    type: 'assistant',
    ...(ts ? { timestamp: ts } : {}),
    message: { role: 'assistant', id, content: [{ type: 'text', text }] },
  });

  /** A tool call — the one block whose id is unique across the conversation. */
  const called = (id: string, name: string, summary: string, ts?: string): unknown => ({
    type: 'assistant',
    ...(ts ? { timestamp: ts } : {}),
    message: {
      role: 'assistant',
      id: `msg_for_${id}`,
      content: [{ type: 'tool_use', id, name, input: { command: summary } }],
    },
  });

  const ask = (text: string, ts?: string): unknown => ({
    type: 'user',
    ...(ts ? { timestamp: ts } : {}),
    message: { role: 'user', content: text },
  });

  /** A prompt as the real CLI writes one we SENT: the line keeps our uuid (issue 2027). */
  const askAs = (uuid: string, text: string, ts?: string): unknown => ({
    ...(ask(text, ts) as Record<string, unknown>),
    uuid,
  });

  // THE POINT OF THE ITEM, over the real captured transcript: a Direct session
  // whose Feed the stream built, every block of it stamped with a time that is
  // nowhere in the file, and the hits still resolve to the seq the renderer is
  // showing — including the arithmetic that says which ones are too far back.
  it('resolves hits to the seq a stream-built Feed is showing', async () => {
    const lines = transcriptLines();
    const loaded = streamFeedOf(lines);
    expect(loaded).toHaveLength(BLOCK_CAP); // the same eviction as the file path

    // The premise, asserted rather than assumed: not one rendered timestamp is
    // a timestamp from the file, which is why `alignByShape` cannot help here.
    const fileStamps = new Set(
      lines.map((l) => (JSON.parse(l) as { timestamp?: string }).timestamp).filter(Boolean)
    );
    // Every block IS stamped, and no stamp is one of the file's — so `same()`'s
    // `a.ts === b.ts` is false at every position and the shape match is dead on
    // arrival. This is what makes the assertions below non-vacuous.
    expect(loaded.every((b) => typeof b.ts === 'string' && !fileStamps.has(b.ts))).toBe(true);

    const r = await search([{ sessionId: 's1', file: SESSION_TRANSCRIPT, loaded }], {
      sessionIds: ['s1'],
      query: { term: 'transcript' },
      limit: 5000,
    });

    expect(r.error).toBeUndefined();
    expect(r.groups[0].aligned).toBe(true);

    const jumpable = r.hits.filter((h) => typeof h.seq === 'number');
    expect(jumpable.length).toBeGreaterThan(0);
    // Every seq it hands out is a block the renderer actually holds...
    const held = new Map(loaded.map((b) => [b.seq, b]));
    let proved = 0;
    for (const h of jumpable) {
      const block = held.get(h.seq as number);
      expect(block).toBeDefined();
      expect(block?.kind).toBe(h.kind);
      expect(h.earlierThanLoaded).toBe(false);
      // ...and it is the RIGHT one. Kind alone is far too weak to say that on a
      // real feed: kinds repeat constantly, so a systematic off-by-a-few would
      // survive it at most positions. For a prose hit the block's own TEXT has
      // to contain the term, which nothing but the correct block does.
      //
      // Note what this test can NOT pin, so nobody reads more into it than is
      // there: in this fixture the stream Feed's `seq` happens to equal the
      // file's ordinal (no sidechain lines, one derivation, so both run 580 to
      // 1,579), which means an implementation that ignored the offset
      // arithmetic and returned `mainIndex` would satisfy every assertion here.
      // The offset itself is pinned by the small-window cases below, where the
      // view starts partway into the file and the two numbers differ.
      //
      // Blocks AT the cap are skipped: the Feed truncates prose at `TEXT_CAP`
      // and the engine deliberately does not (§5.31 — find sees what the view is
      // hiding), so a match past the cap is genuinely absent from what the
      // renderer holds. (`h.matchStart` cannot answer this — it is an offset
      // into the snippet, not into the block.)
      const text = block?.text;
      if (h.field === 'text' && text !== undefined && text.length < TEXT_CAP) {
        expect(text.toLowerCase()).toContain('transcript');
        proved++;
      }
    }
    // …and that stronger check actually ran, on a real sample rather than on
    // the one hit that happened to qualify. Observed on this fixture: 16.
    expect(proved).toBeGreaterThanOrEqual(15);
    // ...and the ones it will not jump to are exactly the evicted ones, still
    // readable in the list. That boundary is §5.31's, and it stays.
    const listOnly = r.hits.filter((h) => h.seq === undefined);
    expect(listOnly.length).toBeGreaterThan(0);
    expect(listOnly.every((h) => h.earlierThanLoaded)).toBe(true);
  });

  it('lands a hit on the block a stream-built Feed rendered for it', async () => {
    const entries = [
      ask('find me the NEEDLE', 'f1'),
      said('msg_a', 'looking for it', 'f2'),
      called('toolu_1', 'Bash', 'grep NEEDLE .', 'f3'),
      said('msg_b', 'the NEEDLE is in the haystack', 'f4'),
    ];
    const file = transcript('direct.jsonl', entries);
    const loaded = streamFeedOf(entries.map((e) => JSON.stringify(e)));

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.groups[0].aligned).toBe(true);
    // The whole window maps, not just the block that carried the anchoring id:
    // the user's prompt has no id of its own and is still jumpable.
    const prompt = r.hits.find((h) => h.kind === 'user');
    expect(loaded.find((b) => b.seq === prompt?.seq)?.text).toBe('find me the NEEDLE');
    const answer = r.hits.find((h) => h.kind === 'assistant' && h.field === 'text');
    expect(loaded.find((b) => b.seq === answer?.seq)?.text).toContain('haystack');
  });

  it('lands on the message id alone, for a session that has called no tool', async () => {
    const entries = [ask('hello', 'f1'), said('msg_a', 'a NEEDLE in prose', 'f2')];
    const file = transcript('prose-only.jsonl', entries);
    const loaded = streamFeedOf(entries.map((e) => JSON.stringify(e)));

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.groups[0].aligned).toBe(true);
    expect(loaded.find((b) => b.seq === r.hits[0].seq)?.text).toBe('a NEEDLE in prose');
  });

  // An id says WHERE; it does not say the two sequences are the same sequence.
  // A Feed holding a block the file does not — a turn whose tokens were never
  // written down — shifts every hit past it by one, and one wrong jump costs
  // more trust than a hundred honest refusals earn.
  //
  // SINCE #496 THAT REFUSAL IS PER HIT, not per session: the OFFSET is still
  // declined (a hit with no id of its own stays unjumpable, which is what the
  // second half asserts), while a hit whose own `srcId` is on a loaded block
  // resolves — that block IS this hit's block whatever the offset says. Both
  // halves are asserted so the test says WHICH mechanism answered, the lesson
  // #492's review left behind.
  it('degrades per hit — not per session — when the Feed holds a block the file does not', async () => {
    // ARRANGED SO THAT ONLY `shapeAgrees` CAN REFUSE IT, which took two goes to
    // get right and is worth writing down:
    //
    //  * the ghost must not sit BETWEEN two id-bearing blocks, or the ids on
    //    either side of it imply different offsets and the disagreement check
    //    refuses first;
    //  * the window must not start at the file's first block, or every offset
    //    comes out at 0 and the `firstLoadedIndex < 1` guard refuses first.
    //
    // So the ghost goes at the FRONT of a window that starts at file block 2,
    // where every id still agrees on an offset of 2 — and the only thing wrong
    // is that the ghost's `assistant` lands where the file says `tool`.
    const entries = [
      ask('a NEEDLE question', 'f1'),
      called('toolu_0', 'Read', 'src/x.ts', 'f2'),
      called('toolu_1', 'Bash', 'ls', 'f3'),
      said('msg_b', 'two NEEDLE', 'f4'),
      called('toolu_2', 'Grep', 'rg NEEDLE', 'f5'),
      said('msg_c', 'three', 'f6'),
    ];
    const file = transcript('extra-block.jsonl', entries);
    const loaded = streamFeedOf(
      [
        said('msg_ghost', 'a turn that was never written down'),
        entries[2],
        entries[3],
        entries[4],
        entries[5],
      ].map((e) => JSON.stringify(e))
    );
    expect(loaded).toHaveLength(5);

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    // The id-bearing hits land, on the blocks their own ids name...
    const byId = r.hits.find((h) => h.blockIndex === 4);
    expect(loaded.find((b) => b.seq === byId?.seq)?.text).toBe('two NEEDLE');
    expect(r.groups[0].aligned).toBe(true);
    // ...and the OFFSET is still refused, which is the half that keeps the
    // ghost honest: the user's prompt carries no id, so the only thing that
    // could resolve it is the arithmetic — and it must not. (Contrast the
    // ghost-free sibling below, where the same prompt IS reachable.)
    const noId = r.hits.find((h) => h.kind === 'user');
    expect(noId).toBeDefined();
    expect(noId?.seq).toBeUndefined();
  });

  // ...and the SAME window without the ghost aligns. Without this, the test
  // above would pass just as well for a file shape that never lines up at all.
  it('...and lines the same window up once the ghost is gone', async () => {
    const entries = [
      ask('a NEEDLE question', 'f1'),
      called('toolu_0', 'Read', 'src/x.ts', 'f2'),
      called('toolu_1', 'Bash', 'ls', 'f3'),
      said('msg_b', 'two NEEDLE', 'f4'),
      called('toolu_2', 'Grep', 'rg NEEDLE', 'f5'),
      said('msg_c', 'three', 'f6'),
    ];
    const file = transcript('no-ghost.jsonl', entries);
    const loaded = streamFeedOf(entries.slice(1).map((e) => JSON.stringify(e)));

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.groups[0].aligned).toBe(true);
    // block 4 is the third block of the window and resolves to its seq...
    const inWindow = r.hits.find((h) => h.blockIndex === 4);
    expect(loaded.find((b) => b.seq === inWindow?.seq)?.text).toBe('two NEEDLE');
    // ...while block 1, the prompt, is off the front of the view and stays
    // list-only, marked as earlier rather than silently unjumpable.
    const evicted = r.hits.find((h) => h.blockIndex === 1);
    expect(evicted?.seq).toBeUndefined();
    expect(evicted?.earlierThanLoaded).toBe(true);
  });

  it('refuses the OFFSET when two ids disagree about where the window starts', async () => {
    // EVERY PROSE BLOCK THE SAME KIND, so the shape check cannot be what refuses
    // this — otherwise the test passes with the disagreement check deleted,
    // which is how it was written the first time. They carry `msg:` ids, and the
    // ghost in the middle shifts the two after it.
    //
    // The PROMPT is here for #496: it is the one block with no id of its own, so
    // it is the only hit whose fate still depends on the arithmetic. The prose
    // hits resolving by id is the new behaviour; the prompt staying unjumpable
    // is the proof that the disagreement check still fired.
    const entries = [
      ask('a NEEDLE question', 'f0'),
      said('msg_1', 'one NEEDLE', 'f1'),
      said('msg_2', 'two', 'f2'),
      said('msg_3', 'three NEEDLE', 'f3'),
      said('msg_4', 'four', 'f4'),
    ];
    const file = transcript('disagree.jsonl', entries);
    const loaded = streamFeedOf(
      [
        entries[0],
        entries[1],
        entries[2],
        said('msg_ghost', 'never written down'),
        entries[3],
        entries[4],
      ].map((e) => JSON.stringify(e))
    );
    // ids before the ghost say the window starts at 1; ids after it say 0.
    expect(loaded).toHaveLength(6);

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    // the id-bearing prose hits land on their own blocks...
    const one = r.hits.find((h) => h.blockIndex === 2);
    expect(loaded.find((b) => b.seq === one?.seq)?.text).toBe('one NEEDLE');
    const three = r.hits.find((h) => h.blockIndex === 4);
    expect(loaded.find((b) => b.seq === three?.seq)?.text).toBe('three NEEDLE');
    // ...and the prompt, which has no id, does not — the offset is still
    // refused, which is the whole claim of this test.
    const prompt = r.hits.find((h) => h.kind === 'user');
    expect(prompt).toBeDefined();
    expect(prompt?.seq).toBeUndefined();
  });

  // THE RESUMED DIRECT SESSION (#495), which is what a window starting before
  // the file's first block really is: #395 hydrates the previous conversation
  // into the Feed, so the view holds MORE at the front than the new transcript
  // does. The old code refused the whole session for it — every hit read-only,
  // including the ones sitting in the file — and that is what the owner hit on
  // the v0.6.0 dogfood.
  //
  // The offset is STILL refused (it is genuinely unknown), and #496's per-hit
  // join is what makes the session usable anyway. Both halves asserted.
  it('jumps to the hits it can identify in a resumed session, offset or no offset', async () => {
    const entries = [
      ask('a NEEDLE question', 'f1'),
      said('msg_2', 'two NEEDLE', 'f2'),
      said('msg_3', 'three', 'f3'),
    ];
    const file = transcript('resumed.jsonl', entries);
    // `msg_1` is in the view and in no file this scan can see — the replayed
    // conversation, sitting in front of everything the new transcript has.
    const loaded = streamFeedOf(
      [said('msg_1', 'one, from the replayed conversation'), ...entries].map((e) => JSON.stringify(e))
    );
    expect(loaded).toHaveLength(4);

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    // the post-resume block is reachable by its own id — the fix
    const byId = r.hits.find((h) => h.blockIndex === 2);
    expect(loaded.find((b) => b.seq === byId?.seq)?.text).toBe('two NEEDLE');
    expect(r.groups[0].aligned).toBe(true);
    // ...and the prompt, which has no id, is still not: the arithmetic that
    // would have placed it is exactly what a hydrated front makes unknowable.
    const prompt = r.hits.find((h) => h.kind === 'user');
    expect(prompt).toBeDefined();
    expect(prompt?.seq).toBeUndefined();
  });

  // ISSUE 2027: a prompt DOES have an id, the uuid the host sent it with. The
  // CLI keeps it as the line's `uuid` and hands it back on the echo (measured
  // on 2.1.352: the same string in all three places). The same resumed window
  // as above, with the uuid the real CLI writes: the offset is still refused,
  // and the prompt lands anyway, on its own id.
  it('joins a prompt on the uuid the CLI kept from the send, offset or no offset (issue 2027)', async () => {
    const entries = [
      askAs('20270000-0000-4000-8000-00000000000a', 'a NEEDLE question', 'f1'),
      said('msg_2', 'two', 'f2'),
    ];
    const file = transcript('resumed-with-uuid.jsonl', entries);
    const loaded = streamFeedOf(
      [said('msg_1', 'one, from the replayed conversation'), ...entries].map((e) => JSON.stringify(e)),
      { echoUuids: true }
    );
    expect(loaded.find((b) => b.kind === 'user')?.turnId).toBe('20270000-0000-4000-8000-00000000000a');
    // the premise: no offset, so only the id can place the prompt
    expect(alignToLoaded([], loaded)).toBeNull();

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    const prompt = r.hits.find((h) => h.kind === 'user');
    expect(loaded.find((b) => b.seq === prompt?.seq)?.text).toBe('a NEEDLE question');
    expect(r.groups[0].aligned).toBe(true);
  });

  it('does not join on a prompt uuid the file used for two blocks', async () => {
    // one message, two text items: two prompt blocks wearing the one id, so
    // "it matched" does not say which — the `msg:` rule, for `user:`
    const twin = {
      type: 'user',
      uuid: 'u-twin',
      timestamp: 'f1',
      message: {
        role: 'user',
        content: [
          { type: 'text', text: 'first NEEDLE' },
          { type: 'text', text: 'second' },
        ],
      },
    };
    const file = transcript('twin-prompt.jsonl', [twin]);
    const loaded = streamFeedOf([JSON.stringify(twin)], { echoUuids: true }).filter((b) => b.text === 'second');
    expect(loaded).toHaveLength(1);

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.hits[0].seq).toBeUndefined();
    expect(r.groups[0].aligned).toBe(false);
  });

  // The one unmeasured case, found in review: two prompts typed while a turn
  // runs are echoed one by one, each with its own uuid. IF the CLI wrote them
  // as ONE line keeping the first uuid, a hit in the second would carry the
  // first one's id. The text check refuses that join rather than land on the
  // first prompt; with the offset refused too, the hit stays in the list.
  it('refuses a prompt id whose block does not hold the hit’s text', async () => {
    const merged = askAs('u-first', 'first thing\nsecond NEEDLE thing', 'f1');
    const file = transcript('merged-prompts.jsonl', [merged, said('msg_2', 'ok', 'f2')]);
    const sf = new ClaudeFedFeed();
    sf.offer('s', { type: 'assistant', message: { role: 'assistant', id: 'msg_0', content: [{ type: 'text', text: 'replayed' }] }, parent_tool_use_id: null });
    for (const [uuid, text] of [
      ['u-first', 'first thing'],
      ['u-second', 'second NEEDLE thing'],
    ]) {
      sf.offer('s', {
        type: 'user',
        message: { role: 'user', content: [{ type: 'text', text }] },
        parent_tool_use_id: null,
        uuid,
        isReplay: true,
      });
    }
    const loaded = sf.blocks('s');
    const first = loaded.find((b) => b.turnId === 'u-first');
    expect(first?.text).toBe('first thing');

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.hits).toHaveLength(1);
    expect(r.hits[0].seq).not.toBe(first?.seq);
    expect(r.hits[0].seq).toBeUndefined();
  });

  // ISSUE 2027, the OFFSET half. The real CLI streams a thinking block that
  // stays empty — `content_block_start:thinking`, empty `thinking_delta`s, a
  // signature, an `assistant` message whose thinking is `''` — and writes the
  // same empty thinking to the JSONL, which derives no block. The Feed keeps the
  // block it opened, so it held one block per turn the file did not, and the
  // offset was refused: every prompt in the session read "can't be scrolled
  // to". The frames below are that measured shape (2.1.352, `spike/probes/2027/`);
  // the prompts carry NO uuid, so only the offset can place them.
  it('does not count an empty thinking block the stream opened against the file (issue 2027)', async () => {
    const turn = (n: number, prompt: string): { lines: unknown[]; frames: Record<string, unknown>[] } => {
      const id = `msg_t${n}`;
      const reply = `reply ${n}`;
      const thinking = { type: 'thinking', thinking: '', signature: 'SIG' };
      const ev = (event: Record<string, unknown>): Record<string, unknown> => ({
        type: 'stream_event',
        event,
        parent_tool_use_id: null,
      });
      return {
        lines: [
          ask(prompt, `p${n}`),
          { type: 'assistant', timestamp: `t${n}`, message: { role: 'assistant', id, content: [thinking] } },
          said(id, reply, `r${n}`),
        ],
        frames: [
          { type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] }, parent_tool_use_id: null },
          ev({ type: 'message_start', message: { role: 'assistant', id, content: [] } }),
          ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }),
          ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } }),
          ev({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG' } }),
          { type: 'assistant', message: { role: 'assistant', id, content: [thinking] }, parent_tool_use_id: null },
          ev({ type: 'content_block_stop', index: 0 }),
          ev({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }),
          ev({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: reply } }),
          { type: 'assistant', message: { role: 'assistant', id, content: [{ type: 'text', text: reply }] }, parent_tool_use_id: null },
          ev({ type: 'content_block_stop', index: 1 }),
          ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }),
          ev({ type: 'message_stop' }),
          { type: 'result', subtype: 'success', is_error: false },
        ],
      };
    };
    const one = turn(1, 'first NEEDLE');
    const two = turn(2, 'second NEEDLE');
    const file = transcript('empty-thinking.jsonl', [...one.lines, ...two.lines]);
    const sf = new ClaudeFedFeed();
    for (const f of [...one.frames, ...two.frames]) sf.offer('s', f);
    const loaded = sf.blocks('s');
    // the premise: the Feed holds an empty thinking block per turn, the file none
    expect(loaded.map((b) => b.kind)).toEqual(['user', 'thinking', 'assistant', 'user', 'thinking', 'assistant']);
    expect(loaded.filter((b) => b.kind === 'thinking').every((b) => b.text === '')).toBe(true);

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.groups[0].aligned).toBe(true);
    const prompts = r.hits.filter((h) => h.kind === 'user');
    expect(prompts).toHaveLength(2);
    expect(prompts.map((h) => loaded.find((b) => b.seq === h.seq)?.text)).toEqual(['first NEEDLE', 'second NEEDLE']);
  });

  // ISSUE 693, MEASURED: an attachment-only prompt is an ORDINARY `user` line,
  // and the CLI writes an `isMeta: true` text line of its own after it that the
  // stream never carries (2.1.352, and two 2.1.337 Direct turns on Dan's
  // machine). `streamFeedOf` drops `isMeta` lines, which is that measurement.
  // No uuids, so the offset is what places the prompt after it.
  it('keeps an attachment-only prompt and the CLI’s isMeta line after it in step (issue 693)', async () => {
    const attachOnly = {
      type: 'user',
      timestamp: 'f2',
      message: {
        role: 'user',
        content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }],
      },
    };
    const metaAfter = {
      type: 'user',
      isMeta: true,
      timestamp: 'f3',
      message: { role: 'user', content: [{ type: 'text', text: '[the CLI’s note about the image]' }] },
    };
    const entries = [
      ask('first NEEDLE', 'f1'),
      attachOnly,
      metaAfter,
      said('msg_a', 'about the picture', 'f4'),
      ask('second NEEDLE', 'f5'),
    ];
    const file = transcript('attach-then-meta.jsonl', entries);
    const loaded = streamFeedOf(entries.map((e) => JSON.stringify(e)));
    expect(loaded.map((b) => b.kind)).toEqual(['user', 'user', 'assistant', 'user']);
    expect(loaded[1].attachments).toEqual({ images: 1, documents: 0 });

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.groups[0].blocks).toBe(4);
    const prompts = r.hits.filter((h) => h.kind === 'user');
    expect(prompts.map((h) => loaded.find((b) => b.seq === h.seq)?.text)).toEqual(['first NEEDLE', 'second NEEDLE']);
  });

  // ISSUE 2027 end to end over the FAKE CLI the e2e suite drives: its prompt's
  // transcript line now keeps the uuid it was sent, and its turn streams the
  // empty thinking block the real one does. Either fix alone places the prompt;
  // this pins the pair as the app runs them.
  it('places a prompt hit on a fake stream CLI turn (issue 2027)', async () => {
    const lines: unknown[] = [];
    const out: Record<string, unknown>[] = [];
    const fake = new FakeStreamProtocol(
      {
        cwd: () => '/work',
        writeFile: () => undefined,
        stderr: () => undefined,
        exit: () => undefined,
        resolve: (cwd, t) => `${cwd}/${t}`,
        fireHook: () => undefined,
        appendTranscript: (l) => lines.push(l),
      },
      (m) => out.push(m)
    );
    fake.handle(userMessage('first NEEDLE') as unknown as Record<string, unknown>);
    fake.handle(userMessage('second NEEDLE') as unknown as Record<string, unknown>);
    const file = transcript('fake-turns.jsonl', lines);
    const sf = new ClaudeFedFeed();
    for (const m of out) sf.offer('s', m);
    const loaded = sf.blocks('s');

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    const prompts = r.hits.filter((h) => h.kind === 'user');
    expect(prompts).toHaveLength(2);
    expect(prompts.map((h) => loaded.find((b) => b.seq === h.seq)?.text)).toEqual(['first NEEDLE', 'second NEEDLE']);
  });

  // A message that produced several blocks stamps the same id on all of them.
  // "It matched" then does not say WHICH, and the answers are blocks apart.
  it('does not anchor on an id the file used more than once', async () => {
    const entries = [
      said('msg_twin', 'first half, NEEDLE', 'f1'),
      said('msg_twin', 'second half', 'f2'),
    ];
    const file = transcript('twin-ids.jsonl', entries);
    // Only the second survives in the view — so the id looks unique on screen
    // and is ambiguous in the file. Position would be a coin flip.
    const loaded = streamFeedOf([JSON.stringify(entries[1])]);

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.groups[0].aligned).toBe(false);
  });

  // A TodoWrite call opens as an ordinary `tool` row on the strength of
  // `content_block_start` and only becomes a `todos` checklist when the message
  // lands. Comparing a block that is still becoming itself would refuse a good
  // alignment for as long as the model is typing — i.e. exactly while the user
  // is most likely to be searching.
  it('does not let a block still taking tokens veto the alignment', async () => {
    // The case has to be one where the FILE ALREADY HAS the line — otherwise
    // the streaming block sits past the end of the trail, `shapeAgrees` finds
    // no anchor to compare it against, and the skip is never exercised.
    //
    // So: the transcript has the TodoWrite turn written down (it derives a
    // `todos` block, no tool name), while the view still shows the `tool` row
    // that `content_block_start` opened, because the `assistant` message that
    // reveals it to be a checklist has not arrived. `todos` vs `tool` at the
    // same position is exactly the disagreement the skip exists to forgive.
    const entries = [
      ask('a NEEDLE question', 'f1'),
      called('toolu_1', 'Bash', 'ls', 'f2'),
      {
        type: 'assistant',
        timestamp: 'f3',
        message: {
          role: 'assistant',
          id: 'msg_todo',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_todo',
              name: 'TodoWrite',
              input: { todos: [{ content: 'step', status: 'pending' }] },
            },
          ],
        },
      },
    ];
    const file = transcript('mid-turn.jsonl', entries);
    const sf = new ClaudeFedFeed();
    for (const e of entries.slice(0, 2)) {
      const m = e as { type: string; message: unknown };
      sf.offer('s', { type: m.type, message: m.message, parent_tool_use_id: null });
    }
    sf.offer('s', {
      type: 'stream_event',
      event: {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'toolu_todo', name: 'TodoWrite' },
      },
      parent_tool_use_id: null,
    });
    const loaded = sf.blocks('s');
    // the disagreement is real and present: `tool` on screen, `todos` in the file
    expect(loaded[2]).toMatchObject({ kind: 'tool', streaming: true });
    expect(loaded[2].tool?.name).toBe('TodoWrite');

    const r = await search([{ sessionId: 's', file, loaded }], {
      sessionIds: ['s'],
      query: { term: 'NEEDLE' },
    });

    expect(r.groups[0].aligned).toBe(true);
    expect(r.hits[0].seq).toBe(loaded[0].seq);
  });
});

describe('compileMatcher', () => {
  it('answers with a matcher, with nothing, or with a reason — never a throw', () => {
    expect(compileMatcher({ term: 'x' }).re).toBeInstanceOf(RegExp);
    expect(compileMatcher({ term: '' }).re).toBeNull();
    expect(compileMatcher({ term: '' }).error).toBeUndefined();
    const bad = compileMatcher({ term: '[', regex: true });
    expect(bad.re).toBeNull();
    expect(bad.error?.code).toBe('bad-pattern');
  });
});
