// #1668: the rule for "the same failure", one behaviour per test.
import { describe, it, expect, vi } from 'vitest';
import type { FeedBlock } from '../feed/blocks';
import type { LoopingDto, RepeatedFailureSettings } from '../../shared/repeated-failure';
import { REPEATED_FAILURE_QUOTE_CAP } from '../../shared/repeated-failure';
import { OUTPUT_CUT_LINE } from '../../shared/clip-text';
import { MAX_COMMANDS, RepeatedFailureDetector, commandKey, errorLine, failureText } from './repeated-failure';

const MIN = 60_000;

function harness(settings: RepeatedFailureSettings = { on: true, times: 3 }) {
  let now = Date.parse('2026-12-14T10:00:00Z');
  let seq = 0;
  const filed: Array<[string, LoopingDto]> = [];
  const updated: Array<[string, LoopingDto]> = [];
  const cleared: string[] = [];
  const s = { ...settings };
  const d = new RepeatedFailureDetector({
    settings: () => s,
    file: (id, dto) => filed.push([id, dto]),
    update: (id, dto) => updated.push([id, dto]),
    clear: (id) => cleared.push(id),
    now: () => now,
  });
  const result = (
    out: string,
    opts: { failed?: boolean; command?: string; tool?: string; session?: string; ts?: string; seq?: number } = {}
  ): FeedBlock => {
    const block: FeedBlock = {
      seq: opts.seq ?? ++seq,
      kind: 'tool',
      ts: opts.ts ?? new Date(now).toISOString(),
      tool: {
        name: opts.tool ?? 'Bash',
        category: 'shell',
        summary: opts.command ?? 'npm test',
        out,
        ...(opts.failed === false ? {} : { failed: true as const }),
      },
    } as FeedBlock;
    d.noteBlock(opts.session ?? 'S1', block);
    return block;
  };
  return {
    d,
    s,
    filed,
    updated,
    cleared,
    result,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('errorLine: the one line a row quotes', () => {
  it('picks the first line that reads like an error, over a banner above it', () => {
    expect(errorLine('> app@1.0.0 test\n> vitest run\n\nFAIL src/a.test.ts\nError: expected 1 to be 2')).toBe(
      'FAIL src/a.test.ts'
    );
  });

  it('falls back to the first line with anything on it', () => {
    expect(errorLine('\n\n  something odd happened  \nmore')).toBe('something odd happened');
  });

  it('steps over the CLI’s own "Exit code N" first line to the real error', () => {
    // the shape the CLI sends for a failed shell command (spike/findings/1200)
    expect(errorLine('Exit code 1\n> vitest run\nFAIL src/a.test.ts > adds')).toBe('FAIL src/a.test.ts > adds');
    expect(errorLine('Exit code 2\nsomething odd')).toBe('something odd');
  });

  it('steps over the app’s own line that the start of the output is cut (issue 2347)', () => {
    expect(errorLine(`${OUTPUT_CUT_LINE}\nsomething odd\nExit code 1`)).toBe('something odd');
  });

  it('quotes "Exit code N" only when there is nothing else', () => {
    expect(errorLine('Exit code 3')).toBe('Exit code 3');
  });

  it('is empty for an empty output', () => {
    expect(errorLine('')).toBe('');
  });

  it('drops colour codes, control characters and direction overrides', () => {
    const esc = String.fromCharCode(27);
    const rlo = String.fromCodePoint(0x202e);
    const bell = String.fromCharCode(7);
    expect(errorLine(`${esc}[31mError:${esc}[0m bad${bell}${rlo} thing`)).toBe('Error: bad thing');
  });

  it(`is bounded to ${REPEATED_FAILURE_QUOTE_CAP} characters, with an ellipsis`, () => {
    const line = errorLine('Error: ' + 'x'.repeat(1000));
    expect([...line].length).toBe(REPEATED_FAILURE_QUOTE_CAP);
    expect(line.endsWith('…')).toBe(true);
  });
});

describe('failureText: noise that must not make one failure look like two', () => {
  const same = (a: string, b: string) => expect(failureText(a)).toBe(failureText(b));
  const differ = (a: string, b: string) => expect(failureText(a)).not.toBe(failureText(b));

  it('timestamps and clock times', () => {
    same('2026-12-14T09:30:01.123Z Error: boom', '2026-12-15T11:02:59.004Z Error: boom');
    same('[09:30:01] Error: boom', '[23:59:59] Error: boom');
  });

  it('durations, counts, pids and ports', () => {
    same('Tests failed after 1234ms (pid 4411)', 'Tests failed after 98ms (pid 17)');
    same('listen EADDRINUSE: address already in use :::5173', 'listen EADDRINUSE: address already in use :::5174');
  });

  it('temp paths, on both kinds of separator', () => {
    same(
      "ENOENT: no such file, open 'C:\\Users\\x\\AppData\\Local\\Temp\\vitest-abc123\\out.json'",
      "ENOENT: no such file, open 'C:\\Users\\x\\AppData\\Local\\Temp\\vitest-zz9\\out.json'"
    );
    same('cannot open /tmp/tmp.Xa81/build.log', 'cannot open /tmp/tmp.Qq02/build.log');
  });

  it('uuids and long hex ids', () => {
    same('session 3f2a1b4c-1111-2222-3333-444455556666 not found', 'session 9e8d7c6b-aaaa-bbbb-cccc-ddddeeeeffff not found');
    same('commit a1b2c3d4e5f6 is missing', 'commit 0f9e8d7c6b5a is missing');
  });

  it('but not the words: a different error is a different failure', () => {
    differ('Error: expected 1 to be 2', 'TypeError: cannot read properties of undefined');
    differ('FAIL src/a.test.ts', 'PASS src/a.test.ts');
  });

  it('keeps the file name: a session working through failing files is making progress', () => {
    differ('FAIL src/a.test.ts', 'FAIL src/b.test.ts');
    differ("Cannot find module './x'", "Cannot find module './y'");
  });
});

describe('commandKey', () => {
  it('is the tool and its summary, whitespace collapsed', () => {
    const k = (name: string, summary: string) =>
      commandKey({ tool: { name, category: 'shell', summary } });
    expect(k('Bash', 'npm  test')).toBe(k('Bash', 'npm test'));
    expect(k('Bash', 'npm test')).not.toBe(k('PowerShell', 'npm test'));
    expect(k('Bash', 'npm test')).not.toBe(k('Bash', 'npm run lint'));
  });
});

describe('the counting rule', () => {
  it('files ONE row at the threshold, then updates it in place', () => {
    const h = harness();
    h.result('Error: boom 1');
    h.result('Error: boom 2');
    expect(h.filed).toHaveLength(0);
    const third = h.result('Error: boom 3');
    expect(h.filed).toHaveLength(1);
    expect(h.filed[0][0]).toBe('S1');
    expect(h.filed[0][1]).toMatchObject({ count: 3, windowMinutes: 20, tool: 'Bash', line: 'Error: boom 3', seq: third.seq });
    const fourth = h.result('Error: boom 4');
    expect(h.filed).toHaveLength(1);
    expect(h.updated.at(-1)?.[1]).toMatchObject({ count: 4, seq: fourth.seq });
  });

  it('other tool calls in between (the edits) do not reset the count', () => {
    const h = harness();
    h.result('Error: boom');
    h.result('ok', { failed: false, tool: 'Edit', command: 'src/a.ts' });
    h.result('Error: boom');
    h.result('ok', { failed: false, tool: 'Read', command: 'src/a.ts' });
    h.result('Error: boom');
    expect(h.filed).toHaveLength(1);
  });

  it('a success of the SAME command ends the episode and clears the row', () => {
    const h = harness();
    for (let i = 0; i < 3; i++) h.result('Error: boom');
    expect(h.filed).toHaveLength(1);
    h.result('all passed', { failed: false });
    expect(h.cleared).toEqual(['S1']);
    // and the count starts again from nothing
    h.result('Error: boom');
    h.result('Error: boom');
    expect(h.filed).toHaveLength(1);
    h.result('Error: boom');
    expect(h.filed).toHaveLength(2);
  });

  it('a DIFFERENT failure of the same command is progress: the row goes, the count restarts', () => {
    const h = harness();
    for (let i = 0; i < 3; i++) h.result('Error: boom');
    h.result('TypeError: something else');
    expect(h.cleared).toEqual(['S1']);
    h.result('Error: boom');
    h.result('Error: boom');
    expect(h.filed).toHaveLength(1);
  });

  it('on the CLI’s real shape, a different error after "Exit code 1" is a different failure', () => {
    const h = harness();
    h.result('Exit code 1\nFAIL src/a.test.ts > adds');
    h.result('Exit code 1\nFAIL src/a.test.ts > adds');
    h.result('Exit code 1\nFAIL src/b.test.ts > subtracts');
    h.result('Exit code 1\nFAIL src/b.test.ts > subtracts');
    expect(h.filed).toHaveLength(0);
    h.result('Exit code 1\nFAIL src/b.test.ts > subtracts');
    expect(h.filed[0][1].line).toBe('FAIL src/b.test.ts > subtracts');
  });

  it('counts nothing while the session is not on a turn (a replayed transcript, a late line)', () => {
    let inTurn = false;
    const filed = vi.fn();
    const d = new RepeatedFailureDetector({
      settings: () => ({ on: true, times: 2 }),
      file: filed,
      update: vi.fn(),
      clear: vi.fn(),
      inTurn: () => inTurn,
    });
    const block = (seq: number): FeedBlock =>
      ({
        seq,
        kind: 'tool',
        tool: { name: 'Bash', category: 'shell', summary: 'npm test', out: 'Error: boom', failed: true },
      }) as FeedBlock;
    d.noteBlock('S1', block(1));
    d.noteBlock('S1', block(2));
    expect(filed).not.toHaveBeenCalled();
    expect(d.sizeOf('S1').commands).toBe(0);
    inTurn = true;
    d.noteBlock('S1', block(3));
    d.noteBlock('S1', block(4));
    expect(filed).toHaveBeenCalledTimes(1);
  });

  it('two errors taking turns never count as the same failure', () => {
    const h = harness();
    for (let i = 0; i < 6; i++) h.result(i % 2 ? 'Error: a' : 'TypeError: b');
    expect(h.filed).toHaveLength(0);
  });

  it('only failures inside the window count', () => {
    const h = harness();
    h.result('Error: boom');
    h.advance(15 * MIN);
    h.result('Error: boom');
    h.advance(10 * MIN); // the first is now 25 minutes old
    h.result('Error: boom');
    expect(h.filed).toHaveLength(0);
    h.advance(1 * MIN);
    h.result('Error: boom');
    expect(h.filed).toHaveLength(1);
  });

  it('a result replayed from an old transcript is history, not a loop', () => {
    const h = harness();
    const old = '2026-12-13T10:00:00Z';
    for (let i = 0; i < 5; i++) h.result('Error: boom', { ts: old });
    expect(h.filed).toHaveLength(0);
  });

  it('a block re-emitted with its result is counted once', () => {
    const h = harness();
    h.result('Error: boom', { seq: 7 });
    h.result('Error: boom', { seq: 7 });
    h.result('Error: boom', { seq: 7 });
    expect(h.filed).toHaveLength(0);
  });

  it('ignores a tool block with no result yet, and every other kind of block', () => {
    const h = harness();
    h.d.noteBlock('S1', { seq: 1, kind: 'tool', tool: { name: 'Bash', category: 'shell', summary: 'x', failed: true } } as FeedBlock);
    h.d.noteBlock('S1', { seq: 2, kind: 'assistant', text: 'Error: boom' } as FeedBlock);
    expect(h.d.sizeOf('S1').commands).toBe(0);
  });

  it('sessions are counted apart', () => {
    const h = harness();
    h.result('Error: boom', { session: 'A' });
    h.result('Error: boom', { session: 'B' });
    h.result('Error: boom', { session: 'A' });
    h.result('Error: boom', { session: 'B' });
    expect(h.filed).toHaveLength(0);
  });

  it('a second command reaching the threshold files a new row (one per session is the feed’s job)', () => {
    const h = harness();
    for (let i = 0; i < 3; i++) h.result('Error: boom');
    for (let i = 0; i < 3; i++) h.result('Error: lint', { command: 'npm run lint' });
    expect(h.filed.map(([, dto]) => dto.line)).toEqual(['Error: boom', 'Error: lint']);
  });
});

describe('the episode ends', () => {
  it('when the turn ends (finished or stopped): the row goes and nothing is kept', () => {
    const h = harness();
    for (let i = 0; i < 3; i++) h.result('Error: boom');
    h.d.turnEnded('S1');
    expect(h.cleared).toEqual(['S1']);
    expect(h.d.sizeOf('S1')).toEqual({ commands: 0, counted: 0, times: 0 });
  });

  it('turn end with no row says nothing', () => {
    const h = harness();
    h.result('Error: boom');
    h.d.turnEnded('S1');
    expect(h.cleared).toEqual([]);
  });

  it('a dismissed row is not filed again in the same episode', () => {
    const h = harness();
    for (let i = 0; i < 3; i++) h.result('Error: boom');
    // the user dismissed it: the feed no longer has the row, so updates land nowhere
    for (let i = 0; i < 5; i++) h.result('Error: boom');
    expect(h.filed).toHaveLength(1);
  });
});

describe('the setting', () => {
  it('off: nothing is counted', () => {
    const h = harness({ on: false, times: 3 });
    for (let i = 0; i < 10; i++) h.result('Error: boom');
    expect(h.filed).toHaveLength(0);
    expect(h.d.sizeOf('S1').commands).toBe(0);
  });

  it('the count is read on every result, so a change applies at once', () => {
    const h = harness({ on: true, times: 8 });
    for (let i = 0; i < 5; i++) h.result('Error: boom');
    expect(h.filed).toHaveLength(0);
    h.s.times = 5;
    h.result('Error: boom');
    expect(h.filed).toHaveLength(1);
  });

  it('reset (turned off) clears every row that is showing', () => {
    const h = harness();
    for (let i = 0; i < 3; i++) h.result('Error: boom', { session: 'A' });
    h.result('Error: boom', { session: 'B' });
    h.d.reset();
    expect(h.cleared).toEqual(['A']);
  });
});

describe('memory stays bounded', () => {
  it(`tracks at most ${MAX_COMMANDS} commands, and a capped number of seqs`, () => {
    const h = harness({ on: true, times: 20 });
    for (let i = 0; i < 100; i++) h.result('Error: boom', { command: `cmd ${i}` });
    const size = h.d.sizeOf('S1');
    expect(size.commands).toBe(MAX_COMMANDS);
    expect(size.counted).toBeLessThanOrEqual(64);
  });

  it('keeps no tool output: the state holds hashes and times only', () => {
    const h = harness({ on: true, times: 20 });
    h.result('Error: SECRET_TOKEN_abc in the output');
    const sessions = (h.d as unknown as { sessions: Map<string, unknown> }).sessions;
    const dump = JSON.stringify([...sessions.values()], (_k, v: unknown): unknown =>
      v instanceof Map ? [...(v as Map<unknown, unknown>).entries()] : v
    );
    expect(dump).not.toContain('SECRET');
  });
});

describe('fail-open', () => {
  it('a throwing setting read loses that session’s count and never throws', () => {
    const warn = vi.fn();
    const d = new RepeatedFailureDetector({
      settings: () => {
        throw new Error('broken');
      },
      file: vi.fn(),
      update: vi.fn(),
      clear: vi.fn(),
      log: { warn },
    });
    expect(() =>
      d.noteBlock('S1', {
        seq: 1,
        kind: 'tool',
        tool: { name: 'Bash', category: 'shell', summary: 'x', out: 'Error', failed: true },
      } as FeedBlock)
    ).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a throwing feed on clear does not escape turnEnded', () => {
    const d = new RepeatedFailureDetector({
      settings: () => ({ on: true, times: 1 }),
      file: vi.fn(),
      update: vi.fn(),
      clear: () => {
        throw new Error('broken');
      },
    });
    d.noteBlock('S1', {
      seq: 1,
      kind: 'tool',
      tool: { name: 'Bash', category: 'shell', summary: 'x', out: 'Error', failed: true },
    } as FeedBlock);
    expect(() => d.turnEnded('S1')).not.toThrow();
  });
});
