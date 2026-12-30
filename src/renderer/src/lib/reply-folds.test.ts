// Issue 1609: which blocks are a reply, what its folded row counts, and the
// rules that keep something from being hidden for good.
import { describe, it, expect } from 'vitest';
import type { FeedBlockDto } from './feed';
import { earlierReplyKeys, findReplies, isPrompt, layoutReplies, replyKey } from './reply-folds';

const prompt = (seq: number, over: Partial<FeedBlockDto> = {}): FeedBlockDto => ({
  seq,
  kind: 'user',
  text: `prompt ${seq}`,
  sidechain: false,
  turnId: `u-${seq}`,
  ...over,
});
const say = (seq: number, over: Partial<FeedBlockDto> = {}): FeedBlockDto => ({
  seq,
  kind: 'assistant',
  text: `said ${seq}`,
  sidechain: false,
  ...over,
});
const tool = (seq: number, tool: Partial<NonNullable<FeedBlockDto['tool']>>, over: Partial<FeedBlockDto> = {}): FeedBlockDto => ({
  seq,
  kind: 'tool',
  sidechain: false,
  tool: { name: 'Bash', category: 'shell', summary: 'x', out: 'ok', ...tool },
  ...over,
});
const edit = (seq: number, path: string, over: Partial<NonNullable<FeedBlockDto['tool']>> = {}): FeedBlockDto =>
  tool(seq, { name: 'Edit', category: 'edit', summary: path, editPath: path, ...over });

const NONE = { folded: new Set<string>(), revealed: new Set<number>() };

describe('what a reply is', () => {
  it('one step that changed three files counts three (issue 2347)', () => {
    const patch = edit(2, 'a.ts', { name: 'Editing files', filePath: 'a.ts', files: ['a.ts', 'b.ts', 'c.ts'] });
    expect(findReplies([prompt(1), patch, edit(3, 'b.ts'), prompt(4)])[0]).toMatchObject({ steps: 2, files: 3 });
  });

  it('everything after a prompt up to the next one; nothing before the first prompt', () => {
    const blocks = [say(1), prompt(2), say(3), tool(4, {}), prompt(5), say(6)];
    const r = findReplies(blocks);
    expect(r.map((x) => [x.head, x.from, x.to, x.size])).toEqual([
      [2, 3, 4, 2],
      [5, 6, 6, 1],
    ]);
  });

  it('a prompt with nothing after it yet has no reply', () => {
    expect(findReplies([prompt(1), say(2), prompt(3)]).map((x) => x.head)).toEqual([1]);
  });

  it('a subagent’s task prompt is part of the reply it was sent from, not a new one', () => {
    const blocks = [prompt(1), say(2), prompt(3, { sidechain: true, turnId: undefined }), say(4, { sidechain: true })];
    expect(isPrompt(blocks[2])).toBe(false);
    const r = findReplies(blocks);
    expect(r).toHaveLength(1);
    expect(r[0].size).toBe(3);
  });

  it('counts the steps (every tool call, a subagent’s too) and the files changed', () => {
    const blocks = [
      prompt(1),
      say(2),
      tool(3, {}),
      edit(4, 'src/a.ts'),
      edit(5, 'src/a.ts'),
      edit(6, 'src/b.ts'),
      tool(7, { name: 'Read', category: 'read' }, { sidechain: true, agentId: 'x' }),
      say(8),
    ];
    const [r] = findReplies(blocks);
    expect(r.steps).toBe(5);
    expect(r.files).toBe(2);
    expect(r.failed).toBe(0);
  });

  it('one file spelled two ways is one file where the platform says so', () => {
    const blocks = [prompt(1), edit(2, 'C:\\p\\Feed.tsx'), edit(3, 'C:/p/feed.tsx')];
    expect(findReplies(blocks, { caseInsensitivePaths: true })[0].files).toBe(1);
    expect(findReplies(blocks, { caseInsensitivePaths: false })[0].files).toBe(2);
  });

  it('a failure is counted, by the burst folds’ rule: a miss while looking around is not one', () => {
    const blocks = [
      prompt(1),
      tool(2, { failed: true }),
      edit(3, 'src/denied.ts', { failed: true }),
      tool(4, { name: 'Read', category: 'read', failed: true }),
    ];
    const [r] = findReplies(blocks);
    expect(r.failed).toBe(2);
    // a denied edit changed nothing
    expect(r.files).toBe(0);
  });

  it('knows the latest reply, even while its prompt has no answer yet', () => {
    expect(findReplies([prompt(1), say(2), prompt(3), say(4)]).map((x) => x.latest)).toEqual([false, true]);
    // just sent, nothing back yet: the reply before it is finished
    expect(findReplies([prompt(1), say(2), prompt(3)]).map((x) => x.latest)).toEqual([false]);
  });

  it('knows a reply still streaming', () => {
    const r = findReplies([prompt(1), say(2), prompt(3), say(4, { streaming: true })]);
    expect(r.map((x) => x.streaming)).toEqual([false, true]);
  });
});

describe('what a reply is remembered by', () => {
  it('the prompt’s message id, then its timestamp, then (for this run only) its seq', () => {
    expect(replyKey(prompt(1))).toEqual({ key: 'id:u-1', durable: true });
    expect(replyKey(prompt(1, { turnId: undefined, ts: '2026-12-15T10:00:00Z' }))).toEqual({
      key: 'ts:2026-12-15T10:00:00Z',
      durable: true,
    });
    expect(replyKey(prompt(7, { turnId: undefined }))).toEqual({ key: 'seq:7', durable: false });
  });
});

describe('laying the folds out', () => {
  const blocks = [prompt(1), say(2), tool(3, {}), prompt(4), say(5), prompt(6), say(7)];
  const replies = findReplies(blocks);

  it('nothing folded: the list is handed back as it was', () => {
    const out = layoutReplies(replies, blocks, NONE);
    expect(out.rendered).toBe(blocks);
    expect([...out.byHead.values()].map((r) => [r.head, r.folded, r.canFold])).toEqual([
      [1, false, true],
      [4, false, true],
      [6, false, false],
    ]);
  });

  it('a folded reply leaves its prompt and drops its members', () => {
    const out = layoutReplies(replies, blocks, { ...NONE, folded: new Set(['id:u-1']) });
    expect(out.rendered.map((b) => b.seq)).toEqual([1, 4, 5, 6, 7]);
    expect(out.byHead.get(1)?.folded).toBe(true);
  });

  it('works on the visible list: a block the verbosity filter hid needs nothing', () => {
    const visible = blocks.filter((b) => b.seq !== 3);
    const out = layoutReplies(replies, visible, { ...NONE, folded: new Set(['id:u-1', 'id:u-4']) });
    expect(out.rendered.map((b) => b.seq)).toEqual([1, 4, 6, 7]);
  });

  it('find reaches inside: a reply holding a revealed block is drawn open', () => {
    const out = layoutReplies(replies, blocks, { ...NONE, folded: new Set(['id:u-1']), revealed: new Set([3]) });
    expect(out.rendered).toBe(blocks);
    expect(out.byHead.get(1)?.folded).toBe(false);
  });

  // the latest reply is the turn in progress: an approval or a question waiting
  // on you, and the reply still streaming, are in it, so it never folds
  it('⚠️ the latest reply never folds, even with its key in the set', () => {
    const out = layoutReplies(replies, blocks, { ...NONE, folded: new Set(['id:u-6', 'id:u-1']) });
    expect(out.byHead.get(6)).toMatchObject({ folded: false, canFold: false });
    expect(out.byHead.get(1)).toMatchObject({ folded: true, canFold: true });
    expect(out.rendered.map((b) => b.seq)).toEqual([1, 4, 5, 6, 7]);
  });
});

describe('"Fold all earlier replies"', () => {
  it('every reply but the latest', () => {
    const r = findReplies([prompt(1), say(2), prompt(3), say(4), prompt(5), say(6)]);
    expect(earlierReplyKeys(r)).toEqual(['id:u-1', 'id:u-3']);
  });

  it('never one still streaming', () => {
    const r = findReplies([prompt(1), say(2, { streaming: true }), prompt(3), say(4)]);
    expect(earlierReplyKeys(r)).toEqual([]);
  });

  it('a prompt just sent makes the reply before it an earlier one', () => {
    expect(earlierReplyKeys(findReplies([prompt(1), say(2), prompt(3)]))).toEqual(['id:u-1']);
  });

  it('nothing to fold with one reply', () => {
    expect(earlierReplyKeys(findReplies([prompt(1), say(2)]))).toEqual([]);
  });
});
