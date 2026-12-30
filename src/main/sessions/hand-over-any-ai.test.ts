// A session on ANY AI, read by each way of handing it on (issue 2347).
//
// The other AI is the fake ACP agent behind the real engine: `SessionManager`,
// `createAcpProvider`, `StreamFeed`, `feedOf`. It writes no conversation file,
// so what is read here is what the app has of a Codex session. Claude's side is
// a conversation file, as its CLI writes it. Both hold the same talk, so a way
// that works for one AI only fails here by name.
//
// The rules of the package itself are in `context-package.test.ts` and
// `hand-over.test.ts`; the real app is in `e2e/hand-over-any-ai.spec.ts`.
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import type { AiSwitchMark } from '../../shared/ai-switch';
import { CONTEXT_FIDELITIES } from '../../shared/context-drop';
import type { SessionSummary } from '../../shared/sessions';
import { ASLEEP_UNREAD } from '../../shared/worker-sleep';
import { ContributionRegistry } from '../../shared/extensibility/registry';
import { makeCallTool, quoted, renderOutput } from '../bus/bus-tools';
import type { MainContributions } from '../extensibility/contributions';
import { BLOCK_CAP, DISPLAY_CAPS, TEXT_CAP, type FeedBlock, type FeedRead } from '../feed/blocks';
import { StreamFeed } from '../feed/stream-feed';
import { LogSink, createLogger } from '../log/logger';
import { HAND_OVER_MAX, handOver } from '../pm/hand-over';
import { createAcpProvider } from '../providers/acp/acp-provider';
import { FakeAcpAgent, FAKE_ACP_MODE_MAP, FAKE_LONG_COMMAND } from '../providers/acp/fake-acp-agent';
import type { SessionTransport } from '../transport/transport';
import { createBriefingHost } from './ai-briefing-host';
import { buildContextOffer } from './context-drop';
import { BRIEFING_HEADING, BRIEFING_IN_ACTIVITY, COVERAGE_LINE, FAILURE_MAX, materialFromBlocks, renderForReader } from './context-package';
import { buildDispatchContext } from './dispatch-context';
import { resolveMentions } from './mention-resolve';
import { resolveMentionsWithHandoffs } from './mention-handoff';
import { feedOf, OUTPUT_CHAR_CAP, SessionQueries } from './queries';
import { SessionManager } from './session-manager';
import { TASK_UNKNOWN } from './clean-room';
import { withSleeping } from './worker-sleep';

type Obj = Record<string, unknown>;

const FIRST = 'Build the garden lamp';
const LATER = 'Make the lamp blink at night';
const ANSWER = `ACP reply to: ${LATER}`;
const CLAUDE_ID = 'on-claude';

let dir: string;
beforeEach(() => {
  dir = tempDir('sb-any-ai-');
});
afterEach(() => cleanupTempDirs());

async function until(pred: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 3000;
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

/** The fake agent, one per session, with JSON and an async hop each way. */
class FakeAgents implements SessionTransport {
  prompts: string[] = [];
  /** hold back what the agent sends, as a slow one would */
  held: (() => void)[] | undefined;
  /** end the process of every session */
  exits: ((code: number) => void)[] = [];
  constructor(
    private readonly storeDir: string,
    private readonly cannotReopen: boolean,
    private readonly requireAuth: boolean
  ) {}
  spawn() {
    const listeners = new Set<(m: Obj) => void>();
    const agent = new FakeAcpAgent({
      storeDir: this.storeDir,
      cannotReopen: this.cannotReopen,
      requireAuth: this.requireAuth,
      write: (frame) => {
        if (typeof frame === 'string') return;
        const copy = JSON.parse(JSON.stringify(frame)) as Obj;
        const deliver = (): void => void setImmediate(() => [...listeners].forEach((l) => l(copy)));
        if (this.held) this.held.push(deliver);
        else deliver();
      },
    });
    return {
      pid: 1,
      onExit: (l: (code: number) => void) => {
        this.exits.push(l);
        return () => {};
      },
      onMessage: (l: (m: Obj) => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      send: (m: unknown) => {
        const copy = JSON.parse(JSON.stringify(m)) as Obj;
        if (copy.method === 'session/prompt') {
          const parts = (copy.params as { prompt: { text?: string }[] }).prompt;
          this.prompts.push(parts.map((p) => p.text ?? '').join('\n'));
        }
        setImmediate(() => agent.receive(copy));
      },
      kill: () => {},
    };
  }
  remove(): void {}
}

/** One run of the app with sessions on the other AI in it. */
function run(opts: { cannotReopen?: boolean; ask?: string; requireAuth?: boolean; notice?: string } = {}) {
  const provider = createAcpProvider({
    id: 'other-ai',
    displayName: 'Other AI',
    command: 'agent',
    modeMap: { ...FAKE_ACP_MODE_MAP, ask: opts.ask ?? FAKE_ACP_MODE_MAP.ask },
    ...(opts.notice ? { firstRun: { notice: opts.notice, noticeAfterMs: 1, waitMs: 60_000 } } : {}),
  });
  const registry = new ContributionRegistry<MainContributions>();
  registry.register('provider-adapter', provider);
  const agents = new FakeAgents(path.join(dir, 'store'), opts.cannotReopen === true, opts.requireAuth === true);
  const noPty = {
    spawn: () => {
      throw new Error('no pty');
    },
    remove: () => {},
  };
  const m = new SessionManager(registry, noPty, createLogger(new LogSink({ dir }), 'sessions'), dir, { stream: agents });
  const feed = new StreamFeed();
  let conversation: string | undefined;
  let ends = 0;
  m.onEngineEvent((id, ev) => {
    if (ev.type === 'conversation') conversation = ev.id;
    feed.ingest(id, ev);
    if (ev.type === 'turn-end') ends++;
  });
  // as `sessions/ipc.ts` does
  m.onSessionExit((e) => m.forgetControls(e.sessionId));
  const start = (o: { resume?: string; autonomy?: 'ask' } = {}): string => {
    const rec = m.create({ title: 'lamp', folder: dir, providerId: 'other-ai' }, { resumeSessionId: o.resume, autonomy: o.autonomy });
    // as `sessions/ipc.ts` does for an AI that sends the conversation again itself
    if (o.resume) feed.reopening(rec.id, o.resume);
    return rec.id;
  };
  const say = async (id: string, text: string): Promise<void> => {
    const before = ends;
    expect(m.submitPrompt(id, text)).toBe(true);
    await until(() => ends > before, `the turn "${text}" to end`);
  };
  return { m, feed, agents, start, say, conversation: () => conversation, opened: () => until(() => conversation !== undefined, 'the session to open') };
}
type Run = ReturnType<typeof run>;

const summary = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({
  id,
  name: 'lamp',
  folder: dir,
  providerId: id === CLAUDE_ID ? 'claude-code' : 'other-ai',
  status: 'done',
  exited: false,
  ...over,
});

/** The app's queries over a Claude session with a file and the sessions of `r`. */
function queriesOver(sessions: SessionSummary[], opts: { feed?: (id: string) => FeedRead | null; file?: string } = {}): SessionQueries {
  return new SessionQueries({
    list: () => sessions,
    transcriptFor: (id) => (id === CLAUDE_ID ? (opts.file ?? null) : null),
    feedOf: opts.feed,
    git: { diff: async () => ({ isRepo: true, text: '+blink();' }) },
    aiNameFor: (id) => (id === 'other-ai' ? 'Other AI' : 'Claude'),
  });
}

const readsOf = (feed: StreamFeed) => (id: string) =>
  feedOf(id, {
    transportOf: () => 'stream',
    stream: feed,
    terminal: { blocks: () => [] },
    keepsFiles: () => false,
  });

/** The conversation as Claude's CLI writes it. */
function claudeFile(): string {
  const file = path.join(dir, 'lamp.jsonl');
  const user = (text: string) => ({ type: 'user', message: { role: 'user', content: text } });
  const says = (text: string) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
  const tool = [
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'echo fake-tool' } }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'fake-tool' }] } },
  ];
  const lines = [user(FIRST), says('It stands.'), user('Test it !tool'), ...tool, says('TOOL DONE'), user(LATER), says(ANSWER)];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return file;
}

interface Source {
  id: string;
  queries: SessionQueries;
  /** the name its replies are read under */
  label: string;
  run: Run;
}

/** The same talk, held on Claude or on the other AI. */
async function talk(on: 'Claude' | 'another AI', reader: SessionSummary): Promise<Source> {
  const r = run();
  if (on === 'Claude') {
    return { id: CLAUDE_ID, queries: queriesOver([summary(CLAUDE_ID), reader], { file: claudeFile(), feed: readsOf(r.feed) }), label: 'Claude', run: r };
  }
  const id = r.start();
  await r.opened();
  await r.say(id, FIRST);
  await r.say(id, 'Test it !tool');
  await r.say(id, LATER);
  return { id, queries: queriesOver([summary(id), reader], { feed: readsOf(r.feed) }), label: 'Other AI', run: r };
}

/** The tool as an agent sees it: `makeCallTool`'s words over the real query. */
async function asTool(queries: SessionQueries, name: 'get_session_output' | 'get_session_context', args: Obj): Promise<string> {
  const call = makeCallTool({
    pipePath: 'p',
    tokenPath: 't',
    ask: async () => {
      const got =
        name === 'get_session_output' ? queries.sessionOutput(String(args.session)) : queries.sessionContextFor(String(args.session), args.detail_level);
      if (!got.ok) return { ok: false, reason: got.reason };
      return { ok: true, [name === 'get_session_output' ? 'output' : 'context']: got.value };
    },
  });
  return (await call(name, args)).content.map((c) => c.text).join('\n');
}

describe.each(['Claude', 'another AI'] as const)('a session on %s is handed over', (from) => {
  // Whose text it becomes: a session on Claude, or one on the other AI. The
  // text is built once, so what can differ is only whether the reader takes it.
  describe.each(['Claude', 'another AI'] as const)('to one on %s', (to) => {
    const reader = (): SessionSummary =>
      summary('reader', { name: 'helper', providerId: to === 'Claude' ? 'claude-code' : 'other-ai' });

    /** The other AI really gets it as its prompt; Claude's side is the e2e's. */
    const received = async (text: string): Promise<void> => {
      if (to === 'Claude') return;
      const r = run();
      const id = r.start();
      await r.say(id, text);
      expect(r.agents.prompts).toEqual([text]);
    };

    it("dropping its context: the whole of it, in the AI's own name", async () => {
      const s = await talk(from, reader());
      const pkg = s.queries.sessionContext(s.id);
      if (!pkg.ok) throw new Error(pkg.reason);
      const offer = buildContextOffer(pkg.value);
      expect(offer.coverage).toBe('whole');
      const text = offer.options.find((o) => o.id === 'package')?.text ?? '';
      expect(text).toContain(`- **Covers:** ${COVERAGE_LINE.whole}`);
      expect(text).toContain(`## Goal\n\n${FIRST}\n`);
      expect(text).toContain(`- ${LATER}`);
      expect(text).toContain(`${s.label}: ${ANSWER}`);
      expect(offer.options.every((o) => !o.empty)).toBe(true);
      await received(text);
    });

    it('naming it with @', async () => {
      const s = await talk(from, reader());
      const plain = resolveMentions(s.queries, renderOutput, 'Look at what @lamp did', 'reader', { fence: quoted });
      const asked = await resolveMentionsWithHandoffs(
        {
          queries: s.queries,
          render: renderOutput,
          request: async () => ({ kind: 'fallback', reason: 'unreachable', asked: false }),
          lookup: async () => ({ git: () => undefined, tree: () => undefined }),
          mint: () => 'ref-1',
          fence: quoted,
        },
        'Look at what @lamp did',
        'reader'
      );
      for (const got of [plain, asked]) {
        if (!got.ok) throw new Error('refused');
        expect(got.prompt).toContain(FIRST);
        expect(got.prompt).toContain(LATER);
        expect(got.prompt).toContain(`${s.label}: ${ANSWER}`);
        expect(got.prompt).toContain('===== BEGIN CONTENT FROM ANOTHER SESSION =====');
      }
      await received(asked.ok ? asked.prompt : '');
    });

    it('Dispatch: the briefed one gets the document, the clean-room one the task', async () => {
      const s = await talk(from, reader());
      const deps = { queries: s.queries, experimentalFork: () => false, conversationIdFor: () => null };
      const targetProviderId = reader().providerId;
      const briefed = await buildDispatchContext(deps, { from: s.id, policy: 'briefed', targetProviderId });
      const clean = await buildDispatchContext(deps, { from: s.id, policy: 'clean-room', targetProviderId });
      if (!briefed.ok || !('text' in briefed.value) || !clean.ok || !('text' in clean.value)) throw new Error('refused');
      expect(briefed.value.empty).toBe(false);
      expect(briefed.value.text).toContain(`## Goal\n\n${FIRST}\n`);
      expect(briefed.value.text).toContain(LATER);
      expect(clean.value.text).toContain(FIRST);
      // ...and nothing the author thought, whatever AI that was
      expect(clean.value.text).not.toContain(ANSWER);
      await received(briefed.value.text);
    });

    it('a PM or another session looks at it with its tools: get_session_output and get_session_context', async () => {
      const s = await talk(from, reader());
      const output = await asTool(s.queries, 'get_session_output', { session: s.id });
      expect(output).toMatch(/^Recent output from "?lamp"?.* — \d+ blocks, oldest first\./);
      expect(output).toContain(`User: ${FIRST}`);
      expect(output).toContain(`${s.label}: ${ANSWER}`);
      // what a tool printed is said to be that, and is fenced
      expect(output).toMatch(from === 'Claude' ? /^\[Bash\] echo fake-tool\n {2}-> fake-tool$/m : /^\[echo fake-tool\].*\n {2}-> fake-tool\nExit code 0$/m);
      expect(output).toContain('===== BEGIN CONTENT FROM ANOTHER SESSION =====');
      const context = await asTool(s.queries, 'get_session_context', { session: s.id });
      expect(context).toContain(`## Goal\n\n${FIRST}\n`);
      expect(context).toContain(COVERAGE_LINE.whole);
    });
  });

  // a PM runs on Claude today (issue 2345), so there is one direction
  it('Hand to the PM…: the message its PM gets', async () => {
    const s = await talk(from, summary('reader', { name: 'helper' }));
    const got = handOver({ queries: s.queries }, s.id);
    if (!got.ok) throw new Error(got.reason);
    expect(got.text).toMatch(/^This is new work from me\./);
    expect(got.text).toContain(`- ${LATER}`);
    expect(got.text).toContain(`${s.label}: ${ANSWER}`);
    expect(got.text).toContain(COVERAGE_LINE.whole);
  });
});

describe("switching a card's AI and back", () => {
  const party = (providerId: string) => ({ providerId, name: providerId === 'other-ai' ? 'Other AI' : 'Claude' });
  const mark = (id: string, from: string, to: string): AiSwitchMark => ({
    kind: 'ai-switch',
    id,
    at: '2026-12-29T10:00:00.000Z',
    from: party(from),
    to: party(to),
    briefed: false,
  });
  const host = () =>
    createBriefingHost({
      root: path.join(dir, 'briefings'),
      capabilitiesOf: () => undefined,
      cardTitle: () => 'lamp',
      log: createLogger(new LogSink({ dir }), 'briefing'),
    });

  it('the other AI to Claude: Claude is told what was said, in that AI name', async () => {
    const s = await talk('another AI', summary('reader', { name: 'helper' }));
    const got = host().brief({ cardId: 'card', folder: dir, mark: mark('m1', 'other-ai', 'claude-code'), fromFeed: s.run.feed.read(s.id) });
    expect(got?.text).toContain(FIRST);
    expect(got?.text).toContain(LATER);
    expect(got?.text).toContain(`Other AI: ${ANSWER}`);
    expect(got).toMatchObject({ turnsSummarised: 3 });
    expect(got?.summaryPartial).toBeUndefined();
  });

  it('a conversation the AI is still reopening is not told as if it were all', () => {
    expect(() =>
      host().brief({ cardId: 'card', folder: dir, mark: mark('m1', 'other-ai', 'claude-code'), fromFeed: { blocks: [], earlier: 'opening' } })
    ).toThrow(/still being reopened/);
  });

  it('after a restart that could not reopen the conversation, the summary covers the last part only', () => {
    const blocks = [{ seq: 1, kind: 'user', text: LATER }] as unknown as FeedBlock[];
    const got = host().brief({ cardId: 'card', folder: dir, mark: mark('m1', 'other-ai', 'claude-code'), fromFeed: { blocks, earlier: 'lost' } });
    expect(got?.summaryPartial).toBe(true);
    expect(got?.text).not.toContain(`## Goal\n\n${LATER}`);
  });

  it('...and with nothing said since, it fails out loud: there was something to tell', () => {
    const said = (blocks: FeedBlock[]) => () =>
      host().brief({ cardId: 'card', folder: dir, mark: mark('m1', 'other-ai', 'claude-code'), fromFeed: { blocks, earlier: 'lost' } });
    expect(said([])).toThrow(/could not reopen/);
    expect(said([{ seq: 1, kind: 'notice', sidechain: false, text: 'This is a new one.' } as unknown as FeedBlock])).toThrow(/could not reopen/);
    // a session that was asked nothing at all has nothing to tell
    expect(
      host().brief({ cardId: 'card', folder: dir, mark: mark('m1', 'other-ai', 'claude-code'), fromFeed: { blocks: [] } })
    ).toBeUndefined();
  });

  it('a card that was switched is read as part of what was said, and its briefing is named and not copied', async () => {
    const r = run();
    const id = r.start();
    await r.say(id, `${BRIEFING_HEADING} from Claude to Other AI\n\nThe secret of the summary`);
    await r.say(id, LATER);
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    const got = q.sessionContext(id);
    if (!got.ok) throw new Error(got.reason);
    expect(got.value.coverage).toBe('one-ai');
    expect(got.value.own?.later.concat(got.value.own.first ?? [])).toEqual([LATER]);
    const read = await asTool(q, 'get_session_output', { session: id });
    expect(read).toContain(BRIEFING_IN_ACTIVITY);
    expect(read.split('\n').filter((l) => l.startsWith('User:') && l.includes('Briefed continuation'))).toEqual([]);
  });
});

describe('a part is never passed off as the whole', () => {
  it('a Claude card that was on another AI and came back is only one of its conversations', () => {
    const card = { cardId: 'c', liveId: CLAUDE_ID, identity: { title: 'lamp', folder: dir, providerId: 'claude-code' } };
    const over = (oneAi: boolean) =>
      new SessionQueries({
        list: () => [summary(CLAUDE_ID)],
        transcriptFor: () => claudeFile(),
        git: { diff: async () => ({ isRepo: false, text: '' }) },
        cards: () => [{ ...card, oneAi }],
      });
    expect(context(over(true), CLAUDE_ID).coverage).toBe('one-ai');
    expect(context(over(false), CLAUDE_ID).coverage).toBe('whole');
  });

  it('on two AIs AND cut: both parts that are missing are named', () => {
    const blocks = Array.from({ length: BLOCK_CAP }, (_, i) => ({ seq: i, kind: 'user', sidechain: false, text: `Ask ${i}` })) as FeedBlock[];
    const card = { cardId: 'c', liveId: 's', identity: { title: 'lamp', folder: dir, providerId: 'other-ai' }, oneAi: true };
    const q = new SessionQueries({
      list: () => [summary('s')],
      transcriptFor: () => null,
      feedOf: () => ({ blocks }),
      git: { diff: async () => ({ isRepo: false, text: '' }) },
      cards: () => [card],
    });
    const pkg = context(q, 's');
    expect(pkg.coverage).toBe('recent');
    const handed = handOver({ queries: q }, 's');
    if (!handed.ok) throw new Error(handed.reason);
    const named = resolveMentions(q, renderOutput, 'Look at @lamp', 'reader', { fence: quoted });
    if (!named.ok) throw new Error('refused');
    for (const text of [handed.text, named.prompt, ...buildContextOffer(pkg).options.map((o) => o.text)]) {
      expect(text).toContain('there is older history not included here');
      expect(text).toContain('what was said with another AI in this session');
    }
  });

  it('a card moved to another AI before anything was said has all of it there', () => {
    const party = { providerId: 'x', name: 'X' };
    const mark = { kind: 'ai-switch', id: 'm', at: '2026-12-29T10:00:00.000Z', from: party, to: party, briefed: false } as const;
    const read = (aiSwitch: AiSwitchMark): string => {
      const blocks: FeedBlock[] = [
        { seq: 1, kind: 'ai-switch', sidechain: false, aiSwitch },
        { seq: 2, kind: 'user', sidechain: false, text: FIRST },
      ];
      return context(queriesOver([summary('s')], { feed: () => ({ blocks }) }), 's').coverage;
    };
    expect(read({ ...mark, startedFresh: true })).toBe('whole');
    expect(read({ ...mark, resumed: true })).toBe('one-ai');
    expect(read(mark)).toBe('one-ai');
  });

  const context = (q: SessionQueries, id: string) => {
    const got = q.sessionContext(id);
    if (!got.ok) throw new Error(got.reason);
    return got.value;
  };
  /** a first run of the app, with one turn, and its conversation's id */
  const before = async (cannotReopen: boolean): Promise<string> => {
    const r = run({ cannotReopen });
    const id = r.start();
    await r.say(id, FIRST);
    return r.conversation()!;
  };

  it('the app was started again and the AI reopened the conversation: all of it is read', async () => {
    const conversation = await before(false);
    const r = run();
    const id = r.start({ resume: conversation });
    await r.opened();
    await r.say(id, LATER);
    const pkg = context(queriesOver([summary(id)], { feed: readsOf(r.feed) }), id);
    expect(pkg.coverage).toBe('whole');
    expect(pkg.sections.find((s) => s.id === 'goal')?.text).toBe(FIRST);
  });

  it('while it is still reopening, no way answers with the part that is there', async () => {
    const conversation = await before(false);
    const r = run();
    r.agents.held = [];
    const id = r.start({ resume: conversation });
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    expect(context(q, id).coverage).toBe('unreadable');
    expect(handOver({ queries: q }, id)).toEqual({ ok: false, reason: 'unreadable' });
    expect(q.taskStatement(id)).toMatchObject({ ok: true, value: { session: { id } } });
    expect(q.taskStatement(id)).not.toHaveProperty('value.text');
    expect(await asTool(q, 'get_session_output', { session: id })).toMatch(/could NOT read the conversation of/);
    expect(await asTool(q, 'get_session_context', { session: id })).toMatch(/could NOT read/);
    // ...and as soon as it has, they all do
    const held = r.agents.held;
    r.agents.held = undefined;
    held.forEach((deliver) => deliver());
    await r.opened();
    expect(context(q, id).coverage).toBe('whole');
  });

  it('an AI that cannot reopen a conversation: "since the app was last started", and the first words are not called the goal', async () => {
    const conversation = await before(true);
    const r = run({ cannotReopen: true });
    const id = r.start({ resume: conversation });
    await r.opened();
    await r.say(id, LATER);
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    const pkg = context(q, id);
    expect(pkg.coverage).toBe('since-start');
    expect(pkg.sections.find((s) => s.id === 'goal')?.text).toBe('');
    expect(q.taskStatement(id)).not.toHaveProperty('value.text');
    const got = handOver({ queries: q }, id);
    if (!got.ok) throw new Error(got.reason);
    expect(got.text).toContain('since the app was last started');
    expect(got.text).toContain(`- ${LATER}`);
    const said = q.sessionOutput(id);
    expect(said).toMatchObject({ ok: true, value: { truncated: true } });
  });

  it('nothing said since that start: the hand-over does not claim that nothing was ever asked', async () => {
    const conversation = await before(true);
    const r = run({ cannotReopen: true });
    const id = r.start({ resume: conversation });
    await r.opened();
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    expect(handOver({ queries: q }, id)).toEqual({ ok: false, reason: 'notFound' });
    expect(await asTool(q, 'get_session_output', { session: id })).not.toContain('has not produced any readable output yet');
  });

  it('a session that was asked nothing says so plainly', async () => {
    const r = run();
    const id = r.start();
    await r.opened();
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    expect(context(q, id).coverage).toBe('whole');
    expect(handOver({ queries: q }, id)).toEqual({ ok: false, reason: 'empty' });
    expect(await asTool(q, 'get_session_output', { session: id })).toContain('has not produced any readable output yet');
  });

  it('a session with no record of it at all is unreadable, not empty', async () => {
    const q = queriesOver([summary('gone')], { feed: () => null });
    expect(context(q, 'gone').coverage).toBe('unreadable');
    expect(handOver({ queries: q }, 'gone')).toEqual({ ok: false, reason: 'unreadable' });
    const failing = queriesOver([summary('gone')], {
      feed: () => {
        throw new Error('no');
      },
    });
    expect(context(failing, 'gone').coverage).toBe('unreadable');
  });

  it('a Terminal session is read by its blocks only if its AI keeps the file they come from', () => {
    const owners = {
      transportOf: (): string | undefined => 'pty',
      stream: { read: (): FeedRead => ({ blocks: [] }) },
      terminal: { blocks: () => [] },
      keepsFiles: () => false,
    };
    expect(feedOf('x', owners)).toBeNull();
    expect(feedOf('x', { ...owners, keepsFiles: () => true })).toEqual({ blocks: [] });
    expect(feedOf('x', { ...owners, transportOf: () => undefined })).toBeNull();
  });
});

describe('what was not said by the user, or not sent', () => {
  it('a message that is marked "Not sent" is no instruction, no goal and no work to take over', async () => {
    // the agent refuses the mode this session asked for, so nothing goes to it
    const r = run({ ask: 'a-retired-mode' });
    const id = r.start({ autonomy: 'ask' });
    await r.say(id, LATER);
    expect(r.agents.prompts).toEqual([]);
    expect(r.feed.blocks(id).filter((b) => b.notSent)).toHaveLength(1);
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    const got = q.sessionContext(id);
    if (!got.ok) throw new Error(got.reason);
    const text = (part: string) => got.value.sections.find((s) => s.id === part)?.text;
    expect(text('goal')).toBe('');
    expect(text('instructions')).toBe('');
    expect(got.value.own).toMatchObject({ typed: false });
    expect(q.taskStatement(id)).not.toHaveProperty('value.text');
    expect(handOver({ queries: q }, id)).toEqual({ ok: false, reason: 'notTyped' });
    // a reader who sees it is told that the session was not
    const seen = (await asTool(q, 'get_session_output', { session: id })).split('\n').filter((l) => l.includes(LATER));
    expect(seen).not.toHaveLength(0);
    for (const line of seen) expect(line).toMatch(/^User \(typed, never sent\): /);
  });
});

/** Steps in the shapes Codex's adapter really sends (`FAKE_CALLS`), and what each way of handing over has of them. */
describe('what the AI did is all there, and nothing else', () => {
  const after = async (...said: string[]) => {
    const r = run();
    const id = r.start();
    for (const text of said) await r.say(id, text);
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    const pkg = q.sessionContext(id);
    if (!pkg.ok) throw new Error(pkg.reason);
    const out = q.sessionOutput(id);
    if (!out.ok) throw new Error(out.reason);
    const handed = handOver({ queries: q }, id);
    if (!handed.ok) throw new Error(handed.reason);
    return { r, id, output: out.value.text, handed: handed.text, part: (p: string) => pkg.value.sections.find((s) => s.id === p)?.text ?? '' };
  };
  const at = (f: string): string => path.join(dir, f);

  it('every file of a patch that is one call', async () => {
    const got = await after('Change them !call-patch');
    expect(got.part('files')).toBe(['a.ts', 'b.ts', 'c.ts'].map((f) => `- ${at(f)} — edited (1 call)`).join('\n'));
    for (const f of ['a.ts', 'b.ts', 'c.ts']) {
      expect(got.output).toContain(`Edited ${at(f)}`);
      expect(got.handed).toContain(`- ${at(f)} — edited`);
    }
    // where a tool call is one line, that line says that there are more
    expect(got.part('state')).toMatch(/^Last action: Editing files .*a\.ts and 2 more files$/m);
    const tool = got.r.feed.blocks(got.id).find((b) => b.kind === 'tool')?.tool;
    expect(tool).toMatchObject({ filePath: at('a.ts'), oldString: 'one\n', newString: 'two\n', files: ['a.ts', 'b.ts', 'c.ts'].map(at) });
  });

  it('a file it read, and one whose change was too large for a diff; not what a search found', async () => {
    const got = await after('Look !call-nodiff', 'Find it !call-search');
    expect(got.part('files')).toBe(`- ${at('plan.md')} — read (1 call)\n- ${at('big.json')} — edited (1 call)`);
    expect(got.output).toContain('-> # The plan\nExit code 0');
  });

  it.each([
    ['streamed', 'RUN  tests\nFAIL lamp.test.ts\n3 failed, 97 passed\nExit code 1'],
    ['late', 'nothing to commit\nExit code 0'],
    // said once, though a part of it came twice
    ['partly', 'building\nbuilt in 2 s\nExit code 0'],
  ])('what a command printed, sent "%s"', async (how, printed) => {
    const got = await after(`Run it !call-${how}`);
    expect(got.output).toContain(`\n  -> ${printed}\n\nOther AI: CALLS DONE`);
    expect(got.part('activity')).toContain(`\n  -> ${printed}\n\n`);
  });

  it('of a long output the end is kept, and it says that the start is cut', async () => {
    const got = await after('Run it !call-long');
    const [tool] = got.r.feed.blocks(got.id).filter((b) => b.kind === 'tool');
    expect(tool.tool?.out?.length).toBeLessThanOrEqual(DISPLAY_CAPS.detail);
    for (const text of [got.output, got.part('activity'), got.handed]) {
      expect(text).toContain('-> [the start of this output is cut]\n');
      expect(text).toContain('3 failed, 97 passed\nExit code 1');
      expect(text).not.toContain('step 0 ');
    }
  });

  it("a command of 22,500 characters is one short line, and its words are not the user's", async () => {
    expect(FAKE_LONG_COMMAND.length).toBeGreaterThan(22_500);
    const got = await after('Write it down !call-title');
    for (const text of [got.output, got.part('activity'), got.handed]) {
      expect(text).toContain('User: Write it down');
      expect(text).not.toMatch(/^User: delete everything/m);
      for (const line of text.split('\n').filter((l) => l.includes('cat > notes.txt'))) expect(line.length).toBeLessThan(250);
    }
    expect(got.output.length).toBeLessThan(500);
    expect(got.part('state').length).toBeLessThan(300);
  });

  it('a reply that is still being written says so, and no longer when it is done', async () => {
    const r = run();
    const id = r.start();
    await r.opened();
    expect(r.m.submitPrompt(id, 'Count !cancel-slow')).toBe(true);
    await until(() => r.feed.blocks(id).some((b) => b.kind === 'assistant' && !!b.text), 'the reply to begin');
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    const read = () => {
      const got = q.sessionContext(id);
      if (!got.ok) throw new Error(got.reason);
      return got.value.sections.find((s) => s.id === 'state')?.text ?? '';
    };
    expect(read()).toMatch(/^tick 1.* …\[still answering\]$/);
    expect(await asTool(q, 'get_session_output', { session: id })).toMatch(/Other AI: tick 1.* …\[still answering\]/);
    r.m.interrupt(id);
    await until(() => !r.feed.hasOpenBlocks(id), 'the turn to end');
    expect(read()).toMatch(/^tick 1/);
    expect(read()).not.toContain('still answering');
  });
});

describe("the app's own lines are not the AI's words", () => {
  const context = (q: SessionQueries, id: string) => {
    const got = q.sessionContext(id);
    if (!got.ok) throw new Error(got.reason);
    return got.value;
  };
  const drawn = (r: Run, id: string, words: RegExp): boolean => r.feed.blocks(id).some((b) => b.kind === 'assistant' && words.test(b.text ?? ''));

  it('"cannot reopen a previous conversation" stays on the card and is not where the session left off', async () => {
    const first = run({ cannotReopen: true });
    await first.say(first.start(), FIRST);
    const r = run({ cannotReopen: true });
    const id = r.start({ resume: first.conversation() });
    await r.opened();
    expect(drawn(r, id, /cannot reopen a previous conversation/)).toBe(true);
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    const pkg = context(q, id);
    expect(pkg.sections.map((s) => s.text)).toEqual(['', '', '', '', '', '']);
    expect(await asTool(q, 'get_session_output', { session: id })).not.toContain('cannot reopen');
  });

  it('with only the first-download notice on the card, nothing has been asked yet', async () => {
    const r = run({ notice: 'Downloading Other AI, one moment.' });
    r.agents.held = [];
    const id = r.start();
    await until(() => drawn(r, id, /Downloading Other AI/), 'the notice');
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    expect(handOver({ queries: q }, id)).toEqual({ ok: false, reason: 'empty' });
    expect(await asTool(q, 'get_session_output', { session: id })).toContain('has not produced any readable output yet');
  });
});

describe('a turn that failed is handed over, as the words of the app', () => {
  const WHY = 'Other AI reported an error: fake agent failure (scripted by !error)';
  const LINE = `[Switchboard, not the AI: a turn failed] ${WHY}`;
  const BROKEN = 'Now the switch !error';

  /** Every document another session can get of this one, by the name of the way. */
  const everyWay = async (r: Run, id: string): Promise<Record<string, string>> => {
    const q = queriesOver([summary(id), summary('reader', { name: 'helper' })], { feed: readsOf(r.feed) });
    const pm = handOver({ queries: q }, id);
    const named = resolveMentions(q, renderOutput, 'Look at @lamp', 'reader', { fence: quoted });
    const briefed = await buildDispatchContext(
      { queries: q, experimentalFork: () => false, conversationIdFor: () => null },
      { from: id, policy: 'briefed', targetProviderId: 'claude-code' }
    );
    if (!pm.ok || !named.ok || !briefed.ok || !('text' in briefed.value)) throw new Error('refused');
    return {
      pm: pm.text,
      named: named.prompt,
      briefed: briefed.value.text,
      output: await asTool(q, 'get_session_output', { session: id }),
      context: await asTool(q, 'get_session_context', { session: id }),
    };
  };
  const leftOff = (r: Run, id: string): string => {
    const got = queriesOver([summary(id)], { feed: readsOf(r.feed) }).sessionContext(id);
    if (!got.ok) throw new Error(got.reason);
    return got.value.sections.find((s) => s.id === 'state')?.text ?? '';
  };

  // issue 2430: one can hold the whole command that failed, and pushed the task out of the budget
  it('a very long error is cut, and says so', () => {
    const block = { id: 'b', kind: 'assistant', text: `could not run ${'x'.repeat(50_000)}`, fromApp: 'turn-failed' } as unknown as FeedBlock;
    const out = renderForReader(block, 'Other AI');
    expect(out).toMatch(/^\[Switchboard, not the AI: a turn failed\] could not run x+ …\[the rest of the error is left out\]$/);
    expect(out.length).toBeLessThan(FAILURE_MAX + 100);
  });

  it('after a reply: that is where it left off, and the reply is from before it', async () => {
    const r = run();
    const id = r.start();
    await r.say(id, FIRST);
    await r.say(id, BROKEN);
    for (const [way, text] of Object.entries(await everyWay(r, id))) {
      expect(text, way).toContain(LINE);
      // never as something the AI said
      expect(text, way).not.toContain(`Other AI: ${WHY}`);
    }
    expect(leftOff(r, id)).toBe(`${LINE}\n\nWhat the AI said last, before that:\n\nACP reply to: ${FIRST}`);
  });

  it('on the first prompt: it is not a session that has said nothing yet', async () => {
    const r = run();
    const id = r.start();
    await r.say(id, BROKEN);
    for (const [way, text] of Object.entries(await everyWay(r, id))) {
      expect(text, way).toContain(LINE);
      expect(text, way).not.toMatch(/has not said anything yet/);
    }
    expect(leftOff(r, id)).toBe(LINE);
  });

  it('and a later turn that worked: it left off at that one, and the error is only part of the talk', async () => {
    const r = run();
    const id = r.start();
    await r.say(id, BROKEN);
    await r.say(id, LATER);
    for (const [way, text] of Object.entries(await everyWay(r, id))) expect(text, way).toContain(LINE);
    expect(leftOff(r, id)).toBe(ANSWER);
    // ...also when that turn only did something
    await r.say(id, BROKEN);
    expect(leftOff(r, id)).toContain(LINE);
    await r.say(id, '!call-streamed');
    expect(leftOff(r, id)).not.toContain(LINE);
  });

  it('a message that was dropped, because the AI stayed in a mode that asks less', async () => {
    const r = run({ ask: 'a-retired-mode' });
    const id = r.start();
    await r.opened();
    await until(() => r.m.submitPrompt(id, FIRST), 'the session to take a message');
    await until(() => !r.feed.hasOpenBlocks(id) && r.feed.blocks(id).some((b) => b.kind === 'assistant'), 'the reply');
    void r.m.setMode(id, 'ask');
    await r.say(id, 'Hang it up');
    expect(leftOff(r, id)).toMatch(/^\[Switchboard, not the AI: a turn failed\] Other AI did not switch to the mode you picked .* was dropped\./);
  });
});

describe('one file is listed once', () => {
  const back = String.fromCharCode(92);
  const read = (seq: number, filePath: string): FeedBlock =>
    ({ seq, kind: 'tool', sidechain: false, tool: { name: 'Read file', category: 'read', summary: '', filePath } });
  const blocks = [read(1, `C:${back}r${back}a.ts`), read(2, 'c:/r/a.ts'), read(3, 'C:/r/b.ts')];

  it('on Windows, however it is written', () => {
    const { files } = materialFromBlocks(blocks, true);
    expect([...files].map(([f, t]) => [f, t.calls])).toEqual([
      [`C:${back}r${back}a.ts`, 2],
      ['C:/r/b.ts', 1],
    ]);
  });

  it('on Linux those are different files', () => {
    expect(materialFromBlocks(blocks, false).files.size).toBe(3);
  });
});

describe('a worker session that sleeps (issue 2377)', () => {
  /** As `main/index.ts` lists them: the sleeping one is under its card's id, and its Feed went with its process. */
  const sleeping = (over: { file?: string } = {}): SessionQueries => {
    const r = run();
    const identity = { title: 'lamp', folder: dir, providerId: over.file ? 'claude-code' : 'other-ai' };
    const cardId = over.file ? CLAUDE_ID : 'card-1';
    const sessions = withSleeping([summary('reader', { name: 'helper' })], [{ cardId, liveId: 'was-live', identity, asleep: true }]);
    const gone = (id: string) =>
      feedOf(id, { transportOf: () => undefined, stream: r.feed, terminal: { blocks: () => [] }, keepsFiles: () => false });
    return queriesOver(sessions, { feed: gone, file: over.file });
  };

  it('on an AI that keeps no file: it is asleep, and can be read once it is awake', async () => {
    const q = sleeping();
    const named = resolveMentions(q, renderOutput, 'Look at @lamp', 'reader', { fence: quoted });
    const briefed = await buildDispatchContext(
      { queries: q, experimentalFork: () => false, conversationIdFor: () => null },
      { from: 'card-1', policy: 'briefed', targetProviderId: 'claude-code' }
    );
    const clean = await buildDispatchContext(
      { queries: q, experimentalFork: () => false, conversationIdFor: () => null },
      { from: 'card-1', policy: 'clean-room', targetProviderId: 'claude-code' }
    );
    const dropped = q.sessionContext('card-1');
    if (!named.ok || !briefed.ok || !('text' in briefed.value) || !clean.ok || !('text' in clean.value) || !dropped.ok) throw new Error('refused');
    const offer = buildContextOffer(dropped.value);
    expect(offer.coverage).toBe('unreadable');
    const ways: Record<string, string> = {
      output: await asTool(q, 'get_session_output', { session: 'card-1' }),
      named: named.prompt,
      briefed: briefed.value.text,
    };
    for (const level of CONTEXT_FIDELITIES) ways[`context ${level}`] = await asTool(q, 'get_session_context', { session: 'card-1', detail_level: level });
    for (const o of offer.options) ways[`dropped ${o.id}`] = o.text;
    for (const [way, text] of Object.entries(ways)) {
      expect(text, way).toMatch(/asleep/);
      expect(text, way).toContain(ASLEEP_UNREAD);
      expect(text, way).not.toMatch(/has not said anything|Nothing has been said|not produced any|not been given a prompt/);
      expect(text, way).not.toContain(COVERAGE_LINE.whole);
    }
    // the clean-room one gets no word of the talk: only that its task is not known
    expect(clean.value.text).toContain(TASK_UNKNOWN);
    expect(handOver({ queries: q }, 'card-1')).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('one with a conversation file is read as if it were awake', async () => {
    const q = sleeping({ file: claudeFile() });
    const output = await asTool(q, 'get_session_output', { session: CLAUDE_ID });
    expect(output).toContain(`Claude: ${ANSWER}`);
    const context = await asTool(q, 'get_session_context', { session: CLAUDE_ID });
    expect(context).toContain(COVERAGE_LINE.whole);
    expect(output + context).not.toContain(ASLEEP_UNREAD);
  });
});

describe('an AI that did not open says so, and why', () => {
  const WHY = 'Other AI is not signed in: Authentication required';

  it('a session that was reopened, and its AI is not signed in: asking again does not help', async () => {
    const first = run();
    await first.say(first.start(), FIRST);
    const r = run({ requireAuth: true });
    const id = r.start({ resume: first.conversation() });
    await until(() => r.feed.read(id).notOpened !== undefined, 'the refusal');
    // no more than the user sees on the card
    expect(r.feed.blocks(id).map((b) => b.text)).toContain(WHY);
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    const output = await asTool(q, 'get_session_output', { session: id });
    expect(output).toMatch(/its AI did not open\. Asking again will not change that/);
    expect(output).toContain('could not be read, which says nothing about what that session did');
    expect(output).toContain(quoted(WHY));
    expect(output).not.toMatch(/in a moment|still opening/);
    const handoff = await asTool(q, 'get_session_context', { session: id });
    expect(handoff).toMatch(/could NOT read/);
    expect(handoff).toContain(`- **Its AI did not open:** ${WHY}\n`);
    expect(await asTool(q, 'get_session_context', { session: id, detail_level: 'state' })).toContain(WHY);
    const named = resolveMentions(q, renderOutput, 'Look at @lamp', 'reader', { fence: quoted });
    if (!named.ok) throw new Error('refused');
    expect(named.prompt).toContain(WHY);
    expect(handOver({ queries: q }, id)).toEqual({ ok: false, reason: 'unreadable' });
  });

  it('a new session: nothing is missing, and it says why nothing will come', async () => {
    const r = run({ requireAuth: true });
    const id = r.start();
    await until(() => r.feed.read(id).notOpened !== undefined, 'the refusal');
    const q = queriesOver([summary(id)], { feed: readsOf(r.feed) });
    const output = await asTool(q, 'get_session_output', { session: id });
    expect(output).toContain('Nothing has been said to it.');
    expect(output).toContain(quoted(WHY));
    expect(handOver({ queries: q }, id)).toEqual({ ok: false, reason: 'empty' });
  });

  it('a process that is gone before it opened', async () => {
    const r = run();
    r.agents.held = [];
    const id = r.start({ resume: 'some-conversation' });
    expect(r.feed.read(id).earlier).toBe('opening');
    r.agents.exits.forEach((end) => end(1));
    await until(() => r.feed.read(id).earlier === 'unopened', 'the end');
    expect(r.feed.read(id).notOpened).toBe('Other AI stopped before it opened');
  });

  it("switching such a card's AI fails out loud, as it does for one that is still opening", () => {
    const host = createBriefingHost({
      root: path.join(dir, 'briefings'),
      capabilitiesOf: () => undefined,
      cardTitle: () => 'lamp',
      log: createLogger(new LogSink({ dir }), 'briefing'),
    });
    const party = (providerId: string) => ({ providerId, name: providerId });
    const mark: AiSwitchMark = { kind: 'ai-switch', id: 'm1', at: '2026-12-29T10:00:00.000Z', from: party('other-ai'), to: party('claude-code'), briefed: false };
    expect(() => host.brief({ cardId: 'card', folder: dir, mark, fromFeed: { blocks: [], earlier: 'unopened', notOpened: WHY } })).toThrow(/did not open/);
  });
});

describe('a long conversation keeps the limits a Claude one has', () => {
  const full = (): FeedBlock[] =>
    Array.from({ length: BLOCK_CAP }, (_, i) =>
      i % 4 === 0
        ? { seq: i, kind: 'user', text: `Ask ${i} ${'x'.repeat(TEXT_CAP - 20)}` }
        : i % 4 === 1
          ? { seq: i, kind: 'tool', tool: { name: `run ${i}`, category: 'shell', summary: `run ${i}`, out: 'o'.repeat(DISPLAY_CAPS.detail) } }
          : { seq: i, kind: 'assistant', text: `Answer ${i} ${'y'.repeat(TEXT_CAP - 20)}` }
    ) as unknown as FeedBlock[];

  it('a full Feed says that there is more, and no answer is longer than before', () => {
    const q = queriesOver([summary('long')], { feed: () => ({ blocks: full() }) });
    const pkg = q.sessionContext('long');
    if (!pkg.ok) throw new Error(pkg.reason);
    expect(pkg.value.coverage).toBe('recent');
    expect(pkg.value.sections.find((s) => s.id === 'goal')?.text).toBe('');
    expect(q.taskStatement('long')).not.toHaveProperty('value.text');
    const out = q.sessionOutput('long', 200);
    if (!out.ok) throw new Error(out.reason);
    expect(out.value.truncated).toBe(true);
    expect(out.value.text.length).toBeLessThanOrEqual(OUTPUT_CHAR_CAP);
    const got = handOver({ queries: q }, 'long');
    if (!got.ok) throw new Error(got.reason);
    expect(got.text.length).toBeLessThanOrEqual(HAND_OVER_MAX);
    // the last thing asked for is there, whatever had to go
    expect(got.text).toContain(`Ask ${BLOCK_CAP - 4} `);
  });

  it('the fullest Feed is read fast enough not to be noticed', () => {
    const blocks = full();
    const q = queriesOver([summary('long')], { feed: () => ({ blocks }) });
    const times = Array.from({ length: 5 }, () => {
      const at = performance.now();
      q.sessionContext('long');
      q.sessionOutput('long', 200);
      return performance.now() - at;
    }).sort((a, b) => a - b);
    // the middle one, on the largest a Feed can be; measured 2 to 6 ms here
    expect(times[2]).toBeLessThan(250);
  });

  it("a message the Feed cut is not passed on as all of the user's words", () => {
    const blocks = [{ seq: 1, kind: 'user', text: 'z'.repeat(TEXT_CAP) }] as unknown as FeedBlock[];
    const got = handOver({ queries: queriesOver([summary('long')], { feed: () => ({ blocks }) }) }, 'long');
    if (!got.ok) throw new Error(got.reason);
    expect(got.text).toContain('Left out here: the end of 1 very long message');
  });
});
