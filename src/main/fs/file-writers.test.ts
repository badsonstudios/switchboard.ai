// Which session wrote a file (E43 step 6a, issue 2106): named only when its own
// tool call says so and the file's time agrees.
import { describe, expect, it } from 'vitest';
import { CLOCK_SLACK_MS, FileWriters, toolWriteOf, WRITTEN_BEFORE_MS } from './file-writers';

const A = { session: 'card-a', name: 'ledger-core' };
const B = { session: 'card-b', name: 'web' };
const FILE = '/p/a.ts';

describe('toolWriteOf', () => {
  const hook = (tool_name: unknown, tool_input: unknown, hook_event_name = 'PostToolUse') =>
    toolWriteOf({ hook_event_name, tool_name, tool_input }, 5);

  it.each([
    ['Write', { file_path: FILE, content: 'x' }],
    ['Edit', { file_path: FILE }],
    ['MultiEdit', { file_path: FILE }],
    ['NotebookEdit', { notebook_path: FILE }],
  ])('%s names its file', (tool, input) => {
    expect(hook(tool, input)).toEqual({ file: FILE, at: 5 });
  });

  it.each([
    ['a tool that reads', 'Read', { file_path: FILE }, undefined],
    ['a shell command', 'Bash', { command: `echo > ${FILE}` }, undefined],
    ['a call that failed', 'Write', { file_path: FILE }, 'PostToolUseFailure'],
    ['no file', 'Write', {}, undefined],
    ['no input', 'Write', undefined, undefined],
    ['a file that is not a string', 'Write', { file_path: 7 }, undefined],
    ['no tool', undefined, { file_path: FILE }, undefined],
  ])('%s does not', (_what, tool, input, event) => {
    expect(hook(tool, input, event)).toBeNull();
  });
});

describe('writerOf', () => {
  const copy = (mtimeMs: number, size = 10) => ({ mtimeMs, size });

  it('names the session for the copy that was there when its hook arrived, and for no other', () => {
    const w = new FileWriters();
    w.record(FILE, A, 10_000, copy(9_990));
    expect(w.writerOf(FILE, copy(9_990))).toEqual(A);
    expect(w.writerOf(FILE, copy(9_995))).toBeUndefined();
    expect(w.writerOf(FILE, copy(9_990, 11))).toBeUndefined();
    expect(w.writerOf('/p/other.ts', copy(9_990))).toBeUndefined();
  });

  it('a copy written after the hook started, or long before it, is not the session’s', () => {
    const w = new FileWriters();
    for (const [at, mtimeMs] of [
      [100_000, 100_000 + CLOCK_SLACK_MS + 1],
      [100_000, 100_000 - WRITTEN_BEFORE_MS - 1],
    ]) {
      w.record(FILE, A, at, copy(mtimeMs));
      expect(w.writerOf(FILE, copy(mtimeMs))).toBeUndefined();
    }
    w.record(FILE, A, 100_000, copy(100_000 + CLOCK_SLACK_MS));
    expect(w.writerOf(FILE, copy(100_000 + CLOCK_SLACK_MS))).toEqual(A);
  });

  it('an older file moved over it, keeping its time, is not the session’s', () => {
    const w = new FileWriters();
    w.record(FILE, A, 13_100, copy(13_000));
    expect(w.writerOf(FILE, copy(10_000))).toBeUndefined();
  });

  it('two sessions, one after the other: the one whose write is there', () => {
    const w = new FileWriters();
    w.record(FILE, A, 10_000, copy(9_990));
    w.record(FILE, B, 12_000, copy(11_990));
    expect(w.writerOf(FILE, copy(11_990))).toEqual(B);
  });

  it('two sessions that both fit: nobody', () => {
    const w = new FileWriters();
    w.record(FILE, A, 10_000, copy(9_990));
    w.record(FILE, B, 10_020, copy(9_990));
    expect(w.writerOf(FILE, copy(9_990))).toBeUndefined();
  });

  it('the name is the one it had last', () => {
    const w = new FileWriters();
    w.record(FILE, A, 10_000, copy(9_990));
    w.record(FILE, { ...A, name: 'ledger' }, 10_010, copy(9_990));
    expect(w.writerOf(FILE, copy(9_990))).toEqual({ session: 'card-a', name: 'ledger' });
  });

  it('forgets the files written longest ago, not the ones still being written', () => {
    const w = new FileWriters();
    w.record(FILE, A, 1, copy(1));
    for (let i = 0; i < 499; i += 1) w.record(`/p/${i}`, B, 1, copy(1));
    w.record(FILE, A, 2, copy(1));
    w.record('/p/one-more', B, 2, copy(1));
    expect(w.writerOf(FILE, copy(1))).toEqual(A);
    expect(w.writerOf('/p/0', copy(1))).toBeUndefined();
  });
});
