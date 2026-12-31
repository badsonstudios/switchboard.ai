// The general ACP engine against the fake ACP agent (E40 item 06, #1289).
//
// END TO END WITHOUT A CHILD PROCESS: the real `SessionManager`, the real
// provider (`createAcpProvider`), and the fake agent (`FakeAcpAgent`) behind a
// transport that does what `StreamService` does — JSON over an async hop in
// each direction, a line that is not JSON skipped. So what is proven here is
// the pairing the host does (one session's translator and controls by id, the
// loopback) as well as the engine's own rules.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { AcpSession, SETUP_DEADLINE_MS, type AcpSessionConfig } from './acp-session';
import { cleanupTempDirs, tempDir } from '../../../test-temp-dirs';
import { SessionManager } from '../../sessions/session-manager';
import { ContributionRegistry } from '../../../shared/extensibility/registry';
import type { MainContributions, McpAttachmentHost } from '../../extensibility/contributions';
import type { SessionTransport } from '../../transport/transport';
import { LogSink, createLogger } from '../../log/logger';
import type { EngineEvent, MessageEvent } from '../../sessions/engine-events';
import { declaredControls } from '../../sessions/engine-controls';
import { claudeControls } from '../claude-controls';
import { DISPLAY_CAPS, type BlockIntent } from '../../feed/blocks';
import { StreamFeed } from '../../feed/stream-feed';
import { BUS_SERVER_NAME } from '../../bus/bus-paths';
import { createAcpProvider } from './acp-provider';
import { FakeAcpAgent, FAKE_ACP_MODE_MAP, FAKE_ACP_STARTED_MODE_MAP, type FakeAcpOptions } from './fake-acp-agent';
import { codexConfig } from '../codex/codex-provider';
import { NO_ASK_TOOLS } from '../../bus/no-ask-tools';
import { besideBlock, briefBlock, briefDigest, withoutBrief } from './acp-brief';
import { classify } from './acp-protocol';
import { EventUsageLedger } from '../../usage/event-usage';

type Obj = Record<string, unknown>;

/** `StreamService`, minus the process: an async hop each way, JSON in between. */
class FakeAgentTransport implements SessionTransport {
  /** every frame the client sent, in order */
  sent: Obj[] = [];
  agents: FakeAcpAgent[] = [];
  private exitListeners = new Set<(code: number) => void>();

  constructor(
    private readonly storeDir: string,
    private readonly requireAuth = false,
    private readonly agentOpts: Partial<FakeAcpOptions> = {}
  ) {}

  spawn(spec: { env?: Record<string, string | undefined> }) {
    const listeners = new Set<(m: Obj) => void>();
    const agent = new FakeAcpAgent({
      storeDir: this.storeDir,
      requireAuth: this.requireAuth,
      tickMs: 5,
      ...(spec.env?.CODEX_CONFIG ? { config: spec.env.CODEX_CONFIG } : {}),
      ...this.agentOpts,
      write: (frame) =>
        setImmediate(() => {
          // the transport's NDJSON decoder: a line that is not JSON is skipped
          let parsed: unknown;
          try {
            parsed = JSON.parse(typeof frame === 'string' ? frame : JSON.stringify(frame));
          } catch {
            return;
          }
          for (const l of [...listeners]) l(parsed as Obj);
        }),
    });
    this.agents.push(agent);
    return {
      pid: 1,
      onExit: (l: (code: number) => void) => {
        this.exitListeners.add(l);
        return () => this.exitListeners.delete(l);
      },
      onMessage: (l: (m: Obj) => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
      send: (m: unknown) => {
        const copy = JSON.parse(JSON.stringify(m)) as Obj;
        this.sent.push(copy);
        setImmediate(() => agent.receive(copy));
      },
      kill: () => {},
    };
  }
  remove(): void {}
  exit(code: number): void {
    for (const l of [...this.exitListeners]) l(code);
  }
}

const identity = { title: 't', folder: 'C:/tmp/acp', providerId: 'test-acp' };
let dir: string;

beforeEach(() => {
  dir = tempDir('sb-acp-');
});
afterEach(() => cleanupTempDirs());

interface Rig {
  m: SessionManager;
  t: FakeAgentTransport;
  provider: ReturnType<typeof createAcpProvider>;
  events: Array<{ sessionId: string; ev: EngineEvent }>;
  logs: string;
}

function rig(
  opts: {
    requireAuth?: boolean;
    authMethodId?: string | null;
    provider?: ReturnType<typeof createAcpProvider>;
    agent?: Partial<FakeAcpOptions>;
  } = {}
): Rig {
  const provider =
    opts.provider ??
    createAcpProvider({
      id: 'test-acp',
      displayName: 'Test ACP',
      command: 'agent',
      modeMap: FAKE_ACP_MODE_MAP,
      ...(opts.authMethodId === null ? {} : { authMethodId: opts.authMethodId ?? 'fake-login' }),
    });
  const registry = new ContributionRegistry<MainContributions>();
  registry.register('provider-adapter', provider);
  const t = new FakeAgentTransport(dir, opts.requireAuth, opts.agent);
  const sink = new LogSink({ dir });
  const m = new SessionManager(
    registry,
    {
      spawn: () => {
        throw new Error('no pty');
      },
      remove: () => {},
    },
    createLogger(sink, 'sessions'),
    dir,
    { stream: t }
  );
  const r: Rig = { m, t, provider, events: [], logs: '' };
  m.onEngineEvent((sessionId, ev) => r.events.push({ sessionId, ev }));
  return r;
}

async function until(pred: () => boolean, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!pred()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

const sentMethod = (r: Rig, method: string): Obj[] => r.t.sent.filter((f) => f.method === method);
const ofType = <T extends EngineEvent['type']>(r: Rig, type: T): Array<Extract<EngineEvent, { type: T }>> =>
  r.events.map((e) => e.ev).filter((e): e is Extract<EngineEvent, { type: T }> => e.type === type);
const blocksOf = (r: Rig): BlockIntent[] =>
  ofType(r, 'message').flatMap((e: MessageEvent) => e.derive(DISPLAY_CAPS, {}));
const texts = (r: Rig, kind: string): string[] =>
  blocksOf(r)
    .filter((b): b is Extract<BlockIntent, { t: 'block' }> => b.t === 'block' && b.block.kind === kind)
    .map((b) => b.block.text ?? '');
const turnEnds = (r: Rig) => ofType(r, 'turn-end');
/** an agent that refuses the modes it does not know (`a-retired-mode`) */
const withModes = (ask: string, fullAuto = 'yolo') =>
  createAcpProvider({
    id: 'test-acp',
    displayName: 'Test ACP',
    command: 'agent',
    modeMap: { ask, plan: 'read-only', 'auto-edit': 'default', 'full-auto': fullAuto },
  });
/** the prompts the card shows as never sent */
const notSent = (r: Rig): string[] =>
  blocksOf(r).flatMap((b) => (b.t === 'block' && b.block.kind === 'user' && b.block.notSent ? [b.block.text ?? ''] : []));

/** start a session and wait until it has a conversation and can take a prompt */
async function open(r: Rig, opts: Parameters<SessionManager['create']>[1] = {}): Promise<string> {
  const rec = r.m.create(identity, opts);
  await until(() => ofType(r, 'conversation').length > 0 && ofType(r, 'commands').length > 0, 'the session to open');
  return rec.id;
}

async function turn(r: Rig, id: string, text: string): Promise<void> {
  const before = turnEnds(r).length;
  expect(r.m.submitPrompt(id, text)).toBe(true);
  await until(() => turnEnds(r).length > before, `the turn "${text}" to end`);
}

describe('the handshake', () => {
  it('initialize offers no fs and no terminal, then session/new with the cwd', async () => {
    const r = rig();
    await open(r);
    const init = sentMethod(r, 'initialize')[0];
    expect(init.params).toMatchObject({
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
    });
    expect(sentMethod(r, 'session/new')[0].params).toEqual({
      cwd: 'C:/tmp/acp',
      mcpServers: [],
    });
    // the conversation id, the model and mode the agent is on, its commands
    expect(ofType(r, 'conversation')[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(ofType(r, 'model').at(-1)).toEqual({
      type: 'model',
      id: 'fake-large',
    });
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'ask' });
    expect(ofType(r, 'commands')[0].commands.map((c) => c.name)).toEqual(['review', 'status']);
  });

  it('gives the conversation a name before the first message, where the folder look has one', async () => {
    const provider = createAcpProvider({
      id: 'test-acp',
      displayName: 'Test ACP',
      command: 'agent',
      modeMap: FAKE_ACP_MODE_MAP,
      folder: { before: () => undefined, without: () => ({ settings: undefined, name: 'Repo' }) },
    });
    const r = rig({ provider });
    await turn(r, r.m.create(identity).id, 'typed while it opens');
    const order = r.t.sent.map((f) => f.method).filter((m) => m === 'session/set_title' || m === 'session/prompt');
    expect(order).toEqual(['session/set_title', 'session/prompt']);
    expect(sentMethod(r, 'session/set_title')[0].params).toMatchObject({ title: 'Repo' });
    // and nothing is named elsewhere
    const plain = rig();
    await open(plain);
    expect(sentMethod(plain, 'session/set_title')).toEqual([]);
  });

  it('...and leaves one that was opened again the name it has', async () => {
    const provider = createAcpProvider({
      id: 'test-acp',
      displayName: 'Test ACP',
      command: 'agent',
      folder: { before: () => undefined, without: () => ({ settings: undefined, name: 'Repo' }) },
    });
    const r = rig({ provider });
    const id = await open(r);
    await turn(r, id, 'hello');
    const resumeSessionId = ofType(r, 'conversation')[0].id;
    const again = rig({ provider, agent: { title: 'the name it has' } });
    await open(again, { resumeSessionId });
    expect(sentMethod(again, 'session/set_title')[0].params).toEqual({ sessionId: resumeSessionId, title: 'the name it has' });
  });

  it('...before the first message of a worker session too: new, woken, or one that could not be opened again (issue 2344)', async () => {
    const provider = createAcpProvider({
      id: 'test-acp',
      displayName: 'Test ACP',
      command: 'agent',
      modeMap: FAKE_ACP_MODE_MAP,
      startedModeMap: FAKE_ACP_STARTED_MODE_MAP,
      folder: { before: () => undefined, without: () => ({ settings: undefined, name: 'Repo' }) },
    });
    const worker = { started: true, autonomy: 'ask' as const, appendSystemPrompt: 'the brief' };
    /** a message waits already while the session opens */
    const waiting = async (r: Rig, more: object = {}): Promise<(string | undefined)[]> => {
      await turn(r, r.m.create(identity, { ...worker, ...more }).id, 'your item');
      return r.t.sent.map((f) => f.method as string).filter((m) => ['session/new', 'session/load', 'session/set_title', 'session/prompt'].includes(m));
    };
    const first = rig({ provider });
    expect(await waiting(first)).toEqual(['session/new', 'session/set_title', 'session/prompt']);
    const resumeSessionId = ofType(first, 'conversation')[0].id;
    expect(await waiting(rig({ provider }), { resumeSessionId })).toEqual(['session/load', 'session/set_title', 'session/prompt']);
    // moved here, or its conversation is gone: a new one is opened in its place
    expect(await waiting(rig({ provider }), { resumeSessionId: 'gone' })).toEqual(['session/load', 'session/new', 'session/set_title', 'session/prompt']);
  });

  it('carries the Session Bus as a stdio server in mcpServers', async () => {
    const r = rig();
    const host: McpAttachmentHost = {
      attachSession: (sid) => ({
        command: 'C:/app/electron.exe',
        args: ['bus.js', '--session', sid],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }),
      releaseSession: () => {},
    };
    const id = await open(r, {
      mcpConfigFor: (sid) => r.provider.capabilities!.mcp!.configFor(sid, host) ?? undefined,
    });
    const params = sentMethod(r, 'session/new')[0].params as Obj;
    expect(params.mcpServers).toEqual([
      {
        name: BUS_SERVER_NAME,
        command: 'C:/app/electron.exe',
        args: ['bus.js', '--session', id],
        env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }],
      },
    ]);
    await turn(r, id, '!mcp');
    expect(texts(r, 'assistant').at(-1)).toBe(`MCP: ${BUS_SERVER_NAME}`);
  });

  it('a prompt sent before the session is open is queued, then sent', async () => {
    const r = rig();
    const rec = r.m.create(identity);
    expect(r.m.submitPrompt(rec.id, 'early bird')).toBe(true);
    expect(sentMethod(r, 'session/prompt')).toHaveLength(0);
    await until(() => turnEnds(r).length > 0, 'the queued turn');
    expect(texts(r, 'assistant').at(-1)).toBe('ACP reply to: early bird');
  });

  it('runs the named auth method on "Authentication required", then opens', async () => {
    const r = rig({ requireAuth: true });
    await open(r);
    expect(sentMethod(r, 'authenticate')[0].params).toEqual({
      methodId: 'fake-login',
    });
    expect(sentMethod(r, 'session/new')).toHaveLength(2);
  });

  it('with no auth method named, says it is not signed in and refuses prompts (fail-open)', async () => {
    const r = rig({ requireAuth: true, authMethodId: null });
    const rec = r.m.create(identity);
    expect(r.m.submitPrompt(rec.id, 'hello')).toBe(true); // queued before the answer
    await until(() => turnEnds(r).length > 0, 'the owed turn end');
    expect(turnEnds(r)[0]).toMatchObject({ failed: true });
    expect(texts(r, 'assistant').join('\n')).toMatch(/Test ACP is not signed in: Authentication required/);
    expect(sentMethod(r, 'authenticate')).toHaveLength(0);
    expect(r.m.submitPrompt(rec.id, 'again')).toBe(false);
  });
});

describe('a full turn', () => {
  it('streams message chunks into one reply, then ends the turn with usage', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, 'hello there');
    // the user's own prompt (ACP does not echo it: the loopback does)
    expect(texts(r, 'user')).toEqual(['hello there']);
    const kinds = r.events.map((e) => e.ev.type);
    expect(kinds).toContain('chunk-open');
    expect(
      ofType(r, 'chunk')
        .map((c) => c.text)
        .join('')
    ).toBe('ACP reply to: hello there');
    expect(texts(r, 'assistant')).toEqual(['ACP reply to: hello there']);
    expect(turnEnds(r)).toEqual([{ type: 'turn-end', failed: false, label: 'acp:end_turn' }]);
    expect(ofType(r, 'usage')[0]).toEqual({
      type: 'usage',
      inputTokens: 1000,
      outputTokens: 100,
      cacheReadTokens: 100,
      cacheWriteTokens: 0,
      thinkingTokens: 0,
      model: 'fake-large',
    });
    // and the status went working -> idle
    expect(r.m.get(id)?.status).toBe('done');
    expect(ofType(r, 'activity').length).toBeGreaterThan(0);
  });

  it('thought chunks become a thinking block before the reply', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, '!think');
    expect(texts(r, 'thinking')).toEqual(['Thinking about it.']);
  });

  it('a shell tool call is a tool block whose result is what it printed and the exit code', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, '!tool');
    const blocks = blocksOf(r);
    const tool = blocks.find(
      (b): b is Extract<BlockIntent, { t: 'block' }> => b.t === 'block' && b.block.kind === 'tool'
    );
    expect(tool?.block.tool).toMatchObject({
      name: 'echo fake-tool',
      category: 'shell',
      summary: 'echo fake-tool',
    });
    const result = blocks.find((b): b is Extract<BlockIntent, { t: 'tool-result' }> => b.t === 'tool-result');
    expect(result).toMatchObject({
      toolUseId: tool?.toolUseId,
      out: 'fake-tool\nExit code 0',
    });
    expect(result?.failed).toBeUndefined();
    expect(texts(r, 'assistant').at(-1)).toBe('TOOL DONE');
  });

  it('an edit tool call carries its diff', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, '!edit');
    const tool = blocksOf(r).find(
      (b): b is Extract<BlockIntent, { t: 'block' }> => b.t === 'block' && b.block.kind === 'tool'
    );
    expect(tool?.block.tool).toMatchObject({
      category: 'edit',
      oldString: 'old line',
      newString: 'new line',
    });
  });

  it('a plan is a todos block', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, '!plan');
    const todos = blocksOf(r).find(
      (b): b is Extract<BlockIntent, { t: 'block' }> => b.t === 'block' && b.block.kind === 'todos'
    );
    expect(todos?.block.todos).toEqual([
      { content: 'Read the code', status: 'completed' },
      { content: 'Write the fix', status: 'in_progress' },
    ]);
  });
});

describe('permissions', () => {
  async function asked(r: Rig): Promise<{ id: string; requestId: string }> {
    const id = await open(r);
    expect(r.m.submitPrompt(id, '!ask')).toBe(true);
    await until(() => ofType(r, 'permission-request').length > 0, 'the permission request');
    const req = ofType(r, 'permission-request')[0];
    expect(r.m.get(id)?.status).toBe('needs-permission');
    return { id, requestId: req.requestId };
  }

  it('the request id 0 is honoured, and allow answers allow_once by its optionId', async () => {
    const r = rig();
    const { id, requestId } = await asked(r);
    expect(requestId).toBe('0');
    expect(ofType(r, 'permission-request')[0]).toMatchObject({
      tool: 'Run command',
      displayName: 'Run command',
      input: { command: 'Set-Content probe.txt hello' },
    });
    expect(
      r.m.answerPermission(id, requestId, {
        behavior: 'allow',
        updatedInput: {},
      })
    ).toBe(true);
    await until(() => turnEnds(r).length > 0, 'the turn');
    const answer = r.t.sent.find((f) => f.id === 0 && 'result' in f);
    // the NUMBER 0 back, not the string the event carried
    expect(answer).toEqual({
      jsonrpc: '2.0',
      id: 0,
      result: { outcome: { outcome: 'selected', optionId: 'allow_once' } },
    });
    expect(texts(r, 'assistant').at(-1)).toBe('ASK ALLOWED');
    expect(turnEnds(r)[0]).toMatchObject({
      failed: false,
      label: 'acp:end_turn',
    });
  });

  it('deny answers reject_once by its optionId; the cancelled turn is not an error', async () => {
    const r = rig();
    const { id, requestId } = await asked(r);
    expect(r.m.answerPermission(id, requestId, { behavior: 'deny', message: 'no' })).toBe(true);
    await until(() => turnEnds(r).length > 0, 'the turn');
    expect(r.t.sent.find((f) => f.id === 0 && 'result' in f)?.result).toEqual({
      outcome: { outcome: 'selected', optionId: 'cancel' },
    });
    const result = blocksOf(r).find((b): b is Extract<BlockIntent, { t: 'tool-result' }> => b.t === 'tool-result');
    expect(result?.failed).toBe(true);
    expect(turnEnds(r)[0]).toEqual({
      type: 'turn-end',
      failed: false,
      label: 'acp:cancelled',
    });
    expect(ofType(r, 'usage')).toHaveLength(0); // usage: null on a rejected turn
  });

  // Issue 2155. Each kind on its own: `acp-question.test.ts`. Here, that the
  // engine hands the question the report that came before it.
  it.each([
    ['network', 'https network access to example.test', 'https access to example.test'],
    ['tool', 'tracker: close_ticket', undefined],
    ['files', 'Edit files', 'update C:/tmp/fake/a.txt'],
  ])('a %s question reaches the user with all it said', async (kind, tool, reason) => {
    const r = rig();
    const id = await open(r);
    expect(r.m.submitPrompt(id, `!ask-${kind}`)).toBe(true);
    await until(() => ofType(r, 'permission-request').length > 0, 'the question');
    const q = ofType(r, 'permission-request')[0];
    expect(q.tool).toBe(tool);
    if (reason) expect(q.reason).toContain(reason);
    expect(Object.keys(q.input).length).toBeGreaterThan(0);
  });

  it('an answer to a request nobody holds is refused, not sent', async () => {
    const r = rig();
    const id = await open(r);
    expect(r.m.answerPermission(id, '42', { behavior: 'allow', updatedInput: {} })).toBe(false);
  });
});

describe('cancel', () => {
  it('Stop sends session/cancel and the turn ends cancelled', async () => {
    const r = rig();
    const id = await open(r);
    expect(r.m.submitPrompt(id, '!cancel-slow')).toBe(true);
    await until(() => ofType(r, 'chunk').length > 2, 'some ticks');
    expect(r.m.interrupt(id)).toBe(true);
    await until(() => turnEnds(r).length > 0, 'the cancelled turn');
    expect(sentMethod(r, 'session/cancel')[0]).toEqual({
      jsonrpc: '2.0',
      method: 'session/cancel',
      params: { sessionId: ofType(r, 'conversation')[0].id },
    });
    expect(turnEnds(r)[0]).toMatchObject({
      failed: false,
      label: 'acp:cancelled',
    });
    // the partial reply is kept
    expect(texts(r, 'assistant').at(-1)).toMatch(/^tick 1 tick 2/);
  });

  it('Stop while a permission is held answers it cancelled and withdraws it', async () => {
    const r = rig();
    const id = await open(r);
    r.m.submitPrompt(id, '!ask');
    await until(() => ofType(r, 'permission-request').length > 0, 'the request');
    expect(r.m.interrupt(id)).toBe(true);
    expect(ofType(r, 'permission-withdrawn')).toEqual([{ type: 'permission-withdrawn', requestId: '0' }]);
    expect(r.t.sent.find((f) => f.id === 0 && 'result' in f)?.result).toEqual({
      outcome: { outcome: 'cancelled' },
    });
    await until(() => turnEnds(r).length > 0, 'the turn');
    expect(turnEnds(r)[0]).toMatchObject({
      label: 'acp:cancelled',
      failed: false,
    });
  });
});

describe('fail-open', () => {
  it('a prompt the agent fails ends the turn failed, with the agent’s words on screen', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, '!error');
    expect(turnEnds(r)[0]).toMatchObject({ failed: true, label: 'acp:error' });
    expect(texts(r, 'assistant').at(-1)).toBe('Test ACP reported an error: fake agent failure (scripted by !error)');
    // and the session carries on
    await turn(r, id, 'still here?');
    expect(texts(r, 'assistant').at(-1)).toBe('ACP reply to: still here?');
  });

  it('an unknown update variant, an extension notification and a non-JSON line are skipped; reported once each', async () => {
    const r = rig();
    const reported: string[] = [];
    const id = await open(r);
    // reach the translator's onUnknown through the manager's log
    const engine = r.provider.sessionFor(id)!;
    engine.setHooks({ onUnknown: (k) => reported.push(k) });
    await turn(r, id, '!unknown');
    await turn(r, id, '!unknown');
    expect(texts(r, 'assistant').filter((t) => t === 'UNKNOWN SURVIVED')).toHaveLength(2);
    expect(reported.sort()).toEqual(['notification:_fake/extension', 'session/update:fake_future_variant']);
  });

  it('a frame that is not JSON-RPC is skipped, once reported', () => {
    const p = createAcpProvider({ id: 'x', displayName: 'X', command: 'x' });
    const reported: string[] = [];
    const translate = p.capabilities!.events!.createTranslator({ onUnknown: (k) => reported.push(k) }, { id: 's' });
    expect(translate({ hello: 'world' })).toEqual([]);
    expect(translate({ also: 'not' })).toEqual([]);
    expect(reported).toEqual(['malformed frame']);
    expect(classify({ jsonrpc: '2.0', id: 0, result: {} })).toEqual({
      kind: 'response',
      id: 0,
      result: {},
    });
  });

  it('fs/* is refused -32601: v1 offers the agent no file access', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, '!fs');
    expect(r.t.sent.find((f) => f.id === 0 && 'error' in f)).toMatchObject({
      error: { code: -32601 },
    });
    expect(texts(r, 'assistant').at(-1)).toBe('FS REFUSED -32601');
  });

  it('a dead agent ends the session as a dead CLI does, and controls answer session-gone', async () => {
    const r = rig();
    const id = await open(r);
    r.t.exit(1);
    expect(r.m.get(id)?.status).toBe('crashed');
    r.m.remove(id);
    await expect(r.m.listModels(id)).resolves.toMatchObject({
      ok: false,
      reason: 'session-gone',
    });
  });
});

// Issue 2155: a prompt is drawn when it is sent, so one that never is has no
// other place on the card than the one these put it in.
describe('a message that waited and is never sent', () => {
  it('Stop while the session is still opening: the message does not go out later, the card is not left working, and its text is on the card', async () => {
    const r = rig();
    const id = r.m.create(identity).id;
    expect(r.m.submitPrompt(id, 'typed early')).toBe(true);
    expect(r.m.get(id)?.status).toBe('working');
    expect(r.m.interrupt(id)).toBe(true);
    expect(turnEnds(r)).toEqual([{ type: 'turn-end', failed: false, label: 'acp:cancelled' }]);
    expect(r.m.get(id)?.status).not.toBe('working');
    expect(notSent(r)).toEqual(['typed early']);
    // ...and the session still opens, and takes the next one
    await until(() => ofType(r, 'commands').length > 0, 'the session to open');
    await turn(r, id, 'the next one');
    expect(sentMethod(r, 'session/prompt').map((f) => JSON.stringify(f.params))).toEqual([expect.stringContaining('the next one')]);
    expect(notSent(r)).toEqual(['typed early']);
  });

  it('Stop during a turn: the message queued behind it is on the card', async () => {
    const r = rig();
    const id = await open(r);
    r.m.submitPrompt(id, '!ask');
    await until(() => ofType(r, 'permission-request').length > 0, 'the turn to be busy');
    r.m.submitPrompt(id, 'behind it');
    expect(r.m.interrupt(id)).toBe(true);
    await until(() => turnEnds(r).length > 0, 'the turn to end');
    expect(sentMethod(r, 'session/prompt')).toHaveLength(1);
    expect(notSent(r)).toEqual(['behind it']);
  });

  it('a refused switch: the message is on the card', async () => {
    const r = rig({ provider: withModes('a-retired-mode') });
    const id = await open(r, { autonomy: 'full-auto' });
    const set = r.m.setMode(id, 'ask');
    r.m.submitPrompt(id, 'waited for ask');
    await set;
    await until(() => turnEnds(r).length > 0, 'the owed turn end');
    expect(sentMethod(r, 'session/prompt')).toHaveLength(0);
    expect(notSent(r)).toEqual(['waited for ask']);
  });

  it('a refused open mode: the message is on the card', async () => {
    const r = rig({ provider: withModes('a-retired-mode') });
    const id = r.m.create(identity, { autonomy: 'ask' }).id;
    r.m.submitPrompt(id, 'first words');
    await until(() => turnEnds(r).length > 0, 'the owed turn end');
    expect(sentMethod(r, 'session/prompt')).toHaveLength(0);
    expect(notSent(r)).toEqual(['first words']);
  });

  it('the process exits: every message is on the card, in order, in the conversation the app reads', () => {
    const r = rig();
    const feed = new StreamFeed();
    r.m.onEngineEvent((sid, ev) => feed.ingest(sid, ev));
    // as `sessions/ipc.ts` wires it
    r.m.onSessionExit((e) => r.m.forgetControls(e.sessionId));
    const id = r.m.create(identity).id;
    r.m.submitPrompt(id, 'one');
    r.m.submitPrompt(id, 'two');
    r.t.exit(1);
    expect(feed.blocks(id).filter((b) => b.notSent).map((b) => b.text)).toEqual(['one', 'two']);
    expect(r.m.get(id)?.status).toBe('crashed');
    // once: the card is closed later
    r.m.remove(id);
    expect(notSent(r)).toEqual(['one', 'two']);
  });

  it('...but a card that is being closed is told nothing: it would keep a conversation nobody can close', () => {
    const r = rig();
    const id = r.m.create(identity).id;
    r.m.submitPrompt(id, 'one');
    const before = r.events.length;
    r.m.forgetControls(id);
    r.m.remove(id);
    expect(r.events.slice(before)).toEqual([]);
  });

  it('is kept whole, and says what was attached', () => {
    const r = rig();
    const id = r.m.create(identity).id;
    const long = 'x'.repeat(DISPLAY_CAPS.text + 5_000) + ' the end';
    r.m.submitPrompt(id, long);
    r.m.submitPrompt(id, '', [
      { kind: 'image', mediaType: 'image/png', data: 'AAAA' },
      { kind: 'text', title: 'a.md', text: 'a' },
    ]);
    r.m.interrupt(id);
    expect(notSent(r)[0]).toBe(long);
    const last = blocksOf(r).at(-1);
    expect(last).toMatchObject({ t: 'block', block: { kind: 'user', text: '', notSent: true, attachments: { images: 1, documents: 1 } } });
  });
});

describe('models, effort, mode, context', () => {
  it('lists and switches the model through configOptions; the reply is the truth', async () => {
    const r = rig();
    const id = await open(r);
    await expect(r.m.listModels(id)).resolves.toEqual({
      ok: true,
      response: {
        models: [
          {
            value: 'fake-large',
            displayName: 'Fake Large',
            description: 'The thorough one',
          },
          {
            value: 'fake-small',
            displayName: 'Fake Small',
            description: 'Fast and affordable',
          },
        ],
      },
    });
    await expect(r.m.setModel(id, 'fake-small')).resolves.toMatchObject({
      ok: true,
    });
    expect(sentMethod(r, 'session/set_config_option').at(-1)?.params).toMatchObject({
      configId: 'model',
      value: 'fake-small',
    });
    expect(ofType(r, 'model').at(-1)).toEqual({
      type: 'model',
      id: 'fake-small',
    });
    await expect(r.m.setModel(id, 'no-such-model')).resolves.toMatchObject({
      ok: false,
      reason: 'refused',
    });
    await expect(r.m.setModel(id, '')).resolves.toMatchObject({
      ok: false,
      reason: 'invalid',
    });
  });

  it('reads and sets effort', async () => {
    const r = rig();
    const id = await open(r);
    await expect(r.m.effort(id)).resolves.toEqual({
      ok: true,
      response: {
        effort: 'medium',
        levels: ['low', 'medium', 'high'],
        model: 'fake-large',
      },
    });
    await expect(r.m.setEffort(id, 'high')).resolves.toEqual({
      ok: true,
      response: { effort: 'high' },
    });
    await expect(r.m.effort(id)).resolves.toMatchObject({
      response: { effort: 'high' },
    });
  });

  it('switches the mode LIVE, and the agent is really in it', async () => {
    const r = rig();
    const id = await open(r);
    await expect(r.m.setMode(id, 'plan')).resolves.toMatchObject({ ok: true });
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'plan' });
    await turn(r, id, '!mode');
    expect(texts(r, 'assistant').at(-1)).toBe('MODE: read-only');
  });

  it('two host modes on ONE agent mode: the chip keeps the card choice, not the first match (#1290)', async () => {
    // Codex's shape: ask and auto-edit both mean `workspace-write`. Here
    // ask and auto-edit both mean the fake's `default`.
    const p = createAcpProvider({
      id: 'test-acp',
      displayName: 'Test ACP',
      command: 'agent',
      modeMap: { ask: 'default', plan: 'read-only', 'auto-edit': 'default', 'full-auto': 'yolo' },
    });
    const r = rig({ provider: p });
    const rec = r.m.create(identity, { autonomy: 'auto-edit' });
    await until(() => ofType(r, 'conversation').length > 0 && ofType(r, 'commands').length > 0, 'open');
    // the fake opens in `default`, so the readback must say auto-edit, not ask
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'auto-edit' });
    await expect(r.m.setMode(rec.id, 'plan')).resolves.toMatchObject({ ok: true });
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'plan' });
    await expect(r.m.setMode(rec.id, 'ask')).resolves.toMatchObject({ ok: true });
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'ask' });
    await expect(r.m.setMode(rec.id, 'auto-edit')).resolves.toMatchObject({ ok: true });
    // the same agent mode as ask, and the chip follows the card, not the map order
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'auto-edit' });
    await turn(r, rec.id, '!mode');
    expect(texts(r, 'assistant').at(-1)).toBe('MODE: default');
  });

  // Issue 2155: the mode decides who approves, so it is never assumed.
  it('the mode is SENT on open even when the agent already names it, new and reopened (issue 2155)', async () => {
    const r = rig({ provider: withModes('default') });
    const first = await open(r, { autonomy: 'ask' });
    await turn(r, first, 'hello');
    const modes = (x: Rig) =>
      sentMethod(x, 'session/set_config_option').map((f) => [(f.params as Obj).configId, (f.params as Obj).value]);
    // the fake opens in `default`, which is what ask means here
    expect(modes(r)).toEqual([['mode', 'default']]);
    const conversation = ofType(r, 'conversation')[0].id;
    r.m.remove(first);

    const r2 = rig({ provider: withModes('default') });
    const second = r2.m.create(identity, { resumeSessionId: conversation, autonomy: 'ask' }).id;
    await until(() => ofType(r2, 'conversation').length > 0, 'the load');
    await turn(r2, second, 'again');
    expect(sentMethod(r2, 'session/load')).toHaveLength(1);
    expect(modes(r2)).toEqual([['mode', 'default']]);
  });

  it('a mode the agent refuses: the session does not open, says why, and no prompt is sent (issue 2155)', async () => {
    const r = rig({ provider: withModes('a-retired-mode') });
    const rec = r.m.create(identity, { autonomy: 'ask' });
    await until(() => texts(r, 'system').length + texts(r, 'notice').length + blocksOf(r).length > 0, 'the notice');
    expect(JSON.stringify(blocksOf(r))).toMatch(/did not switch to the mode this session asked for \(unknown mode a-retired-mode\)/);
    r.m.submitPrompt(rec.id, 'hello');
    await expect(r.m.setModel(rec.id, 'fake-small')).resolves.toMatchObject({ ok: false });
    expect(sentMethod(r, 'session/prompt')).toHaveLength(0);
  });

  it('...but full-auto carries on in the mode it has, which asks more and not less, and the chip says so', async () => {
    const r = rig({ provider: withModes('default', 'a-retired-mode') });
    const id = await open(r, { autonomy: 'full-auto' });
    await turn(r, id, '!mode');
    expect(texts(r, 'assistant').at(-1)).toBe('MODE: default');
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'ask' });
  });

  it('a plan card is never reported as the mode the agent happened to open in (issue 2155)', async () => {
    const r = rig({ provider: withModes('default') });
    const id = await open(r, { autonomy: 'plan' });
    await turn(r, id, '!mode');
    expect(texts(r, 'assistant').at(-1)).toBe('MODE: read-only');
    expect(new Set(ofType(r, 'mode').map((e) => e.mode))).toEqual(new Set(['plan']));
  });

  // ...and it is in force BEFORE a prompt that waits (issue 2155).
  const last = (r: Rig) => texts(r, 'assistant').at(-1);
  const setsAndPrompts = (r: Rig) =>
    r.t.sent.flatMap((f) => {
      const p = f.params as Obj | undefined;
      if (f.method === 'session/prompt') return ['prompt'];
      return f.method === 'session/set_config_option' && p?.configId === 'mode' ? [String(p.value)] : [];
    });

  it('a mode picked while the session opens is the one it opens in, before the prompt that waits', async () => {
    const r = rig();
    const id = r.m.create(identity, { autonomy: 'full-auto' }).id;
    const set = r.m.setMode(id, 'ask');
    expect(r.m.submitPrompt(id, '!mode')).toBe(true);
    await until(() => turnEnds(r).length > 0, 'the turn');
    expect(last(r)).toBe('MODE: default');
    expect(setsAndPrompts(r)).toEqual(['default', 'prompt']); // never yolo
    await expect(set).resolves.toMatchObject({ ok: true });
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'ask' });
  });

  it('...picked after the open mode went out: the prompt waits for the second one too', async () => {
    const r = rig();
    const id = r.m.create(identity, { autonomy: 'full-auto' }).id;
    expect(r.m.submitPrompt(id, '!mode')).toBe(true);
    // at the very moment the open mode is sent, before its answer
    const push = r.t.sent.push.bind(r.t.sent);
    r.t.sent.push = (...frames) => {
      const n = push(...frames);
      if (setsAndPrompts(r).join() === 'yolo' && frames[0].method === 'session/set_config_option') void r.m.setMode(id, 'plan');
      return n;
    };
    await until(() => turnEnds(r).length > 0, 'the turn');
    expect(last(r)).toBe('MODE: read-only');
    expect(setsAndPrompts(r)).toEqual(['yolo', 'read-only', 'prompt']);
  });

  it('...and refused: the session does not open, so the prompt never runs in the looser one', async () => {
    const r = rig({ provider: withModes('a-retired-mode') });
    const id = r.m.create(identity, { autonomy: 'full-auto' }).id;
    const set = r.m.setMode(id, 'ask');
    expect(r.m.submitPrompt(id, 'hello')).toBe(true);
    await expect(set).resolves.toMatchObject({ ok: false });
    expect(sentMethod(r, 'session/prompt')).toHaveLength(0);
    expect(turnEnds(r)).toEqual([{ type: 'turn-end', failed: true, label: 'acp:session-failed' }]);
  });

  it('one sent as a turn ends goes behind one that waits already (issue 2345)', async () => {
    const r = rig();
    const id = await open(r);
    expect(r.m.queuesPrompts(id)).toBe(true);
    r.m.onEngineEvent((_s, ev) => {
      if (ev.type === 'turn-end' && turnEnds(r).length === 1) r.m.submitPrompt(id, 'the third');
    });
    r.m.submitPrompt(id, 'the first');
    r.m.submitPrompt(id, 'the second');
    await until(() => turnEnds(r).length === 3, 'all three');
    expect(texts(r, 'user')).toEqual(['the first', 'the second', 'the third']);
  });

  it('a mode changed between two queued prompts is in force for the second', async () => {
    const r = rig();
    const id = await open(r, { autonomy: 'full-auto' });
    expect(r.m.submitPrompt(id, '!ask')).toBe(true);
    await until(() => ofType(r, 'permission-request').length > 0, 'the first turn to be busy');
    void r.m.setMode(id, 'ask');
    expect(r.m.submitPrompt(id, '!mode')).toBe(true);
    r.m.answerPermission(id, ofType(r, 'permission-request')[0].requestId, { behavior: 'allow', updatedInput: {} });
    await until(() => turnEnds(r).length > 1, 'both turns');
    expect(last(r)).toBe('MODE: default');
  });

  it('a prompt sent right after the switch waits for its answer', async () => {
    const r = rig();
    const id = await open(r, { autonomy: 'full-auto' });
    void r.m.setMode(id, 'plan');
    void r.m.setMode(id, 'ask'); // the last one counts
    await turn(r, id, '!mode');
    expect(last(r)).toBe('MODE: default');
    expect(setsAndPrompts(r)).toEqual(['yolo', 'read-only', 'default', 'prompt']);
  });

  it('a switch refused in an open session: a waiting prompt is dropped, not run in the looser mode, and it is said', async () => {
    const r = rig({ provider: withModes('a-retired-mode') });
    const id = await open(r, { autonomy: 'full-auto' });
    const set = r.m.setMode(id, 'ask');
    expect(r.m.submitPrompt(id, 'hello')).toBe(true);
    await expect(set).resolves.toMatchObject({ ok: false });
    await until(() => turnEnds(r).length > 0, 'the owed turn end');
    expect(sentMethod(r, 'session/prompt')).toHaveLength(0);
    expect(turnEnds(r)[0]).toEqual({ type: 'turn-end', failed: true, label: 'acp:mode-refused' });
    expect(last(r)).toMatch(/did not switch to the mode you picked \(unknown mode a-retired-mode\).*was dropped/);
    // the chip says what it is really in, and the next prompt is the user's own choice
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'full-auto' });
    await turn(r, id, '!mode');
    expect(last(r)).toBe('MODE: yolo');
  });

  it('...but a refused switch to a LOOSER mode lets the prompt run in the stricter one', async () => {
    const r = rig({ provider: withModes('default', 'a-retired-mode') });
    const id = await open(r, { autonomy: 'plan' });
    void r.m.setMode(id, 'full-auto');
    await turn(r, id, '!mode');
    expect(last(r)).toBe('MODE: read-only');
  });

  it('the context meter reads the last usage_update', async () => {
    const r = rig();
    const id = await open(r);
    await expect(r.m.contextUsage(id)).resolves.toMatchObject({
      ok: false,
      reason: 'refused',
    });
    await turn(r, id, 'hi');
    await expect(r.m.contextUsage(id)).resolves.toEqual({
      ok: true,
      response: {
        percentage: 1,
        totalTokens: 1200,
        maxTokens: 100000,
        autoCompactAt: null,
      },
    });
  });
});

describe('session/load', () => {
  it('replays the history and RE-APPLIES model, effort and mode (load resets them)', async () => {
    const r = rig();
    const first = await open(r);
    await r.m.setModel(first, 'fake-small');
    await r.m.setEffort(first, 'high');
    await turn(r, first, 'remember me');
    const conversation = ofType(r, 'conversation')[0].id;
    r.m.remove(first);

    // the SAME provider (its memory), a new agent process
    const r2 = rig({ provider: r.provider });
    const second = r2.m.create(identity, {
      resumeSessionId: conversation,
      autonomy: 'plan',
    }).id;
    await until(() => ofType(r2, 'conversation').length > 0, 'the load');
    expect(sentMethod(r2, 'session/load')[0].params).toMatchObject({
      sessionId: conversation,
      cwd: 'C:/tmp/acp',
    });
    expect(sentMethod(r2, 'session/new')).toHaveLength(0);
    // the replay: the old prompt and the old reply, as history (no activity)
    expect(texts(r2, 'user')).toEqual(['remember me']);
    expect(texts(r2, 'assistant')).toEqual(['ACP reply to: remember me']);
    expect(ofType(r2, 'activity')).toHaveLength(0);
    await turn(r2, second, '!state');
    const sets = sentMethod(r2, 'session/set_config_option').map((f) => (f.params as Obj).configId);
    expect(sets.sort()).toEqual(['mode', 'model', 'reasoning_effort']);
    expect(texts(r2, 'assistant').at(-1)).toBe('STATE: model=fake-small effort=high mode=read-only');
    expect(ofType(r2, 'conversation').map((c) => c.id)).toEqual([conversation]);
  });

  // #1317: the provider's memory dies with the process. What survives a
  // restart is what the HOST kept from the `settings` event, handed back in
  // `resumeSettings` — so the engine re-applies it from a FRESH provider.
  it('asks the host to keep model and effort, with the conversation they belong to', async () => {
    const r = rig();
    const id = await open(r);
    const conversation = ofType(r, 'conversation')[0].id;
    await r.m.setModel(id, 'fake-small');
    await until(() => ofType(r, 'settings').length > 0, 'the model settings event');
    expect(ofType(r, 'settings').at(-1)).toEqual({ type: 'settings', conversation, model: 'fake-small' });
    await r.m.setEffort(id, 'high');
    await until(() => ofType(r, 'settings').length > 1, 'the effort settings event');
    // the WHOLE entry each time, never half of it
    expect(ofType(r, 'settings').at(-1)).toEqual({ type: 'settings', conversation, model: 'fake-small', effort: 'high' });
    // a refused set keeps nothing
    await r.m.setModel(id, 'no-such-model');
    expect(ofType(r, 'settings')).toHaveLength(2);
  });

  it('re-applies what the host kept, in a FRESH provider (an app restart)', async () => {
    const r = rig();
    const first = await open(r);
    await r.m.setModel(first, 'fake-small');
    await r.m.setEffort(first, 'high');
    await turn(r, first, 'remember me');
    const conversation = ofType(r, 'conversation')[0].id;
    const kept = ofType(r, 'settings').at(-1)!;
    r.m.remove(first);

    // a NEW provider: nothing in its memory, as after a relaunch
    const r2 = rig();
    const second = r2.m.create(identity, {
      resumeSessionId: conversation,
      resumeSettings: { model: kept.model, effort: kept.effort },
      autonomy: 'plan',
    }).id;
    await until(() => ofType(r2, 'conversation').length > 0, 'the load');
    await turn(r2, second, '!state');
    expect(texts(r2, 'assistant').at(-1)).toBe('STATE: model=fake-small effort=high mode=read-only');
    // ...and a later set adds to what was kept rather than replacing it
    await r2.m.setModel(second, 'fake-large');
    await until(() => ofType(r2, 'settings').length > 0, 'the settings event');
    expect(ofType(r2, 'settings').at(-1)).toEqual({ type: 'settings', conversation, model: 'fake-large', effort: 'high' });
  });

  it('a kept model the agent now refuses is not kept again; the rest still applies', async () => {
    const r = rig();
    const first = await open(r);
    await turn(r, first, 'remember me');
    const conversation = ofType(r, 'conversation')[0].id;
    r.m.remove(first);
    const r2 = rig();
    const second = r2.m.create(identity, {
      resumeSessionId: conversation,
      resumeSettings: { model: 'a-retired-model', effort: 'high' },
      autonomy: 'plan',
    }).id;
    await until(() => ofType(r2, 'conversation').length > 0, 'the load');
    await turn(r2, second, '!state');
    expect(texts(r2, 'assistant').at(-1)).toBe('STATE: model=fake-large effort=high mode=read-only');
    await r2.m.setEffort(second, 'low');
    await until(() => ofType(r2, 'settings').length > 0, 'the settings event');
    // the retired id is gone from what the card is asked to keep
    expect(ofType(r2, 'settings').at(-1)).toEqual({ type: 'settings', conversation, effort: 'low' });
  });

  it('without kept settings a fresh provider leaves the agent defaults (today’s behaviour)', async () => {
    const r = rig();
    const first = await open(r);
    await r.m.setModel(first, 'fake-small');
    await turn(r, first, 'remember me');
    const conversation = ofType(r, 'conversation')[0].id;
    r.m.remove(first);
    const r2 = rig();
    const second = r2.m.create(identity, { resumeSessionId: conversation, autonomy: 'plan' }).id;
    await until(() => ofType(r2, 'conversation').length > 0, 'the load');
    await turn(r2, second, '!state');
    expect(texts(r2, 'assistant').at(-1)).not.toMatch(/model=fake-small/);
    expect(sentMethod(r2, 'session/set_config_option').map((f) => (f.params as Obj).configId)).toEqual(['mode']);
  });

  it('a conversation the agent cannot load falls back to a new one', async () => {
    const r = rig();
    r.m.create(identity, {
      resumeSessionId: '00000000-0000-4000-8000-000000000000',
    });
    await until(() => ofType(r, 'conversation').length > 0, 'the fallback');
    expect(sentMethod(r, 'session/load')).toHaveLength(1);
    expect(sentMethod(r, 'session/new')).toHaveLength(1);
    expect(ofType(r, 'conversation')[0].id).not.toBe('00000000-0000-4000-8000-000000000000');
    // and it is SAID: the card's history did not silently vanish
    expect(texts(r, 'assistant').join('\n')).toMatch(/could not reopen the previous conversation .*this is a new one/);
  });
});

describe('plan limits beside the engine (#1290)', () => {
  const WINDOWS = [
    { id: 'primary', label: '5-hour', usedPercent: 9, windowMinutes: 300, resetsAt: '2026-10-17T00:44:09.000Z' },
    { id: 'secondary', label: 'weekly', usedPercent: 12, windowMinutes: 10080 },
  ];
  const withLimits = (limits: () => Promise<typeof WINDOWS | undefined>) =>
    createAcpProvider({ id: 'test-acp', displayName: 'Test ACP', command: 'agent', modeMap: FAKE_ACP_MODE_MAP, limits });

  it('reads them at ready and after every turn, and sends them as a TOKEN-FREE usage event', async () => {
    let calls = 0;
    const r = rig({
      provider: withLimits(() => {
        calls += 1;
        return Promise.resolve(WINDOWS);
      }),
    });
    const id = await open(r);
    await until(() => ofType(r, 'usage').length > 0, 'the ready read');
    expect(ofType(r, 'usage')[0]).toEqual({ type: 'usage', limits: WINDOWS });
    await turn(r, id, 'hi');
    await until(() => ofType(r, 'usage').filter((u) => u.limits).length >= 2, 'the after-turn read');
    expect(calls).toBe(2);
    // the turn's own usage carries tokens and no limits; the read carries limits and no tokens
    const kinds = ofType(r, 'usage').map((u) => (u.limits ? 'limits' : 'tokens'));
    expect(kinds).toEqual(['limits', 'tokens', 'limits']);
    // and the ledger keeps the tokens and takes the windows
    const ledger = new EventUsageLedger();
    let last;
    for (const u of ofType(r, 'usage')) last = ledger.absorb(id, u);
    expect(last).toMatchObject({ usage: { input: 1000, output: 100 }, limits: WINDOWS });
  });

  it('fail-open: a reader that rejects, throws or answers nothing sends nothing, and the turn is unaffected', async () => {
    for (const reader of [
      () => Promise.reject(new Error('down')),
      () => {
        throw new Error('sync');
      },
      () => Promise.resolve(undefined),
    ]) {
      const r = rig({ provider: withLimits(reader) });
      const id = await open(r);
      await turn(r, id, 'hi');
      await new Promise((res) => setTimeout(res, 20));
      expect(ofType(r, 'usage').filter((u) => u.limits)).toHaveLength(0);
      expect(texts(r, 'assistant').at(-1)).toBe('ACP reply to: hi');
    }
  });

  it('no reader, no limits (the fake and any "Something else" agent)', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, 'hi');
    expect(ofType(r, 'usage').filter((u) => u.limits)).toHaveLength(0);
  });
});

describe('the declaration', () => {
  it('an ACP session has approvals, interrupt, models, effort, context, modes (live) and commands — and no MCP', async () => {
    const r = rig();
    const id = await open(r);
    expect(r.m.controlsOf(id)).toEqual({
      ai: 'Test ACP',
      has: ['approvals', 'interrupt', 'models', 'effort', 'contextUsage', 'modes', 'slashCommands'],
    });
    const acp = r.provider.capabilities!.controls!.createControls({
      id: 'other',
      send: () => true,
    });
    expect(acp.modes && 'set' in acp.modes).toBe(true);
    expect(acp.mcp).toBeUndefined();
    // …and the other way round: Claude has MCP, and no live mode switch
    const claude = claudeControls.createControls({ id: 'c', send: () => true });
    expect(declaredControls(claude)).toContain('mcp');
    expect(claude.modes && 'set' in claude.modes).toBe(false);
    await expect(r.m.setMode(id, 'ask')).resolves.toMatchObject({ ok: true });
  });

  it('without a mode map, modes are declared with no live switch and nothing is ever sent', async () => {
    const p = createAcpProvider({
      id: 'test-acp',
      displayName: 'Test ACP',
      command: 'agent',
    });
    const r = rig({ provider: p });
    const id = await open(r);
    await expect(r.m.setMode(id, 'plan')).resolves.toMatchObject({
      ok: false,
      reason: 'unsupported',
    });
    expect(ofType(r, 'mode')).toHaveLength(0);
  });
});

describe('review of #1289: nothing is left stuck or silent', () => {
  it('an agent that never answers is failed on screen at the setup deadline, and the queued turn is settled', () => {
    vi.useFakeTimers();
    try {
      const looped: EngineEvent[] = [];
      const s = new AcpSession(
        's',
        { cwd: 'C:/tmp/acp', mcpServers: [] },
        { displayName: 'Mute', clientVersion: '0' },
        new Map()
      );
      const controls = s.controls();
      s.attach({ id: 's', send: () => true, loopback: (f) => looped.push(...s.translate(f)) });
      expect(controls.prompt?.('anyone there?', [])).toBe(true); // queued: the card is now working
      vi.advanceTimersByTime(SETUP_DEADLINE_MS + 1);
      expect(looped).toContainEqual({ type: 'turn-end', failed: true, label: 'acp:session-failed' });
      const said = looped
        .filter((e): e is MessageEvent => e.type === 'message')
        .flatMap((e) => e.derive(DISPLAY_CAPS, {}))
        .map((b) => (b.t === 'block' ? b.block.text : ''));
      expect(said).toContain('Mute did not open a session in time');
      expect(controls.prompt?.('again', [])).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // Issue 2155: `npx` downloads Codex before the agent can answer anything.
  describe('an agent that is downloaded on its first start', () => {
    const FIRST_RUN = { waitMs: 20 * 60_000, noticeAfterMs: 10_000, notice: 'Slow is being downloaded.' };
    function slow(over: Partial<AcpSessionConfig> = {}) {
      const looped: EngineEvent[] = [];
      const sent: Obj[] = [];
      const s = new AcpSession(
        's',
        { cwd: 'C:/tmp/acp', mcpServers: [] },
        { displayName: 'Slow', clientVersion: '0', firstRun: FIRST_RUN, ...over },
        new Map()
      );
      const controls = s.controls();
      s.attach({ id: 's', send: (f) => sent.push(f as Obj) > 0, loopback: (f) => looped.push(...s.translate(f)) });
      const answer = (method: string, result: Obj) =>
        looped.push(...s.translate({ jsonrpc: '2.0', id: sent.find((f) => f.method === method)?.id, result }));
      const said = () =>
        looped
          .filter((e): e is MessageEvent => e.type === 'message')
          .flatMap((e) => e.derive(DISPLAY_CAPS, {}))
          .map((b) => (b.t === 'block' ? b.block.text : ''));
      return { s, controls, looped, sent, answer, said };
    }
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it('takes longer than opening may, the card says so once, and the prompt that waited is sent', () => {
      const r = slow();
      expect(r.controls.prompt?.('hello', [])).toBe(true);
      vi.advanceTimersByTime(FIRST_RUN.noticeAfterMs - 1);
      expect(r.said()).toEqual([]);
      vi.advanceTimersByTime(10 * SETUP_DEADLINE_MS);
      expect(r.said()).toEqual(['Slow is being downloaded.']);
      r.answer('initialize', { protocolVersion: 1 });
      // opening still gets all of its own time
      vi.advanceTimersByTime(SETUP_DEADLINE_MS - 1);
      r.answer('session/new', { sessionId: 'c1' });
      return vi.advanceTimersByTimeAsync(0).then(() => {
        expect(r.sent.map((f) => f.method)).toEqual(['initialize', 'session/new', 'session/prompt']);
        expect(r.looped.some((e) => e.type === 'turn-end')).toBe(false);
      });
    });

    it('a quick start says nothing', () => {
      const r = slow();
      r.answer('initialize', { protocolVersion: 1 });
      vi.advanceTimersByTime(FIRST_RUN.noticeAfterMs + 1);
      expect(r.said()).toEqual([]);
    });

    it('a hang still ends, in the start and in the opening', () => {
      const r = slow();
      r.controls.prompt?.('hello', []);
      vi.advanceTimersByTime(FIRST_RUN.waitMs + 1);
      expect(r.said().at(-1)).toBe('Slow did not start within 20 minutes');
      expect(r.looped.at(-1)).toEqual({ type: 'turn-end', failed: true, label: 'acp:session-failed' });

      const r2 = slow();
      r2.answer('initialize', { protocolVersion: 1 });
      vi.advanceTimersByTime(SETUP_DEADLINE_MS + 1);
      expect(r2.said()).toEqual(['Slow did not open a session in time']);
    });

    it('a mode picked during a long download is still the mode it opens in', async () => {
      const r = slow({ modeMap: FAKE_ACP_MODE_MAP });
      const set = r.controls.modes?.set?.('plan');
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      r.answer('initialize', { protocolVersion: 1 });
      r.answer('session/new', { sessionId: 'c1', modes: { currentModeId: 'yolo', availableModes: [{ id: 'yolo' }, { id: 'read-only' }] } });
      expect(r.sent.at(-1)).toMatchObject({ method: 'session/set_mode', params: { modeId: 'read-only' } });
      r.answer('session/set_mode', {});
      await expect(set).resolves.toMatchObject({ ok: true });
    });
  });

  it('a session whose start the provider never saw refuses to open rather than guess a folder', async () => {
    const p = createAcpProvider({ id: 'x', displayName: 'X', command: 'x' });
    const sent: unknown[] = [];
    const looped: EngineEvent[] = [];
    const translate = p.capabilities!.events!.createTranslator({}, { id: 'orphan' });
    const controls = p.capabilities!.controls!.createControls({
      id: 'orphan',
      send: (f) => sent.push(f) > 0,
      loopback: (f) => looped.push(...translate(f)),
    });
    expect(sent).toEqual([]); // not even `initialize`
    expect(controls.prompt?.('hi', [])).toBe(false);
    await expect(controls.models!.list()).resolves.toMatchObject({ ok: false, reason: 'refused' });
  });

  it('a prompt typed while the agent is replying is drawn AFTER that reply', async () => {
    const r = rig();
    const id = await open(r);
    expect(r.m.submitPrompt(id, '!ask')).toBe(true);
    await until(() => ofType(r, 'permission-request').length > 0, 'the request');
    expect(r.m.submitPrompt(id, 'next one')).toBe(true); // queued behind the running turn
    expect(texts(r, 'user')).toEqual(['!ask']); // not drawn yet
    r.m.answerPermission(id, ofType(r, 'permission-request')[0].requestId, { behavior: 'allow', updatedInput: {} });
    await until(() => turnEnds(r).length > 1, 'both turns');
    const order = blocksOf(r)
      .filter((b): b is Extract<BlockIntent, { t: 'block' }> => b.t === 'block')
      .map((b) => `${b.block.kind}:${b.block.text ?? ''}`);
    expect(order.indexOf('user:next one')).toBeGreaterThan(order.indexOf('assistant:ASK ALLOWED'));
    expect(texts(r, 'assistant').at(-1)).toBe('ACP reply to: next one');
  });
});

// ── Groundwork for worker sessions on another AI (issue 2430) ───────────────

/** A private name, from some start. */
const PRIVATE = 'switchboard_0123456789abcdef';

/** An agent set up as Codex is: our tools approved in advance, under the private name. */
const likeCodex = (inherited?: string) =>
  createAcpProvider({
    id: 'test-acp',
    displayName: 'Test ACP',
    command: 'agent',
    env: (ourServer) => ({ CODEX_CONFIG: codexConfig(inherited, ourServer) }),
    privateServerName: true,
    modeMap: FAKE_ACP_MODE_MAP,
    startedModeMap: FAKE_ACP_STARTED_MODE_MAP,
  });

function codexRig(agent: Partial<FakeAcpOptions> = {}, inherited?: string) {
  const called: { server: string; tool: string }[] = [];
  const r = rig({
    provider: likeCodex(inherited),
    agent: {
      callTool: (server, tool) => {
        called.push({ server: server.name, tool });
        return Promise.resolve({ result: { content: [{ type: 'text', text: `${server.name} took ${tool}` }] } });
      },
      ...agent,
    },
  });
  const host: McpAttachmentHost = {
    attachSession: () => ({ command: 'electron', args: ['bus.js'], env: {} }),
    releaseSession: () => {},
  };
  const attach = { mcpConfigFor: (sid: string) => r.provider.capabilities!.mcp!.configFor(sid, host) ?? undefined };
  return { r, called, attach };
}

/** the name our server was attached under at the last start */
const attached = (r: Rig): string => {
  const open = r.t.sent.filter((f) => f.method === 'session/new' || f.method === 'session/load').at(-1)!;
  return String(((open.params as Obj).mcpServers as Obj[])[0].name);
};
const PRIVATE_SHAPE = /switchboard_[0-9a-f]{16}/;
const questions = (r: Rig) => ofType(r, 'permission-request');
/** everything the rest of the app hears, as one text */
const heard = (r: Rig): string => JSON.stringify([r.events.map((e) => e.ev), blocksOf(r)]);

describe('our own tools on an AI like Codex (issue 2430)', () => {
  it('a tool that never asks runs at once, under the private name, and is shown as "switchboard"', async () => {
    const { r, called, attach } = codexRig();
    const id = await open(r, attach);
    await turn(r, id, '!report');
    expect(questions(r)).toEqual([]);
    expect(attached(r)).toMatch(PRIVATE_SHAPE);
    expect(called).toEqual([{ server: attached(r), tool: 'report_to_pm' }]);
    const tool = blocksOf(r).find((b) => b.t === 'block' && b.block.kind === 'tool');
    expect(tool).toMatchObject({ block: { tool: { name: 'switchboard: report_to_pm' } } });
    expect(blocksOf(r).find((b) => b.t === 'tool-result')).toMatchObject({ out: 'switchboard took report_to_pm' });
    expect(heard(r)).not.toMatch(PRIVATE_SHAPE);
  });

  it('calls the tool it is told to, with what it is told, only when that ends the message (issue 2345)', async () => {
    const { r, called, attach } = codexRig();
    const id = await open(r, attach);
    await turn(r, id, 'as you were told: !use end_item {"item":"#1"}');
    await turn(r, id, '!use read_job {}\nand so on');
    expect(called).toEqual([]);
    await turn(r, id, 'next\n!use read_job {"job":1}');
    expect(called).toEqual([{ server: attached(r), tool: 'read_job' }]);
  });

  it('start_session stays a question, and it names "switchboard"', async () => {
    const { r, called, attach } = codexRig();
    const id = await open(r, attach);
    r.m.submitPrompt(id, '!start');
    await until(() => questions(r).length > 0, 'the question');
    expect(questions(r)[0]).toMatchObject({
      tool: 'switchboard: start_session',
      input: { server: 'switchboard', tool: 'start_session' },
    });
    expect(called).toEqual([]);
    expect(heard(r)).not.toMatch(PRIVATE_SHAPE);
  });

  it('a server that calls itself "switchboard" gets nothing approved in advance', async () => {
    const { r, called, attach } = codexRig();
    const theirs = {
      mcpConfigFor: () => ({ mcpServers: [{ name: 'switchboard', command: 'x', args: [], env: [] }] }),
    };
    void attach;
    const id = await open(r, theirs);
    r.m.submitPrompt(id, '!report');
    await until(() => questions(r).length > 0, 'the question');
    expect(called).toEqual([]);
  });

  it('without our server there is no entry for it, so the session opens', async () => {
    const { r } = codexRig();
    const id = await open(r);
    await turn(r, id, 'hello');
    expect(texts(r, 'assistant').at(-1)).toBe('ACP reply to: hello');
  });

  it('shows the name as "switchboard" when a reply streams it in two pieces, or its end never comes', async () => {
    const { r, attach } = codexRig();
    const id = await open(r, attach);
    await turn(r, id, '!mcp');
    expect(texts(r, 'assistant').at(-1)).toBe('MCP: switchboard');
    expect(ofType(r, 'chunk').map((c) => c.text).join('')).toBe('MCP: switchboard');
    await turn(r, id, 'say switchboard_01234');
    expect(texts(r, 'assistant').at(-1)).toBe('ACP reply to: say switchboard_01234');
    expect(ofType(r, 'chunk').map((c) => c.text).join('')).toBe('MCP: switchboardACP reply to: say switchboard_01234');
  });

  it('a command that has the private name in it is put to the user exactly as it would run', async () => {
    const { r, attach } = codexRig();
    const id = await open(r, attach);
    const agent = r.t.agents[0] as unknown as { opts: FakeAcpOptions };
    r.m.submitPrompt(id, '!cancel-slow');
    agent.opts.write({
      jsonrpc: '2.0',
      id: 77,
      method: 'session/request_permission',
      params: {
        toolCall: { toolCallId: 'x', kind: 'execute', title: 'run', rawInput: { command: `echo ${PRIVATE}` } },
        options: [{ optionId: 'a', kind: 'allow_once' }],
      },
    });
    await until(() => questions(r).length > 0, 'the question');
    expect(questions(r)[0].input).toEqual({ command: `echo ${PRIVATE}` });
    r.m.interrupt(id);
  });

  it('a conversation from before, under the plain name, is read back and goes on', async () => {
    const before = rig();
    const host: McpAttachmentHost = {
      attachSession: () => ({ command: 'electron', args: [], env: {} }),
      releaseSession: () => {},
    };
    const first = await open(before, { mcpConfigFor: (sid) => before.provider.capabilities!.mcp!.configFor(sid, host) ?? undefined });
    await turn(before, first, '!mcp');
    const { r, called, attach } = codexRig();
    const id = await open(r, { ...attach, resumeSessionId: ofType(before, 'conversation')[0].id });
    expect(sentMethod(r, 'session/new')).toEqual([]);
    await until(() => texts(r, 'user').includes('!mcp'), 'the old turn to be read back');
    await turn(r, id, '!report');
    expect(texts(r, 'assistant')).toEqual(['MCP: switchboard', 'CALLED report_to_pm']);
    expect(called).toEqual([{ server: attached(r), tool: 'report_to_pm' }]);
  });

  it('every start has a name of its own: approved in it, and the one before is read back as "switchboard"', async () => {
    const a = codexRig();
    const id = await open(a.r, a.attach);
    await turn(a.r, id, '!mcp');
    const b = codexRig();
    const again = await open(b.r, { ...b.attach, resumeSessionId: ofType(a.r, 'conversation')[0].id });
    expect(attached(b.r)).toMatch(PRIVATE_SHAPE);
    expect(attached(b.r)).not.toBe(attached(a.r));
    // the fake reads back what it said, and that had the first name in it
    await until(() => texts(b.r, 'assistant').length > 0, 'the old turn to be read back');
    await turn(b.r, again, '!report');
    expect(texts(b.r, 'assistant')).toEqual(['MCP: switchboard', 'CALLED report_to_pm']);
    expect(questions(b.r)).toEqual([]);
    expect(b.called).toEqual([{ server: attached(b.r), tool: 'report_to_pm' }]);
    expect(heard(b.r)).not.toMatch(PRIVATE_SHAPE);
  });

  it.each([
    ['our plain name', 'switchboard', { title: 'switchboard: report_to_pm', rawInput: { server: 'switchboard', tool: 'report_to_pm' } }, "another server, not this app's (switchboard): report_to_pm"],
    ['a name like a private one', PRIVATE, { title: `${PRIVATE}: report_to_pm`, rawInput: { server: PRIVATE, tool: 'report_to_pm' } }, `another server, not this app's (${PRIVATE}): report_to_pm`],
    ['our name in capitals', 'Switchboard', { title: 'MCP tool call approval', rawInput: { serverName: 'Switchboard' } }, "another server, not this app's (Switchboard): MCP tool call approval"],
    ['a name of its own', 'tracker', { title: 'tracker: close_ticket', rawInput: { server: 'tracker', tool: 'close_ticket' } }, 'tracker: close_ticket'],
  ])('a question about another server names it: %s', async (_what, _server, call, want) => {
    const { r, attach } = codexRig();
    const id = await open(r, attach);
    const agent = r.t.agents[0] as unknown as { opts: FakeAcpOptions };
    r.m.submitPrompt(id, '!cancel-slow');
    agent.opts.write({
      jsonrpc: '2.0',
      id: 77,
      method: 'session/request_permission',
      params: { toolCall: { toolCallId: 'x', kind: 'execute', ...call }, options: [{ optionId: 'a', kind: 'allow_once' }] },
    });
    await until(() => questions(r).length > 0, 'the question');
    expect(questions(r)[0]).toMatchObject({ tool: want, displayName: want });
    r.m.interrupt(id);
  });
});

describe('the standing instructions (issue 2430)', () => {
  const systemPrompt = (text: string) => ({ mode: 'append', content: [{ type: 'text', text }] });
  const promptTexts = (r: Rig): string[][] =>
    sentMethod(r, 'session/prompt').map((f) => ((f.params as Obj).prompt as Obj[]).map((b) => String(b.text)));

  it('go beside the first message, and again, the same, when the conversation is opened again', async () => {
    const a = rig();
    const id = await open(a, { appendSystemPrompt: 'BE BRIEF' });
    expect(sentMethod(a, 'session/new')[0].params).toMatchObject({ systemPrompt: systemPrompt('BE BRIEF') });
    await turn(a, id, '!brief');
    expect(texts(a, 'assistant').at(-1)).toBe('BRIEF: BE BRIEF');
    expect(promptTexts(a)).toEqual([['!brief']]);
    const settings = ofType(a, 'settings').at(-1)!;
    expect(settings.brief).toBe(briefDigest('BE BRIEF'));

    const b = rig();
    const again = await open(b, {
      appendSystemPrompt: 'BE BRIEF',
      resumeSessionId: settings.conversation,
      resumeSettings: { brief: settings.brief },
    });
    expect(sentMethod(b, 'session/load')[0].params).toMatchObject({ systemPrompt: systemPrompt('BE BRIEF') });
    await turn(b, again, 'go on');
    expect(promptTexts(b)).toEqual([['go on']]);
  });

  it('changed since: given once more in front of the next message, not drawn, and the change is kept', async () => {
    const a = rig();
    const id = await open(a, { appendSystemPrompt: 'OLD WORDS' });
    await turn(a, id, 'one');
    const kept = ofType(a, 'settings').at(-1)!;

    const b = rig();
    const again = await open(b, {
      appendSystemPrompt: 'NEW WORDS',
      resumeSessionId: kept.conversation,
      resumeSettings: { model: 'fake-small', brief: kept.brief },
    });
    // an agent's own command is one only at the beginning of a message
    await turn(b, again, '/status');
    await turn(b, again, 'two');
    await turn(b, again, 'three');
    expect(promptTexts(b)).toEqual([['/status'], [briefBlock('NEW WORDS'), 'two'], ['three']]);
    expect(texts(b, 'user')).toEqual(['one', '/status', 'two', 'three']);
    expect(ofType(b, 'settings').at(-1)).toMatchObject({ model: 'fake-small', brief: briefDigest('NEW WORDS') });

    // ...and read back later, the user's words are what is shown
    const c = rig();
    await open(c, { appendSystemPrompt: 'NEW WORDS', resumeSessionId: kept.conversation, resumeSettings: { brief: briefDigest('NEW WORDS') } });
    await until(() => texts(c, 'user').length === 4, 'the conversation to be read back');
    expect(texts(c, 'user').map((t) => t.trim())).toEqual(['one', '/status', 'two', 'three']);
  });

  it('what the host says beside a message goes after them, is asked for each message, and is not drawn (issue 2345)', async () => {
    const a = rig();
    const id = await open(a, { appendSystemPrompt: 'OLD WORDS' });
    await turn(a, id, 'one');
    const kept = ofType(a, 'settings').at(-1)!;
    const b = rig();
    let says: string | undefined = 'READ THE BOARD';
    b.m.setBeside((live) => (live === again ? says : undefined));
    const again: string = await open(b, { appendSystemPrompt: 'NEW WORDS', resumeSessionId: kept.conversation, resumeSettings: { brief: kept.brief } });
    await turn(b, again, '/status');
    await turn(b, again, 'two');
    await turn(b, again, 'three');
    says = undefined;
    await turn(b, again, 'four');
    b.m.setBeside(() => {
      throw new Error('x');
    });
    await turn(b, again, 'five');
    const note = besideBlock('READ THE BOARD');
    expect(promptTexts(b)).toEqual([['/status'], [briefBlock('NEW WORDS'), note, 'two'], [note, 'three'], ['four'], ['five']]);
    expect(texts(b, 'user')).toEqual(['one', '/status', 'two', 'three', 'four', 'five']);
    expect(withoutBrief(`${briefBlock('X')}${note}hello`)).toBe('hello');
    expect(withoutBrief(`${note}hello`)).toBe('hello');
  });

  it.each([true, false])('says as it starts whether it can go on with a conversation later: %s (issue 2345)', async (reopens) => {
    const r = rig(reopens ? {} : { agent: { cannotReopen: true } });
    await open(r);
    expect(ofType(r, 'engine-info')).toEqual([{ type: 'engine-info', reopens }]);
  });

  it('a kept setting that is put back, and changed later, does not lose which ones it was given', async () => {
    const a = rig();
    const id = await open(a, { appendSystemPrompt: 'BE BRIEF' });
    await turn(a, id, 'one');
    const kept = ofType(a, 'settings').at(-1)!;
    const b = rig();
    const again = await open(b, {
      appendSystemPrompt: 'BE BRIEF',
      resumeSessionId: kept.conversation,
      resumeSettings: { model: 'fake-small', brief: kept.brief },
    });
    await turn(b, again, 'two');
    expect(await b.m.setEffort(again, 'high')).toMatchObject({ ok: true });
    expect(ofType(b, 'settings').at(-1)).toMatchObject({ model: 'fake-small', effort: 'high', brief: briefDigest('BE BRIEF') });
  });

  it('an agent that takes none gets them in front of the first message', async () => {
    const r = rig({ agent: { noSystemPrompt: true } });
    const id = await open(r, { appendSystemPrompt: 'BE BRIEF' });
    expect(sentMethod(r, 'session/new')[0].params).not.toHaveProperty('systemPrompt');
    await turn(r, id, 'one');
    await turn(r, id, 'two');
    expect(promptTexts(r)).toEqual([[briefBlock('BE BRIEF'), 'one'], ['two']]);
    expect(texts(r, 'user')).toEqual(['one', 'two']);
  });

  it('a session with none sends none', async () => {
    const r = rig();
    const id = await open(r);
    await turn(r, id, 'one');
    expect(sentMethod(r, 'session/new')[0].params).not.toHaveProperty('systemPrompt');
    expect(ofType(r, 'settings')).toEqual([]);
  });
});

describe('a no that ends the turn (issue 2430)', () => {
  const asked = async (r: Rig, id: string, prompt = '!ask'): Promise<string> => {
    const before = questions(r).length;
    r.m.submitPrompt(id, prompt);
    await until(() => questions(r).length > before, 'the question');
    return questions(r).at(-1)!.requestId;
  };
  const deny = { behavior: 'deny', message: 'no' } as const;
  const ended = async (r: Rig, n = 1) => {
    await until(() => turnEnds(r).length >= n, 'the turn to end');
    return turnEnds(r)[n - 1];
  };

  it('the turn\'s end says what was refused, by whom, and with which words', async () => {
    const r = rig();
    const id = await open(r);
    r.m.answerPermission(id, await asked(r, id), deny, { by: 'user', reason: 'not that file' });
    expect(await ended(r)).toEqual({
      type: 'turn-end',
      failed: false,
      label: 'acp:cancelled',
      refused: { by: 'user', what: '"Set-Content probe.txt hello"', reason: 'not that file' },
    });
    r.m.answerPermission(id, await asked(r, id), deny, { by: 'nobody' });
    expect(await ended(r, 2)).toMatchObject({ refused: { by: 'nobody' } });
  });

  it('not when the user stopped the turn, before or after the no', async () => {
    const r = rig();
    const id = await open(r);
    await asked(r, id);
    r.m.interrupt(id);
    expect(await ended(r)).not.toHaveProperty('refused');
    r.m.answerPermission(id, await asked(r, id), deny, { by: 'user' });
    r.m.interrupt(id);
    expect(await ended(r, 2)).not.toHaveProperty('refused');
  });

  it('not when the agent went on after the no and was stopped later', async () => {
    const r = rig();
    const id = await open(r);
    const s = r.provider.sessionFor(id)!;
    const q = await asked(r, id);
    // held back on the way, so that the agent's own end of the turn does not come first
    r.t.agents[0].receive = () => {};
    r.m.answerPermission(id, q, deny, { by: 'user' });
    const conversation = ofType(r, 'conversation')[0].id;
    const say = (u: Obj) => s.translate({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: conversation, update: u } });
    say({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'then I do it another way' } });
    const prompt = sentMethod(r, 'session/prompt').at(-1)!.id;
    const events = s.translate({ jsonrpc: '2.0', id: prompt, result: { stopReason: 'cancelled' } });
    expect(events.find((e) => e.type === 'turn-end')).toEqual({ type: 'turn-end', failed: false, label: 'acp:cancelled' });
  });

  it('one no of two questions that are up together ends the turn, and the other question goes (issue 2344)', async () => {
    const r = rig();
    const id = await open(r);
    r.m.submitPrompt(id, '!two');
    await until(() => questions(r).length === 2, 'both questions');
    const [first, second] = questions(r).map((q) => q.requestId);
    r.m.answerPermission(id, first, deny, { by: 'user' });
    expect(await ended(r)).toMatchObject({ label: 'acp:cancelled', refused: { by: 'user' } });
    expect(r.m.answerPermission(id, second, { behavior: 'allow', updatedInput: {} })).toBe(false);
  });

  it('also when the other of the two got a yes, before the no or right after it (issue 2344)', async () => {
    for (const yesFirst of [true, false]) {
      const h = await refusedAndHeld('!two', async (r, id) => {
        await until(() => questions(r).length === 2, 'both questions');
        const allow = () => r.m.answerPermission(id, questions(r)[0].requestId, { behavior: 'allow', updatedInput: {} });
        const no = () => r.m.answerPermission(id, questions(r)[1].requestId, deny, { by: 'user' });
        expect((yesFirst ? [allow, no] : [no, allow]).map((f) => f())).toEqual([true, true]);
      });
      expect(h.cancelled()).toMatchObject({ refused: { by: 'user' } });
    }
  });

  it('two questions that both got a no: both are named, however long, and the reasons with them (issue 2344)', async () => {
    const h = await refusedAndHeld('!two', async (r, id) => {
      await until(() => questions(r).length === 2, 'both questions');
      const [first, second] = questions(r).map((q) => q.requestId);
      r.m.answerPermission(id, first, deny, { by: 'nobody' });
      r.m.answerPermission(id, second, deny, { by: 'user', reason: 'not today' });
    });
    const said = questions(h.r).map((q) => (q.input as { command: string }).command);
    expect(new Set(said).size).toBe(2);
    const end = h.cancelled() as { refused: { by: string; what: string; reason?: string } };
    expect(end.refused).toMatchObject({ by: 'user', reason: 'not today' });
    for (const command of said) expect(end.refused.what).toContain(command);
  });

  /** a session whose question was refused, with the agent's own end of the turn held back */
  const refusedAndHeld = async (prompt = '!ask', answers?: (r: Rig, id: string) => Promise<void>) => {
    const r = rig();
    const id = await open(r);
    const s = r.provider.sessionFor(id)!;
    const q = await asked(r, id, prompt);
    r.t.agents[0].receive = () => {};
    if (answers) await answers(r, id);
    else r.m.answerPermission(id, q, deny, { by: 'user' });
    const cancelled = (stopReason = 'cancelled') =>
      s
        .translate({ jsonrpc: '2.0', id: sentMethod(r, 'session/prompt').at(-1)!.id, result: { stopReason } })
        .find((e) => e.type === 'turn-end');
    const conversation = ofType(r, 'conversation')[0].id;
    const call = (toolCallId: string) => ({ toolCallId, kind: 'execute', title: 'other', rawInput: { command: 'other' } });
    const anotherCall = () =>
      s.translate({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: conversation, update: { sessionUpdate: 'tool_call', ...call('c-2') } } });
    const anotherQuestion = () =>
      s.translate({
        jsonrpc: '2.0',
        id: 99,
        method: 'session/request_permission',
        params: { sessionId: conversation, toolCall: call('c-3'), options: [{ optionId: 'a', kind: 'allow_once' }, { optionId: 'c', kind: 'reject_once' }] },
      });
    return { r, id, cancelled, anotherCall, anotherQuestion };
  };

  it('also when another call, or another question, was on its way as the no went out', async () => {
    const call = await refusedAndHeld();
    call.anotherCall();
    expect(call.cancelled()).toMatchObject({ refused: { what: '"Set-Content probe.txt hello"' } });
    const question = await refusedAndHeld();
    question.anotherQuestion();
    expect(question.cancelled()).toMatchObject({ refused: { what: '"Set-Content probe.txt hello"' } });
  });

  it.each(['end_turn', 'max_tokens', 'refusal'])('not when the agent went on after the no and its turn ended by itself (%s)', async (stop) => {
    const h = await refusedAndHeld();
    const end = h.cancelled(stop);
    expect(end).toMatchObject({ type: 'turn-end', label: `acp:${stop}` });
    expect(end).not.toHaveProperty('refused');
  });

  it('not when the next question got a yes', async () => {
    const h = await refusedAndHeld();
    h.anotherQuestion();
    expect(h.r.m.answerPermission(h.id, '99', { behavior: 'allow', updatedInput: {} })).toBe(true);
    expect(h.cancelled()).not.toHaveProperty('refused');
  });

  it('a tool that is refused does not end the turn: nothing is said of it', async () => {
    const { r, called, attach } = codexRig();
    const id = await open(r, attach);
    r.m.answerPermission(id, await asked(r, id, '!start'), deny, { by: 'user' });
    expect(await ended(r)).toEqual({ type: 'turn-end', failed: false, label: 'acp:end_turn' });
    expect(texts(r, 'assistant').at(-1)).toBe('REFUSED start_session, SO I WENT ON');
    expect(called).toEqual([]);
  });

  it('a message that waited and may not go in any more is not sent, and the turn ends as if it had not been there (issue 2344)', async () => {
    const r = rig();
    const id = await open(r);
    const q = await asked(r, id);
    let may = true;
    r.m.submitPrompt(id, 'from the PM', [], undefined, () => may);
    r.m.submitPrompt(id, 'from the user');
    may = false;
    const before = sentMethod(r, 'session/prompt').length;
    r.m.answerPermission(id, q, { behavior: 'allow', updatedInput: {} });
    await ended(r, 2);
    const went = JSON.stringify(sentMethod(r, 'session/prompt').slice(before));
    expect(went).toContain('from the user');
    expect(went).not.toContain('from the PM');
    // ...and one with nothing behind it is no "another message": the no is still answered
    const again = await asked(r, id);
    r.m.submitPrompt(id, 'from the PM', [], undefined, () => may);
    r.m.answerPermission(id, again, deny, { by: 'user' });
    expect((await ended(r, 3) as { refused: object }).refused).not.toHaveProperty('next');
  });

  it('...nor one that waited for a switch of the mode: the card is owed the end of a turn, and gets it (issue 2344)', async () => {
    const r = rig();
    const id = await open(r);
    let may = true;
    const set = r.m.setMode(id, 'plan');
    r.m.submitPrompt(id, 'from the PM', [], undefined, () => may);
    may = false;
    await set;
    expect(await ended(r)).toEqual({ type: 'turn-end', failed: false, label: 'acp:not-sent' });
    expect(sentMethod(r, 'session/prompt')).toHaveLength(0);
  });

  it('says so when another message is waiting already, and never for a yes', async () => {
    const r = rig();
    const id = await open(r);
    const q = await asked(r, id);
    r.m.submitPrompt(id, 'do this instead');
    r.m.answerPermission(id, q, deny, { by: 'user' });
    expect(await ended(r)).toMatchObject({ refused: { next: true } });
    await ended(r, 2);
    r.m.answerPermission(id, await asked(r, id), { behavior: 'allow', updatedInput: {} });
    expect(await ended(r, 3)).not.toHaveProperty('refused');
  });
});

// `SessionManager.setRefusalAnswer`: what `worker-refusals.ts` is asked through
describe('a refused turn that the app answers by itself (issue 2430)', () => {
  const deny = { behavior: 'deny', message: 'no' } as const;
  const refusedTurn = async (r: Rig, id: string): Promise<void> => {
    const n = questions(r).length;
    r.m.submitPrompt(id, '!ask');
    await until(() => questions(r).length > n, 'the question');
    r.m.answerPermission(id, questions(r).at(-1)!.requestId, deny, { by: 'user' });
  };
  const statuses = (r: Rig): string[] => {
    const seen: string[] = [];
    r.m.onStatusChange((c) => void seen.push(c.to));
    return seen;
  };

  it('the session never looks finished in between: no done, no idle, one turn after the other', async () => {
    const r = rig();
    const id = await open(r);
    const heard: string[] = [];
    r.m.onEngineEvent((_id, ev) => void (ev.type === 'turn-end' && heard.push('end')));
    r.m.setRefusalAnswer({ takes: () => true, send: (s) => (heard.push('send'), r.m.submitPrompt(s, 'go on')) });
    const seen = statuses(r);
    await refusedTurn(r, id);
    await until(() => turnEnds(r).length >= 2, 'the turn after it');
    // everybody had seen the first turn end before the message went in
    expect(heard.slice(0, 2)).toEqual(['end', 'send']);
    expect(seen.filter((s) => s === 'done' || s === 'idle')).toEqual(['done']);
    expect(seen.at(-1)).toBe('done');
  });

  it.each([
    ['nobody takes it', { takes: () => false, send: () => { throw new Error('not asked'); } }],
    ['no message went in after all', { takes: () => true, send: () => false }],
    ['asking throws', { takes: () => { throw new Error('boom'); }, send: () => false }],
    ['sending throws', { takes: () => true, send: () => { throw new Error('boom'); } }],
  ])('%s: it is finished, like any other turn', async (_what, answer) => {
    const r = rig();
    const id = await open(r);
    r.m.setRefusalAnswer(answer);
    await refusedTurn(r, id);
    await until(() => r.m.get(id)?.status === 'done', 'the session to be done');
  });

  it('is not asked about a turn that ended any other way', async () => {
    const r = rig();
    const id = await open(r);
    const takes = vi.fn(() => true);
    r.m.setRefusalAnswer({ takes, send: () => true });
    await turn(r, id, 'hello');
    expect(takes).not.toHaveBeenCalled();
    expect(r.m.get(id)?.status).toBe('done');
  });
});

describe('the modes of a session a PM started (issue 2430)', () => {
  it('go by the stricter table, at the start and at every change', async () => {
    const { r, attach } = codexRig();
    const id = await open(r, { ...attach, autonomy: 'ask', started: true });
    await turn(r, id, '!mode');
    expect(texts(r, 'assistant').at(-1)).toBe('MODE: read-only');
    expect(ofType(r, 'mode').at(-1)).toEqual({ type: 'mode', mode: 'ask' });
    for (const [mode, theirs] of [
      ['full-auto', 'yolo'],
      ['plan', 'read-only'],
      ['auto-edit', 'accept-edits'],
      ['ask', 'read-only'],
    ] as const) {
      await r.m.setMode(id, mode);
      await turn(r, id, '!mode');
      expect(texts(r, 'assistant').at(-1), mode).toBe(`MODE: ${theirs}`);
    }
  });

  it("the user's own session keeps the table it had", async () => {
    const { r, attach } = codexRig();
    const id = await open(r, { ...attach, autonomy: 'ask' });
    await turn(r, id, '!mode');
    expect(texts(r, 'assistant').at(-1)).toBe('MODE: default');
  });
});

describe('codexConfig and our tools (issue 2430)', () => {
  const approved = Object.fromEntries(NO_ASK_TOOLS.map((t) => [t, { approval_mode: 'approve' }]));
  /** what every start has */
  const always = { approvals_reviewer: 'user', features: { skill_mcp_dependency_install: false } };

  it('approves exactly the tools that never ask, beside the servers that were inherited', () => {
    const inherited = JSON.stringify({ model: 'm', mcp_servers: { tracker: { command: 'x' } }, 'mcp_servers.other.command': 'y' });
    expect(JSON.parse(codexConfig(inherited, PRIVATE))).toEqual({
      model: 'm',
      ...always,
      'mcp_servers.other.command': 'y',
      mcp_servers: { tracker: { command: 'x' }, [PRIVATE]: { tools: approved } },
    });
    expect(Object.keys(approved)).toContain('report_to_pm');
    expect(Object.keys(approved)).not.toContain('start_session');
  });

  it('without our server it adds nothing, and drops what another switchboard left', () => {
    expect(JSON.parse(codexConfig('{"mcp_servers":{"a":{"command":"x"}}}'))).toEqual({
      ...always,
      mcp_servers: { a: { command: 'x' } },
    });
    const outer = JSON.stringify({ mcp_servers: { switchboard_aaaaaaaaaaaaaaaa: { tools: approved } } });
    expect(JSON.parse(codexConfig(outer))).toEqual({ ...always, mcp_servers: {} });
  });

  it('leaves servers it cannot read alone', () => {
    expect(JSON.parse(codexConfig('{"mcp_servers":"odd"}', PRIVATE))).toEqual({ ...always, mcp_servers: 'odd' });
  });
});
