// "X is editing this file" (E43 step 6c, issue 2108): on only while a write is
// really running, and always off again. Driven with Claude frames through the
// real translator, so what the CLI sends and what this makes of it are one test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeEvents } from '../providers/claude-events';
import { HOLD_AFTER_MS, HOLD_MAX_MS, StreamFileEdits } from './stream-file-edits';

const S = 'live-1';
type Frame = Record<string, unknown>;

const call = (id: string, name: string, input: unknown, worker?: string): Frame => ({
  type: 'assistant',
  parent_tool_use_id: worker ?? null,
  message: { content: [{ type: 'tool_use', id, name, input }] },
});
const edit = (id: string, file = '/p/a.ts', worker?: string): Frame => call(id, 'Edit', { file_path: file }, worker);
const answer = (id: string, isError = false, worker?: string): Frame => ({
  type: 'user',
  parent_tool_use_id: worker ?? null,
  message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'x' }] },
});
const ask = (request: string, id: string): Frame => ({
  type: 'control_request',
  request_id: request,
  request: { subtype: 'can_use_tool', tool_name: 'Edit', input: { file_path: '/p/a.ts' }, tool_use_id: id },
});
const turnEnd: Frame = { type: 'result', subtype: 'success', is_error: false };

let said: string[][];
let warn: ReturnType<typeof vi.fn>;
let edits: StreamFileEdits;
let frame: (f: Frame, session?: string) => void;

beforeEach(() => {
  vi.useFakeTimers();
  said = [];
  warn = vi.fn();
  const log = { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() } as never;
  edits = new StreamFileEdits((_id, files) => said.push([...files]), log);
  const translators = new Map<string, ReturnType<typeof claudeEvents.createTranslator>>();
  frame = (f, session = S) => {
    let translate = translators.get(session);
    if (!translate) translators.set(session, (translate = claudeEvents.createTranslator({})));
    for (const e of translate(f)) edits.ingest(session, e);
  };
});
afterEach(() => vi.useRealTimers());

const later = (ms = HOLD_AFTER_MS): void => void vi.advanceTimersByTime(ms);
const now = (): string[] => said.at(-1) ?? [];

describe('a write that is running', () => {
  it('is said once it has run a moment, and ends with its answer', () => {
    frame(edit('t1'));
    later(HOLD_AFTER_MS - 1);
    expect(said).toEqual([]);
    later(1);
    expect(said).toEqual([['/p/a.ts']]);
    frame(answer('t1'));
    expect(said).toEqual([['/p/a.ts'], []]);
  });

  it('says nothing at all for an edit that is over at once', () => {
    frame(edit('t1'));
    frame(answer('t1'));
    later(HOLD_MAX_MS * 2);
    expect(said).toEqual([]);
  });

  it.each([
    ['Write', { file_path: '/p/a.ts' }, ['/p/a.ts']],
    ['MultiEdit', { file_path: '/p/a.ts' }, ['/p/a.ts']],
    ['NotebookEdit', { notebook_path: '/p/n.ipynb' }, ['/p/n.ipynb']],
    ['Read', { file_path: '/p/a.ts' }, []],
    ['Bash', { command: 'echo > /p/a.ts' }, []],
    ['Edit', { file_path: 7 }, []],
    ['Edit', null, []],
  ])('%s %j holds %j', (name, input, files) => {
    frame(call('t1', name, input));
    later();
    expect(now()).toEqual(files);
  });

  it('ends when it failed or was interrupted, which the CLI also answers', () => {
    frame(edit('t1'));
    later();
    frame(answer('t1', true));
    expect(now()).toEqual([]);
  });

  it.each([
    ['the turn ends without an answer', () => frame(turnEnd)],
    ['the session exits', () => edits.forget(S)],
    ['the conversation is cleared', () => edits.ingest(S, { type: 'conversation-reset' })],
  ])('ends when %s', (_what, end) => {
    frame(edit('t1'));
    later();
    end();
    expect(now()).toEqual([]);
    later(HOLD_MAX_MS * 2);
    expect(said).toHaveLength(2);
    expect(warn).not.toHaveBeenCalled();
  });

  it('lets go by itself when nothing ever says it ended, logs it, and stays off for that call', () => {
    frame(edit('t1'));
    later(HOLD_AFTER_MS + HOLD_MAX_MS);
    expect(now()).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    frame(call('t2', 'Read', { file_path: '/p/b.ts' }));
    later(HOLD_MAX_MS * 2);
    expect(said).toHaveLength(2);
  });
});

describe('a write that is not running', () => {
  it('waiting for approval holds nothing, for however long', () => {
    frame(edit('t1'));
    frame(ask('r1', 't1'));
    later(60 * 60_000);
    expect(said).toEqual([]);
  });

  it('asked about before its frame got here: the same', () => {
    frame(ask('r1', 't1'));
    frame(edit('t1'));
    later();
    expect(said).toEqual([]);
  });

  it('asked about after it was already called running: taken back', () => {
    frame(edit('t1'));
    later();
    frame(ask('r1', 't1'));
    expect(now()).toEqual([]);
  });

  it('allowed: it runs from then on', () => {
    frame(edit('t1'));
    frame(ask('r1', 't1'));
    later(10_000);
    edits.answered(S, 'r1', true);
    expect(said).toEqual([]);
    later();
    expect(now()).toEqual(['/p/a.ts']);
    frame(answer('t1'));
    expect(now()).toEqual([]);
  });

  it('refused: it never runs', () => {
    frame(edit('t1'));
    frame(ask('r1', 't1'));
    edits.answered(S, 'r1', false);
    later(1000);
    frame(answer('t1', true));
    later(1000);
    expect(said).toEqual([]);
  });

  it('answered on another device: the request is taken back, and it runs', () => {
    frame(edit('t1'));
    frame(ask('r1', 't1'));
    frame({ type: 'control_cancel_request', request_id: 'r1' });
    later();
    expect(now()).toEqual(['/p/a.ts']);
  });

  it('queued behind a command that is still running', () => {
    frame(call('t1', 'Bash', { command: 'npm test' }));
    frame(edit('t2'));
    later(10_000);
    expect(said).toEqual([]);
    frame(answer('t1'));
    later();
    expect(now()).toEqual(['/p/a.ts']);
  });
});

describe('several at once', () => {
  it('two edits of one file in a row: held until the second is done', () => {
    frame(edit('t1'));
    frame(edit('t2'));
    later();
    frame(answer('t1'));
    // the second has only just started
    expect(now()).toEqual([]);
    later();
    expect(now()).toEqual(['/p/a.ts']);
    frame(answer('t2'));
    expect(now()).toEqual([]);
  });

  it('two subagents write the same file: it is free when both are done', () => {
    frame(call('agent-1', 'Agent', {}));
    frame(edit('w1', '/p/a.ts', 'agent-1'));
    frame(edit('w2', '/p/a.ts', 'agent-2'));
    later();
    expect(now()).toEqual(['/p/a.ts']);
    frame(answer('w1', false, 'agent-1'));
    expect(now()).toEqual(['/p/a.ts']);
    frame(answer('w2', false, 'agent-2'));
    expect(now()).toEqual([]);
  });

  it("a background subagent's write outlives the main turn, and ends with the subagent", () => {
    frame({ type: 'system', subtype: 'task_started', task_id: 'k', tool_use_id: 'agent-1', task_type: 'local_agent', is_backgrounded: true });
    frame(call('agent-1', 'Agent', {}));
    frame(answer('agent-1'));
    frame(edit('w1', '/p/a.ts', 'agent-1'));
    later();
    frame(turnEnd);
    expect(now()).toEqual(['/p/a.ts']);
    frame({ type: 'system', subtype: 'task_notification', task_id: 'k', status: 'stopped' });
    expect(now()).toEqual([]);
  });

  it("an interrupted subagent's own write ends with the call that started it", () => {
    frame(call('agent-1', 'Agent', {}));
    frame(edit('w1', '/p/a.ts', 'agent-1'));
    later();
    frame(answer('agent-1', true));
    expect(now()).toEqual([]);
  });

  it('one session says nothing about another', () => {
    frame(edit('t1'), 'live-2');
    later();
    frame(edit('t1'));
    edits.forget(S);
    expect(said).toEqual([['/p/a.ts']]);
  });

  it('answers that never came do not pile up', () => {
    for (let i = 0; i < 2000; i += 1) frame(call(`t${i}`, 'Read', {}));
    frame(turnEnd);
    frame(edit('last'));
    later();
    expect(now()).toEqual(['/p/a.ts']);
  });
});
