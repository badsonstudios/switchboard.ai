// Claude's block derivation (P2-E18-10; the Claude provider's since #1303,
// when it moved here from `feed/blocks.test.ts` with every assertion intact).
//
// These cases used to be reachable only by writing a JSONL file and waiting out
// a poll (watcher.test.ts still does that end to end, and should). Here they are
// synchronous, because the derivation is now pure — and because the SECOND
// consumer, `StreamFeed`, has to be able to rely on exactly the same answers.
import { describe, it, expect } from 'vitest';
import {
  DISPLAY_CAPS,
  FULL_CAPS,
  DerivedBlock,
  IDENTITY_ONLY_CAPS,
  touchedPath,
  EmitIntent,
  ToolResultIntent,
} from '../feed/blocks';
import { deriveIntents, readClaudeTranscriptEntry } from './claude-transcript';
import { wrapInjectedContext } from '../../shared/injected-context';

const blocks = (intents: ReturnType<typeof deriveIntents>): EmitIntent[] =>
  intents.filter((i): i is EmitIntent => i.t === 'block');
const results = (intents: ReturnType<typeof deriveIntents>): ToolResultIntent[] =>
  intents.filter((i): i is ToolResultIntent => i.t === 'tool-result');

describe('deriveIntents — one message, one set of blocks', () => {
  it('a plain user prompt (string content)', () => {
    const b = blocks(deriveIntents({ type: 'user', message: { role: 'user', content: 'do it' } }));
    expect(b).toHaveLength(1);
    expect(b[0].block).toMatchObject({ kind: 'user', text: 'do it' });
  });

  it('assistant text, thinking and tool_use, each in message order', () => {
    const intents = blocks(
      deriveIntents({
        type: 'assistant',
        timestamp: '2026-08-02T10:00:00.000Z',
        message: {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'hmm' },
            { type: 'text', text: 'here you go' },
            {
              type: 'tool_use',
              id: 'toolu_1',
              name: 'Edit',
              input: { file_path: 'C:/x.ts', old_string: 'a', new_string: 'b' },
            },
          ],
        },
      })
    );
    expect(intents.map((i) => i.block.kind)).toEqual(['thinking', 'assistant', 'tool']);
    // the index is the CONTENT index, which is what a stream delta is addressed
    // by — off-by-one here and a streamed reply renders twice
    expect(intents.map((i) => i.index)).toEqual([0, 1, 2]);
    expect(intents[2].toolUseId).toBe('toolu_1');
    expect(intents[2].block.tool).toMatchObject({
      name: 'Edit',
      category: 'edit',
      summary: 'C:/x.ts',
      filePath: 'C:/x.ts',
      oldString: 'a',
      newString: 'b',
    });
  });

  it('TodoWrite becomes a checklist block, not a tool row', () => {
    const b = blocks(
      deriveIntents({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 't',
              name: 'TodoWrite',
              input: { todos: [{ content: 'one', status: 'completed' }] },
            },
          ],
        },
      })
    );
    expect(b[0].block.kind).toBe('todos');
    expect(b[0].block.todos).toEqual([{ content: 'one', status: 'completed' }]);
  });

  it('a question carries its questions STRUCTURED, so it can be read back (#1201)', () => {
    const questions = [
      {
        question: 'Which colour do you prefer?',
        header: 'Colour',
        options: [{ label: 'Red', description: 'Prefer red' }, { label: 'Green' }],
        multiSelect: false,
      },
    ];
    const [intent] = deriveIntents({
      type: 'assistant',
      message: {
        content: [{ type: 'tool_use', id: 'toolu_q', name: 'AskUserQuestion', input: { questions } }],
      },
    });
    expect(intent.t).toBe('block');
    if (intent.t !== 'block') return;
    expect(intent.block.tool?.questions).toEqual([
      {
        question: 'Which colour do you prefer?',
        header: 'Colour',
        options: [{ label: 'Red', description: 'Prefer red' }, { label: 'Green' }],
        multiSelect: false,
      },
    ]);
    // the raw call is still there, for the expander
    expect(intent.block.tool?.detail).toContain('"questions"');
  });

  it('...and only a question does, and only one in the documented shape', () => {
    const tool = (name: string, input: Record<string, unknown>) => {
      const [i] = deriveIntents({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 't', name, input }] },
      });
      return i.t === 'block' ? i.block.tool : undefined;
    };
    expect(tool('Read', { questions: [{ question: 'q', options: [{ label: 'a' }] }] })?.questions).toBeUndefined();
    expect(tool('AskUserQuestion', { questions: 'nope' })?.questions).toBeUndefined();
  });

  it('a report sent by the tool’s earlier name reads as the tool it is now (issue 2258)', () => {
    const named = (name: string) => {
      const [i] = deriveIntents({
        type: 'assistant',
        message: { content: [{ type: 'tool_use', id: 't', name, input: { outcome: 'done', summary: 'Merged.' } }] },
      });
      return i.t === 'block' ? i.block.tool : undefined;
    };
    const old = named('mcp__switchboard__report_to_orchestrator');
    expect(old).toBeDefined();
    expect(old).toEqual(named('mcp__switchboard__report_to_pm'));
    expect(JSON.stringify(old)).not.toMatch(/orchestrator/i);
  });

  it('a tool_result attaches to its tool block instead of becoming one', () => {
    const intents = deriveIntents({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
    });
    expect(blocks(intents)).toHaveLength(0);
    expect(results(intents)).toEqual([{ t: 'tool-result', toolUseId: 'toolu_1', out: 'ok' }]);
  });

  it('a result the CLI marked an ERROR says so, and one it did not says nothing (#1200)', () => {
    const result = (extra: Record<string, unknown>) =>
      deriveIntents({
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Exit code 1', ...extra }],
        },
      })[0];
    expect(result({ is_error: true })).toMatchObject({ t: 'tool-result', failed: true });
    // absent, never `false`: an ordinary result carries no such key
    expect('failed' in result({})).toBe(false);
    expect('failed' in result({ is_error: false })).toBe(false);
    // the FLAG decides, not the words: text that merely looks like a failure
    expect('failed' in result({ content: 'Exit code 1' })).toBe(false);
  });

  it('CLI-internal lines produce nothing: isMeta, and <local-command-*> user text', () => {
    expect(
      deriveIntents({ type: 'user', isMeta: true, message: { content: 'internal' } })
    ).toHaveLength(0);
    expect(
      deriveIntents({
        type: 'user',
        message: { content: '<local-command-caveat>ignore me</local-command-caveat>' },
      })
    ).toHaveLength(0);
  });

  it('an unknown shape produces nothing rather than throwing', () => {
    expect(deriveIntents({})).toEqual([]);
    expect(deriveIntents({ type: 'assistant' })).toEqual([]);
    expect(deriveIntents({ type: 'rate_limit_event', foo: 1 })).toEqual([]);
  });

  // #997. The test above pins the TRANSCRIPT spelling. The stream spells the
  // same flag `is_meta`, and until this landed nothing in `src/` matched that
  // string at all — so the guard had silently applied to one of the two
  // transports it is the single reader for.
  //
  // These cases are written from the CLI's own outbound wire schemas rather
  // than from anything observed on our wire: a run against 2.1.280 with
  // switchboard's exact flag list produced no `is_meta` frame
  // (`spike/findings/997-is-meta-on-the-stream.md`). They exist so that the
  // day one arrives the Feed is already right, and so that deleting the
  // clause is a red suite rather than a silent regression.
  describe('the stream spelling, is_meta (#997)', () => {
    it('drops a synthetic assistant frame that would otherwise derive a tool row', () => {
      // The exact frame the issue was filed about, from the binary's builder:
      // `model: "<synthetic>"`, a `PushNotification` tool_use, `is_meta: true`.
      // Without the clause this derives a tool block and the Feed renders a
      // `PushNotification` row the user was never meant to see.
      expect(
        deriveIntents({
          type: 'assistant',
          is_meta: true,
          message: {
            role: 'assistant',
            model: '<synthetic>',
            content: [
              {
                type: 'tool_use',
                id: 'toolu_997',
                name: 'PushNotification',
                input: { message: 'Your session is ready', status: 'proactive' },
              },
            ],
          },
        })
      ).toEqual([]);
    });

    it('drops a synthetic user frame too — the wire declares the flag on both shapes', () => {
      expect(
        deriveIntents({ type: 'user', is_meta: true, message: { content: 'loop-synthesized' } })
      ).toEqual([]);
    });

    it('needs the literal true, so a non-empty string does not silently drop a real line', () => {
      // Same reason the transcript side is `=== true`: these frames come from
      // another process, and a truthy test turns a junk value into a
      // disappeared message. `'false'` is truthy.
      const intents = deriveIntents({
        type: 'assistant',
        is_meta: 'false',
        message: { role: 'assistant', content: [{ type: 'text', text: 'a real reply' }] },
      });
      expect(blocks(intents).map((b) => b.block.text)).toEqual(['a real reply']);
    });
  });
});

// #458. Session find scans the FILE and then has to say which block on screen a
// hit belongs to. It used to make that join on the file's own timestamp, which a
// Direct session's Feed does not have — so the flagship gesture was dead on the
// default transport. `srcId` is the join that survives the transport: two ids
// the ANTHROPIC API put in the message, which both sources receive unchanged.
describe('srcId — the identity that crosses transports (#458)', () => {
  /** The same message a transcript wraps in file metadata and a stream does not. */
  const message = {
    role: 'assistant',
    id: 'msg_01abc',
    content: [
      { type: 'thinking', thinking: 'hmm' },
      { type: 'text', text: 'here you go' },
      { type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'ls' } },
      { type: 'tool_use', id: 'toolu_10', name: 'TodoWrite', input: { todos: [] } },
    ],
  };

  it('is the tool call’s id for a tool block, and the message’s for prose', () => {
    const b = blocks(deriveIntents({ type: 'assistant', timestamp: 't', message }));
    expect(b.map((i) => i.block.srcId)).toEqual([
      'msg:msg_01abc',
      'msg:msg_01abc',
      // A tool_use id is unique across the whole conversation, so it beats the
      // message's — it identifies THIS block even though the message made four.
      'tool:toolu_9',
      // ...including the checklist, which carries no `toolUseId` of its own
      // because it has no OUT section to wait for.
      'tool:toolu_10',
    ]);
  });

  // THE POINT: the file's copy and the stream's copy of one turn differ in the
  // wrapper and nowhere else, so they must derive the same identities. If this
  // ever stops being true, a Direct session's find goes quietly list-only.
  it('is identical for the file’s copy of a turn and the stream’s', () => {
    const fromFile = blocks(
      deriveIntents({ type: 'assistant', timestamp: '2026-08-13T00:00:00.000Z', message, uuid: 'u' })
    );
    const fromStream = blocks(
      deriveIntents({ type: 'assistant', timestamp: '2026-08-13T09:99:99.999Z', message })
    );
    expect(fromStream.map((i) => i.block.srcId)).toEqual(fromFile.map((i) => i.block.srcId));
    expect(fromFile.every((i) => i.block.srcId !== undefined)).toBe(true);
  });

  // Identity is not text, so the pass that builds no text still carries it —
  // the search engine derives EVERY line to keep its ordinals in step and only
  // builds text for lines that could match.
  it('survives an identity-only derivation, where every text cap is zero', () => {
    const b = blocks(deriveIntents({ type: 'assistant', message }, IDENTITY_ONLY_CAPS));
    expect(b.map((i) => i.block.srcId)).toEqual([
      'msg:msg_01abc',
      'msg:msg_01abc',
      'tool:toolu_9',
      'tool:toolu_10',
    ]);
  });

  it('is simply absent when the message gave nothing to hold on to', () => {
    // A user prompt has no id on either side, and a source that stopped sending
    // one must degrade to "cannot jump", never to a wrong jump.
    const prompt = blocks(deriveIntents({ type: 'user', message: { content: 'do it' } }));
    expect(prompt[0].block.srcId).toBeUndefined();
    const anon = blocks(
      deriveIntents({ type: 'assistant', message: { role: 'assistant', content: message.content } })
    );
    expect(anon.map((i) => i.block.srcId)).toEqual([
      undefined,
      undefined,
      'tool:toolu_9',
      'tool:toolu_10',
    ]);
  });
});

// #156 / S-11. The transcript records a local slash command as
// `system:local_command` and writes NO assistant entry, so the Feed dropped the
// output on the floor in BOTH transports — `/usage` displayed nothing at all.
describe('local slash-command output (#156)', () => {
  const line = {
    type: 'system',
    subtype: 'local_command',
    level: 'info',
    isMeta: false,
    timestamp: '2026-08-02T10:00:00.000Z',
    content: '<local-command-stdout>Current session: 2% used</local-command-stdout>',
  };

  it('renders, with the <local-command-stdout> wrapper stripped', () => {
    const b = blocks(deriveIntents(line));
    expect(b).toHaveLength(1);
    expect(b[0].block.text).toBe('Current session: 2% used');
  });

  it('is an ASSISTANT block — the same kind the stream delivers for the same turn', () => {
    // Not cosmetic. Over stream-json the identical `/usage` turn arrives as an
    // ordinary `assistant` message (measured, S-11), so a distinct kind here
    // would make one output render two ways depending on the transport.
    expect(blocks(deriveIntents(line))[0].block.kind).toBe('assistant');
  });

  it('empty output produces no block rather than an empty bubble', () => {
    expect(
      deriveIntents({ ...line, content: '<local-command-stdout></local-command-stdout>' })
    ).toEqual([]);
    expect(deriveIntents({ type: 'system', subtype: 'local_command' })).toEqual([]);
  });

  // #1440: `/compact`'s own "Compacted" line is NOT one of these. A real
  // transcript (CLI 2.1.288, read 2026-11-08) stores it as a `user` line whose
  // content is the wrapper, not as `system:local_command`, and a `user` line
  // that is `<local-command-…>` plumbing is no block at all. If a later CLI
  // moved it to `system:local_command`, it would become an assistant block
  // reading "Compacted", and a dispatched reviewer that ended on `/compact`
  // would send that word back as part of its report: this test fails first.
  it("/compact's Compacted line, as the transcript really stores it, is no block (#1440)", () => {
    const measured = {
      type: 'user',
      version: '2.1.288',
      timestamp: '2026-11-08T10:00:00.000Z',
      message: { role: 'user', content: '<local-command-stdout>Compacted </local-command-stdout>' },
    };
    expect(deriveIntents(measured)).toEqual([]);
  });

  it('other system subtypes are still ignored', () => {
    expect(deriveIntents({ type: 'system', subtype: 'init', content: 'x' })).toEqual([]);
  });
});

// #491 — the Feed used to render a prompt's WORDS and nothing else, so a turn
// that carried a screenshot looked exactly like one that did not, and an
// attachment-only turn ("look at this", nothing typed) produced no block at
// all: the reply arrived under no prompt. The composer's chip strip clears on
// send, so the message itself is the only surviving record of what went.
describe('attachments that rode with a prompt (#491)', () => {
  const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } };
  const doc = {
    type: 'document',
    source: { type: 'text', media_type: 'text/plain', data: '# hi' },
    title: 'notes.md',
  };
  const user = (content: unknown[]): ReturnType<typeof deriveIntents> =>
    deriveIntents({ type: 'user', message: { role: 'user', content } });

  it('counts the image blocks that travelled with the prompt', () => {
    const b = blocks(user([png, png, { type: 'text', text: 'what is this?' }]));
    expect(b).toHaveLength(1);
    expect(b[0].block).toMatchObject({
      kind: 'user',
      text: 'what is this?',
      attachments: { images: 2, documents: 0 },
    });
  });

  it('counts documents — a PDF or a text file — separately from pictures', () => {
    expect(blocks(user([doc, { type: 'text', text: 'read this' }]))[0].block.attachments).toEqual({
      images: 0,
      documents: 1,
    });
    expect(blocks(user([png, doc, doc, { type: 'text', text: 'x' }]))[0].block.attachments).toEqual({
      images: 1,
      documents: 2,
    });
  });

  // The case that produced NOTHING before: `userMessage` sends no text block at
  // all for a turn with an empty prompt, so the loop had nothing to emit.
  it('an attachment-only turn still gets a block, carrying no text', () => {
    const b = blocks(user([png]));
    expect(b).toHaveLength(1);
    expect(b[0].block.kind).toBe('user');
    expect(b[0].block.text).toBeUndefined();
    expect(b[0].block.attachments).toEqual({ images: 1, documents: 0 });
    // it stands for the attachments, not for one content item — see the
    // comment in `userIntents`; a stream delta must not be able to address it
    expect(b[0].index).toBeUndefined();
  });

  // "zero attachments renders exactly as today" is the done-when, and ABSENT
  // rather than zeroed is how that is enforced rather than hoped for.
  it('is absent — not zeroed — on an ordinary prompt', () => {
    expect(blocks(user([{ type: 'text', text: 'do it' }]))[0].block.attachments).toBeUndefined();
    const asString = blocks(
      deriveIntents({ type: 'user', message: { role: 'user', content: 'do it' } })
    );
    expect(asString[0].block.attachments).toBeUndefined();
  });

  // The count is only trustworthy if it cannot be fed by anything but the
  // composer. A Read of a `.png` comes back as an image NESTED in a
  // tool_result, and rendering that as "the user attached a picture" would be
  // the confident lie this marker exists to remove.
  it('does not count an image or a document a TOOL returned', () => {
    const intents = user([
      {
        type: 'tool_result',
        tool_use_id: 'toolu_1',
        content: [png, doc, { type: 'text', text: 'ok' }],
      },
    ]);
    expect(blocks(intents)).toEqual([]);
    expect(results(intents)).toHaveLength(1);
  });

  it('exactly one block wears the counts, however many prose blocks a message has', () => {
    const b = blocks(user([png, { type: 'text', text: 'first' }, { type: 'text', text: 'second' }]));
    expect(b.map((i) => i.block.attachments)).toEqual([{ images: 1, documents: 0 }, undefined]);
  });

  // The identity-only pass exists to keep the search engine's block ordinals in
  // step with the Feed's `seq`. An attachment-only turn is a block on one side,
  // so it has to be a block on the other — and the counts are not text, so no
  // cap may erase them.
  it('survives an identity-only derivation, counts intact', () => {
    const b = blocks(
      deriveIntents({ type: 'user', message: { role: 'user', content: [png, doc] } }, IDENTITY_ONLY_CAPS)
    );
    expect(b).toHaveLength(1);
    expect(b[0].block.attachments).toEqual({ images: 1, documents: 1 });
  });
});

// #704. A background task that emits an event or ends makes the CLI write a
// turn into the conversation to re-invoke the model. It has `role: user`, so
// the Feed gave it a NEW PROMPT divider over raw XML. The recognition rule and
// its measurements are `injected.ts`; this is what the derivation does with it.
describe('harness-injected turns are notices, not prompts (#704)', () => {
  const PAYLOAD = `<task-notification>
<task-id>bvhh1kfa7</task-id>
<summary>Monitor event: "CI matrix result for PR #36"</summary>
<event>ubuntu-latest: pass</event>
If this event is something the user would act on now, send a PushNotification.
</task-notification>`;
  const TN = { origin: { kind: 'task-notification' } };

  it('a string-content notification becomes one notice block', () => {
    const b = blocks(deriveIntents({ type: 'user', ...TN, message: { content: PAYLOAD } }));
    expect(b).toHaveLength(1);
    expect(b[0].block.kind).toBe('notice');
    expect(b[0].block.notice).toMatchObject({
      source: 'task-notification',
      summary: 'Monitor event: "CI matrix result for PR #36"',
      status: 'event',
      taskId: 'bvhh1kfa7',
    });
  });

  // NOT `text`, and this is the assertion that pins the fix rather than the
  // rendering of it. Every prose reader in the app keys off `text` —
  // `search.ts` collects it, `transcript-blocks.ts` labels it `User:`, the
  // fallback renderer sets it as markdown. Leaving the payload there would
  // leave it classified as a person's words everywhere except the one renderer
  // that was taught otherwise.
  it('carries the payload on `notice.raw` and NOT on `text`', () => {
    const b = blocks(deriveIntents({ type: 'user', ...TN, message: { content: PAYLOAD } }));
    expect(b[0].block.text).toBeUndefined();
    expect(b[0].block.notice?.raw).toBe(PAYLOAD);
    // the harness's instruction to the model is in the payload and nowhere else
    expect(b[0].block.notice?.raw).toContain('send a PushNotification');
    expect(b[0].block.notice?.summary).not.toContain('PushNotification');
  });

  // The transcript writes these as a plain string; the stream's user messages
  // carry text ITEMS. One rule, both shapes — or the same notification renders
  // correctly on one transport and as raw XML on the other.
  it('reads the same turn when it arrives as a text item', () => {
    const b = blocks(
      deriveIntents({ type: 'user', ...TN, message: { content: [{ type: 'text', text: PAYLOAD }] } })
    );
    expect(b).toHaveLength(1);
    expect(b[0].block.kind).toBe('notice');
    // the content index survives, because a stream delta is addressed by it
    expect(b[0].index).toBe(0);
  });

  it('a person quoting one still gets their prompt', () => {
    const quoted = `why does this render as a prompt?\n${PAYLOAD}`;
    const b = blocks(deriveIntents({ type: 'user', message: { content: quoted } }));
    expect(b[0].block.kind).toBe('user');
    expect(b[0].block.text).toBe(quoted);
    // ...and one who OPENS with it, when the CLI tagged the turn human
    const opened = blocks(
      deriveIntents({ type: 'user', origin: { kind: 'human' }, message: { content: PAYLOAD } })
    );
    expect(opened[0].block.kind).toBe('user');
  });

  // Fail-open. An unreadable body costs the summary, not the block — and NOT by
  // falling back to a user prompt, which is the defect.
  it('a body it cannot read is still a notice, holding everything', () => {
    const junk = '<task-notification>\n{"shape":"new"}\n</task-notification>';
    const b = blocks(deriveIntents({ type: 'user', message: { content: junk } }));
    expect(b[0].block.kind).toBe('notice');
    expect(b[0].block.notice?.summary).toBe('{"shape":"new"}');
    expect(b[0].block.notice?.raw).toBe(junk);
  });

  // One block in, one block out: the search engine derives every line to keep
  // its ordinals in step with the Feed's `seq`, so a kind change must not be a
  // COUNT change. `SESSION_TRANSCRIPT_FACTS.blocks` did not move for it (1579 then; 1578 since #1026; 1579 again since #1259).
  it('survives an identity-only derivation as one block', () => {
    const b = blocks(
      deriveIntents({ type: 'user', ...TN, message: { content: PAYLOAD } }, IDENTITY_ONLY_CAPS)
    );
    expect(b).toHaveLength(1);
    expect(b[0].block.kind).toBe('notice');
  });

  it('an isMeta notification is still nothing at all', () => {
    expect(
      deriveIntents({ type: 'user', ...TN, isMeta: true, message: { content: PAYLOAD } })
    ).toHaveLength(0);
  });
});

describe('touchedPath — which key names a file (#766)', () => {
  // Shared with `watcher.ts`'s `filesTouched` so the session card and #766's
  // handoff cannot describe the same session differently. Each case below is a
  // way the two could have drifted.
  it('reads the three keys a tool uses to name a file, in order', () => {
    expect(touchedPath({ file_path: 'a.ts' })).toBe('a.ts');
    expect(touchedPath({ path: 'src' })).toBe('src');
    expect(touchedPath({ notebook_path: 'n.ipynb' })).toBe('n.ipynb');
    // `file_path` wins when a tool somehow carries two.
    expect(touchedPath({ path: 'src', file_path: 'a.ts' })).toBe('a.ts');
  });

  it('is NOT `toolIntent`\'s label rule — a command is not a file', () => {
    // The label falls through to `command`/`description`/`pattern` because any
    // of them will do for one line of text. Folding the two would file
    // `npm test` as a file the session touched.
    expect(touchedPath({ command: 'npm test' })).toBeUndefined();
    expect(touchedPath({ description: 'run the suite' })).toBeUndefined();
    expect(touchedPath({ pattern: '**/*.ts' })).toBeUndefined();
  });

  it('answers undefined for anything that is not a non-empty string', () => {
    expect(touchedPath(undefined)).toBeUndefined();
    expect(touchedPath({})).toBeUndefined();
    expect(touchedPath({ file_path: '' })).toBeUndefined();
    expect(touchedPath({ file_path: 42 })).toBeUndefined();
    expect(touchedPath({ file_path: null })).toBeUndefined();
    expect(touchedPath({ file_path: { toString: () => 'a.ts' } })).toBeUndefined();
  });
});

describe('deriveIntents — injected context inside a user turn (#830)', () => {
  const REF = 'a1b2c3d4';
  const section = (ref: string, name = 'TradingApp'): string =>
    wrapInjectedContext({ body: 'their recent output', name, sessionId: 'sess-1', ref });
  const userLine = (text: string): Record<string, unknown> => ({
    type: 'user',
    message: { role: 'user', content: text },
  });
  const blockOf = (intents: ReturnType<typeof deriveIntents>): DerivedBlock =>
    (intents[0] as EmitIntent).block;

  it('marks the stretch this app injected, and leaves `text` exactly as sent', () => {
    const prompt = `${section(REF)}\n\nwhat do you make of it?`;
    const b = blockOf(
      deriveIntents(userLine(prompt), DISPLAY_CAPS, { isMintedRef: (r) => r === REF })
    );
    expect(b.kind).toBe('user');
    expect(b.text).toBe(prompt);
    expect(b.context).toHaveLength(1);
    const s = b.context?.[0];
    expect(s?.name).toBe('TradingApp');
    expect(prompt.slice(s?.start, s?.end)).toBe(section(REF));
  });

  it('does NOT mark a look-alike nobody minted — the forgery case', () => {
    const prompt = `${section('deadbeef')}\n\nwhat do you make of it?`;
    const b = blockOf(
      deriveIntents(userLine(prompt), DISPLAY_CAPS, { isMintedRef: (r) => r === REF })
    );
    expect(b.text).toBe(prompt);
    expect('context' in b).toBe(false);
  });

  it('builds no sections at all without a guard — the fail-closed default', () => {
    const prompt = `${section(REF)}\n\nand?`;
    expect('context' in blockOf(deriveIntents(userLine(prompt)))).toBe(false);
  });

  it('leaves an ordinary prompt byte-for-byte what it always was', () => {
    const plain = blockOf(
      deriveIntents(userLine('just a question'), DISPLAY_CAPS, { isMintedRef: () => true })
    );
    expect(plain).toEqual({ kind: 'user', text: 'just a question', ts: undefined });
  });

  it('⚠️ still folds when the cap bites — the budget is spent on the PROSE first', () => {
    // The case the feature exists for. `queries.ts` caps one session's output at
    // the same 20,000 characters this block is capped at, so a mention of a busy
    // session is over budget by construction. Slicing first found no closing
    // marker, folded nothing, and truncated the user's question off the end.
    const question = 'so what should I do?';
    const long = wrapInjectedContext({
      body: 'x'.repeat(2_000),
      name: 'TradingApp',
      sessionId: 'sess-1',
      ref: REF,
    });
    const prompt = `${long}\n\n${question}`;
    const caps = { ...DISPLAY_CAPS, text: 1_000 };
    const b = blockOf(deriveIntents(userLine(prompt), caps, { isMintedRef: () => true }));
    expect(b.text?.length).toBeLessThanOrEqual(1_000);
    expect(b.text).toContain(question);
    expect(b.context).toHaveLength(1);
    const s = b.context?.[0];
    expect(b.text?.slice(s?.start, s?.end).startsWith('[Context ')).toBe(true);
  });

  it('falls back to an honest slice, and no sections, when even the prose will not fit', () => {
    const prompt = `${section(REF)}\n\n${'q'.repeat(500)}`;
    const caps = { ...DISPLAY_CAPS, text: 200 };
    const b = blockOf(deriveIntents(userLine(prompt), caps, { isMintedRef: () => true }));
    expect('context' in b).toBe(false);
    expect(b.text?.length).toBe(200);
  });

  it('marks the same stretch when the turn arrives as text ITEMS (the stream shape)', () => {
    const prompt = `${section(REF)}\n\nwell?`;
    const entry = {
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: prompt }] },
    };
    const b = blockOf(deriveIntents(entry, DISPLAY_CAPS, { isMintedRef: () => true }));
    expect(b.context).toHaveLength(1);
    expect(b.text).toBe(prompt);
  });

  it('builds nothing on the identity-only pass, which promises no text at all', () => {
    const prompt = `${section(REF)}\n\nwell?`;
    const b = blockOf(
      deriveIntents(userLine(prompt), IDENTITY_ONLY_CAPS, { isMintedRef: () => true })
    );
    expect('context' in b).toBe(false);
  });
});

describe('pictures a message carried (#1240)', () => {
  const image = (data: string, media_type = 'image/png') => ({
    type: 'image',
    source: { type: 'base64', media_type, data },
  });
  const user = (content: unknown) => ({ type: 'user', message: { role: 'user', content } });

  it('hands on the pictures ATTACHED to a prompt, with the block that wears the count', () => {
    const out = deriveIntents(user([image('AAAA'), image('BBBB', 'image/jpeg'), { type: 'text', text: 'look' }]));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      t: 'block',
      block: { kind: 'user', text: 'look', attachments: { images: 2, documents: 0 } },
      pictures: [
        { type: 'image/png', data: 'AAAA' },
        { type: 'image/jpeg', data: 'BBBB' },
      ],
    });
    // the BLOCK carries no bytes: it is what crosses to the page
    expect(JSON.stringify((out[0] as { block: unknown }).block)).not.toContain('AAAA');
  });

  it('hands them on for a prompt that was ONLY pictures', () => {
    const out = deriveIntents(user([image('AAAA')]));
    expect(out).toEqual([
      {
        t: 'block',
        block: { kind: 'user', ts: undefined, attachments: { images: 1, documents: 0 } },
        pictures: [{ type: 'image/png', data: 'AAAA' }],
      },
    ]);
  });

  it('hands on the pictures a TOOL returned, with the result, and keeps its text', () => {
    const out = deriveIntents(
      user([
        {
          type: 'tool_result',
          tool_use_id: 'toolu_1',
          content: [{ type: 'text', text: 'Took a screenshot' }, image('SHOT')],
        },
      ])
    );
    expect(out).toEqual([
      {
        t: 'tool-result',
        toolUseId: 'toolu_1',
        out: 'Took a screenshot',
        pictures: [{ type: 'image/png', data: 'SHOT' }],
      },
    ]);
  });

  it('never reads a tool’s picture as one the user attached, nor the reverse', () => {
    const out = deriveIntents(
      user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: [image('SHOT')] }, { type: 'text', text: 'ok' }])
    );
    const prompt = out.find((i) => i.t === 'block')!;
    expect('pictures' in prompt).toBe(false);
    expect(out.find((i) => i.t === 'tool-result')).toMatchObject({ pictures: [{ data: 'SHOT' }] });
  });

  it('a plain result and a plain prompt are exactly what they were', () => {
    const out = deriveIntents(user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }]));
    expect(out).toEqual([{ t: 'tool-result', toolUseId: 'toolu_1', out: 'done' }]);
    expect('pictures' in deriveIntents(user('hello'))[0]).toBe(false);
  });

  it('only the Feed’s own pass takes them: a find and an identity pass hold no pictures', () => {
    const entry = user([
      image('AAAA'),
      { type: 'text', text: 'look' },
      { type: 'tool_result', tool_use_id: 'toolu_1', content: [image('SHOT')] },
    ]);
    for (const caps of [FULL_CAPS, IDENTITY_ONLY_CAPS]) {
      const out = deriveIntents(entry, caps);
      expect(out).toHaveLength(2);
      expect(out.some((i) => 'pictures' in i)).toBe(false);
      // ...and the count, which every pass must agree on, is still there
      expect(out[0]).toMatchObject({ block: { attachments: { images: 1, documents: 0 } } });
    }
  });
});

describe('what the CLI says is not for the live view (#1026)', () => {
  const SUMMARY = 'This session is being continued from a previous conversation that ran out of context.';
  const user = (flags: Record<string, unknown>, content: unknown = SUMMARY) => ({
    type: 'user',
    message: { role: 'user', content },
    ...flags,
  });

  it('drops a compaction summary as the TRANSCRIPT marks it (16 of 16 real lines carry both flags)', () => {
    expect(deriveIntents(user({ isCompactSummary: true, isVisibleInTranscriptOnly: true }))).toEqual([]);
  });

  it('drops it as the STREAM marks it: `isSynthetic`, the one field the wire converter writes', () => {
    // measured on CLI 2.1.288: the summary's frame, flags and all
    expect(deriveIntents(user({ isReplay: false, isSynthetic: true }))).toEqual([]);
    // ...and as text items, the shape a stream user message can also take
    expect(deriveIntents(user({ isSynthetic: true }, [{ type: 'text', text: SUMMARY }]))).toEqual([]);
  });

  it('drops each transcript flag ON ITS OWN, because the wire flag is the OR of them', () => {
    // "summarize up to here" writes `isCompactSummary` WITHOUT the other, and
    // it is still `isSynthetic` on the wire: one answer for both transports
    expect(deriveIntents(user({ isCompactSummary: true }))).toEqual([]);
    expect(deriveIntents(user({ isVisibleInTranscriptOnly: true }))).toEqual([]);
  });

  it('honours the snake_case twins the CLI declares on its wire schema', () => {
    expect(deriveIntents(user({ is_visible_in_transcript_only: true }))).toEqual([]);
    expect(deriveIntents(user({ is_compact_summary: true }))).toEqual([]);
  });

  it('`=== true` only: these arrive from another process, and a string is not a flag', () => {
    for (const flags of [
      { isVisibleInTranscriptOnly: 'true' },
      { isCompactSummary: 1 },
      { isSynthetic: 'yes' },
      { is_visible_in_transcript_only: {} },
      { isSynthetic: false, isReplay: true },
    ]) {
      expect(blocks(deriveIntents(user(flags))), JSON.stringify(flags)).toHaveLength(1);
    }
  });

  it('does NOT drop `is_virtual`: the CLI says that one IS rendered in the UI', () => {
    expect(blocks(deriveIntents(user({ is_virtual: true }, 'a note for the reader')))).toHaveLength(1);
    expect(blocks(deriveIntents(user({ isVirtual: true }, 'a note for the reader')))).toHaveLength(1);
  });

  it('reads `isSynthetic` on a `user` entry only, the only shape the converter writes it on', () => {
    const reply = {
      type: 'assistant',
      isSynthetic: true,
      message: { role: 'assistant', id: 'msg_1', content: [{ type: 'text', text: 'hello' }] },
    };
    expect(blocks(deriveIntents(reply))).toHaveLength(1);
  });

  it('gives every pass the same answer, so the ordinals a find counts stay in step with the Feed', () => {
    const entry = user({ isCompactSummary: true, isVisibleInTranscriptOnly: true });
    for (const caps of [DISPLAY_CAPS, FULL_CAPS, IDENTITY_ONLY_CAPS]) expect(deriveIntents(entry, caps)).toEqual([]);
  });

  it('an ordinary prompt and the echo of one are untouched', () => {
    expect(blocks(deriveIntents(user({}, 'do it')))).toHaveLength(1);
    expect(blocks(deriveIntents(user({ isReplay: true }, 'do it')))).toHaveLength(1);
  });
});
// #1259 — where a compaction happened, from the transcript's own line.
describe('a compaction boundary in the transcript (#1259)', () => {
  // measured on CLI 2.1.288: no `message`, camelCase metadata
  const boundary = (more: Record<string, unknown> = {}): Record<string, unknown> => ({
    type: 'system',
    subtype: 'compact_boundary',
    content: 'Conversation compacted',
    level: 'info',
    isSidechain: false,
    timestamp: '2026-10-18T10:00:00.000Z',
    ...more,
  });

  it('is a divider carrying who asked and the counts', () => {
    const got = deriveIntents(
      boundary({ compactMetadata: { trigger: 'auto', preTokens: 969261, postTokens: 21286, durationMs: 1 } })
    );
    expect(got).toEqual([
      {
        t: 'block',
        block: {
          kind: 'compaction',
          compaction: { trigger: 'auto', preTokens: 969261, postTokens: 21286 },
          ts: '2026-10-18T10:00:00.000Z',
        },
      },
    ]);
  });

  it('draws with nothing on it (fail-open), and never carries the summary', () => {
    const got = blocks(deriveIntents(boundary())).map((i) => i.block);
    expect(got).toEqual([{ kind: 'compaction', compaction: {}, ts: '2026-10-18T10:00:00.000Z' }]);
    expect(got[0].text).toBeUndefined();
  });

  it('gives every pass the same ONE block, so a find counts it as the Feed does', () => {
    for (const caps of [DISPLAY_CAPS, FULL_CAPS, IDENTITY_ONLY_CAPS]) {
      expect(blocks(deriveIntents(boundary(), caps)).map((i) => i.block.kind)).toEqual(['compaction']);
    }
  });

  it('other system lines still derive nothing', () => {
    expect(deriveIntents({ type: 'system', subtype: 'turn_duration', durationMs: 5 })).toEqual([]);
  });
});

// #1271 — what a run of calls folds BY is read once, in main.
describe('the fold facts stamped on a tool block (#1271)', () => {
  const toolBlock = (name: string, input: Record<string, unknown>, caps = DISPLAY_CAPS) =>
    blocks(
      deriveIntents(
        {
          type: 'assistant',
          timestamp: 't',
          message: { id: 'm', content: [{ type: 'tool_use', id: 'toolu_1', name, input }] },
        },
        caps
      )
    )[0].block.tool!;

  it('an MCP call says which server and which tool', () => {
    const tool = toolBlock('mcp__plugin_atlassian_atlassian__getJiraIssue', { issueIdOrKey: 'SB-1' });
    expect(tool.mcp).toEqual({ server: 'plugin_atlassian_atlassian', tool: 'getJiraIssue' });
    expect(tool.web).toBeUndefined();
    // and nothing else about the block moved: it is still drawn as it was
    expect(tool.category).toBe('other');
    expect(tool.name).toBe('mcp__plugin_atlassian_atlassian__getJiraIssue');
  });

  it('a resource tool is stamped with the server its input names', () => {
    expect(toolBlock('ReadMcpResourceTool', { server: 'notion', uri: 'n://x' }).mcp).toEqual({
      server: 'notion',
      tool: 'ReadMcpResourceTool',
    });
    expect(toolBlock('ListMcpResourcesTool', {}).mcp).toBeUndefined();
  });

  it('a search says its query, and a fetch its site and never its address', () => {
    expect(toolBlock('WebSearch', { query: 'dockview addGroup' }).web).toEqual({
      kind: 'search',
      query: 'dockview addGroup',
    });
    const fetched = toolBlock('WebFetch', { url: 'https://www.example.com/p?token=SECRET', prompt: 'x' });
    expect(fetched.web).toEqual({ kind: 'page', host: 'example.com' });
    expect(JSON.stringify(fetched.web)).not.toContain('SECRET');
  });

  it('every other tool carries neither, absent and not empty', () => {
    for (const [name, input] of [
      ['Read', { file_path: 'a.ts' }],
      ['Bash', { command: 'ls' }],
      ['Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }],
      ['Agent', { description: 'x' }],
    ] as const) {
      const tool = toolBlock(name, input);
      expect('mcp' in tool, name).toBe(false);
      expect('web' in tool, name).toBe(false);
    }
  });

  it('an edit carries the path it changes, WHOLE, whichever key named it', () => {
    const long = `${'d'.repeat(300)}/nb.ipynb`;
    const nb = toolBlock('NotebookEdit', { notebook_path: long, new_source: 'x' });
    expect(nb.editPath).toBe(long);
    expect(nb.summary.length).toBe(DISPLAY_CAPS.summary); // which is why it is not read off this
    expect(nb.filePath).toBeUndefined(); // and this still picks the box that draws it
    expect(toolBlock('Edit', { file_path: 'a.ts', old_string: 'a', new_string: 'b' }).editPath).toBe('a.ts');
    expect(toolBlock('Write', { file_path: 'b.ts', content: 'x' }).editPath).toBe('b.ts');
    // not for a tool that only reads one
    expect('editPath' in toolBlock('Read', { file_path: 'a.ts' })).toBe(false);
    expect('editPath' in toolBlock('Edit', { old_string: 'a' })).toBe(false);
  });

  it('a resource tool’s server is spelled the way that server’s tools spell it', () => {
    expect(toolBlock('ReadMcpResourceTool', { server: 'plugin:atlassian:atlassian', uri: 'x' }).mcp).toEqual({
      server: toolBlock('mcp__plugin_atlassian_atlassian__getJiraIssue', {}).mcp!.server,
      tool: 'ReadMcpResourceTool',
    });
  });

  it('is capped like every other string a block carries', () => {
    const long = 'q'.repeat(5000);
    const tool = toolBlock('WebSearch', { query: long });
    expect((tool.web as { query: string }).query.length).toBe(DISPLAY_CAPS.summary);
    const big = toolBlock(`mcp__${'s'.repeat(500)}__${'t'.repeat(500)}`, {});
    expect(big.mcp!.server.length).toBe(DISPLAY_CAPS.summary);
    expect(big.mcp!.tool.length).toBe(DISPLAY_CAPS.summary);
  });

  // the pass that reads nothing but identities holds none of this text either,
  // like every other string it is handed a cap of zero for
  it('the identity-only pass carries no text here, as for every other field', () => {
    expect(toolBlock('mcp__github__get_issue', {}, IDENTITY_ONLY_CAPS).mcp).toEqual({ server: '', tool: '' });
    expect(toolBlock('WebSearch', { query: 'x' }, IDENTITY_ONLY_CAPS).web).toEqual({ kind: 'search', query: '' });
  });
});

describe('readClaudeTranscriptEntry — one JSONL line as a neutral ReplayEntry (#1303)', () => {
  const said = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    type: 'assistant',
    timestamp: '2026-10-16T10:00:00.000Z',
    message: { role: 'assistant', id: 'm1', content: [{ type: 'text', text: 'hello' }] },
    ...over,
  });

  it('carries the time, the origin and EXACTLY the derivation the line always had', () => {
    const line = said();
    const e = readClaudeTranscriptEntry(line);
    expect(e.at).toBe(Date.parse('2026-10-16T10:00:00.000Z'));
    expect(e.origin).toEqual({ sidechain: false });
    expect(e.compactionSummary).toBeUndefined();
    expect(e.derive(DISPLAY_CAPS, {})).toEqual(deriveIntents(line, DISPLAY_CAPS, {}));
    expect(e.derive(FULL_CAPS, {})).toEqual(deriveIntents(line, FULL_CAPS, {}));
  });

  it('no readable time is NO `at` — absent, not NaN', () => {
    expect('at' in readClaudeTranscriptEntry(said({ timestamp: undefined }))).toBe(false);
    expect('at' in readClaudeTranscriptEntry(said({ timestamp: 'yesterday-ish' }))).toBe(false);
    expect('at' in readClaudeTranscriptEntry(said({ timestamp: 42 }))).toBe(false);
  });

  it("the line's own isSidechain, unless the caller knows the file it came out of", () => {
    expect(readClaudeTranscriptEntry(said({ isSidechain: true })).origin).toEqual({ sidechain: true });
    // `=== true`: a string from another process is not a flag
    expect(readClaudeTranscriptEntry(said({ isSidechain: 'yes' })).origin).toEqual({ sidechain: false });
    const fromFile = { sidechain: true, agentId: 'aaaaaa11', agentName: 'digger' };
    expect(readClaudeTranscriptEntry(said(), fromFile).origin).toBe(fromFile);
  });

  it("a compaction's summary is carried as text, and still derives no block", () => {
    const summary = {
      type: 'user',
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
      message: { role: 'user', content: 'This session is being continued…' },
    };
    const e = readClaudeTranscriptEntry(summary);
    expect(e.compactionSummary).toBe('This session is being continued…');
    expect(e.derive(DISPLAY_CAPS, {})).toEqual([]);
  });

  // #680: the key a live echo of the same message is matched on
  it("a user line's uuid is its delivery id; nothing else's is", () => {
    const U = '3f2b8c1e-0000-4000-8000-000000000001';
    const prompt = { type: 'user', uuid: U, message: { role: 'user', content: 'hi' } };
    expect(readClaudeTranscriptEntry(prompt).echoId).toBe(U);
    // only a user message is ever echoed
    expect('echoId' in readClaudeTranscriptEntry(said({ uuid: U }))).toBe(false);
    // another process's output: no string, or an empty one, is no id
    expect('echoId' in readClaudeTranscriptEntry({ ...prompt, uuid: undefined })).toBe(false);
    expect('echoId' in readClaudeTranscriptEntry({ ...prompt, uuid: '' })).toBe(false);
    expect('echoId' in readClaudeTranscriptEntry({ ...prompt, uuid: 7 })).toBe(false);
  });

  it('passes the session context through to the derivation (#830)', () => {
    const marker = wrapInjectedContext({ body: 'their recent output', name: 'other', sessionId: 'sess-1', ref: 'r-1' });
    const line = { type: 'user', message: { role: 'user', content: `hi ${marker}` } };
    const ctx = { isMintedRef: (r: string) => r === 'r-1' };
    expect(readClaudeTranscriptEntry(line).derive(DISPLAY_CAPS, ctx)).toEqual(deriveIntents(line, DISPLAY_CAPS, ctx));
  });
});
