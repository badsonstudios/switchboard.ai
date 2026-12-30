// P2-E18-04 — the stream-json fake's protocol.
//
// Synchronous, no spawn: the CI unit job does not run a build, so anything that
// needed the compiled CLI could only skip there. The compiled program is proven
// end-to-end over real pipes by `npm run check:fake-stream`.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  FAKE_COMPACT_SUMMARY,
  FakeStreamProtocol,
  FakeStreamHost,
  extractText,
  extractDocuments,
  extractImages,
} from './fake-stream-protocol';
import { FAKE_SESSION_ID, fakeSessionId } from './fake-stream-ids';
import { userMessage } from './claude-protocol';
import { translateClaudeFrame } from './claude-events';
import { schedules } from './claude-schedules';

let out: Record<string, unknown>[];
let writes: Array<{ path: string; content: string }>;
let stderrs: string[];
let exits: number[];
let hooks: Record<string, unknown>[];
let proto: FakeStreamProtocol;

const host: FakeStreamHost = {
  cwd: () => '/work',
  writeFile: (p, content) => writes.push({ path: p, content }),
  stderr: (l) => stderrs.push(l),
  exit: (c) => exits.push(c),
  resolve: (cwd, target) => (target.startsWith('/') ? target : `${cwd}/${target}`),
  fireHook: (payload) => hooks.push(payload),
};

beforeEach(() => {
  out = [];
  writes = [];
  stderrs = [];
  exits = [];
  hooks = [];
  proto = new FakeStreamProtocol(host, (m) => out.push(m));
});

function userMsg(text: string): Record<string, unknown> {
  // the SDK envelope S-10 wrote to the real CLI
  return {
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
    session_id: '',
  };
}

/**
 * `type` and `subtype` read off a `Record<string, unknown>` are `unknown`, and
 * the protocol says both are strings. Reading them through here means a message
 * that broke that contract shows up as an obviously-wrong tag in the assertion
 * diff — an object-valued subtype used to render as the indistinguishable
 * '[object Object]'.
 */
const tag = (v: unknown): string => (typeof v === 'string' ? v : `<not a string: ${typeof v}>`);

const types = (): string[] => out.map((m) => `${tag(m.type)}${m.subtype ? ':' + tag(m.subtype) : ''}`);

/**
 * The assistant message carrying TEXT.
 *
 * `out.find(m => m.type === 'assistant')` is no longer that message. The real
 * CLI sends ONE assistant message PER CONTENT BLOCK (measured 2026-08-02,
 * `spike/s11/probe-140-slash-flags.cjs`), and the first of them carries the
 * thinking block. Every test that reached for "the assistant message" was
 * quietly relying on there being only one.
 */
const assistantText = (): string => {
  for (const m of out) {
    if (m.type !== 'assistant') continue;
    const content = (m.message as { content?: Array<{ type?: string; text?: string }> })?.content;
    const text = content?.find((c) => c.type === 'text')?.text;
    if (typeof text === 'string') return text;
  }
  throw new Error('no assistant message carried text');
};

describe('a plain turn (P2-E18-04)', () => {
  // MEASURED, and deliberately NOT the tidy shape this test used to assert.
  // Against the PATH CLI with our exact argument list, three turns running
  // (`spike/s11/probe-140-slash-flags.cjs`, 2026-08-02):
  //
  //   message_start
  //   content_block_start(0, thinking) -> delta -> ASSISTANT -> content_block_stop(0)
  //   content_block_start(1, text)     -> delta -> ASSISTANT -> content_block_stop(1)
  //   message_delta -> message_stop -> result
  //
  // One assistant message PER BLOCK, each arriving BEFORE its own
  // content_block_stop. The old assertion — "every stream_event precedes the
  // assistant message" — was the fake's convenience, not the CLI's behaviour,
  // and a host built against it appends a duplicate of every block after the
  // first.
  it('interleaves one assistant message PER CONTENT BLOCK, mid-stream', () => {
    proto.handle(userMsg('hello'));

    const t = types();
    expect(t[0]).toBe('system:init');
    expect(t[t.length - 1]).toBe('result:success');
    // TWO assistant messages for one turn: the thinking block and the text
    expect(t.filter((x) => x === 'assistant')).toHaveLength(2);
    // and they are NOT all at the end — stream events follow the first one
    expect(t.lastIndexOf('stream_event')).toBeGreaterThan(t.indexOf('assistant'));
    // each carries exactly one content block, so every one of them reports
    // content index 0 while the deltas were addressed 0 and 1
    for (const m of out.filter((x) => x.type === 'assistant')) {
      expect((m.message as { content: unknown[] }).content).toHaveLength(1);
    }
  });

  it('addresses the two content blocks by DIFFERENT stream indices', () => {
    proto.handle(userMsg('hello'));

    const starts = out
      .filter((m) => m.type === 'stream_event' && (m.event as { type: string }).type === 'content_block_start')
      .map((m) => m.event as { index: number; content_block: { type: string } });

    expect(starts.map((e) => [e.index, e.content_block.type])).toEqual([
      [0, 'thinking'],
      [1, 'text'],
    ]);
  });

  it('the deltas concatenate to exactly the assistant text', () => {
    proto.handle(userMsg('hello'));

    // P2-E18-10 widened the fake's stream_event repertoire from deltas alone to
    // the full message envelope (message_start / content_block_start / delta /
    // content_block_stop), because a delta's `index` is how a host matches it
    // to the block it belongs to. Filter on the event type, not on being a
    // stream_event at all.
    const deltas = out
      .filter(
        (m) =>
          m.type === 'stream_event' &&
          (m.event as { type: string }).type === 'content_block_delta' &&
          (m.event as { delta: { type: string } }).delta.type === 'text_delta'
      )
      .map((m) => (m.event as { delta: { text: string } }).delta.text);

    expect(deltas.join('')).toBe(assistantText());
    expect(assistantText()).toBe('FAKE-REPLY: hello');
  });

  // S-11 measured the real CLI emitting init on EVERY turn (4 turns -> 4
  // inits). A fake that emitted it once would hide exactly the bug P2-E18-05
  // and P2-E18-09 exist to prevent.
  it('emits system:init ONCE PER TURN, not once per session', () => {
    proto.handle(userMsg('one'));
    proto.handle(userMsg('two'));
    proto.handle(userMsg('three'));

    expect(types().filter((t) => t === 'system:init')).toHaveLength(3);
  });

  it('init advertises slash_commands, which P2-E18-09 consumes', () => {
    proto.handle(userMsg('hi'));
    const init = out[0] as { slash_commands: string[]; session_id: string };
    expect(init.slash_commands).toContain('clear');
    expect(init.session_id).toBe(FAKE_SESSION_ID);
    // NOT everything the adapter's curated list holds — `curated-only` is
    // absent on purpose, so a test can tell "the CLI's list replaced ours" from
    // "the two were merged". Without it the curated list is a strict subset of
    // this one and both designs render the same popup.
    expect(init.slash_commands).not.toContain('curated-only');
  });
});

it('a result names the messages its turn took (issue 2145), as the real CLI does', () => {
  const uuids = (): unknown[] => out.filter((m) => m.type === 'result').map((m) => m.user_message_uuids);
  proto.handle({ ...userMsg('one'), uuid: 'u-1' });
  proto.handle({ ...userMsg('/two'), uuid: 'u-2' });
  proto.handle(userMsg('no id'));
  expect(uuids()).toEqual([['u-1'], ['u-2'], undefined]);
});

describe('commands_changed (P2-E18-09)', () => {
  // Object-shaped, unlike init's bare names. Read out of the shipped VS Code
  // extension — `latestCommands = e.commands`, then `.name` / `.description`
  // off each entry — rather than guessed.
  it('!commands emits an OBJECT-shaped list and finishes the turn', () => {
    proto.handle(userMsg('!commands'));

    const changed = out.find((m) => m.subtype === 'commands_changed') as {
      type: string;
      commands: Array<{ name: string; description?: string }>;
    };
    expect(changed.type).toBe('system');
    expect(changed.commands).toContainEqual({
      name: 'just-installed',
      description: 'Arrived mid-session',
    });
    expect(types()[types().length - 1]).toBe('result:success');
  });
});

// issue 1662: an MCP server's skill, as the PATH CLI 2.1.337 names one
describe('!mcp-skills (issue 1662)', () => {
  it("off by default; on, the NEXT turn's init names the server, its skill and a plugin", () => {
    proto.handle(userMsg('hello'));
    const first = out.find((m) => m.subtype === 'init') as Record<string, unknown>;
    expect(first.mcp_servers).toEqual([]);
    expect(first.slash_commands).not.toContain('fake_docs:lookup');

    proto.handle(userMsg('!mcp-skills'));
    out.length = 0;
    proto.handle(userMsg('hello again'));
    const init = out.find((m) => m.subtype === 'init') as Record<string, unknown>;
    expect(init.mcp_servers).toEqual([{ name: 'fake docs', status: 'connected' }]);
    expect(init.slash_commands).toEqual(expect.arrayContaining(['fake_docs:lookup', 'fake-plugin:tidy']));
    expect(init.plugins).toEqual([{ name: 'fake-plugin', path: '/fake/plugins/fake-plugin' }]);
  });
});

describe('the can_use_tool round trip (P2-E18-04)', () => {
  it('!perm raises a control_request and does NOT finish the turn', () => {
    proto.handle(userMsg('!perm .claude/scripts/coverage.sh'));

    const req = out.find((m) => m.type === 'control_request') as {
      request_id: string;
      request: Record<string, unknown>;
    };
    expect(req).toBeTruthy();
    expect(req.request.subtype).toBe('can_use_tool');
    // the turn is suspended: no result until the answer arrives
    expect(types()).not.toContain('result:success');
  });

  // These fields are exactly what P2-E18-07 renders, and they came off the real
  // CLI in S-10 probe B — the `.claude/` case that started the whole epic.
  it('the request carries the S-10 payload: reason, reason type, suggestions', () => {
    proto.handle(userMsg('!perm .claude/scripts/coverage.sh'));
    const r = (out.find((m) => m.type === 'control_request') as { request: Record<string, unknown> })
      .request;

    expect(r.tool_name).toBe('Write');
    expect(r.decision_reason_type).toBe('safetyCheck');
    expect(String(r.decision_reason)).toContain('sensitive file');
    expect(r.permission_suggestions).toEqual([
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
    ]);
    expect(String((r.input as { file_path: string }).file_path)).toBe(
      '/work/.claude/scripts/coverage.sh'
    );
  });

  it('allow writes the file and completes the turn', () => {
    proto.handle(userMsg('!perm .claude/x.sh'));
    const req = out.find((m) => m.type === 'control_request') as { request_id: string };
    out.length = 0;

    proto.handle({
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: req.request_id,
        response: { behavior: 'allow' },
      },
    });

    expect(writes).toEqual([{ path: '/work/.claude/x.sh', content: 'echo hi\n' }]);
    expect(types()).toContain('result:success');
  });

  it('deny writes NOTHING and still completes the turn', () => {
    proto.handle(userMsg('!perm .claude/x.sh'));
    const req = out.find((m) => m.type === 'control_request') as { request_id: string };
    out.length = 0;

    proto.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: req.request_id, response: { behavior: 'deny' } },
    });

    expect(writes).toEqual([]);
    expect(types()).toContain('result:success');

    expect(assistantText()).toContain('denied');
  });

  // #310 — the silence between an answer and the CLI speaking again.
  //
  // `!perm` replies in the same tick, which is the one way the fake is kinder
  // than the real CLI: a real tool takes seconds to run and the CLI says
  // nothing for all of them. `!permhang` reproduces that, so a host can be
  // asked what it claims about a session whose question has been ANSWERED and
  // whose tool has not finished.
  it('!permhang performs the write and then says nothing at all', () => {
    proto.handle(userMsg('!permhang .claude/slow.sh'));
    const req = out.find((m) => m.type === 'control_request') as { request_id: string };
    expect(req).toBeTruthy();
    out.length = 0;

    proto.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: req.request_id, response: { behavior: 'allow' } },
    });

    // the tool RAN — that is the observable a test waits on
    expect(writes).toEqual([{ path: '/work/.claude/slow.sh', content: 'echo hi\n' }]);
    // …and the CLI has gone quiet: no narration, no result, no turn end
    expect(out).toEqual([]);
  });

  it('!permhang denied is just as quiet, and writes nothing', () => {
    proto.handle(userMsg('!permhang .claude/slow.sh'));
    const req = out.find((m) => m.type === 'control_request') as { request_id: string };
    out.length = 0;

    proto.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: req.request_id, response: { behavior: 'deny' } },
    });

    expect(writes).toEqual([]);
    expect(out).toEqual([]);
  });

  it('an answer to a request we never asked is ignored, not a crash', () => {
    expect(() =>
      proto.handle({
        type: 'control_response',
        response: { subtype: 'success', request_id: 'never-asked', response: { behavior: 'allow' } },
      })
    ).not.toThrow();
    expect(writes).toEqual([]);
  });

  it('answering the same request twice performs the write once', () => {
    proto.handle(userMsg('!perm .claude/x.sh'));
    const req = out.find((m) => m.type === 'control_request') as { request_id: string };
    const answer = {
      type: 'control_response',
      response: { subtype: 'success', request_id: req.request_id, response: { behavior: 'allow' } },
    };

    proto.handle(answer);
    proto.handle(answer);

    expect(writes).toHaveLength(1);
  });

  it('a write that throws is reported, not crashed on', () => {
    const throwing = new FakeStreamProtocol(
      { ...host, writeFile: () => { throw new Error('EACCES'); } },
      (m) => out.push(m)
    );
    throwing.handle(userMsg('!perm /root/x.sh'));
    const req = out.find((m) => m.type === 'control_request') as { request_id: string };
    out.length = 0;

    throwing.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: req.request_id, response: { behavior: 'allow' } },
    });


    expect(assistantText()).toContain('EACCES');
    expect(types()).toContain('result:success');
  });

  it('concurrent requests are answered independently, by id', () => {
    proto.handle(userMsg('!perm a.sh'));
    proto.handle(userMsg('!perm b.sh'));
    const reqs = out.filter((m) => m.type === 'control_request') as Array<{ request_id: string }>;
    expect(reqs).toHaveLength(2);
    expect(reqs[0].request_id).not.toBe(reqs[1].request_id);

    proto.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: reqs[1].request_id, response: { behavior: 'allow' } },
    });

    expect(writes).toEqual([{ path: '/work/b.sh', content: 'echo hi\n' }]);
  });

  // P2-E18-14 — the route to the card's QUEUE on this transport.
  //
  // Two prompts also produce two pending requests (the test above), but that
  // route is not walkable from the UI: the composer's session sits in
  // `needs-permission` behind the first request's bar, so the second prompt
  // cannot be typed. One turn raising both is what a real assistant message
  // carrying two gated `tool_use` blocks does, and it is what an e2e can drive.
  it('!perm with several targets raises one request PER TARGET, in order', () => {
    proto.handle(userMsg('!perm one.sh two.sh'));

    const reqs = out.filter((m) => m.type === 'control_request') as Array<{
      request_id: string;
      request: { input: { file_path: string } };
    }>;
    expect(reqs).toHaveLength(2);
    expect(reqs.map((r) => r.request.input.file_path)).toEqual(['/work/one.sh', '/work/two.sh']);
    expect(reqs[0].request_id).not.toBe(reqs[1].request_id);
    // both are outstanding: the turn does not end until every one is answered
    expect(types()).not.toContain('result:success');
  });

  it('each of the several is answered independently, by its own id', () => {
    proto.handle(userMsg('!perm one.sh two.sh'));
    const reqs = out.filter((m) => m.type === 'control_request') as Array<{ request_id: string }>;

    proto.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: reqs[0].request_id, response: { behavior: 'allow' } },
    });
    proto.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: reqs[1].request_id, response: { behavior: 'deny' } },
    });

    // the allowed one ran, the denied one did not — which is the whole claim a
    // queue test reads off the disk
    expect(writes).toEqual([{ path: '/work/one.sh', content: 'echo hi\n' }]);
  });

  it('extra whitespace between targets is not a third, empty request', () => {
    proto.handle(userMsg('!perm  a.sh   b.sh '));
    expect(out.filter((m) => m.type === 'control_request')).toHaveLength(2);
  });

  it('one target is exactly what it always was', () => {
    proto.handle(userMsg('!perm .claude/scripts/coverage.sh'));
    const reqs = out.filter((m) => m.type === 'control_request') as Array<{
      request: { input: { file_path: string } };
    }>;
    expect(reqs).toHaveLength(1);
    expect(reqs[0].request.input.file_path).toBe('/work/.claude/scripts/coverage.sh');
  });
});

// P2-E18-14 — a turn made of TOOL CALLS.
//
// Nothing on this transport ever emitted a `tool_use`, so every rich Feed block
// was reachable from a JSONL transcript and from no stream anywhere. The shape
// asserted here is the same one `emitAssistantText` was corrected to in E18-10,
// because it is a property of the CLI and not of text: one `assistant` message
// per content block, single-element `content`, arriving mid-stream.
describe('!tools — a turn of tool calls (P2-E18-14)', () => {
  /** every `assistant` message's single content item, in order */
  const items = (): Array<{ type?: string; name?: string; text?: string }> =>
    out
      .filter((m) => m.type === 'assistant')
      .map(
        (m) =>
          (m.message as { content: Array<{ type?: string; name?: string; text?: string }> })
            .content[0]
      );

  it('emits one assistant message per tool call, then the prose', () => {
    proto.handle(userMsg('!tools'));
    expect(items().map((c) => c.name ?? c.type)).toEqual([
      'Bash',
      'Edit',
      'Read',
      'TodoWrite',
      'text',
    ]);
  });

  it('every assistant message carries a SINGLE content item, as the real CLI does', () => {
    proto.handle(userMsg('!tools'));
    for (const m of out.filter((x) => x.type === 'assistant')) {
      expect((m.message as { content: unknown[] }).content).toHaveLength(1);
    }
  });

  it('opens each block with the tool NAME and streams the input as JSON fragments', () => {
    proto.handle(userMsg('!tools'));
    const starts = out.filter(
      (m) => (m.event as { type?: string } | undefined)?.type === 'content_block_start'
    );
    // four tool blocks addressed 0..3, plus the text block at 4
    expect(
      starts.map((m) => {
        const ev = m.event as { index: number; content_block: { type: string; name?: string } };
        return [ev.index, ev.content_block.type, ev.content_block.name ?? null];
      })
    ).toEqual([
      [0, 'tool_use', 'Bash'],
      [1, 'tool_use', 'Edit'],
      [2, 'tool_use', 'Read'],
      [3, 'tool_use', 'TodoWrite'],
      [4, 'text', null],
    ]);
    // and the input arrives only as half-written JSON — nothing renderable
    const deltas = out
      .map((m) => m.event as { type?: string; delta?: { type?: string } } | undefined)
      .filter((ev) => ev?.type === 'content_block_delta');
    expect(deltas.filter((d) => d?.delta?.type === 'input_json_delta')).toHaveLength(4);
  });

  it('an assistant message arrives BEFORE its own content_block_stop', () => {
    proto.handle(userMsg('!tools'));
    const firstAssistant = out.findIndex((m) => m.type === 'assistant');
    const firstStop = out.findIndex(
      (m) => (m.event as { type?: string } | undefined)?.type === 'content_block_stop'
    );
    expect(firstAssistant).toBeGreaterThan(0);
    expect(firstAssistant).toBeLessThan(firstStop);
  });

  it('replays a tool_result for the Bash call and finishes the turn', () => {
    proto.handle(userMsg('!tools'));
    // the LAST user message is the replay; the first is our own prompt echo
    const results = out.filter((m) => {
      const content = (m.message as { content?: Array<{ type?: string }> } | undefined)?.content;
      return m.type === 'user' && content?.[0]?.type === 'tool_result';
    }) as Array<{ message: { content: Array<{ tool_use_id: string; content: string }> } }>;
    expect(results).toHaveLength(1);
    expect(results[0].message.content[0].tool_use_id).toBe('toolu_fake_bash');
    expect(results[0].message.content[0].content).toContain('STREAM_OUT_LINE2');
    expect(types()).toContain('result:success');
  });

  it('mirrors the whole turn into the transcript, as the real CLI does', () => {
    const lines: Record<string, unknown>[] = [];
    const p = new FakeStreamProtocol(
      { ...host, appendTranscript: (l) => lines.push(l) },
      (m) => out.push(m)
    );
    p.handle(userMsg('!tools'));
    // the prompt, four tool calls, the prose, the tool result
    expect(lines).toHaveLength(7);
  });

  // #458. Session find lines a Direct session's transcript up with its Feed on
  // the ids the API puts in the message, and a `message.id` is the one that
  // carries PROSE blocks. The real API sends one on every assistant message; a
  // fake that did not would leave that half of the join with no e2e proof at
  // all — the same argument this file already makes for `tool_use` ids.
  it('stamps every assistant message with an id, the same one on both sides', () => {
    const lines: Record<string, unknown>[] = [];
    const p = new FakeStreamProtocol(
      { ...host, appendTranscript: (l) => lines.push(l) },
      (m) => out.push(m)
    );
    p.handle(userMsg('!tools'));

    const idOf = (m: { message?: unknown }): unknown => (m.message as { id?: unknown } | undefined)?.id;
    const streamed = out.filter((m) => m.type === 'assistant');
    const written = lines.filter((l) => l.type === 'assistant');
    expect(streamed.length).toBeGreaterThan(0);
    expect(streamed.every((m) => typeof idOf(m) === 'string')).toBe(true);
    // The file's copy of the turn and the stream's carry the SAME ids, in the
    // same order. If these ever diverge, find goes quietly list-only on Direct.
    expect(written.map(idOf)).toEqual(streamed.map(idOf));
    // ...and it is ONE message split across several lines, not several
    // messages — which is the shape the real transcript has (measured: 583 of
    // 884 ids in the captured transcript span more than one line).
    expect(new Set(written.map(idOf)).size).toBe(1);
  });
});

// P2-E18-14 — enough conversation to scroll.
describe('!bulk — many blocks in one turn (P2-E18-14)', () => {
  const texts = (): string[] =>
    out
      .filter((m) => m.type === 'assistant')
      .map(
        (m) => (m.message as { content: Array<{ text?: string }> }).content[0]?.text ?? ''
      );

  it('emits the requested number of assistant blocks, numbered from 1', () => {
    proto.handle(userMsg('!bulk 5 SB_'));
    expect(texts()).toEqual(['SB_1', 'SB_2', 'SB_3', 'SB_4', 'SB_5']);
    expect(types()).toContain('result:success');
  });

  it('has a default prefix, and no thinking block to pad the count', () => {
    proto.handle(userMsg('!bulk 2'));
    expect(texts()).toEqual(['BULK_BLOCK_1', 'BULK_BLOCK_2']);
  });

  it('is bounded, so a typo cannot hang the harness', () => {
    proto.handle(userMsg('!bulk 99999 X'));
    expect(texts()).toHaveLength(200);
  });

  it('a non-numeric count is zero blocks and a finished turn, not a crash', () => {
    proto.handle(userMsg('!bulk lots'));
    expect(texts()).toEqual([]);
    expect(types()).toContain('result:success');
  });
});

describe('the other scripted behaviours (P2-E18-04)', () => {
  it('!cron sets a schedule and `!cron off` deletes it, as the translator reads them (issue 2377)', () => {
    proto.handle(userMsg('!cron'));
    proto.handle(userMsg('!cron off'));
    const read = out.flatMap((f) => schedules(f));
    expect(read).toMatchObject([{ op: 'set', id: 'fakecron' }, { op: 'gone', id: 'fakecron' }]);
  });

  it('!exit exits with the given code', () => {
    proto.handle(userMsg('!exit 3'));
    expect(exits).toEqual([3]);
  });

  it('!stderr writes to stderr and still completes the turn', () => {
    proto.handle(userMsg('!stderr a warning'));
    expect(stderrs).toEqual(['a warning']);
    expect(types()).toContain('result:success');
  });

  it('ignores message types it does not know, like the real CLI does', () => {
    expect(() => proto.handle({ type: 'something_new', payload: 1 })).not.toThrow();
    expect(out).toEqual([]);
  });
});

// #404 — `--resume` made observable. The real CLI silently continues the
// conversation; nothing on the wire says "resumed", so the fake says it
// out loud in its first reply — that marker is the only way an e2e can read
// "the relaunch really passed --resume" off the screen.
describe('a resumed session announces it, once (#404)', () => {
  const resumed = (): FakeStreamProtocol =>
    new FakeStreamProtocol(host, (m) => out.push(m), { resumedFrom: 'native-7' });

  it('the first reply leads with RESUMED-FROM:<id>', () => {
    const p = resumed();
    p.handle(userMsg('hello'));

    expect(assistantText()).toBe('RESUMED-FROM:native-7');
    // and the ordinary reply still follows in the same turn
    expect(types()).toContain('result:success');
  });

  // #603. The marker and the id have to agree: a session that ANNOUNCES it
  // continued `native-7` while stamping some other id on init, on every message
  // and on the name of the transcript it appends to would be a state the real
  // CLI cannot reach — and the app resumes by looking for `<id>.jsonl`, so it
  // is the file name that decides whether the next turn joins the conversation
  // or starts a parallel one.
  it('IS the conversation it says it resumed — on the wire and in the transcript', () => {
    const lines: Record<string, unknown>[] = [];
    const p = new FakeStreamProtocol(
      { ...host, appendTranscript: (l) => lines.push(l) },
      (m) => out.push(m),
      { resumedFrom: 'native-7' }
    );

    p.handle(userMsg('hello'));

    expect(assistantText()).toBe('RESUMED-FROM:native-7');
    expect(new Set(out.filter((m) => 'session_id' in m).map((m) => m.session_id))).toEqual(
      new Set(['native-7'])
    );
    expect((out[0] as { uuid: string }).uuid).toBe('native-7'); // system:init
    expect(lines.length).toBeGreaterThan(0);
    expect(new Set(lines.map((l) => l.sessionId))).toEqual(new Set(['native-7']));
  });

  // An explicit id WINS, because the plumbing is the one that knows: it is what
  // `fake-stream-cli.ts` names the transcript, and the two must not disagree.
  it('an explicit sessionId beats the resumed one', () => {
    const p = new FakeStreamProtocol(host, (m) => out.push(m), {
      resumedFrom: 'native-7',
      sessionId: fakeSessionId(3),
    });

    p.handle(userMsg('hello'));

    expect(assistantText()).toBe('RESUMED-FROM:native-7');
    expect(out[0].session_id).toBe(fakeSessionId(3));
  });

  it('the second turn is an ordinary turn — the marker is once per PROCESS', () => {
    const p = resumed();
    p.handle(userMsg('first'));
    out.length = 0;

    p.handle(userMsg('second'));

    expect(out.some((m) => JSON.stringify(m).includes('RESUMED-FROM'))).toBe(false);
  });

  it('a session spawned without --resume never says it', () => {
    proto.handle(userMsg('hello'));

    expect(out.some((m) => JSON.stringify(m).includes('RESUMED-FROM'))).toBe(false);
  });
});

// #313 — the hook channel a Direct session has and this fake did not.
//
// Hooks are independent of the transport: a stream session is spawned with our
// `--settings` file exactly like a PTY one, so the real CLI can POST a
// `Notification` while its permissions ride `can_use_tool`. That collision is
// the whole of #313, and until now the fake could not produce one — which is
// why #261 part B had to be settled by reading code and why its e2e POSTed the
// hook from the test process rather than from the session.
describe('!notify fires a hook Notification (#313)', () => {
  it('sends the payload the real CLI would, on the hook channel', () => {
    proto.handle(userMsg('!notify permission_prompt Claude needs your permission to use Write'));

    expect(hooks).toEqual([
      {
        hook_event_name: 'Notification',
        session_id: FAKE_SESSION_ID,
        cwd: '/work',
        notification_type: 'permission_prompt',
        message: 'Claude needs your permission to use Write',
      },
    ]);
  });

  it('the classification is the CALLER own — any type, any message', () => {
    proto.handle(userMsg('!notify idle Claude is waiting for your input'));

    expect(hooks[0]).toMatchObject({
      notification_type: 'idle',
      message: 'Claude is waiting for your input',
    });
  });

  it('a type with no message is a notification too', () => {
    proto.handle(userMsg('!notify permission_prompt'));

    expect(hooks[0]).toMatchObject({ notification_type: 'permission_prompt', message: '' });
  });

  // The turn is left OPEN on purpose, in the shape of `!hang`: whatever the
  // notification did to the status has to stay observable, and an `assistant`
  // message straight after would walk the card back to `working` and hide it.
  it('emits nothing on the stream and does not end the turn', () => {
    proto.handle(userMsg('!notify permission_prompt asking'));

    expect(types()).toEqual(['system:init', 'user']); // the per-turn preamble, and nothing else
  });

  // Every other host of this protocol — `fake-stream-check`, and every test in
  // this file written before #313 — has no hook channel at all.
  it('a host without fireHook is unharmed', () => {
    const bare = new FakeStreamProtocol({ ...host, fireHook: undefined }, (m) => out.push(m));

    expect(() => bare.handle(userMsg('!notify permission_prompt asking'))).not.toThrow();
    expect(hooks).toEqual([]);
  });

  it('!write writes the file, then fires the hook a tool call fires; !shellwrite names no file', () => {
    proto.handle(userMsg('!write a.txt two words'));
    expect(writes).toEqual([{ path: '/work/a.txt', content: 'two words' }]);
    expect(hooks[0]).toMatchObject({
      hook_event_name: 'PostToolUse',
      tool_name: 'Write',
      tool_input: { file_path: '/work/a.txt', content: 'two words' },
    });
    proto.handle(userMsg('!shellwrite a.txt three'));
    expect(writes).toHaveLength(2);
    expect(hooks[1]).toMatchObject({ tool_name: 'Bash', tool_input: { command: 'echo > a.txt' } });
  });

  it('!slowedit is one open call until <file>.go is there; !askedit asks about that same call first', () => {
    const waits: Array<() => void> = [];
    let there = false;
    const slow = new FakeStreamProtocol(
      { ...host, exists: () => there, later: (_ms, fn) => void waits.push(fn) },
      (m) => out.push(m)
    );
    const results = (): unknown[] =>
      out.filter((m) => m.type === 'user' && JSON.stringify(m).includes('tool_result'));
    slow.handle(userMsg('!slowedit a.txt new'));
    waits.pop()!();
    expect(writes).toEqual([]);
    expect(results()).toEqual([]);
    there = true;
    waits.pop()!();
    expect(writes).toEqual([{ path: '/work/a.txt', content: 'new' }]);
    expect(results()).toHaveLength(1);

    slow.handle(userMsg('!askedit a.txt newer'));
    expect(writes).toHaveLength(1);
    const asked = out.filter((m) => m.type === 'control_request').at(-1) as { request: { tool_use_id: string } };
    expect(JSON.stringify(out.filter((m) => m.type === 'assistant'))).toContain(`"id":"${asked.request.tool_use_id}"`);
    slow.handle({ type: 'control_request', request_id: 'stop', request: { subtype: 'interrupt' } });
    expect(results()).toHaveLength(2);
    expect(JSON.stringify(results()[1])).toContain('"is_error":true');
    expect(writes).toHaveLength(1);
  });

  it('a bare !notify with no type is an ordinary prompt', () => {
    proto.handle(userMsg('!notify'));

    expect(hooks).toEqual([]);
    expect(assistantText()).toBe('FAKE-REPLY: !notify');
  });
});

describe('extractText — the inbound envelope (P2-E18-04)', () => {
  it('reads the SDK content-block array S-10 wrote to the real CLI', () => {
    expect(extractText({ role: 'user', content: [{ type: 'text', text: 'hi' }] })).toBe('hi');
  });

  it('joins several text blocks', () => {
    expect(
      extractText({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] })
    ).toBe('ab');
  });

  it('skips non-text blocks rather than rendering [object Object]', () => {
    expect(
      extractText({ content: [{ type: 'image', source: {} }, { type: 'text', text: 'b' }] })
    ).toBe('b');
  });

  it('accepts a bare string, which the message format also permits', () => {
    expect(extractText({ content: 'plain' })).toBe('plain');
  });

  it('is empty rather than throwing on a malformed envelope', () => {
    expect(extractText(undefined)).toBe('');
    expect(extractText({})).toBe('');
    expect(extractText({ content: 42 })).toBe('');
  });
});

// P2-E10-09 — the fake has to be able to TELL that an image arrived, or every
// test of the image path can only prove the composer cleared itself.
describe('images on the inbound envelope (P2-E10-09)', () => {
  const png = {
    type: 'image',
    source: { type: 'base64', media_type: 'image/png', data: 'AQIDBA==' },
  };
  const withImage = (): Record<string, unknown> => ({
    type: 'user',
    message: { role: 'user', content: [png, { type: 'text', text: 'what is this?' }] },
    parent_tool_use_id: null,
    session_id: '',
  });

  it('reads exactly the block shape the extension writes', () => {
    expect(extractImages({ content: [png] })).toEqual([
      { mediaType: 'image/png', data: 'AQIDBA==' },
    ]);
  });

  // A strict reader, on purpose: a block WE got wrong should look like an image
  // that vanished, not like one the fake was kind enough to accept.
  it('ignores anything that is not that shape', () => {
    expect(extractImages({ content: [{ type: 'image' }] })).toEqual([]);
    expect(extractImages({ content: [{ type: 'image', source: { type: 'url', url: 'x' } }] })).toEqual([]);
    expect(extractImages({ content: [{ type: 'text', text: 'a' }] })).toEqual([]);
    expect(extractImages(undefined)).toEqual([]);
    expect(extractImages({ content: 'plain' })).toEqual([]);
  });

  it('answers an image turn with what it decoded off the wire', () => {
    proto.handle(withImage());
    const said = out
      .filter((m) => m.type === 'assistant')
      .flatMap((m) => ((m.message as { content?: Array<{ text?: string }> })?.content ?? []))
      .map((c) => c.text ?? '')
      .join(' ');
    expect(said).toContain('IMAGE-SEEN:image/png:8');
  });

  // `--replay-user-messages` echoes our own turn back. Dropping the image from
  // that echo would be a fake that cannot distinguish a working image path from
  // a broken one.
  it('echoes the image block back, unchanged', () => {
    proto.handle(withImage());
    const echo = out.find((m) => m.type === 'user') as
      | { message: { content: Array<Record<string, unknown>> } }
      | undefined;
    expect(echo?.message.content[0]).toEqual(png);
    expect(echo?.message.content[1]).toEqual({ type: 'text', text: 'what is this?' });
  });

  it('leaves a text-only turn exactly as it was', () => {
    proto.handle(userMsg('hello'));
    const echo = out.find((m) => m.type === 'user') as
      | { message: { content: Array<Record<string, unknown>> } }
      | undefined;
    expect(echo?.message.content).toEqual([{ type: 'text', text: 'hello' }]);
    expect(types().filter((t) => t === 'assistant').length).toBeGreaterThan(0);
    expect(JSON.stringify(out)).not.toContain('IMAGE-SEEN');
  });
});

// The real CLI's replay builder carries the sender's own id and origin back out
// (`RCg`: `…uuid:e.uuid,…isReplay:!0,…e.origin&&{origin:e.origin}`). The fake
// does the same, conditionally, so it stays a strict reader of #490's contract
// rather than a kind one.
describe('uuid and origin on the echo (#490)', () => {
  const userEcho = () => out.find((m) => m.type === 'user');

  it('echoes the uuid and origin the turn arrived with', () => {
    proto.handle({ ...userMsg('hello'), uuid: 'u-1', origin: { kind: 'human' } });
    const echo = userEcho();
    expect(echo?.uuid).toBe('u-1');
    expect(echo?.origin).toEqual({ kind: 'human' });
  });

  // A frame without them echoes without them — exactly what the real CLI's
  // conditional spread does. Inventing an id here would hide a builder that
  // stopped minting one.
  it('adds neither field when the turn carried neither', () => {
    proto.handle(userMsg('hello'));
    const echo = userEcho();
    expect(echo).toBeDefined();
    expect(Object.keys(echo ?? {})).not.toContain('uuid');
    expect(Object.keys(echo ?? {})).not.toContain('origin');
  });

  // The id identifies a delivery; a non-string is not one, and guessing at it
  // is how a fake starts disagreeing with the thing it stands in for.
  it('ignores a uuid that is not a string', () => {
    proto.handle({ ...userMsg('hello'), uuid: 42 });
    expect(Object.keys(userEcho() ?? {})).not.toContain('uuid');
  });

  // The whole envelope our own builder produces makes the round trip.
  it('round-trips what claude-protocol actually builds', () => {
    const sent = userMessage('hello');
    proto.handle(sent as unknown as Record<string, unknown>);
    const echo = userEcho();
    expect(echo?.uuid).toBe(sent.uuid);
    expect(echo?.origin).toEqual({ kind: 'human' });
  });
});

// #666. `isReplay:!0` is a LITERAL in the real replay builder, not one of its
// conditional spreads, and the CLI's own output schema requires it
// (`lu0=…extend({uuid:Bu(),session_id:F(),isReplay:kt(!0),…})`). It is what a
// host keys duplicate-suppression on — the reference webview enters its replay
// branch on `e.type==="user"&&"isReplay"in e&&e.isReplay` and only then
// compares uuids. Without the flag our echo is indistinguishable from a fresh
// user message, which is the gap this closes.
describe('isReplay on the echo (#666)', () => {
  const userEcho = () => out.find((m) => m.type === 'user');

  it('marks the echo as a replay', () => {
    proto.handle({ ...userMsg('hello'), uuid: 'u-1', origin: { kind: 'human' } });
    expect(userEcho()?.isReplay).toBe(true);
  });

  // UNCONDITIONAL, unlike uuid and origin above: the real builder spreads those
  // two and hard-codes this one. A fake that only marked the echoes that
  // arrived with a uuid would invent a rule the CLI does not have.
  it('marks it even when the turn carried no uuid and no origin', () => {
    proto.handle(userMsg('hello'));
    expect(userEcho()?.isReplay).toBe(true);
  });

  it('marks the echo of an attachment-only turn too', () => {
    proto.handle({
      type: 'user',
      message: {
        role: 'user',
        content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } }],
      },
      parent_tool_use_id: null,
      session_id: '',
    });
    // the attachment half asserted FIRST — without it, an `extractImages` that
    // returned nothing would leave an empty echo that still passes the flag
    // check, and the test would be pinning something other than its own name
    const echo = userEcho();
    expect((echo?.message as { content: unknown[] } | undefined)?.content).toHaveLength(1);
    expect(echo?.isReplay).toBe(true);
  });

  // The other `user` message a turn produces is the CLI's OWN output, not our
  // turn coming back. Marking it would tell a host to suppress its own tool
  // results.
  it('does NOT mark the tool_result user message', () => {
    proto.handle(userMsg('!tools'));
    const toolResults = out.filter((m) => {
      const content = (m.message as { content?: Array<{ type?: string }> } | undefined)?.content;
      return m.type === 'user' && content?.[0]?.type === 'tool_result';
    });
    expect(toolResults).toHaveLength(1);
    expect(Object.keys(toolResults[0])).not.toContain('isReplay');
  });

  // ⭐ A LOCAL SLASH COMMAND IS NOT ECHOED AT ALL (#978), and this is the
  // fourth measured difference on that turn shape — the last one this fake was
  // still smoothing over. Measured on CLI 2.1.280 WITH `--replay-user-messages`
  // on: `/usage` produces `system:init -> assistant -> result` and no `user`
  // frame anywhere, while an ordinary prompt in the same session gets one
  // (`spike/findings/978-local-slash-commands-on-stream.md`). The flag does not
  // cover a command the CLI answers itself.
  //
  // It is not a detail. While the fake echoed these, `docs/manual/` could say
  // the answer appears "under the collapsed line showing the command you ran" —
  // true against the fake, false in Direct mode, where the answer arrives with
  // nothing above it. The same shape `/clear` has been pinned for since #752.
  it('does NOT echo a local slash command', () => {
    proto.handle(userMsg('/usage'));
    expect(out.filter((m) => m.type === 'user')).toHaveLength(0);
    // …and it still ANSWERED, so this pins "no echo" rather than "nothing ran"
    expect(out.filter((m) => m.type === 'assistant')).toHaveLength(1);
    expect(out.filter((m) => m.type === 'result')).toHaveLength(1);
  });

  // The control for the test above, in the same session shape: an ordinary
  // prompt IS echoed. Without it, a `handle` that had quietly stopped emitting
  // user frames at all would pass the assertion above and mean nothing.
  it('…while an ordinary prompt in the same fake still is', () => {
    proto.handle(userMsg('an ordinary prompt'));
    expect(out.filter((m) => m.type === 'user' && m.isReplay === true)).toHaveLength(1);
  });

  // AN ECHO IS NOT AN ACK — pinned as documentation, because the flag makes it
  // tempting to read one as proof the turn ran. The real CLI emits this exact
  // shape for a message it DROPPED as a duplicate ("Sending acknowledgment for
  // duplicate user message") and then `continue`s past `new_user_message`. The
  // fake does not de-duplicate, so it cannot reproduce the drop; what it can
  // show is that the echo arrives BEFORE any `result`, i.e. it is never the
  // thing that says a turn completed.
  it('emits the echo before the result — the echo is not the completion signal', () => {
    proto.handle(userMsg('hello'));
    const echoAt = out.findIndex((m) => m.type === 'user');
    const resultAt = out.findIndex((m) => m.type === 'result');
    expect(echoAt).toBeGreaterThanOrEqual(0);
    expect(resultAt).toBeGreaterThan(echoAt);
  });
});

describe('documents on the inbound envelope (P2-E10-10)', () => {
  const doc = {
    type: 'document',
    source: { type: 'text', media_type: 'text/plain', data: '# hello\n' },
    title: 'notes.md',
  };
  const pdf = {
    type: 'document',
    source: { type: 'base64', media_type: 'application/pdf', data: 'AQIDBA==' },
    title: 'spec.pdf',
  };
  const withDoc = (block: Record<string, unknown> = doc): Record<string, unknown> => ({
    type: 'user',
    message: { role: 'user', content: [block, { type: 'text', text: 'read this' }] },
    parent_tool_use_id: null,
    session_id: '',
  });

  it('reads both document shapes the extension writes', () => {
    expect(extractDocuments({ content: [doc] })).toEqual([
      { kind: 'text', title: 'notes.md', data: '# hello\n' },
    ]);
    expect(extractDocuments({ content: [pdf] })).toEqual([
      { kind: 'pdf', title: 'spec.pdf', data: 'AQIDBA==' },
    ]);
  });

  // THE REGRESSION THIS EXISTS FOR: a text document whose source says `base64`
  // is still valid JSON and still round-trips — it just reaches the model as
  // gibberish. A strict reader turns that into a document that vanished.
  it('refuses a text document that claims the wrong source type', () => {
    expect(
      extractDocuments({
        content: [{ type: 'document', source: { type: 'base64', media_type: 'text/plain', data: 'eA==' }, title: 'a.md' }],
      })
    ).toEqual([]);
    expect(extractDocuments({ content: [{ type: 'document', title: 'a.md' }] })).toEqual([]);
    expect(extractDocuments({ content: [{ ...doc, title: 7 }] })).toEqual([]);
    expect(extractDocuments(undefined)).toEqual([]);
  });

  // The CONTENTS are echoed for text, not a length: a base64'd text file has a
  // perfectly plausible length and completely wrong bytes.
  it('answers a document turn with what it decoded off the wire', () => {
    proto.handle(withDoc());
    const said = out
      .filter((m) => m.type === 'assistant')
      .flatMap((m) => ((m.message as { content?: Array<{ text?: string }> })?.content ?? []))
      .map((c) => c.text ?? '')
      .join(' ');
    expect(said).toContain('DOC-SEEN:text:notes.md:# hello');
  });

  it('echoes the document block back, unchanged', () => {
    proto.handle(withDoc());
    const echo = out.find((m) => m.type === 'user') as
      | { message: { content: Array<Record<string, unknown>> } }
      | undefined;
    expect(echo?.message.content[0]).toEqual(doc);
    expect(echo?.message.content[1]).toEqual({ type: 'text', text: 'read this' });
  });

  it('leaves a text-only turn exactly as it was', () => {
    proto.handle(userMsg('hello'));
    expect(JSON.stringify(out)).not.toContain('DOC-SEEN');
  });
});

// ── #563 — the CLI's own chooser, in the shape the real one sends it ─────────
describe("the AskUserQuestion round trip (#563)", () => {
  /**
   * Every assistant TEXT this turn produced.
   *
   * The empty ones are the thinking block's own assistant message, which every
   * ordinary reply carries (see `emitAssistantText`) and which is not prose.
   */
  const said = (): string[] =>
    out
      .filter((m) => m.type === 'assistant')
      .map((m) => (m.message as { content: Array<{ text?: string }> }).content[0]?.text ?? '')
      .filter(Boolean);

  const request = () =>
    out.find((m) => m.type === 'control_request') as {
      request_id: string;
      request: Record<string, unknown>;
    };

  const answer = (response: Record<string, unknown>): void => {
    const req = request();
    out.length = 0;
    proto.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: req.request_id, response },
    });
  };

  it('!ask raises a can_use_tool for AskUserQuestion and suspends the turn', () => {
    proto.handle(userMsg('!ask'));

    const r = request();
    expect(r.request.subtype).toBe('can_use_tool');
    expect(r.request.tool_name).toBe('AskUserQuestion');
    expect(types()).not.toContain('result:success');
  });

  // The real capture carries NONE of the permission furniture, because it is
  // not asking for permission — there is nothing to justify and nothing to
  // suggest. A fake that attached "which is a sensitive file" to a question
  // would have the panel rendering a safety warning nobody sent.
  it('the request carries no reason, reason type or suggestions', () => {
    proto.handle(userMsg('!ask'));
    const r = request().request;

    expect(r.decision_reason).toBeUndefined();
    expect(r.decision_reason_type).toBeUndefined();
    expect(r.permission_suggestions).toBeUndefined();
    expect(r.tool_use_id).toBeTruthy(); // this one IS on the real payload
  });

  it('offers one of each arity, so both halves of the panel are reachable', () => {
    proto.handle(userMsg('!ask'));
    const questions = (request().request.input as { questions: Array<Record<string, unknown>> })
      .questions;

    expect(questions).toHaveLength(2);
    expect(questions[0].multiSelect).toBe(false);
    expect(questions[1].multiSelect).toBe(true);
    expect(questions[0].header).toBe('Colour');
  });

  it('!ask1 raises the pick-one alone', () => {
    proto.handle(userMsg('!ask1'));
    const questions = (request().request.input as { questions: unknown[] }).questions;
    expect(questions).toHaveLength(1);
  });

  // The point of the verb: what comes back is what the HOST actually put on the
  // wire, so an e2e can assert the answer rather than the panel's own belief
  // about it.
  it('echoes the answers it was given, verbatim', () => {
    proto.handle(userMsg('!ask'));
    answer({
      behavior: 'allow',
      updatedInput: {
        questions: [],
        answers: {
          'Which colour do you prefer?': 'Red',
          'Which of these languages do you use?': 'TypeScript, Rust',
        },
      },
    });

    expect(said()).toEqual([
      'ANSWERS: Which colour do you prefer?=Red | Which of these languages do you use?=TypeScript, Rust',
    ]);
    expect(types()).toContain('result:success');
  });

  it('an allow with no answers reports none — the CLI own "did not answer" case', () => {
    proto.handle(userMsg('!ask1'));
    answer({ behavior: 'allow', updatedInput: { questions: [] } });

    expect(said()).toEqual(['ANSWERS: none']);
  });

  it('a deny says so and still finishes the turn', () => {
    proto.handle(userMsg('!ask1'));
    answer({ behavior: 'deny', message: 'Not now' });

    expect(said()).toEqual(['QUESTION DENIED']);
    expect(types()).toContain('result:success');
  });

  it('writes no files — a question is not a tool that does anything', () => {
    proto.handle(userMsg('!ask1'));
    answer({ behavior: 'allow', updatedInput: { answers: { x: 'y' } } });

    expect(writes).toEqual([]);
  });
});

// #603 — the id used to be a module constant, so EVERY fake Direct session in
// an e2e run announced it and every one of them wrote the same `<id>.jsonl`.
// Nothing inside the fake noticed; everything in the main process keyed on the
// native id did (the #484 repair sweep, #539's duplicate untangle, adoption),
// because to all of them a run's cards were one conversation. It broke
// `feed-restore-position.spec.ts` twice during #539.
//
// The stamping is asserted on EVERY surface the id reaches rather than on
// `system:init` alone: a session whose init said one thing and whose transcript
// line said another would be a worse fake than the shared constant was.
describe('the conversation id is per-session (#603)', () => {
  const ID = fakeSessionId(7);
  const idsOn = (key: 'session_id' | 'uuid'): unknown[] =>
    out.filter((m) => key in m).map((m) => m[key]);

  it('defaults to the first id, which is what the constant always was', () => {
    proto.handle(userMsg('hello'));

    expect(FAKE_SESSION_ID).toBe('00000000-fake-4000-8000-000000000000');
    expect(new Set(idsOn('session_id'))).toEqual(new Set([FAKE_SESSION_ID]));
  });

  it('stamps the id it was given on every message of a turn', () => {
    const p = new FakeStreamProtocol(host, (m) => out.push(m), { sessionId: ID });
    p.handle(userMsg('hello'));

    expect(out.length).toBeGreaterThan(0);
    expect(new Set(idsOn('session_id'))).toEqual(new Set([ID]));
    expect(new Set(idsOn('uuid'))).toEqual(new Set([ID])); // system:init
    expect(idsOn('session_id')).not.toContain(FAKE_SESSION_ID);
  });

  it('stamps it on the transcript too — the file the app then looks for', () => {
    const lines: Record<string, unknown>[] = [];
    const p = new FakeStreamProtocol(
      { ...host, appendTranscript: (l) => lines.push(l) },
      (m) => out.push(m),
      { sessionId: ID }
    );
    p.handle(userMsg('hello'));

    expect(lines.length).toBeGreaterThan(0);
    expect(new Set(lines.map((l) => l.sessionId))).toEqual(new Set([ID]));
  });

  it('two instances are two conversations — the whole point', () => {
    const a: Record<string, unknown>[] = [];
    const b: Record<string, unknown>[] = [];
    new FakeStreamProtocol(host, (m) => a.push(m), { sessionId: fakeSessionId(1) }).handle(
      userMsg('hi')
    );
    new FakeStreamProtocol(host, (m) => b.push(m), { sessionId: fakeSessionId(2) }).handle(
      userMsg('hi')
    );

    expect(a[0].session_id).toBe(fakeSessionId(1));
    expect(b[0].session_id).toBe(fakeSessionId(2));
    expect(a[0].session_id).not.toBe(b[0].session_id);
  });
});

// ── `/clear` rotates the conversation, like the real thing (#752) ────────────
//
// The fake advertised `clear` in its `slash_commands` list and then did nothing
// with it: `system:init` carried a FIXED id every turn, so the conversation
// never rotated, so the Feed's wipe — which is keyed on exactly that rotation —
// could not be reached by any e2e on the Direct transport. #748 was a bug in
// that uncovered path and it reached the user.
//
// Every shape asserted here is MEASURED, from #748's probes against the real
// CLI 2.1.245 (timelines on that issue). Where a claim is a CHOICE rather than
// an observation, the test says so.
describe('`/clear` rotates the conversation (#752)', () => {
  const clear = (): void => proto.handle(userMsg('/clear'));
  const resets = (): Record<string, unknown>[] =>
    out.filter((m) => m.type === 'conversation_reset');
  const inits = (): Record<string, unknown>[] =>
    out.filter((m) => m.type === 'system' && m.subtype === 'init');

  it('emits reset, then init, then result — in the measured order', () => {
    clear();
    expect(types()).toEqual(['conversation_reset', 'system:init', 'result:success']);
  });

  it('the reset names the conversation being DISCARDED', () => {
    clear();
    expect(resets()[0].session_id).toBe(FAKE_SESSION_ID);
  });

  it('the init announces a DIFFERENT conversation — the rotation itself', () => {
    clear();
    expect(inits()[0].session_id).not.toBe(FAKE_SESSION_ID);
  });

  it('`new_conversation_id` matches NEITHER side, exactly as measured', () => {
    // Three distinct ids in one exchange. `stream-feed.ts` calls this field a
    // decoy and ignores it; a fake that made it agree with the init would let a
    // consumer adopt it, pass here, and double-wipe against the real CLI.
    clear();
    const nc = resets()[0].new_conversation_id;
    expect(typeof nc).toBe('string');
    expect(nc).not.toBe(FAKE_SESSION_ID);
    expect(nc).not.toBe(inits()[0].session_id);
  });

  it('sends NO user echo, though --replay-user-messages is on', () => {
    // Measured twice. An ordinary turn DOES echo — the contrast is the
    // assertion, because "no user message" would also pass if the fake had
    // simply stopped echoing everything.
    clear();
    expect(out.filter((m) => m.type === 'user')).toEqual([]);

    out.length = 0;
    proto.handle(userMsg('an ordinary prompt'));
    expect(out.filter((m) => m.type === 'user' && m.isReplay === true)).toHaveLength(1);
  });

  it('writes NO transcript line — a CHOICE, not a measurement', () => {
    // The real CLI's JSONL behaviour for `/clear` was never captured. Writing
    // into the OLD file would append to a conversation just discarded; into the
    // NEW one it would record a prompt the user never sent there. Neither is
    // obviously right, so the fake does the thing with no consequences.
    const lines: Record<string, unknown>[] = [];
    const p = new FakeStreamProtocol(
      { ...host, appendTranscript: (l) => lines.push(l) },
      (m) => out.push(m)
    );
    p.handle(userMsg('/clear'));
    expect(lines).toEqual([]);
  });

  it('the NEXT turn belongs to the new conversation, in a new transcript file', () => {
    // The consequence that matters to the app: it finds a conversation by
    // `<id>.jsonl`, so the turn after a clear must not land in the old file.
    const lines: Record<string, unknown>[] = [];
    const p = new FakeStreamProtocol(
      { ...host, appendTranscript: (l) => lines.push(l) },
      (m) => out.push(m)
    );
    p.handle(userMsg('before'));
    const first = out.find((m) => m.type === 'system')!.session_id;
    out.length = 0;
    p.handle(userMsg('/clear'));
    const after = inits()[0].session_id;
    lines.length = 0;
    p.handle(userMsg('after'));

    expect(after).not.toBe(first);
    expect(lines.length).toBeGreaterThan(0);
    expect(new Set(lines.map((l) => l.sessionId))).toEqual(new Set([after]));
  });

  it('takes its new id from the host, so two spawns cannot collide', () => {
    // The counter is the FILESYSTEM, shared across the child processes every
    // fake session is. An id invented inside the protocol is #603's bug at one
    // remove: two cards, one conversation, every native-id consumer confused.
    const p = new FakeStreamProtocol(
      { ...host, nextSessionId: () => fakeSessionId(42) },
      (m) => out.push(m)
    );
    p.handle(userMsg('/clear'));
    expect(inits()[0].session_id).toBe(fakeSessionId(42));
  });

  it('falls back to an id no counter can hand out, when the host has none', () => {
    // Unit hosts have no home directory to count in. The fallback must still be
    // unable to collide: `claimFakeSessionId` puts a zero-padded DECIMAL in the
    // last group, so a group opening with a hex letter is unreachable for it.
    clear();
    const id = String(inits()[0].session_id);
    expect(id).toMatch(/^[0-9a-f]{8}-fake-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(id.slice(24, 25)).toBe('c');
  });

  it('clears twice without minting the same id twice', () => {
    clear();
    const first = inits()[0].session_id;
    out.length = 0;
    clear();
    expect(inits()[0].session_id).not.toBe(first);
  });

  it('matches the way `slash-intercept.ts` does — case-insensitively', () => {
    // That file's own reason: "the CLI's own command matching is". A fake
    // stricter than the real thing hides the mirror image of the bug this
    // whole item is about.
    proto.handle(userMsg('/CLEAR'));
    expect(resets()).toHaveLength(1);
  });

  it('…and does NOT take a leading space, for the same reason', () => {
    // ` /clear` is not a command to the CLI, and `slash-intercept.ts` documents
    // deliberately not matching it either.
    proto.handle(userMsg('  /clear'));
    expect(resets()).toEqual([]);
    expect(out.filter((m) => m.type === 'user' && m.isReplay === true)).toHaveLength(1);
  });

  it('never "rotates" to the id it already had, if the host fails open', () => {
    // `claimFakeSessionId` FAILS OPEN to `fakeSessionId(0)` — which on the
    // common single-card path is this session's own id. Taking it would emit a
    // reset and an init naming ONE conversation, a state the real CLI cannot
    // produce and a fake must not teach a consumer to tolerate.
    const p = new FakeStreamProtocol(
      { ...host, nextSessionId: () => FAKE_SESSION_ID },
      (m) => out.push(m)
    );
    p.handle(userMsg('/clear'));
    expect(inits()[0].session_id).not.toBe(FAKE_SESSION_ID);
    expect(resets()[0].session_id).toBe(FAKE_SESSION_ID);
  });

  it('`/clear something` is NOT a clear', () => {
    // The real CLI treats it as a different command, and so does
    // `slash-intercept.ts` on the way out. A fake that swallowed it would hide
    // a prompt the user actually sent.
    proto.handle(userMsg('/clear the build cache'));
    expect(resets()).toEqual([]);
    // It still gets ANSWERED — the point is that the answer is not a reset.
    expect(out.filter((m) => m.type === 'result')).toHaveLength(1);
    // ⚠️ AND IT IS NOT ECHOED, which changed at #978 and is worth the note.
    // This used to assert one echo, back when the fake echoed every turn. It
    // does not any more: anything starting with `/` reaches the fake's
    // local-command branch and is answered there, and a locally-answered
    // command carries no `--replay-user-messages` echo (measured on 2.1.280 for
    // `/usage`, `/cost`, `/context`). Echoing it while answering it locally
    // would be a shape the real CLI does not produce either way.
    //
    // WHAT IS NOT CLAIMED: that the real CLI answers `/clear the build cache`
    // locally at all. Only the three above were measured. The fake has routed
    // every `/` prefix to that branch since #156 and this change does not widen
    // it — it just stops the echo disagreeing with the reply.
    expect(out.filter((m) => m.type === 'user')).toHaveLength(0);
  });
});

describe('a scripted turn (#1082) — what the pictures in the manual are taken of', () => {
  const scripted = (turns: Record<string, unknown>): FakeStreamProtocol =>
    new FakeStreamProtocol(
      { ...host, script: (prompt) => turns[prompt] as ReturnType<NonNullable<FakeStreamHost['script']>> },
      (m) => out.push(m)
    );
  const toolNames = (): string[] =>
    out
      .filter((m) => m.type === 'assistant')
      .flatMap((m) => (m.message as { content: Array<{ type: string; name?: string }> }).content)
      .filter((c) => c.type === 'tool_use')
      .map((c) => c.name ?? '');

  it('answers an ordinary sentence with the words, tools and results it was given', () => {
    const p = scripted({
      'Add a toggle': {
        say: 'On it.',
        tools: [
          { id: 't1', name: 'Read', input: { file_path: '/work/a.ts' } },
          { id: 't2', name: 'Bash', input: { command: 'npm test' }, result: '4 passed' },
        ],
        then: 'Done.',
      },
    });
    p.handle(userMsg('Add a toggle'));
    expect(assistantText()).toBe('On it.');
    expect(toolNames()).toEqual(['Read', 'Bash']);
    const results = out
      .filter((m) => m.type === 'user')
      .flatMap(
        (m) =>
          (m.message as { content: Array<{ type?: string; tool_use_id?: string; content?: string }> })
            .content
      )
      .filter((c) => c.type === 'tool_result');
    // one result, for the one call that had one — stitched by ITS id
    // (`is_error` on every result, true or false, as the real CLI writes it:
    // spike/findings/1200-is-error-on-a-tool-result.md)
    expect(results).toEqual([
      { type: 'tool_result', tool_use_id: 't2', content: '4 passed', is_error: false },
    ]);
    expect(JSON.stringify(out)).toContain('Done.');
    expect(JSON.stringify(out)).not.toContain('FAKE-REPLY');
    expect(types().at(-1)).toBe('result:success');
  });

  it('can end the turn HELD on a permission instead of finishing it', () => {
    const p = scripted({
      'Run the build': { say: 'Starting.', permission: { tool: 'Bash', input: { command: 'npm run build' } } },
    });
    p.handle(userMsg('Run the build'));
    const req = out.find((m) => m.type === 'control_request') as { request: { tool_name: string } };
    expect(req.request.tool_name).toBe('Bash');
    expect(types()).not.toContain('result:success');
  });

  it('a prompt the script does not name gets the ordinary fake, verbs included', () => {
    const p = scripted({ 'Add a toggle': { say: 'On it.' } });
    p.handle(userMsg('something else'));
    expect(assistantText()).toBe('FAKE-REPLY: something else');
    out.length = 0;
    p.handle(userMsg('!tools'));
    expect(toolNames()).toEqual(['Bash', 'Edit', 'Read', 'TodoWrite']);
  });
});

// #1026. Every shape asserted here is MEASURED against the real CLI 2.1.288
// (`spike/findings/1026-not-for-the-live-view.md`).
describe('`/compact` puts the summary on the wire as a synthetic user message (#1026)', () => {
  it('emits the measured frames in the measured order, with no echo and no reply', () => {
    proto.handle(userMsg('/compact'));
    expect(types()).toEqual([
      'system:status',
      'system:status',
      'system:init',
      'system:compact_boundary',
      'user',
      'user',
      'result:success',
    ]);
  });

  it('the summary is marked `isSynthetic` and is NOT a replay; the local-command line is a replay', () => {
    proto.handle(userMsg('/compact'));
    const [summary, done] = out.filter((m) => m.type === 'user');
    expect(summary).toMatchObject({ isSynthetic: true, isReplay: false });
    expect((summary.message as { content: string }).content).toBe(FAKE_COMPACT_SUMMARY);
    expect(FAKE_COMPACT_SUMMARY.startsWith('This session is being continued from a previous conversation')).toBe(true);
    expect(done).toMatchObject({ isReplay: true });
    expect('isSynthetic' in done).toBe(false);
  });

  it('keeps the same conversation: nothing rotates and nothing is reset', () => {
    proto.handle(userMsg('hello'));
    const before = out.find((m) => m.type === 'system' && m.subtype === 'init')!.session_id;
    out = [];
    proto.handle(userMsg('/compact'));
    expect(out.some((m) => m.type === 'conversation_reset')).toBe(false);
    expect(out.find((m) => m.subtype === 'init')!.session_id).toBe(before);
  });

  it('writes the summary to the transcript under the two flags the TRANSCRIPT uses, not the wire one', () => {
    const lines: Record<string, unknown>[] = [];
    const p = new FakeStreamProtocol({ ...host, appendTranscript: (l) => lines.push(l) }, () => {});
    p.handle(userMsg('/compact'));
    const summary = lines.find((l) => l.type === 'user')!;
    expect(summary).toMatchObject({ isCompactSummary: true, isVisibleInTranscriptOnly: true });
    expect('isSynthetic' in summary).toBe(false);
    expect(lines.some((l) => l.type === 'system' && l.subtype === 'compact_boundary')).toBe(true);
    // ...with the counts in the transcript's camelCase spelling (#1259), which
    // is what draws the divider after a restart
    const boundary = lines.find((l) => l.subtype === 'compact_boundary') as Record<string, unknown>;
    expect(boundary.compactMetadata).toMatchObject({ trigger: 'manual', preTokens: 32516, postTokens: 4760 });
  });
});
// #1258 — ask, and KEEP STREAMING. The real CLI does (a message can carry
// several tool calls; the request for the first arrives while the rest is
// still streaming), and `!perm` did not, which is why every count of "a held
// approval" was green against a build that showed nothing.
describe('!permstream and !askstream: a request, and output after it (#1258)', () => {
  /** a host with a clock the test turns by hand */
  function ticking(): { p: FakeStreamProtocol; tick: () => boolean } {
    const due: Array<() => void> = [];
    const p = new FakeStreamProtocol({ ...host, later: (_ms, fn) => due.push(fn) }, (m) => out.push(m));
    return {
      p,
      tick: () => {
        const fn = due.shift();
        fn?.();
        return !!fn;
      },
    };
  }
  const types = (): string[] => out.map((m) => String(m.type));
  const answer = (p: FakeStreamProtocol, behavior: 'allow' | 'deny'): void => {
    const req = out.find((m) => m.type === 'control_request') as { request_id: string };
    p.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: req.request_id, response: { behavior } },
    });
  };

  it('the request comes FIRST, and both frame types a host reads as "working" follow it', () => {
    proto.handle(userMsg('!permstream .claude/x.sh'));
    const at = types().indexOf('control_request');
    expect(at).toBeGreaterThanOrEqual(0);
    const after = types().slice(at + 1);
    expect(after).toContain('stream_event');
    expect(after).toContain('assistant');
    // and the turn has NOT ended: the request is still waiting
    expect(types()).not.toContain('result');
  });

  it('it is the same Write request !perm raises', () => {
    proto.handle(userMsg('!permstream .claude/x.sh'));
    const req = out.find((m) => m.type === 'control_request') as {
      request: { subtype: string; tool_name: string; input: { file_path: string } };
    };
    expect(req.request.subtype).toBe('can_use_tool');
    expect(req.request.tool_name).toBe('Write');
    expect(req.request.input.file_path).toBe('/work/.claude/x.sh');
  });

  it('!askstream raises the question, with none of the permission furniture', () => {
    proto.handle(userMsg('!askstream'));
    const req = out.find((m) => m.type === 'control_request') as {
      request: Record<string, unknown> & { input: { questions: unknown[] } };
    };
    expect(req.request.tool_name).toBe('AskUserQuestion');
    expect(req.request.input.questions).toHaveLength(1);
    expect('decision_reason' in req.request).toBe(false);
    expect(types().slice(types().indexOf('control_request') + 1)).toContain('stream_event');
  });

  it('with a clock, it goes on streaming for as long as nobody answers', () => {
    const { p, tick } = ticking();
    p.handle(userMsg('!permstream .claude/x.sh'));
    for (let i = 1; i <= 3; i++) {
      out.length = 0;
      expect(tick()).toBe(true);
      expect(types()).toContain('stream_event');
      expect(types()).toContain('assistant');
      expect(types()).not.toContain('result');
    }
  });

  it('the answer stops it, and is handled exactly as for !perm', () => {
    const { p, tick } = ticking();
    p.handle(userMsg('!permstream .claude/x.sh'));
    tick();
    answer(p, 'allow');
    expect(writes).toEqual([{ path: '/work/.claude/x.sh', content: 'echo hi\n' }]);
    expect(types()).toContain('result');

    out.length = 0;
    tick(); // the tick that was already due finds nothing held, and says nothing
    expect(out).toEqual([]);
    expect(tick()).toBe(false); // and schedules no more
  });

  it('it stops by itself after ten seconds of ticks: a fixture, not a process that talks for ever', () => {
    const { p, tick } = ticking();
    p.handle(userMsg('!permstream .claude/x.sh'));
    let n = 0;
    while (tick()) n += 1;
    expect(n).toBe(40);
  });

  it('without a clock it is one message after the request, and nothing later', () => {
    proto.handle(userMsg('!askstream'));
    expect(out.filter((m) => m.type === 'assistant')).toHaveLength(1);
  });
});
// #1268 — an interrupt with a request still held. MEASURED on the PATH CLI
// (2.1.288, `spike/findings/1268-held-request-on-interrupt.md`): the CLI takes
// the held request back with a `control_cancel_request` 2 ms after the
// interrupt, BEFORE it acknowledges the interrupt and before the `result`, for
// an approval and a question alike, and it ignores a late answer to it. The fake
// used to clear the request silently, so nothing downstream ever saw the cancel.
describe('an interrupt takes back what is held, in the measured order (#1268)', () => {
  const interrupt = { type: 'control_request', request_id: 'int-1', request: { subtype: 'interrupt' } };
  const types = (): string[] => out.map((m) => String(m.type));

  for (const [verb, tool] of [
    ['!perm .claude/x.sh', 'Write'],
    ['!askstream', 'AskUserQuestion'],
  ] as const) {
    it(`${tool}: cancel, then the interrupt's ack, then the result`, () => {
      proto.handle(userMsg(verb));
      const req = out.find((m) => m.type === 'control_request') as {
        request_id: string;
        request: { tool_name: string };
      };
      expect(req.request.tool_name).toBe(tool);
      out.length = 0;

      proto.handle(interrupt);

      const cancel = types().indexOf('control_cancel_request');
      const ack = types().indexOf('control_response');
      const result = types().indexOf('result');
      expect(cancel).toBe(0);
      expect(out[cancel]).toEqual({ type: 'control_cancel_request', request_id: req.request_id });
      expect(ack).toBeGreaterThan(cancel);
      expect(result).toBeGreaterThan(ack);
      expect(out[result]).toMatchObject({ subtype: 'error_during_execution', is_error: true });
    });
  }

  it('two held: both are taken back, in the order they were asked', () => {
    proto.handle(userMsg('!perm a.sh b.sh'));
    const asked = out.filter((m) => m.type === 'control_request').map((m) => m.request_id);
    expect(asked).toHaveLength(2);
    out.length = 0;
    proto.handle(interrupt);
    expect(out.filter((m) => m.type === 'control_cancel_request').map((m) => m.request_id)).toEqual(asked);
  });

  it('nothing held: no cancel, just the ack and the result', () => {
    proto.handle(userMsg('!hang'));
    out.length = 0;
    proto.handle(interrupt);
    expect(types()).not.toContain('control_cancel_request');
    expect(types()).toContain('control_response');
    expect(types()).toContain('result');
  });

  it('a late answer to a request it took back is ignored, as the real CLI ignores it', () => {
    proto.handle(userMsg('!perm .claude/x.sh'));
    const req = out.find((m) => m.type === 'control_request') as { request_id: string };
    proto.handle(interrupt);
    out.length = 0;
    proto.handle({
      type: 'control_response',
      response: { subtype: 'success', request_id: req.request_id, response: { behavior: 'allow' } },
    });
    expect(out).toEqual([]);
  });
});

describe('scripted MCP answers (#1420)', () => {
  const ask = (p: FakeStreamProtocol, request: Record<string, unknown>): void =>
    p.handle({ type: 'control_request', request_id: 'r1', request });

  it('without a script, both verbs stay unsupported — no other spec sees a change', () => {
    ask(proto, { subtype: 'mcp_status' });
    ask(proto, { subtype: 'mcp_authenticate', serverName: 'x' });
    expect(out.map((m) => (m.response as { subtype?: unknown }).subtype)).toEqual(['error', 'error']);
  });

  it('with one, answers mcp_status and mcp_authenticate in the real shapes', () => {
    const authAnswer = { authUrl: 'https://auth.test/a', requiresUserAction: true, callbackExpected: true };
    const status = [{ name: 'remote', status: 'needs-auth', scope: 'local', config: { type: 'http', url: 'https://r.test/mcp' } }];
    const p = new FakeStreamProtocol({ ...host, mcp: () => ({ status, authenticate: { remote: authAnswer } }) }, (m) =>
      out.push(m)
    );
    ask(p, { subtype: 'mcp_status' });
    ask(p, { subtype: 'mcp_authenticate', serverName: 'remote' });
    ask(p, { subtype: 'mcp_authenticate', serverName: 'other' });
    expect(out.map((m) => m.response)).toEqual([
      { subtype: 'success', request_id: 'r1', response: { mcpServers: status } },
      { subtype: 'success', request_id: 'r1', response: authAnswer },
      { subtype: 'error', request_id: 'r1', error: 'Server not found: other' },
    ]);
  });

  it('answers mcp_authenticate LATE when the script says so (#1425)', () => {
    vi.useFakeTimers();
    try {
      const authAnswer = { authUrl: 'https://auth.test/a' };
      const p = new FakeStreamProtocol(
        { ...host, mcp: () => ({ status: [], authenticate: { remote: authAnswer }, authenticateDelayMs: 15_000 }) },
        (m) => out.push(m)
      );
      ask(p, { subtype: 'mcp_authenticate', serverName: 'remote' });
      expect(out).toEqual([]);
      vi.advanceTimersByTime(14_999);
      expect(out).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(out.map((m) => m.response)).toEqual([
        { subtype: 'success', request_id: 'r1', response: authAnswer },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

// A scripted turn that is still running — the README's working sessions.
describe('a scripted turn left open', () => {
  const turn = {
    say: 'Starting on it.',
    tools: [
      { id: 'toolu_open_read', name: 'Read', input: { file_path: '/work/a.ts' }, result: 'one' },
      { id: 'toolu_open_bash', name: 'Bash', input: { command: 'npm test' } },
    ],
  };
  const run = (open: boolean): string[] => {
    const p = new FakeStreamProtocol({ ...host, script: () => ({ ...turn, open }) }, (m) => out.push(m));
    p.handle(userMsg('anything'));
    return out.map((m) => `${tag(m.type)}${m.subtype ? ':' + tag(m.subtype) : ''}`);
  };

  it('emits the tool calls and no result, so the session stays working', () => {
    const t = run(true);
    expect(t.filter((x) => x === 'assistant').length).toBeGreaterThanOrEqual(3);
    expect(t.some((x) => x.startsWith('result'))).toBe(false);
  });

  it('finishes as before when not open', () => {
    const t = run(false);
    expect(t[t.length - 1]).toBe('result:success');
  });
});

// #1635: the suggested next prompt. As measured on CLI 2.1.337: only after
// `initialize` asked, AFTER the turn's `result`, and the pause is acknowledged
// and ignored.
describe('prompt suggestions (issue 1635)', () => {
  const control = (requestId: string, request: Record<string, unknown>) =>
    proto.handle({ type: 'control_request', request_id: requestId, request });
  const replyTo = (id: string) =>
    out.find((m) => m.type === 'control_response' && (m.response as { request_id?: string }).request_id === id)
      ?.response as Record<string, unknown> | undefined;

  it('!suggest sends nothing extra when initialize never asked', () => {
    proto.handle(userMsg('!suggest run the tests'));
    expect(out.some((m) => m.type === 'prompt_suggestion')).toBe(false);
    expect(out[out.length - 1].type).toBe('result');
  });

  it('after initialize asked, the suggestion follows the result', () => {
    control('i-1', { subtype: 'initialize', promptSuggestions: true });
    expect(replyTo('i-1')).toMatchObject({ subtype: 'success' });
    proto.handle(userMsg('!suggest run the tests'));
    const types = out.map((m) => tag(m.type));
    const result = types.lastIndexOf('result');
    expect(types.indexOf('prompt_suggestion')).toBe(result + 1);
    expect(out[result + 1]).toMatchObject({ type: 'prompt_suggestion', suggestion: 'run the tests' });
  });

  it('the pause takes a boolean only, and changes nothing (as 2.1.337 measured)', () => {
    control('i-1', { subtype: 'initialize', promptSuggestions: true });
    control('p-1', { subtype: 'set_prompt_suggestions_paused', paused: true });
    control('p-2', { subtype: 'set_prompt_suggestions_paused', paused: 'yes' });
    expect(replyTo('p-1')).toMatchObject({ subtype: 'success' });
    expect(replyTo('p-2')).toMatchObject({ subtype: 'error' });
    proto.handle(userMsg('!suggest yes'));
    expect(out.some((m) => m.type === 'prompt_suggestion')).toBe(true);
  });
});

describe('!effort reports the level the turn ran on (issue 1875)', () => {
  const setEffort = (level: string): void =>
    proto.handle({
      type: 'control_request',
      request_id: `r-${level}`,
      request: { subtype: 'apply_flag_settings', settings: { effortLevel: level } },
    });

  it('the usual level and no sets on a fresh process', () => {
    proto.handle(userMsg('!effort'));
    expect(assistantText()).toBe('EFFORT-IN-FORCE: medium (sets: 0)');
  });

  it('a set read ahead of the prompt is the level the turn runs on, and is counted', () => {
    setEffort('xhigh');
    proto.handle(userMsg('!effort'));
    expect(assistantText()).toBe('EFFORT-IN-FORCE: xhigh (sets: 1)');
  });
});

// Issue 1920: the fake reports `apiKeySource` the way the real CLI does
// (`none` on a subscription login), and `!api-key` lets a spec show a key.
describe('`apiKeySource` on init, and `!api-key` (issue 1920)', () => {
  const inits = (): Record<string, unknown>[] => out.filter((m) => m.type === 'system' && m.subtype === 'init');

  it('says `none` by default, the real CLI`s answer on a Claude login', () => {
    proto.handle(userMsg('hello'));
    expect(inits().at(-1)!.apiKeySource).toBe('none');
  });

  it('`!api-key <word>` changes what the NEXT turn`s init says', () => {
    proto.handle(userMsg('!api-key ANTHROPIC_API_KEY'));
    // this turn's init was already out, before the verb ran
    expect(inits().at(-1)!.apiKeySource).toBe('none');
    proto.handle(userMsg('hello'));
    expect(inits().at(-1)!.apiKeySource).toBe('ANTHROPIC_API_KEY');
    proto.handle(userMsg('!api-key none'));
    proto.handle(userMsg('hello'));
    expect(inits().at(-1)!.apiKeySource).toBe('none');
  });

  it('`!api-key absent` leaves the field out, as an older CLI would', () => {
    proto.handle(userMsg('!api-key absent'));
    proto.handle(userMsg('hello'));
    expect('apiKeySource' in inits().at(-1)!).toBe(false);
  });
});

// Issue 1793: the fake reports `fast_mode_state` on init and every result,
// the way the real CLI does, and `!fast-mode` lets a spec turn it on.
describe('`fast_mode_state` on init and result, and `!fast-mode` (issue 1793)', () => {
  const inits = (): Record<string, unknown>[] => out.filter((m) => m.type === 'system' && m.subtype === 'init');
  const results = (): Record<string, unknown>[] => out.filter((m) => m.type === 'result');

  it('says `off` by default on both frames', () => {
    proto.handle(userMsg('hello'));
    expect(inits().at(-1)!.fast_mode_state).toBe('off');
    expect(results().at(-1)!.fast_mode_state).toBe('off');
  });

  it('`!fast-mode <word>` shows on that turn`s result, and the next init', () => {
    proto.handle(userMsg('!fast-mode on'));
    // this turn's init was already out; its result is computed at the end
    expect(inits().at(-1)!.fast_mode_state).toBe('off');
    expect(results().at(-1)!.fast_mode_state).toBe('on');
    proto.handle(userMsg('hello'));
    expect(inits().at(-1)!.fast_mode_state).toBe('on');
    proto.handle(userMsg('!fast-mode cooldown'));
    expect(results().at(-1)!.fast_mode_state).toBe('cooldown');
  });

  it('`!fast-mode absent` leaves the field out, as an older CLI would', () => {
    proto.handle(userMsg('!fast-mode absent'));
    expect('fast_mode_state' in results().at(-1)!).toBe(false);
    proto.handle(userMsg('hello'));
    expect('fast_mode_state' in inits().at(-1)!).toBe(false);
  });
});

// Issue 2042: `!rate-limit` sends the CLI's `rate_limit_event`, in the shape
// read off 2.1.337 (spike/findings/1607-rate-limit-event.md), so the card's
// usage-limit line (issue 1607) can be driven end to end.
describe('`!rate-limit` sends a `rate_limit_event` (issue 2042)', () => {
  const frames = (): Record<string, unknown>[] => out.filter((m) => m.type === 'rate_limit_event');

  it('a rejected status with a reset in epoch SECONDS and the window, before the turn ends', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(1_765_900_000_000));
      proto.handle(userMsg('!rate-limit rejected 3600 five_hour'));
    } finally {
      vi.useRealTimers();
    }
    expect(frames()).toHaveLength(1);
    const f = frames()[0];
    expect(f.rate_limit_info).toEqual({ status: 'rejected', resetsAt: 1_765_903_600, rateLimitType: 'five_hour' });
    expect(f.session_id).toBe(FAKE_SESSION_ID);
    expect(typeof f.uuid).toBe('string');
    // sent during the turn, then the turn ends like any other
    const at = out.indexOf(f);
    const result = out.findIndex((m) => m.type === 'result');
    expect(at).toBeLessThan(result);
    expect(out[result].is_error).toBe(false);
  });

  it('leaves `resetsAt` and `rateLimitType` out when they are not given, as the schema allows', () => {
    proto.handle(userMsg('!rate-limit allowed'));
    expect(frames().at(-1)!.rate_limit_info).toEqual({ status: 'allowed' });
    proto.handle(userMsg('!rate-limit rejected soon'));
    expect(frames().at(-1)!.rate_limit_info).toEqual({ status: 'rejected' });
  });

  it('passes a status word through as written, so a spec can send one the host does not know', () => {
    proto.handle(userMsg('!rate-limit blocked_forever 60'));
    expect((frames().at(-1)!.rate_limit_info as Record<string, unknown>).status).toBe('blocked_forever');
  });

  it('the host reads it as the plan limit', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(1_765_900_000_000));
      proto.handle(userMsg('!rate-limit rejected 60 seven_day'));
    } finally {
      vi.useRealTimers();
    }
    expect(translateClaudeFrame(frames().at(-1)!)).toEqual([
      { type: 'plan-limit', state: 'reached', resetsAt: 1_765_900_060_000, window: 'seven_day' },
    ]);
  });
});
