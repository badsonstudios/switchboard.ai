// The Feed from typed messages (P2-E18-10 / #140).
//
// Message shapes are the ones the real CLI emits — S-10's capture for the
// envelope, and the Anthropic streaming events the SDK's own accumulator inside
// the VS Code extension consumes (`message_start` / `content_block_start` /
// `content_block_delta` / `content_block_stop`, addressed by `index`).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ClaudeFedFeed } from './fixtures/claude-fed-feed';
import { STREAM_COALESCE_MS } from './buffer';
import { compactionSummaries } from './compaction-summaries';
import { FeedBlock, isHostLine } from './blocks';
import { finalReport } from '../sessions/dispatch-results';
import {
  LOCAL_COMMAND_TEXT,
  localCommandFrame,
  localCommandInit,
} from './fixtures/local-command-frame';

const SID = 'live-1';
const CONV = '00000000-conv-4000-8000-000000000000';

let feed: ClaudeFedFeed;
let seen: FeedBlock[];
let resets: Array<string | undefined>;

beforeEach(() => {
  feed = new ClaudeFedFeed();
  seen = [];
  resets = [];
  feed.onBlock((_sid, b) => seen.push({ ...b }));
  feed.onReset((_sid, cause) => resets.push(cause));
});

const ev = (event: Record<string, unknown>): Record<string, unknown> => ({
  type: 'stream_event',
  event,
  session_id: CONV,
  parent_tool_use_id: null,
});
const textDelta = (text: string, index = 0) =>
  ev({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } });
const assistant = (content: unknown[]): Record<string, unknown> => ({
  type: 'assistant',
  message: { role: 'assistant', content },
  session_id: CONV,
  parent_tool_use_id: null,
});
const kinds = (): string[] => feed.blocks(SID).map((b) => b.kind);
const texts = (): Array<string | undefined> => feed.blocks(SID).map((b) => b.text);

/**
 * What the RENDERER last saw for a given seq.
 *
 * Claims about superseding have to be made here, not on `feed.blocks()`. The
 * buffer is the main process's copy; the renderer only ever knows what was
 * EMITTED — and the first version of this suite checked the buffer, which
 * passed while the renderer showed the last delta for ever. The defect and its
 * test were wrong in the same direction, which is the only way a test does not
 * catch its own bug.
 */
const emitted = (seq: number): FeedBlock | undefined =>
  [...seen].reverse().find((b) => b.seq === seq);

describe('token-by-token assistant text', () => {
  it('a block appears on the first delta and grows with each one', () => {
    feed.offer(SID, ev({ type: 'message_start', message: { role: 'assistant', content: [] } }));
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('Hel'));
    expect(texts()).toEqual(['Hel']);
    feed.offer(SID, textDelta('lo '));
    feed.offer(SID, textDelta('world'));

    // ONE block, re-emitted as it filled — the renderer upserts on seq, so the
    // user watches a single bubble grow rather than seeing three
    expect(feed.blocks(SID)).toHaveLength(1);
    expect(texts()).toEqual(['Hello world']);
    expect(new Set(seen.map((b) => b.seq))).toEqual(new Set([1]));
    // creation only: the three deltas are HELD (#1013), and the buffer above —
    // which a mounting panel reads — already has all of them
    expect(seen).toHaveLength(1);
    feed.forgetSession(SID); // pays what is owed
    expect(seen).toHaveLength(2);
    expect(seen.at(-1)!.text).toBe('Hello world');
    expect(seen.at(-1)!.streaming).toBe(true);
  });

  describe('a token does not cost a message (#1013)', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('a burst of deltas inside one window reaches the renderer ONCE, whole', () => {
      feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
      for (let i = 0; i < 100; i++) feed.offer(SID, textDelta('ab'));
      expect(seen).toHaveLength(1); // the block opening, and nothing since
      vi.advanceTimersByTime(STREAM_COALESCE_MS);
      expect(seen).toHaveLength(2);
      expect(seen.at(-1)!.text).toBe('ab'.repeat(100));
      // …and the window is not a one-off: the next burst is held and paid too
      feed.offer(SID, textDelta('!'));
      feed.offer(SID, textDelta('!'));
      vi.advanceTimersByTime(STREAM_COALESCE_MS);
      expect(seen).toHaveLength(3);
      expect(seen.at(-1)!.text).toBe('ab'.repeat(100) + '!!');
    });

    it('a block that STOPS is told at once, with every token it was owed', () => {
      feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
      feed.offer(SID, textDelta('Hello'));
      feed.offer(SID, ev({ type: 'content_block_stop', index: 0 }));
      expect(seen.at(-1)).toMatchObject({ text: 'Hello', streaming: false });
      // and the held re-emit was paid by that one — nothing arrives late
      const n = seen.length;
      vi.advanceTimersByTime(STREAM_COALESCE_MS * 2);
      expect(seen).toHaveLength(n);
    });

    it('a held re-emit never overwrites the message that superseded it', () => {
      feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
      feed.offer(SID, textDelta('Hello wor'));
      // the message lands INSIDE the window, with the delta still owed
      feed.offer(SID, assistant([{ type: 'text', text: 'Hello world' }]));
      vi.advanceTimersByTime(STREAM_COALESCE_MS * 2);
      expect(emitted(1)!.text).toBe('Hello world');
      expect(emitted(1)!.streaming).not.toBe(true);
    });

    it('a held re-emit does not survive a /clear', () => {
      feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
      feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
      feed.offer(SID, textDelta('old conversation'));
      feed.offer(SID, { type: 'system', subtype: 'init', session_id: 'another-conversation' });
      expect(resets).toHaveLength(1);
      const n = seen.length;
      vi.advanceTimersByTime(STREAM_COALESCE_MS * 2);
      // nothing from before the wipe arrives after it
      expect(seen).toHaveLength(n);
    });
  });

  it('the assistant message SUPERSEDES the streamed block, and the RENDERER sees it', () => {
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('Hello wor'));
    feed.offer(SID, ev({ type: 'content_block_stop', index: 0 }));
    feed.offer(SID, ev({ type: 'message_stop' }));
    // …and only THEN the assembled message, which is the order S-10 observed.
    // The assembly map has to outlive content_block_stop for this to hold.
    //
    // The final text differs from the deltas ON PURPOSE. When the two are equal
    // — as they are in the fake, and in every happy path — a supersede that
    // never reaches the renderer is invisible, and this test passed against
    // exactly that defect until it was made to look at `seen`.
    feed.offer(SID, assistant([{ type: 'text', text: 'Hello world (revised)' }]));

    expect(feed.blocks(SID)).toHaveLength(1);
    expect(texts()).toEqual(['Hello world (revised)']);
    expect(emitted(1)).toMatchObject({ text: 'Hello world (revised)', streaming: false });
  });

  // THE SHAPE THE REAL CLI ACTUALLY SENDS, measured 2026-08-02 against the PATH
  // CLI with our exact argument list (`spike/s11/probe-140-slash-flags.cjs`,
  // three turns, identical every time). One `assistant` message PER CONTENT
  // BLOCK, each arriving mid-stream before its own `content_block_stop`, and
  // each carrying a single-element `content` array — so EVERY one of them
  // reports content index 0 while the deltas were addressed 0, 1, 2…
  //
  // A purely index-based reconcile lines up the first block and appends a
  // duplicate of every block after it. The fake used to send one whole message
  // at the end, which is why nothing caught this.
  it('reconciles one assistant message PER CONTENT BLOCK, all reporting index 0', () => {
    feed.offer(SID, ev({ type: 'message_start', message: { role: 'assistant', content: [] } }));
    // block 0: thinking
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }));
    feed.offer(
      SID,
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'weighing it' } })
    );
    feed.offer(SID, assistant([{ type: 'thinking', thinking: 'weighing it up' }]));
    feed.offer(SID, ev({ type: 'content_block_stop', index: 0 }));
    // block 1: text — the assistant message for it ALSO reports content index 0
    feed.offer(SID, ev({ type: 'content_block_start', index: 1, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('the ans', 1));
    feed.offer(SID, assistant([{ type: 'text', text: 'the answer' }]));
    feed.offer(SID, ev({ type: 'content_block_stop', index: 1 }));
    feed.offer(SID, ev({ type: 'message_stop' }));
    feed.offer(SID, { type: 'result', subtype: 'success' });

    // TWO blocks, not three: the second message superseded the streamed text
    // block rather than appending a second copy of the reply
    expect(kinds()).toEqual(['thinking', 'assistant']);
    expect(texts()).toEqual(['weighing it up', 'the answer']);
    expect(feed.blocks(SID).map((b) => b.seq)).toEqual([1, 2]);
    expect(emitted(2)).toMatchObject({ text: 'the answer', streaming: false });
  });

  it('an empty thinking block (a bare signature) does not eat the reply', () => {
    // Exactly what the probe saw: `{"type":"thinking","thinking":"","signature":"CAIS…"}`.
    // The thinking block produces NO intent, so its assistant message claims
    // nothing — and must not retire the text block that follows it.
    feed.offer(SID, ev({ type: 'message_start', message: { role: 'assistant', content: [] } }));
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }));
    feed.offer(
      SID,
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'CAIS' } })
    );
    feed.offer(SID, assistant([{ type: 'thinking', thinking: '', signature: 'CAIS' }]));
    feed.offer(SID, ev({ type: 'content_block_stop', index: 0 }));
    feed.offer(SID, ev({ type: 'content_block_start', index: 1, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('391', 1));
    feed.offer(SID, assistant([{ type: 'text', text: '391' }]));
    feed.offer(SID, { type: 'result', subtype: 'success' });

    expect(texts().filter((t) => t === '391')).toHaveLength(1); // ONE copy
    expect(feed.blocks(SID).filter((b) => b.kind === 'assistant')).toHaveLength(1);
  });

  // The other measured shape: a LOCAL slash command answers with a bare
  // `system:init -> assistant -> result` and no stream events at all.
  it('a turn with no stream events at all still renders (local slash commands)', () => {
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, assistant([{ type: 'text', text: 'Current model: Fable 5' }]));
    feed.offer(SID, { type: 'result', subtype: 'success' });

    expect(texts()).toEqual(['Current model: Fable 5']);
    expect(emitted(1)).toMatchObject({ streaming: false });
  });

  it('a content block that produced NO deltas still renders its text', () => {
    // Every delta of the block was a kind we filter (signature_delta), or the
    // CLI sent none. The block exists and is EMPTY until the message lands, so
    // if that update does not reach the renderer the bubble stays blank for
    // ever while the main process holds the answer.
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
    feed.offer(SID, ev({ type: 'content_block_stop', index: 0 }));
    feed.offer(SID, assistant([{ type: 'text', text: 'the whole reply' }]));

    expect(feed.blocks(SID)).toHaveLength(1);
    expect(emitted(1)).toMatchObject({ text: 'the whole reply', streaming: false });
  });

  it('a `result` BEFORE the assistant message does not duplicate the reply', () => {
    // The measured case is an interrupted turn (#154), which ends with a
    // result. Forgetting the assembly map there would leave the message that
    // follows nothing to update, and it would append a second copy.
    feed.offer(SID, textDelta('partial'));
    feed.offer(SID, { type: 'result', subtype: 'error_during_execution', is_error: true });
    feed.offer(SID, assistant([{ type: 'text', text: 'partial reply' }]));

    expect(feed.blocks(SID)).toHaveLength(1);
    expect(texts()).toEqual(['partial reply']);
  });

  it('a turn that ended with nothing at all does not swallow the next one', () => {
    // No assistant message, no result, and the next message omits
    // `message_start`: the tokens must start a NEW block rather than growing
    // the abandoned one into an endless bubble.
    feed.offer(SID, textDelta('turn one'));
    feed.finalize(SID);
    feed.offer(SID, textDelta('turn two'));

    expect(texts()).toEqual(['turn one', 'turn two']);
  });

  it('keeps a message\'s blocks in the order the model produced them', () => {
    // `[tool_use, text]`: the tool row opens on content_block_start, which
    // carries the name whole. Opening only the text block would give it seq 1
    // and render the reply ABOVE the tool call that produced it.
    feed.offer(SID, ev({ type: 'message_start', message: { role: 'assistant', content: [] } }));
    feed.offer(
      SID,
      ev({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} },
      })
    );
    feed.offer(SID, ev({ type: 'content_block_start', index: 1, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('after the tool', 1));
    feed.offer(
      SID,
      assistant([
        { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'C:/x.ts' } },
        { type: 'text', text: 'after the tool' },
      ])
    );

    expect(kinds()).toEqual(['tool', 'assistant']);
    expect(feed.blocks(SID)[0].tool).toMatchObject({ name: 'Read', summary: 'C:/x.ts' });
    expect(feed.blocks(SID).map((b) => b.seq)).toEqual([1, 2]);
  });

  // #458. Session find lines the transcript up with the Feed on `srcId`, and a
  // Direct session's tool row exists for as long as the tool RUNS before the
  // `assistant` message that fills it in arrives — which for a Bash call is the
  // whole of it. A row that only became addressable at the end would leave find
  // refusing to jump for exactly the stretch a user is most likely to search.
  it('a tool row is addressable from the moment it opens, not once it finishes', () => {
    feed.offer(
      SID,
      ev({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} },
      })
    );
    expect(feed.blocks(SID)[0]).toMatchObject({ srcId: 'tool:toolu_1', streaming: true });

    // …and the message that supersedes it derives the identical value, so the
    // block does not change identity underneath a search in flight.
    feed.offer(SID, assistant([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }]));
    expect(feed.blocks(SID)).toHaveLength(1);
    expect(emitted(1)).toMatchObject({ srcId: 'tool:toolu_1', streaming: false });
  });

  it('deltas with no content_block_start still render (the CLI owns that message)', () => {
    feed.offer(SID, textDelta('sudden'));
    feed.offer(SID, assistant([{ type: 'text', text: 'sudden text' }]));
    expect(texts()).toEqual(['sudden text']);
  });

  it('thinking streams into a thinking block, not an assistant one', () => {
    feed.offer(
      SID,
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } })
    );
    feed.offer(
      SID,
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'hmm' } })
    );
    expect(kinds()).toEqual(['thinking']);
    expect(texts()).toEqual(['hmm']);
  });

  it('two content blocks in one message keep their own text (index is honoured)', () => {
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking' } }));
    feed.offer(SID, ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'plan' } }));
    feed.offer(SID, ev({ type: 'content_block_start', index: 1, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('answer', 1));
    feed.offer(
      SID,
      assistant([
        { type: 'thinking', thinking: 'plan' },
        { type: 'text', text: 'answer' },
      ])
    );
    expect(kinds()).toEqual(['thinking', 'assistant']);
    expect(texts()).toEqual(['plan', 'answer']);
  });

  it('a second turn does not append to the first turn\'s block', () => {
    feed.offer(SID, textDelta('one'));
    feed.offer(SID, assistant([{ type: 'text', text: 'one' }]));
    feed.offer(SID, { type: 'result', subtype: 'success' });
    feed.offer(SID, textDelta('two'));
    feed.offer(SID, assistant([{ type: 'text', text: 'two' }]));
    expect(texts()).toEqual(['one', 'two']);
  });
});

// "every existing Feed block type renders from the stream source" — the
// done-when, one case per kind, all from typed messages only.
describe('every block type, from the stream', () => {
  it('user prompts arrive as replayed `user` messages (--replay-user-messages)', () => {
    feed.offer(SID, {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'do the thing' }] },
      parent_tool_use_id: null,
    });
    expect(kinds()).toEqual(['user']);
    expect(texts()).toEqual(['do the thing']);
  });

  it('says once that a prompt arrived, by its id, and only for a prompt (issue 2147)', () => {
    const heard: [string, string][] = [];
    const off = feed.onPrompt((id, echo) => heard.push([id, echo]));
    const frame = (text: string, uuid?: string) => ({
      type: 'user',
      message: { role: 'user', content: text },
      isReplay: true,
      ...(uuid ? { uuid } : {}),
      parent_tool_use_id: null,
    });
    feed.offer(SID, frame('do the thing', 'u1'));
    feed.offer(SID, frame('do the thing', 'u1'));
    feed.offer(SID, frame('<local-command-stdout>Compacted </local-command-stdout>', 'u2'));
    feed.offer(SID, frame('no id'));
    expect(heard).toEqual([[SID, 'u1']]);
    off();
    feed.offer(SID, frame('more', 'u3'));
    expect(heard).toHaveLength(1);
  });

  // #491: the echo is the ONLY record of what was attached by the time the Feed
  // sees the turn — the composer's chips are already gone. An attachment-only
  // turn is the case that produced no block at all before.
  it('a replayed prompt carries the attachments it was sent with', () => {
    const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
    feed.offer(SID, {
      type: 'user',
      message: { role: 'user', content: [png, png, { type: 'text', text: 'what is this?' }] },
      isReplay: true,
      parent_tool_use_id: null,
    });
    expect(feed.blocks(SID)[0]).toMatchObject({
      kind: 'user',
      text: 'what is this?',
      attachments: { images: 2, documents: 0 },
    });

    feed.offer(SID, {
      type: 'user',
      message: { role: 'user', content: [png] },
      isReplay: true,
      parent_tool_use_id: null,
    });
    expect(feed.blocks(SID)).toHaveLength(2);
    expect(feed.blocks(SID)[1]).toMatchObject({
      kind: 'user',
      attachments: { images: 1, documents: 0 },
    });
    expect(feed.blocks(SID)[1].text).toBeUndefined();
  });

  it('tool blocks, and their OUT when the tool_result comes back', () => {
    feed.offer(
      SID,
      assistant([
        { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls', description: 'list' } },
      ])
    );
    expect(kinds()).toEqual(['tool']);
    expect(feed.blocks(SID)[0].tool).toMatchObject({
      name: 'Bash',
      category: 'shell',
      summary: 'ls',
      description: 'list',
    });

    feed.offer(SID, {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.ts\nb.ts' }] },
      parent_tool_use_id: null,
    });
    expect(feed.blocks(SID)).toHaveLength(1); // attached, not appended
    expect(feed.blocks(SID)[0].tool!.out).toBe('a.ts\nb.ts');
  });

  it('an edit block carries its diff fields', () => {
    feed.offer(
      SID,
      assistant([
        {
          type: 'tool_use',
          id: 't',
          name: 'Edit',
          input: { file_path: 'C:/x.ts', old_string: 'a', new_string: 'b' },
        },
      ])
    );
    expect(feed.blocks(SID)[0].tool).toMatchObject({ filePath: 'C:/x.ts', oldString: 'a', newString: 'b' });
  });

  it('todos render as a checklist block', () => {
    feed.offer(
      SID,
      assistant([
        {
          type: 'tool_use',
          id: 't',
          name: 'TodoWrite',
          input: { todos: [{ content: 'ship it', status: 'in_progress' }] },
        },
      ])
    );
    expect(kinds()).toEqual(['todos']);
    expect(feed.blocks(SID)[0].todos).toEqual([{ content: 'ship it', status: 'in_progress' }]);
  });

  it('a tool row opens with its NAME but never with its half-written input', () => {
    // `content_block_start` carries the tool's name whole, so the row can open
    // in the right place in the message. `input_json_delta` carries fragments
    // of half-written JSON — a row built from half a path is worse than one
    // that appears a beat later, so the input waits for the message.
    feed.offer(
      SID,
      ev({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 't', name: 'Edit', input: {} },
      })
    );
    feed.offer(
      SID,
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"file_pa' } })
    );

    expect(feed.blocks(SID)).toHaveLength(1);
    expect(feed.blocks(SID)[0].tool).toMatchObject({ name: 'Edit', summary: '' });
    expect(JSON.stringify(feed.blocks(SID))).not.toContain('file_pa');

    // …and the message fills it in, in place
    feed.offer(
      SID,
      assistant([{ type: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'C:/x.ts' } }])
    );
    expect(feed.blocks(SID)).toHaveLength(1);
    expect(emitted(1)).toMatchObject({ kind: 'tool', tool: { summary: 'C:/x.ts' } });
  });

  it('a TodoWrite row opened as a tool becomes the checklist, in place', () => {
    feed.offer(
      SID,
      ev({
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: 't', name: 'TodoWrite', input: {} },
      })
    );
    expect(kinds()).toEqual(['tool']);

    feed.offer(
      SID,
      assistant([
        { type: 'tool_use', id: 't', name: 'TodoWrite', input: { todos: [{ content: 'x', status: 'pending' }] } },
      ])
    );

    expect(feed.blocks(SID)).toHaveLength(1);
    expect(emitted(1)).toMatchObject({ kind: 'todos', todos: [{ content: 'x', status: 'pending' }] });
    // the tool shell is GONE, not merged underneath — a field-by-field update
    // would have left it there (the #153 defect shape)
    expect(emitted(1)!.tool).toBeUndefined();
  });
});

// #156 — the named case Dan added to this item. Over the stream a local slash
// command is an ORDINARY assistant turn; the transcript records it as
// `system:local_command` with no assistant entry, which is why the Session view
// showed nothing at all before the Feed read the stream.
describe('a local slash command renders (#156)', () => {
  it('`/usage` output reaches the Feed as ordinary assistant text', () => {
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: '/usage' }] },
      parent_tool_use_id: null,
    });
    feed.offer(SID, textDelta('Current session: '));
    feed.offer(SID, textDelta('2% used'));
    feed.offer(SID, assistant([{ type: 'text', text: 'Current session: 2% used' }]));
    feed.offer(SID, { type: 'result', subtype: 'success' });

    expect(kinds()).toEqual(['user', 'assistant']);
    expect(texts()).toEqual(['/usage', 'Current session: 2% used']);
  });
});

describe('no block is left open for ever', () => {
  it('`result` closes a block the deltas left streaming', () => {
    feed.offer(SID, textDelta('half a sen'));
    expect(feed.hasOpenBlocks(SID)).toBe(true);
    feed.offer(SID, { type: 'result', subtype: 'success' });
    expect(feed.hasOpenBlocks(SID)).toBe(false);
    expect(feed.blocks(SID)[0].streaming).toBe(false);
    expect(feed.blocks(SID)[0].text).toBe('half a sen'); // the text SURVIVES
  });

  it('a session that exits without a result closes its blocks too', () => {
    feed.offer(SID, textDelta('crashed mid-'));
    feed.finalize(SID); // what SessionManager.onSessionExit calls
    expect(feed.hasOpenBlocks(SID)).toBe(false);
    expect(feed.blocks(SID)[0].streaming).toBe(false);
  });

  it('an assistant message that claims nothing still retires the open block', () => {
    feed.offer(SID, textDelta('orphan'));
    feed.offer(SID, assistant([{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: 'x' } }]));
    expect(feed.hasOpenBlocks(SID)).toBe(false);
    expect(kinds()).toEqual(['assistant', 'tool']);
  });

  it('`finalize` on a session that never streamed anything is a no-op', () => {
    expect(() => feed.finalize('never-seen')).not.toThrow();
    expect(feed.hasOpenBlocks('never-seen')).toBe(false);
  });
});

describe('the conversation being replaced', () => {
  it('a NEW session_id on init resets the view; the same one does not', () => {
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, assistant([{ type: 'text', text: 'before' }]));
    // S-11: init arrives once per TURN. Same id -> nothing happens, or every
    // turn would wipe the Feed.
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    expect(feed.blocks(SID)).toHaveLength(1);
    expect(resets).toEqual([]);

    feed.offer(SID, { type: 'system', subtype: 'init', session_id: 'a-different-conversation' });
    expect(feed.blocks(SID)).toHaveLength(0);
    expect(resets).toEqual(['clear']);
  });

  it('re-numbers from seq 1 after a reset, so the renderer cannot interleave', () => {
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, assistant([{ type: 'text', text: 'before' }]));
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: 'other' });
    feed.offer(SID, assistant([{ type: 'text', text: 'after' }]));
    expect(feed.blocks(SID).map((b) => b.seq)).toEqual([1]);
  });
});

// issue 2347: another session that reads this Feed must not take a part for the whole
describe('what is missing in front of the blocks', () => {
  const init = (id: string) => ({ type: 'system', subtype: 'init', session_id: id });

  it('nothing, for a session that was not started to go on with a conversation', () => {
    expect(feed.read(SID)).toEqual({ blocks: [] });
    feed.offer(SID, init(CONV));
    feed.offer(SID, assistant([{ type: 'text', text: 'hello' }]));
    expect(feed.read(SID)).toEqual({ blocks: feed.blocks(SID) });
  });

  it('all of it is still on its way until the AI names the conversation it opened', () => {
    feed.reopening(SID, CONV);
    feed.offer(SID, assistant([{ type: 'text', text: 'the first of it' }]));
    expect(feed.read(SID)).toEqual({ blocks: feed.blocks(SID), earlier: 'opening' });
    feed.offer(SID, init(CONV));
    expect(feed.read(SID).earlier).toBeUndefined();
  });

  it('it is lost when the AI opened another conversation, until that one is cleared', () => {
    feed.reopening(SID, CONV);
    feed.offer(SID, init('a-new-one'));
    feed.offer(SID, assistant([{ type: 'text', text: 'after the restart' }]));
    expect(feed.read(SID).earlier).toBe('lost');
    // a cleared conversation begins here: nothing of it is missing
    feed.offer(SID, init('a-cleared-one'));
    expect(feed.read(SID).earlier).toBeUndefined();
  });

  it('it was cut when the replay did not reach the beginning', () => {
    feed.hydrate(SID, [], { cut: true });
    expect(feed.read(SID).earlier).toBe('cut');
  });
});

// ── `conversation_reset`: the FIRST /clear wipes (#748) ─────────────────────
//
// The bug: the wipe used to be inferred from a `system:init` whose id differs
// from the last one seen, and **nothing announces an id until the first TURN**
// (measured, probe 2 — zero inits before any prompt). So on a session that has
// not replied yet, `/clear` landed on `conversationId === undefined`, which set
// the id and returned, wiping nothing. The second `/clear` finally had
// something to differ from. That is the whole of the owner's report.
//
// The shapes below are the real ones, from the probes on the issue — including
// the two-message sequence and its measured ORDER (reset first, init 12-20ms
// later), because the interaction between them is where the double-wipe would
// hide.
const RESET = (
  gone: string,
  next = 'a78738c8-2e7e-46e8-a4af-4049f97c8af6'
): Record<string, unknown> => ({
  type: 'conversation_reset',
  session_id: gone,
  // Carried by the real message, and DELIBERATELY IGNORED — see the test that
  // names it. Present in the fixture so a change that starts reading it fails
  // here rather than in front of the owner.
  new_conversation_id: next,
  uuid: 'c8145caf-4819-49c2-947c-2f7dce4da437',
});
const NEW_CONV = 'b21fb84e-f286-4363-8dc5-b5f72c741128';

describe('`/clear` wipes the FIRST time (#748)', () => {
  it('wipes a session that has never seen an init — THE BUG', () => {
    // No init has arrived, so `conversationId` is undefined. This is the card
    // you just opened and cleared, and it is where the old code did nothing at
    // all. The reset's `session_id` names a conversation this feed has never
    // heard of, which is exactly the state that must not be a precondition.
    feed.offer(SID, assistant([{ type: 'text', text: 'left over' }]));
    expect(feed.blocks(SID)).toHaveLength(1);

    feed.offer(SID, RESET('4d6adc68-394d-40ab-8250-ed44a4520a29'));

    expect(feed.blocks(SID)).toHaveLength(0);
    expect(resets).toEqual(['clear']);
  });

  it('wipes a RESUMED card, which failed every single time', () => {
    // `hydrate()` deliberately never sets `conversationId` — seeding it would
    // make a forked `--resume` id look like a clear and wipe the history it
    // just replayed. Sound, and it left a card full of replayed history
    // guaranteed to swallow its first `/clear`.
    feed.hydrateTranscript(SID, [
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'history' }] } },
    ]);
    expect(feed.blocks(SID)).toHaveLength(1);

    feed.offer(SID, RESET('some-resumed-conversation'));

    expect(feed.blocks(SID)).toHaveLength(0);
    expect(resets).toEqual(['clear']);
  });

  it('the measured sequence wipes exactly ONCE, reset then init', () => {
    // The real thing, in the real order: reset carrying the OLD id, then an
    // init 20ms later carrying a NEW one. Two triggers, two ids, one divider —
    // the ticket's idempotency requirement, which stopped being precautionary
    // the moment both signals started arriving.
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, assistant([{ type: 'text', text: 'before' }]));

    feed.offer(SID, RESET(CONV));
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: NEW_CONV });

    expect(feed.blocks(SID)).toHaveLength(0);
    expect(resets).toEqual(['clear']);

    // …and the session carries on in the new conversation, from seq 1
    feed.offer(SID, assistant([{ type: 'text', text: 'after' }]));
    expect(feed.blocks(SID).map((b) => b.seq)).toEqual([1]);
    // a later turn's init for the SAME new conversation still wipes nothing
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: NEW_CONV });
    expect(feed.blocks(SID)).toHaveLength(1);
    expect(resets).toEqual(['clear']);
  });

  it('ignores `new_conversation_id`, which is not the id that follows', () => {
    // MEASURED: the reset carries `new_conversation_id`, and it matches NEITHER
    // the old conversation NOR the one the next init announces — three distinct
    // ids in one exchange. Adopting it (the obvious way to stop a double wipe)
    // would have guaranteed one, because the init would then differ from it.
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, assistant([{ type: 'text', text: 'before' }]));

    feed.offer(SID, RESET(CONV, 'a78738c8-2e7e-46e8-a4af-4049f97c8af6'));
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: NEW_CONV });
    feed.offer(SID, assistant([{ type: 'text', text: 'after' }]));

    // one wipe, and the block that arrived AFTER it survived
    expect(resets).toEqual(['clear']);
    expect(texts()).toEqual(['after']);
  });

  it('ignores a reset naming a conversation the INIT path already discarded', () => {
    // The backstop fired first (an ordering we have never measured, so it is
    // guarded rather than assumed). The reset that follows names the
    // conversation the init already threw away, and must not wipe the fresh one
    // the user is now in.
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: NEW_CONV });
    expect(resets).toEqual(['clear']);
    feed.offer(SID, assistant([{ type: 'text', text: 'in the new one' }]));

    feed.offer(SID, RESET(CONV)); // the OLD conversation, already gone

    expect(texts()).toEqual(['in the new one']);
    expect(resets).toEqual(['clear']);
  });

  it('ignores the SAME reset delivered twice, even with no init between', () => {
    // The case the first version of this guard got wrong. It suppressed on
    // "we hold a different id", which on a turn-less session is `undefined` —
    // so a duplicate sailed through and wiped twice, in exactly the sessions
    // this item exists for.
    feed.offer(SID, assistant([{ type: 'text', text: 'a' }]));
    feed.offer(SID, RESET('conv-1'));
    feed.offer(SID, RESET('conv-1'));
    expect(resets).toEqual(['clear']);
  });

  it('an init arriving FIRST does not swallow the reset behind it', () => {
    // The other direction the first guard got wrong, and the worse one: with
    // "we hold a different id", `init(B)` on a turn-less session set B, and the
    // reset naming A was then dropped as stale — ZERO wipes, which is #748
    // restored in the one ordering the guard was written to cover.
    feed.offer(SID, assistant([{ type: 'text', text: 'stale' }]));
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: NEW_CONV });
    feed.offer(SID, RESET(CONV));
    expect(feed.blocks(SID)).toHaveLength(0);
    expect(resets).toEqual(['clear']);
  });

  it('two REAL clears in a row both wipe', () => {
    // The owner's own workaround, and the thing the duplicate guard must not
    // break: different conversations discarded, so both are real.
    feed.offer(SID, assistant([{ type: 'text', text: 'a' }]));
    feed.offer(SID, RESET('conv-1'));
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: 'conv-2' });
    feed.offer(SID, assistant([{ type: 'text', text: 'b' }]));
    feed.offer(SID, RESET('conv-2'));
    expect(feed.blocks(SID)).toHaveLength(0);
    expect(resets).toEqual(['clear', 'clear']);
  });

  it('wipes mid-reply, and the message that lands after it starts a fresh block', () => {
    // "Clear Session while Claude is typing" is an ordinary gesture. The
    // half-built block has to go with everything else, and the `assistant`
    // message that was already in flight must not reconcile against a block
    // that no longer exists — it belongs to the conversation just discarded.
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('half a th'));
    expect(feed.blocks(SID)).toHaveLength(1);

    feed.offer(SID, RESET(CONV));
    expect(feed.blocks(SID)).toHaveLength(0);

    // the in-flight message lands AFTER the wipe
    feed.offer(SID, assistant([{ type: 'text', text: 'half a thought' }]));
    expect(feed.blocks(SID).map((b) => b.seq)).toEqual([1]);
    expect(texts()).toEqual(['half a thought']);
    expect(resets).toEqual(['clear']);
  });

  it('`/compact` resets NOTHING — measured: same id, and no reset message', () => {
    // The risk this fix had to clear before it could be written. Compaction
    // also replaces a conversation's contents, so a wipe keyed on the wrong
    // signal would fire on every compact. Measured (probe 3): status, then an
    // init carrying the SAME session_id, then compact_boundary — and zero
    // `conversation_reset`.
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, assistant([{ type: 'text', text: 'survives compaction' }]));

    feed.offer(SID, { type: 'system', subtype: 'status', session_id: CONV });
    feed.offer(SID, { type: 'system', subtype: 'status', session_id: CONV, compact_result: {} });
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, { type: 'system', subtype: 'compact_boundary', session_id: CONV });

    // the history stays; the boundary is a divider BELOW it (#1259), and one
    // with no metadata at all still draws (fail-open)
    expect(kinds()).toEqual(['assistant', 'compaction']);
    expect(texts()[0]).toBe('survives compaction');
    expect(feed.blocks(SID)[1].compaction).toEqual({});
    expect(resets).toEqual([]);
  });

  it('a reset with no session_id at all still wipes', () => {
    // The field is not ours to depend on. It only ever NARROWS the wipe (the
    // already-left guard above); a message without it is still the CLI saying
    // the conversation is gone, and failing closed here would resurrect the
    // silent no-op this item exists to remove.
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, assistant([{ type: 'text', text: 'before' }]));

    feed.offer(SID, { type: 'conversation_reset' });

    expect(feed.blocks(SID)).toHaveLength(0);
    expect(resets).toEqual(['clear']);
  });
});

describe('what the Feed deliberately ignores', () => {
  it('sidechain traffic — rendering it is E18-13, behind the S-11 probes', () => {
    feed.offer(SID, { ...assistant([{ type: 'text', text: 'subagent says' }]), parent_tool_use_id: 'toolu_9' });
    feed.offer(SID, { ...textDelta('subagent thinks'), parent_tool_use_id: 'toolu_9' });
    expect(feed.blocks(SID)).toHaveLength(0);
  });

  it('lifecycle and plumbing messages', () => {
    for (const m of [
      { type: 'rate_limit_event', status: {} },
      { type: 'control_request', request: { subtype: 'can_use_tool' } },
      { type: 'keep_alive' },
      { type: 'system', subtype: 'status' },
    ]) {
      feed.offer(SID, m);
    }
    expect(feed.blocks(SID)).toHaveLength(0);
  });

  it('a listener that throws does not take the feed down (P6)', () => {
    feed.onBlock(() => {
      throw new Error('boom');
    });
    expect(() => feed.offer(SID, assistant([{ type: 'text', text: 'hi' }]))).not.toThrow();
    expect(feed.blocks(SID)).toHaveLength(1);
  });
});

describe('a notice Claude Code sends about the conversation (issue 1660)', () => {
  const SENTENCE =
    "Messages in this session from before Dec 14, 3:05 PM weren't loaded. Claude won't see them, so repeat anything it still needs.";
  const notice = (content: string, level = 'warning'): Record<string, unknown> => ({
    type: 'system',
    subtype: 'informational',
    content,
    level,
    uuid: '11111111-2222-4333-8444-555555555555',
    session_id: CONV,
  });

  it("“earlier messages weren't loaded” is one line, in the CLI's words, where it arrived", () => {
    feed.offer(SID, assistant([{ type: 'text', text: 'before' }]));
    feed.offer(SID, notice(SENTENCE));
    feed.offer(SID, assistant([{ type: 'text', text: 'after' }]));
    expect(kinds()).toEqual(['assistant', 'cli-notice', 'assistant']);
    const b = feed.blocks(SID)[1];
    expect(b.cliNotice).toEqual({ kind: 'history-not-loaded', text: SENTENCE });
    expect(b.sidechain).toBe(false);
    expect(typeof b.ts).toBe('string');
  });

  it('an informational line it does not know draws nothing', () => {
    feed.offer(SID, notice('Remote managed settings failed to load (timeout) · no remote policy applied'));
    feed.offer(SID, notice(SENTENCE, 'info'));
    expect(feed.blocks(SID)).toHaveLength(0);
  });

  it('it is skipped by the readers that skip host lines', () => {
    feed.offer(SID, notice(SENTENCE));
    expect(isHostLine(feed.blocks(SID)[0])).toBe(true);
  });
});

describe('sessions are independent, and forgotten when they close', () => {
  it('two sessions do not share blocks or seq numbers', () => {
    feed.offer('a', assistant([{ type: 'text', text: 'for a' }]));
    feed.offer('b', assistant([{ type: 'text', text: 'for b' }]));
    expect(feed.blocks('a').map((x) => x.text)).toEqual(['for a']);
    expect(feed.blocks('b').map((x) => x.seq)).toEqual([1]);
  });

  it('forgetSession drops the backlog — the next session under the card starts clean', () => {
    feed.offer(SID, assistant([{ type: 'text', text: 'old' }]));
    feed.forgetSession(SID);
    expect(feed.blocks(SID)).toEqual([]);
  });
});

// #395 — a RESUMED Direct session replays what is already on disk.
//
// The transcript entries below are the shapes the CLI really writes (and the
// stream fake mirrors): file metadata wrapped around an Anthropic `message`.
// Every claim here is about the SEAM — the join between "already happened" and
// "arriving now" — because that is the only place this can go wrong: a
// duplicate block, a missing one, or a seq the renderer's upsert collides on.
describe('replaying a resumed conversation (#395)', () => {
  const line = (type: 'user' | 'assistant', content: unknown): Record<string, unknown> => ({
    type,
    sessionId: CONV,
    cwd: '/repo',
    timestamp: '2026-08-10T10:00:00.000Z',
    isSidechain: false,
    isMeta: false,
    message: { role: type, content },
  });
  const history = [
    line('user', [{ type: 'text', text: 'what did we decide?' }]),
    line('assistant', [{ type: 'text', text: 'we decided to ship it' }]),
  ];

  it('puts the prior conversation in the Feed before anything streams', () => {
    expect(feed.hydrateTranscript(SID, history)).toBe(2);
    expect(feed.blocks(SID).map((b) => [b.kind, b.text])).toEqual([
      ['user', 'what did we decide?'],
      ['assistant', 'we decided to ship it'],
    ]);
    // replayed blocks are never "still taking tokens"
    expect(feed.blocks(SID).some((b) => b.streaming)).toBe(false);
    expect(feed.hasOpenBlocks(SID)).toBe(false);
  });

  it('the live tail appends above it — no duplicate at the join, and no gap', () => {
    feed.hydrateTranscript(SID, history);
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'and now?' }] },
      session_id: CONV,
      parent_tool_use_id: null,
    });
    feed.offer(SID, ev({ type: 'message_start', message: { role: 'assistant', content: [] } }));
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('now we '));
    feed.offer(SID, textDelta('resume'));
    feed.offer(SID, assistant([{ type: 'text', text: 'now we resume' }]));
    feed.offer(SID, { type: 'result', subtype: 'success' });

    expect(feed.blocks(SID).map((b) => [b.seq, b.kind, b.text])).toEqual([
      [1, 'user', 'what did we decide?'],
      [2, 'assistant', 'we decided to ship it'],
      [3, 'user', 'and now?'],
      [4, 'assistant', 'now we resume'],
    ]);
    // The renderer is PUSHED only the live half — the replayed half is served
    // to it as backlog when its panel mounts (see `hydrate`) — and the pushes
    // never reuse a seq the replay already spent, which is what would make the
    // upsert overwrite history with the live tail.
    const bySeq = new Map(seen.map((b) => [b.seq, b]));
    expect([...bySeq.keys()].sort()).toEqual([3, 4]);
    expect(bySeq.get(4)?.streaming).toBe(false);
  });

  it('replaying pushes nothing at the renderer — there is nobody there yet', () => {
    feed.hydrateTranscript(SID, [
      line('assistant', [
        { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
      ]),
      line('user', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.txt' }]),
      ...history,
    ]);

    expect(seen).toEqual([]); // not a block, and not a tool-result update either
    expect(feed.blocks(SID)).toHaveLength(3);
    // ...and the buffer is un-muted afterwards: the very next live block goes out
    feed.offer(SID, assistant([{ type: 'text', text: 'live' }]));
    expect(seen.map((b) => b.text)).toEqual(['live']);
  });

  it('a thinking block left open by the old conversation is not timed against the new one', () => {
    // the resumed conversation ended mid-thought, yesterday
    feed.hydrateTranscript(SID, [
      {
        ...line('assistant', [{ type: 'thinking', thinking: 'where was I' }]),
        timestamp: new Date(Date.now() - 24 * 3600_000).toISOString(),
      },
    ]);
    feed.offer(SID, assistant([{ type: 'text', text: '今日' }]));

    // "Thought for 86400s" is a claim, and it would be a false one: the gap is
    // the seam, not the thinking. No duration beats a wrong duration.
    expect(feed.blocks(SID)[0].durationMs).toBeUndefined();
  });

  it('an isSidechain line replays as a sidechain, not as the main conversation', () => {
    feed.hydrateTranscript(SID, [{ ...line('assistant', [{ type: 'text', text: 'subagent' }]), isSidechain: true }, ...history]);
    expect(feed.blocks(SID).map((b) => b.sidechain)).toEqual([true, false, false]);
  });

  it('a tool result that was already on disk still attaches to its call', () => {
    feed.hydrateTranscript(SID, [
      line('assistant', [
        { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
      ]),
      line('user', [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'a.txt' }]),
    ]);
    expect(feed.blocks(SID)[0].tool?.out).toBe('a.txt');
  });

  it('the first system:init does NOT wipe it, even when --resume forked a new id', () => {
    feed.hydrateTranscript(SID, history);
    // hydration must not have claimed a conversation id: the CLI's first init
    // is the only thing that may, and it is allowed to name a DIFFERENT
    // conversation than the one we asked to resume
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: 'a-forked-conversation' });
    expect(feed.blocks(SID)).toHaveLength(2);
    expect(resets).toEqual([]);
  });

  it('the init BACKSTOP still resets a resumed session — replayed history included', () => {
    // Note what this needs: TWO inits, i.e. the resumed card must have run a
    // turn before an id change can be detected. That is the backstop's shape
    // and it is why it could never be the primary trigger — a `/clear` before
    // that first turn had nothing to differ from and silently did nothing
    // (#748). The `conversation_reset` suite above owns that case; this one
    // pins that the older path still works underneath it.
    feed.hydrateTranscript(SID, history);
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: CONV });
    feed.offer(SID, { type: 'system', subtype: 'init', session_id: 'after-the-clear' });
    expect(feed.blocks(SID)).toEqual([]);
    expect(resets).toEqual(['clear']);
    // and the fresh conversation numbers from 1 again
    feed.offer(SID, assistant([{ type: 'text', text: 'clean slate' }]));
    expect(feed.blocks(SID).map((b) => b.seq)).toEqual([1]);
  });

  it('nothing to replay is an empty Feed, not an error (fail-open)', () => {
    expect(feed.hydrateTranscript(SID, [])).toBe(0);
    expect(feed.blocks(SID)).toEqual([]);
  });

  it('refuses to replay twice — the past must not be appended onto the present', () => {
    feed.hydrateTranscript(SID, history);
    feed.offer(SID, assistant([{ type: 'text', text: 'live' }]));
    expect(feed.hydrateTranscript(SID, history)).toBe(0);
    expect(feed.blocks(SID)).toHaveLength(3);
  });

  it('ignores CLI-internal lines the transcript source ignores too', () => {
    feed.hydrateTranscript(SID, [
      { ...line('user', [{ type: 'text', text: 'meta' }]), isMeta: true },
      line('user', '<local-command-stdout>plumbing</local-command-stdout>'),
      line('user', [{ type: 'text', text: 'real' }]),
    ]);
    expect(feed.blocks(SID).map((b) => b.text)).toEqual(['real']);
  });

  // #1303: an entry's `derive` is the PROVIDER's code, as a live message's is.
  // A throw costs that entry; the rest of the replay lands.
  it('an entry whose derivation throws is skipped, never the replay (P6)', () => {
    const lines: string[] = [];
    const logged = new ClaudeFedFeed({
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: (msg: string) => void lines.push(msg),
      child: () => {
        throw new Error('unused');
      },
    });
    const ok = (text: string) => ({
      origin: { sidechain: false },
      derive: () => [{ t: 'block' as const, block: { kind: 'assistant' as const, text } }],
    });
    const broken = {
      origin: { sidechain: false },
      derive: () => {
        throw new Error('bad reader');
      },
    };
    expect(logged.hydrate(SID, [ok('before'), broken, broken, ok('after')])).toBe(2);
    expect(logged.blocks(SID).map((b) => b.text)).toEqual(['before', 'after']);
    // …and the live subagent path is held to the same rule
    expect(logged.absorbSidechain(SID, broken)).toBe(true);
    expect(logged.blocks(SID)).toHaveLength(2);
    // said ONCE for the session, however many lines it cost
    expect(lines).toEqual(['history entry derivation threw: entry skipped']);
  });
});

/**
 * P2-E18-13 / #977 — the subagent half.
 *
 * ⚠️ THE CLAIM IS ONE SEQ SPACE, and it is the one the first draft failed. The
 * watcher had its own `FeedBuffer` and pushed sidechain blocks into it, while
 * this Feed pushed the session's own into this one. Both count from seq 1 and
 * the renderer UPSERTS on seq (`renderer/lib/feed.ts`), so the first subagent
 * block did not interleave with the session's first block — it REPLACED it.
 *
 * #395 had already written that warning into `hydrate`'s docblock, one method
 * above the one this tests. Nothing enforced it.
 */
describe('subagent lines from the transcript (#977)', () => {
  let feed: ClaudeFedFeed;
  const SID = 'live-sc';
  const origin = { sidechain: true as const, agentId: 'aaaaaa11', agentName: 'digger' };
  const subLine = (text: string) => ({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
    isSidechain: true,
    agentId: 'aaaaaa11',
    attributionAgent: 'digger',
  });

  /** the session's own transcript line, for the replay case below */
  const mainLine = (text: string) => ({
    type: 'assistant',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });

  beforeEach(() => {
    feed = new ClaudeFedFeed();
  });

  /**
   * A session this Feed knows about.
   *
   * `absorbSidechain` deliberately does NOT create one — see its note: a session
   * it has never heard of is not one whose subagent output anybody is waiting
   * for, and `ensure`ing here would leak an entry per stray line. In the app the
   * entry always exists by the time a subagent file can: a fresh session's first
   * `Agent` call IS an assistant message, and a resumed one is hydrated inside
   * `sessions:create`.
   */
  const known = (): void => {
    feed.offer(SID, assistant([{ type: 'text', text: 'the session speaks' }]));
  };

  // The whole blocker in one assertion: the seqs must be DISJOINT, because the
  // renderer keys on them and a collision is a silent overwrite.
  it('shares the session\'s seq space rather than starting its own', () => {
    feed.offer(SID, assistant([{ type: 'text', text: 'the session speaks' }]));
    feed.absorbTranscriptLine(SID, subLine('the agent speaks'), origin);
    feed.offer(SID, assistant([{ type: 'text', text: 'the session again' }]));

    const blocks = feed.blocks(SID);
    expect(blocks.map((b) => b.text)).toEqual([
      'the session speaks',
      'the agent speaks',
      'the session again',
    ]);
    const seqs = blocks.map((b) => b.seq);
    expect(new Set(seqs).size).toBe(seqs.length);
    // …and in order, which is what stops a subagent's reply sorting above the
    // prompt that caused it
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);
  });

  it('stamps the origin, which is what the caption and the grouping read', () => {
    known();
    feed.absorbTranscriptLine(SID, subLine('agent'), origin);
    const b = feed.blocks(SID)[1];
    expect(b.sidechain).toBe(true);
    expect(b.agentId).toBe('aaaaaa11');
    expect(b.agentName).toBe('digger');
  });

  // …so `transcripts:blocks` serves them, which is what makes a subagent run
  // survive a remount and a resumed card see one at all. The first draft kept
  // them in the watcher's buffer, which that channel never reads.
  it('lands in the BACKLOG, not only on the live push', () => {
    known();
    feed.absorbTranscriptLine(SID, subLine('agent'), origin);
    expect(feed.blocks(SID).map((b) => b.text)).toEqual(['the session speaks', 'agent']);
  });

  it('after a replay, it continues the replayed history rather than colliding with it', () => {
    feed.hydrateTranscript(SID, [mainLine('old prompt'), mainLine('old reply')]);
    feed.absorbTranscriptLine(SID, subLine('agent'), origin);
    const blocks = feed.blocks(SID);
    expect(blocks.map((b) => b.text)).toEqual(['old prompt', 'old reply', 'agent']);
    expect(new Set(blocks.map((b) => b.seq)).size).toBe(3);
  });

  // NOT `ensure`: a session this Feed has never heard of is not one whose
  // subagent output anybody is waiting for, and creating state for it here would
  // leak an entry per stray line.
  it('answers false for a session it has never heard of, and creates nothing', () => {
    expect(feed.absorbTranscriptLine('never-seen', subLine('agent'), origin)).toBe(false);
    expect(feed.blocks('never-seen')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// #978 — a LOCAL slash command (`/usage`, `/cost`, `/context`), against the
// frame the CLI actually sends.
//
// These exist because the issue claimed this path was broken and it was not,
// and because the only thing standing behind "it works" was a fake whose
// local-command frame is three keys wide. The real one is nine, and the three
// that are new since S-11 (`model: "<synthetic>"`, `local_command_source`,
// `local_command_run`) are exactly the kind of field a derivation could start
// tripping over without any test noticing.
//
// The turn shape is its own finding and is asserted here rather than described:
// `system:init` -> `assistant` -> `result`, with NO `user` echo (despite
// `--replay-user-messages`) and NO `stream_event` at all. It is the one turn
// where the `assistant` message is the first and only carrier of the text, so
// every reconciliation path in this class is bypassed.
describe('a local slash command (#978)', () => {
  it('renders its output as ordinary prose, from the real 2.1.280 frame', () => {
    feed.offer(SID, localCommandInit());
    feed.offer(SID, localCommandFrame());

    const blocks = feed.blocks(SID);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe('assistant');
    // The WHOLE output, not a truncated head — the block carries the text the
    // user came for, and `You are currently using…` is the first line of it.
    expect(blocks[0].text).toBe(LOCAL_COMMAND_TEXT);
    // Not a subagent's: `parent_tool_use_id` is null on this frame, and a
    // non-null one is dropped by `onMessage` before it reaches derivation.
    expect(blocks[0].sidechain).toBeFalsy();
  });

  // The question anyone reading this path asks first. `system:init` arrives
  // once per TURN, so a local command adds one — and an init whose session_id
  // has not changed must set the conversation id and stop, or every `/usage`
  // would throw the conversation away in front of the user.
  it('does not wipe the Feed, though it brings an init of its own', () => {
    // The prior init MATTERS and this test was wrong without it (caught in
    // review): with no conversation id on record, `onSystem` returns through its
    // `conversationId === undefined` branch and the test proves only that a
    // FIRST init is harmless. The branch that has to hold here is the other one
    // — an init whose id has not CHANGED — so the id is established first.
    feed.offer(SID, localCommandInit(CONV));
    feed.offer(SID, assistant([{ type: 'text', text: 'an earlier reply' }]));
    expect(feed.blocks(SID)).toHaveLength(1);

    feed.offer(SID, localCommandInit(CONV));
    feed.offer(SID, { ...localCommandFrame(), session_id: CONV });

    expect(resets).toEqual([]);
    expect(feed.blocks(SID).map((b) => b.text)).toEqual([
      'an earlier reply',
      LOCAL_COMMAND_TEXT,
    ]);
  });

  // ⚠️ THE REGRESSION GUARD WITH THE MOST LEVERAGE, and the least obvious.
  //
  // A local command emits no `stream_event`, so nothing is ever `assembling`
  // when its `assistant` message lands. `onMessage` calls `claim()` for every
  // assistant message, and `claim()`'s documented fallback takes ANY block of a
  // superseding kind out of the map when the index misses. If a local command
  // arrived while a real reply's deltas were still open — the shape a user
  // produces by running `/usage` on a session that is mid-turn — a careless
  // change here would let the local output SWALLOW the streamed reply's block
  // and replace its text.
  // ⭐ THE ROUTE A USER ACTUALLY TAKES, and the reason this is a bug rather
  // than a theoretical one. Interrupt a reply (`result` with the message still
  // unreconciled — #154's measured shape), then run `/usage`.
  //
  // `finalize` closes streaming on `result` but deliberately does NOT expire
  // the assembly map, because an interrupted turn's `assistant` message can
  // still arrive after its `result`. So the half-finished reply is sitting in
  // the map when the local command's message lands, and before #978 that
  // message claimed it: the text the user stopped mid-sentence was REPLACED by
  // the usage numbers, in place, at the same seq.
  it('does not overwrite a reply the user interrupted', () => {
    feed.offer(SID, ev({ type: 'message_start', message: { role: 'assistant' } }));
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('half a sentence the user stop'));
    feed.offer(SID, { type: 'result', subtype: 'success', session_id: CONV });

    feed.offer(SID, localCommandInit(CONV));
    feed.offer(SID, { ...localCommandFrame(), session_id: CONV });

    const texts = feed.blocks(SID).map((b) => b.text);
    expect(texts).toEqual(['half a sentence the user stop', LOCAL_COMMAND_TEXT]);
  });

  // The same guard from the other side, and the turn is played out IN FULL —
  // including the local command's own `result`, which the first draft of this
  // test omitted. That omission mattered: without the `result` the test implied
  // the streamed block stays open, and it does not. `finalize` closes every open
  // block on that result, exactly as it would for any turn.
  //
  // So what is asserted is the thing that is actually true: the local command
  // APPENDS beside the reply instead of taking its block, and the reply's own
  // text survives. Whether it is still marked streaming afterwards is the
  // `result`'s business, not this guard's.
  it('appends beside a streaming reply rather than claiming its block', () => {
    feed.offer(SID, ev({ type: 'message_start', message: { role: 'assistant' } }));
    feed.offer(SID, ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } }));
    feed.offer(SID, textDelta('the model is still talking'));

    feed.offer(SID, localCommandInit(CONV));
    feed.offer(SID, { ...localCommandFrame(), session_id: CONV });
    feed.offer(SID, { type: 'result', subtype: 'success', session_id: CONV });

    const blocks = feed.blocks(SID);
    expect(blocks.map((b) => b.text)).toEqual([
      'the model is still talking',
      LOCAL_COMMAND_TEXT,
    ]);
    // …and the turn's own result closed the streamed block, as it does for any
    // turn. Pinned so the claim above cannot quietly become false.
    expect(blocks.every((b) => b.streaming !== true)).toBe(true);
  });
});

describe('a compaction on the stream (#1026)', () => {
  // The frames `/compact` put on the wire, in order, MEASURED on CLI 2.1.288
  // with switchboard's own flags (`spike/probes/1026/`). The summary is a
  // `user` message nobody typed; `isSynthetic` is the only thing that says so.
  const SUMMARY = 'This session is being continued from a previous conversation that ran out of context. The summary…';
  const system = (subtype: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({
    type: 'system',
    subtype,
    session_id: CONV,
    ...more,
  });
  const userFrame = (content: string, flags: Record<string, unknown>): Record<string, unknown> => ({
    type: 'user',
    message: { role: 'user', content },
    session_id: CONV,
    parent_tool_use_id: null,
    ...flags,
  });
  const compaction = (): Record<string, unknown>[] => [
    system('status', { status: 'compacting' }),
    system('status', { status: null, compact_result: 'success' }),
    system('init'),
    system('compact_boundary', { compact_metadata: { trigger: 'manual', pre_tokens: 32516, post_tokens: 4760 } }),
    userFrame(SUMMARY, { isReplay: false, isSynthetic: true }),
    userFrame('<local-command-stdout>Compacted </local-command-stdout>', { isReplay: true }),
    { type: 'result', subtype: 'success', is_error: false, session_id: CONV },
  ];

  it('adds a divider and NOTHING else: the summary is not a prompt (#1259)', () => {
    feed.offer(SID, userFrame('first question', { isReplay: true }));
    feed.offer(SID, assistant([{ type: 'text', text: 'first answer' }]));
    for (const frame of compaction()) feed.offer(SID, frame);
    feed.offer(SID, userFrame('second question', { isReplay: true }));
    // the divider sits WHERE the compaction happened, between the two turns
    expect(kinds()).toEqual(['user', 'assistant', 'compaction', 'user']);
    expect(texts()).toEqual(['first question', 'first answer', undefined, 'second question']);
    expect(feed.blocks(SID)[2]).toMatchObject({
      kind: 'compaction',
      sidechain: false,
      compaction: { trigger: 'manual', preTokens: 32516, postTokens: 4760 },
    });
    // #1026's invariant: the prompts are the two the user typed, no more
    expect(feed.blocks(SID).filter((b) => b.kind === 'user')).toHaveLength(2);
    // ...and it is not a `/clear`: nothing was wiped
    expect(resets).toEqual([]);
  });

  // #1440: a dispatched reviewer whose conversation ends on a manual
  // `/compact`. The CLI's "Compacted" line is a replayed `user` frame of
  // `<local-command-stdout>` plumbing, so it is no block, the divider is
  // transparent to the report, and the report is exactly the review.
  it('a reviewer that ends on /compact reports only its review (#1440)', () => {
    feed.offer(SID, userFrame('review this change', { isReplay: true }));
    feed.offer(SID, assistant([{ type: 'text', text: 'The change is correct. One nit.' }]));
    for (const frame of compaction()) feed.offer(SID, frame);
    expect(JSON.stringify(feed.blocks(SID))).not.toContain('Compacted');
    expect(finalReport(feed.blocks(SID)).text).toBe('The change is correct. One nit.');
  });

  // #1374: the summary is still no block, but it is kept BESIDE the divider,
  // in main, for the user to open. The block carries a handle, never the text.
  it('keeps the summary beside the divider, by handle, verbatim (#1374)', () => {
    feed.offer(SID, userFrame('first question', { isReplay: true }));
    for (const frame of compaction()) feed.offer(SID, frame);
    const divider = feed.blocks(SID).find((b) => b.kind === 'compaction')!;
    const id = divider.compaction?.summaryId;
    expect(typeof id).toBe('string');
    expect(compactionSummaries.get(id!)).toBe(SUMMARY);
    expect(JSON.stringify(feed.blocks(SID))).not.toContain('continued from a previous conversation');
  });

  it('a synthetic message with no divider just before it attaches to nothing (#1374)', () => {
    // a boundary whose summary never came, then a turn, then a synthetic frame:
    // the turn broke the pairing, so the divider gets no button
    feed.offer(SID, system('compact_boundary', { compact_metadata: { trigger: 'auto' } }));
    feed.offer(SID, userFrame('next question', { isReplay: true }));
    feed.offer(SID, userFrame('another synthetic', { isReplay: false, isSynthetic: true }));
    expect(kinds()).toEqual(['compaction', 'user']);
    expect(feed.blocks(SID)[0].compaction?.summaryId).toBeUndefined();
  });

  it('after a restart, an AI-switch marker stamped between the boundary and its summary does not cost the summary (#1374)', () => {
    const at = (iso: string, more: Record<string, unknown>): Record<string, unknown> => ({
      sessionId: CONV,
      timestamp: iso,
      isSidechain: false,
      ...more,
    });
    feed.hydrateTranscript(
      SID,
      [
        at('2026-10-18T10:00:00.000Z', { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto' } }),
        at('2026-10-18T10:00:00.010Z', { type: 'user', isCompactSummary: true, message: { role: 'user', content: SUMMARY } }),
        at('2026-10-18T10:00:01.000Z', { type: 'user', message: { role: 'user', content: 'after' } }),
      ],
      {
        markers: [
          {
            at: Date.parse('2026-10-18T10:00:00.005Z'),
            block: {
              kind: 'ai-switch',
              aiSwitch: {
                kind: 'ai-switch',
                id: 'm-1',
                from: { providerId: 'codex', name: 'Codex' },
                to: { providerId: 'claude-code', name: 'Claude Code' },
                at: '2026-10-18T10:00:00.005Z',
                briefed: false,
              },
            },
          },
        ],
      }
    );
    const divider = feed.blocks(SID).find((b) => b.kind === 'compaction')!;
    expect(compactionSummaries.get(divider.compaction!.summaryId!)).toBe(SUMMARY);
  });

  it('a compaction as the very first thing a session does leaves only its divider', () => {
    for (const frame of compaction()) feed.offer(SID, frame);
    expect(kinds()).toEqual(['compaction']);
  });

  it('says who asked only when the CLI did, and counts only real numbers (#1259)', () => {
    feed.offer(SID, system('compact_boundary', { compact_metadata: { trigger: 'auto', pre_tokens: 969261, post_tokens: 21286 } }));
    // a trigger with no words for it, and counts that are not counts
    feed.offer(SID, system('compact_boundary', { compact_metadata: { trigger: 'later', pre_tokens: '12', post_tokens: -1 } }));
    feed.offer(SID, system('compact_boundary', { compact_metadata: { pre_tokens: 5000 } }));
    expect(feed.blocks(SID).map((b) => b.compaction)).toEqual([
      { trigger: 'auto', preTokens: 969261, postTokens: 21286 },
      {},
      { preTokens: 5000 },
    ]);
  });

  it('after a restart, the transcript draws the same divider in the same place (#1259)', () => {
    // the transcript's spelling: camelCase metadata, and the summary under the
    // two flags #1026 drops
    const line = (more: Record<string, unknown>): Record<string, unknown> => ({
      sessionId: CONV,
      cwd: '/repo',
      timestamp: '2026-10-18T10:00:00.000Z',
      isSidechain: false,
      ...more,
    });
    feed.hydrateTranscript(SID, [
      line({ type: 'user', message: { role: 'user', content: 'first question' } }),
      line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'first answer' }] } }),
      line({
        type: 'system',
        subtype: 'compact_boundary',
        content: 'Conversation compacted',
        isMeta: false,
        compactMetadata: { trigger: 'manual', preTokens: 32516, postTokens: 4760, durationMs: 10396 },
      }),
      line({
        type: 'user',
        isVisibleInTranscriptOnly: true,
        isCompactSummary: true,
        message: { role: 'user', content: SUMMARY },
      }),
      line({ type: 'user', message: { role: 'user', content: 'second question' } }),
    ]);
    expect(kinds()).toEqual(['user', 'assistant', 'compaction', 'user']);
    const { summaryId, ...mark } = feed.blocks(SID)[2].compaction!;
    expect(mark).toEqual({ trigger: 'manual', preTokens: 32516, postTokens: 4760 });
    // #1374: and the summary can still be opened after the restart
    expect(compactionSummaries.get(summaryId!)).toBe(SUMMARY);
  });
});

// E40 item 11 (#1294): the AI-switch divider, placed in a timeline no
// transcript writes it into.
describe('the AI-switch divider (#1294)', () => {
  const mark = (at: string) => ({
    kind: 'ai-switch' as const,
    aiSwitch: {
      kind: 'ai-switch' as const,
      id: `m-${at}`,
      from: { providerId: 'codex', name: 'Codex' },
      to: { providerId: 'claude-code', name: 'Claude Code' },
      at,
      briefed: false,
    },
  });
  const said = (text: string, at: string): Record<string, unknown> => ({
    type: 'user',
    sessionId: CONV,
    cwd: '/repo',
    timestamp: at,
    isSidechain: false,
    isMeta: false,
    message: { role: 'user', content: [{ type: 'text', text }] },
  });
  const shape = (): Array<string | undefined> =>
    feed.blocks(SID).map((b) => (b.kind === 'ai-switch' ? `divider ${b.aiSwitch?.at}` : b.text));

  it('lands in replayed history WHERE THE SWITCH HAPPENED, by time', () => {
    const at = '2026-10-16T10:30:00.000Z';
    feed.hydrateTranscript(
      SID,
      [said('before the switch', '2026-10-16T10:00:00.000Z'), said('after coming back', '2026-10-16T11:00:00.000Z')],
      { markers: [{ at: Date.parse(at), block: mark(at) }] }
    );
    expect(shape()).toEqual(['before the switch', `divider ${at}`, 'after coming back']);
  });

  it('a switch after the last entry lands at the bottom — and with no history at all, alone', () => {
    const at = '2026-10-16T12:00:00.000Z';
    feed.hydrateTranscript(SID, [said('the last thing', '2026-10-16T10:00:00.000Z')], {
      markers: [{ at: Date.parse(at), block: mark(at) }],
    });
    expect(shape()).toEqual(['the last thing', `divider ${at}`]);
    const other = new ClaudeFedFeed();
    other.hydrateTranscript('s2', [], { markers: [{ at: Date.parse(at), block: mark(at) }] });
    expect(other.blocks('s2').map((b) => b.kind)).toEqual(['ai-switch']);
  });

  it('`now` puts it at the top of a fresh conversation, silently — the panel reads the backlog', () => {
    feed.placeMarker(SID, mark('2026-10-16T10:00:00.000Z'), 'now');
    expect(kinds()).toEqual(['ai-switch']);
    expect(seen).toEqual([]);
  });

  it('`after-conversation` waits for the AI to name its conversation, so a load replay lands above it', () => {
    feed.placeMarker(SID, mark('2026-10-16T10:00:00.000Z'), 'after-conversation');
    expect(kinds()).toEqual([]);
    // what an ACP `session/load` replays arrives first…
    feed.offer(SID, {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'replayed' }] },
      session_id: CONV,
      parent_tool_use_id: null,
    });
    expect(texts()).toEqual(['replayed']);
    // …then the load's answer names the conversation
    feed.ingest(SID, { type: 'conversation', id: CONV });
    expect(feed.blocks(SID).at(-1)?.kind).toBe('ai-switch');
    // and it is placed ONCE
    feed.ingest(SID, { type: 'conversation', id: CONV });
    expect(kinds().filter((k) => k === 'ai-switch')).toHaveLength(1);
  });

  // #1295: what the arrival turned out to be is known only after it is placed
  const briefed = (at: string) => ({
    kind: 'ai-switch' as const,
    aiSwitch: { ...mark(at).aiSwitch, briefed: true, turnsSummarised: 3, briefingRef: 'c/m' },
  });

  it('updateMarker re-draws a placed divider IN PLACE — same seq, same position — and says so', () => {
    const at = '2026-10-16T10:00:00.000Z';
    feed.placeMarker(SID, mark(at), 'now');
    feed.ingest(SID, { type: 'conversation', id: CONV });
    feed.offer(SID, {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'after' }] },
      session_id: CONV,
      parent_tool_use_id: null,
    });
    const seq = feed.blocks(SID)[0].seq;
    seen.length = 0;
    feed.updateMarker(SID, briefed(at));
    expect(feed.blocks(SID)[0]).toMatchObject({ seq, kind: 'ai-switch', aiSwitch: { briefed: true, turnsSummarised: 3 } });
    expect(texts()).toEqual([undefined, 'after']);
    expect(seen.map((b) => b.aiSwitch?.briefed)).toEqual([true]);
  });

  it('updateMarker reaches a divider still waiting for its conversation, and ignores one that is nowhere', () => {
    const at = '2026-10-16T10:00:00.000Z';
    feed.placeMarker(SID, mark(at), 'after-conversation');
    feed.updateMarker(SID, briefed(at));
    feed.ingest(SID, { type: 'conversation', id: CONV });
    expect(feed.blocks(SID).at(-1)?.aiSwitch?.briefed).toBe(true);
    feed.updateMarker('no-such-session', briefed(at));
    feed.updateMarker(SID, briefed('2026-10-16T11:00:00.000Z')); // a different mark: nothing placed for it
    expect(kinds().filter((k) => k === 'ai-switch')).toHaveLength(1);
  });
});

// #680: a Direct prompt reaches the Feed only as the CLI's
// `--replay-user-messages` echo (`isReplay: true`, carrying the uuid we sent).
// The CLI can echo ONE delivery more than once — it acknowledges a turn it
// dropped as a duplicate with the identical envelope — and a resumed card has
// the same prompts on screen from its transcript. One block per delivery id.
describe('one prompt block per delivery (#680)', () => {
  const U1 = '3f2b8c1e-0000-4000-8000-000000000001';
  const U2 = '3f2b8c1e-0000-4000-8000-000000000002';
  const echo = (text: string, uuid: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    session_id: CONV,
    parent_tool_use_id: null,
    uuid,
    isReplay: true,
    ...extra,
  });
  const prompts = (): Array<string | undefined> =>
    feed.blocks(SID).filter((b) => b.kind === 'user').map((b) => b.text);

  it('a second echo of the same delivery draws nothing — the duplicate acknowledgment', () => {
    feed.offer(SID, echo('run the tests', U1));
    feed.offer(SID, assistant([{ type: 'text', text: 'done' }]));
    feed.offer(SID, echo('run the tests', U1));
    expect(prompts()).toEqual(['run the tests']);
    expect(kinds()).toEqual(['user', 'assistant']);
  });

  // THE CASE THE KEY MUST NOT GET WRONG: the same words, sent on purpose twice,
  // are two deliveries with two fresh ids (`userMessage()` mints one per send)
  it('the same words sent again are a new delivery, and draw', () => {
    feed.offer(SID, echo('run the tests', U1));
    feed.offer(SID, echo('run the tests', U2));
    expect(prompts()).toEqual(['run the tests', 'run the tests']);
  });

  it('a resumed history remembers its lines: an echo of one already replayed draws nothing', () => {
    feed.hydrateTranscript(SID, [
      { type: 'user', uuid: U1, timestamp: '2026-10-31T10:00:00.000Z', message: { role: 'user', content: 'old prompt' } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'old reply' }] } },
    ]);
    feed.offer(SID, echo('old prompt', U1));
    feed.offer(SID, echo('new prompt', U2));
    expect(prompts()).toEqual(['old prompt', 'new prompt']);
  });

  it('fail-open: no id, or a frame not marked as a replay, is drawn every time (as before)', () => {
    feed.offer(SID, echo('a', undefined));
    feed.offer(SID, echo('a', undefined));
    feed.offer(SID, echo('b', U1, { isReplay: false }));
    feed.offer(SID, echo('b', U1, { isReplay: false }));
    expect(prompts()).toEqual(['a', 'a', 'b', 'b']);
  });

  it('a wipe forgets the ids with the blocks they spoke for', () => {
    feed.offer(SID, echo('before the clear', U1));
    feed.offer(SID, RESET('4d6adc68-394d-40ab-8250-ed44a4520a29'));
    expect(feed.blocks(SID)).toHaveLength(0);
    feed.offer(SID, echo('before the clear', U1));
    expect(prompts()).toEqual(['before the clear']);
  });

  it('a wipe forgets the ids a resumed history remembered, too', () => {
    feed.hydrateTranscript(SID, [{ type: 'user', uuid: U1, message: { role: 'user', content: 'old prompt' } }]);
    feed.offer(SID, RESET('some-resumed-conversation'));
    feed.offer(SID, echo('old prompt', U1));
    expect(prompts()).toEqual(['old prompt']);
  });

  it('a REFUSED replay remembers nothing — it drew nothing', () => {
    feed.offer(SID, echo('live first', U2));
    expect(feed.hydrateTranscript(SID, [{ type: 'user', uuid: U1, message: { role: 'user', content: 'old' } }])).toBe(0);
    feed.offer(SID, echo('old', U1));
    expect(prompts()).toEqual(['live first', 'old']);
  });

  it('ids are per session', () => {
    feed.offer(SID, echo('hi', U1));
    feed.offer('other', echo('hi', U1));
    expect(prompts()).toEqual(['hi']);
    expect(feed.blocks('other').map((b) => b.text)).toEqual(['hi']);
  });

  it('a repeat is logged once per session, never per frame', () => {
    const lines: string[] = [];
    const logged = new ClaudeFedFeed({
      debug: () => {},
      info: (msg: string) => void lines.push(msg),
      warn: () => {},
      error: () => {},
      child: () => {
        throw new Error('unused');
      },
    });
    for (let i = 0; i < 4; i++) logged.offer(SID, echo('again', U1));
    expect(logged.blocks(SID)).toHaveLength(1);
    expect(lines.filter((l) => l.includes('echoed again'))).toHaveLength(1);
  });
});

// Issue 1609: a folded reply is remembered by its prompt's message id across a
// relaunch, so the id has to be the SAME on the live echo and on the replayed
// transcript line. It is: the CLI stores a message under the uuid it was sent
// with, and echoes it with that uuid (see #680 above).
describe('a prompt carries its message id (issue 1609)', () => {
  const U1 = '3f2b8c1e-0000-4000-8000-000000001609';
  const echo = (text: string, uuid: unknown): Record<string, unknown> => ({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    session_id: CONV,
    parent_tool_use_id: null,
    uuid,
    isReplay: true,
  });

  it('the live echo and the replayed line give the prompt the same turnId', () => {
    feed.offer(SID, echo('fold me later', U1));
    const live = feed.blocks(SID).find((b) => b.kind === 'user');
    expect(live?.turnId).toBe(U1);
    // …and what the renderer was sent carries it too
    expect(emitted(live!.seq)?.turnId).toBe(U1);

    const replayed = new ClaudeFedFeed();
    replayed.hydrateTranscript(SID, [
      { type: 'user', uuid: U1, timestamp: '2026-12-15T10:00:00.000Z', message: { role: 'user', content: 'fold me later' } },
      { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }] } },
    ]);
    const blocks = replayed.blocks(SID);
    expect(blocks.find((b) => b.kind === 'user')?.turnId).toBe(U1);
    // only a prompt takes one
    expect(blocks.find((b) => b.kind === 'assistant')?.turnId).toBeUndefined();
  });

  it('a message with no id gives none (fail-open: the fold falls back)', () => {
    feed.offer(SID, echo('no id', undefined));
    expect(feed.blocks(SID)[0].turnId).toBeUndefined();
  });
});
