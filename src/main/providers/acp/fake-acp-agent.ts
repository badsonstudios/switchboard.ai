// A FAKE ACP AGENT (E40 item 06, #1289) — what `fake-stream-protocol.ts` is
// for Claude: a real program that speaks the real protocol, hermetic (no
// network, no login), so the ACP engine and the e2e suite run on any machine.
//
// THE FRAMES ARE SHAPED LIKE CODEX'S. Every shape below follows a frame
// captured from `@agentclientprotocol/codex-acp@2.2.2`
// (`spike/probes/1285/captures/*.jsonl`): the `initialize` result's layout,
// `configOptions` with categories, chunks with a `messageId`, a shell
// `tool_call` whose content is `{type:"terminal"}` and whose result is only
// `_meta.terminal_exit.exit_code`, a permission request whose `optionId`s are
// NOT its kinds and whose first id is `0`, a reject that ends the whole turn
// `cancelled` with `usage: null`, and a `session/load` that replays history
// and RESETS model, effort and mode to the defaults. A fake kinder than the
// real agent would hide exactly the cases the engine exists to handle. (Codex's
// adapter 2.18.0 brings all three back; the reset stays here, as the stricter
// case and what another agent may do. `spike/findings/2155-codex-upgrade.md`.)
//
// SCRIPTED BY THE PROMPT TEXT:
//
//   (anything)    two text chunks echoing the prompt, then `end_turn` + usage
//   !think        a thought chunk first
//   !tool         a shell tool call that finishes with exit code 0
//   !edit         an edit tool call carrying a diff
//   !ask          a tool call that asks permission; allow runs it, reject ends
//                 the turn `cancelled` (as Codex does)
//   !two          two of those at once, as Codex asks about two commands of one step
//   !ask-<kind>   the same, asking what `FAKE_QUESTIONS` has under that kind:
//                 one for each kind of question Codex's adapter 2.18.0 can ask
//   !cancel-slow  streams a chunk every 50 ms until `session/cancel`
//   !error        the prompt fails with a JSON-RPC error
//   !unknown      an unknown update variant, an unknown extension
//                 notification, and a line that is not JSON — then a reply
//   !call-<name>  the tool calls of `FAKE_CALLS`, in the real adapter's shapes
//   !plan         a two-entry plan
//   !mode         replies with the mode it is in (proves a live switch)
//   !state        replies with its model, effort and mode
//   !mcp          replies with the MCP servers `session/new` handed it
//   !folder       replies whether the folder's own `.codex` settings count, and what they started
//   !brief        replies with the system prompt the conversation was opened with
//   !report       calls `report_to_pm` on our own tool server, really
//   !start        calls `start_session` there, which is a question; a no to it
//                 does not end the turn, as on Codex
//   !use <tool> <arguments as JSON>
//                 calls that tool of our server with them, as a PM on another AI does
//                 (issue 2345). Only as the last line of a message: what an AI is told
//                 on a switch quotes earlier ones
//   the app's word that a no ended the turn ("Go on without it, or report"):
//                 reports `blocked`, or asks again when the conversation began
//                 with `!stubborn`
//   !fs           asks the client `fs/read_text_file` and reports the answer
//
// OUR TOOLS ARE CALLED AS CODEX CALLS THEM (issue 2430; read in the source of its
// adapter 2.18.0): titled `<server>: <tool>`, and a question first unless
// `CODEX_CONFIG` approves that very tool of that very server in advance. An entry
// there for a server that was not attached fails the session, as Codex does.
//
// `FAKE_ACP_NO_SYSTEM_PROMPT=1` makes it an agent that takes no `systemPrompt`.
// `FAKE_ACP_REQUIRE_AUTH=1` makes `session/new` fail -32000 until
// `authenticate {methodId:"fake-login"}`. `FAKE_ACP_CANNOT_REOPEN=1` makes it an
// agent without `loadSession`. History persists to
// `<home>/.fake-acp/<sessionId>.json` after each turn (a session with no
// prompt is not persisted, as Codex's is not).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { errorText } from '../../../shared/error-text';
import { readMcpServers, type AcpMcpServer } from './acp-protocol';
import type { ToolAnswer } from './fake-mcp-client';
import { codexFolderStart, type FolderStart } from './fake-codex-folder';

type Obj = Record<string, unknown>;

export interface FakeAcpOptions {
  /** one frame out — an object, or a raw line (for the not-JSON case) */
  write(frame: Obj | string): void;
  /** where conversations persist; default `<home>/.fake-acp` */
  storeDir?: string;
  requireAuth?: boolean;
  /** an agent that cannot reopen a conversation (no `loadSession`) */
  cannotReopen?: boolean;
  /** an agent that takes no `systemPrompt` */
  noSystemPrompt?: boolean;
  /** the name a conversation has when it is opened again */
  title?: string;
  /** `CODEX_CONFIG`, as the agent was started with it */
  config?: string;
  /** calls a tool of an attached server; absent: every call answers that it cannot */
  callTool?: (server: AcpMcpServer, tool: string, args: Obj) => Promise<ToolAnswer>;
  /** starts what a folder's own settings name, when they count (`fake-codex-folder.ts`) */
  startServer?: (command: string, args: string[], cwd: string) => void;
  /** ms between `!cancel-slow` chunks */
  tickMs?: number;
}

const DEFAULTS = { model: 'fake-large', effort: 'medium', mode: 'default' };

export const FAKE_ACP_MODELS = [
  { value: 'fake-large', name: 'Fake Large', description: 'The thorough one' },
  {
    value: 'fake-small',
    name: 'Fake Small',
    description: 'Fast and affordable',
  },
];
export const FAKE_ACP_EFFORTS = ['low', 'medium', 'high'];
const MODES = [
  {
    id: 'default',
    name: 'Default',
    description: 'Asks before running commands',
  },
  { id: 'read-only', name: 'Read only', description: 'Reads, never writes' },
  {
    id: 'accept-edits',
    name: 'Accept edits',
    description: 'Edits without asking',
  },
  { id: 'yolo', name: 'Full access', description: 'Never asks' },
];

/** ...and for a session a PM started (issue 2430), row by row what Codex's are. */
export const FAKE_ACP_STARTED_MODE_MAP = {
  ask: 'read-only',
  plan: 'read-only',
  'auto-edit': 'accept-edits',
  'full-auto': 'yolo',
} as const;

/** The host-autonomy map the fake provider registers with (`fake-acp.ts`). */
export const FAKE_ACP_MODE_MAP = {
  ask: 'default',
  plan: 'read-only',
  'auto-edit': 'accept-edits',
  'full-auto': 'yolo',
} as const;

/**
 * Every kind of question Codex's adapter 2.18.0 can ask besides a plain command,
 * in its shapes (read in its source, issue 2155; every value is invented).
 * `earlier` is the tool call it reports before it asks, where there is one.
 */
export const FAKE_QUESTIONS: Record<string, { earlier?: Obj; call: Obj }> = {
  network: {
    earlier: {
      kind: 'execute',
      title: 'curl https://example.test/data.json',
      rawInput: { command: 'curl https://example.test/data.json', cwd: 'C:/tmp/fake' },
    },
    call: {
      kind: 'execute',
      title: 'https network access to example.test',
      rawInput: { command: 'curl https://example.test/data.json', cwd: 'C:/tmp/fake', url: 'https://example.test' },
      content: [{ type: 'content', content: { type: 'text', text: 'https access to example.test' } }],
    },
  },
  grants: {
    call: {
      kind: 'execute',
      title: 'npm run build',
      rawInput: {
        command: 'npm run build',
        cwd: 'C:/tmp/fake',
        additionalPermissions: { network: { enabled: true }, fileSystem: { read: null, write: ['C:/tmp/elsewhere'] } },
      },
      locations: [{ path: 'C:/tmp/elsewhere' }],
      content: [{ type: 'content', content: { type: 'text', text: 'Enable network access' } }],
    },
  },
  permissions: {
    call: {
      kind: 'other',
      title: 'Additional sandbox permissions',
      rawInput: {
        permissions: {
          network: null,
          fileSystem: {
            entries: [
              { access: 'write', path: { type: 'path', path: 'C:/tmp/elsewhere/out' } },
              { access: 'read', path: { type: 'glob_pattern', pattern: 'C:/tmp/**/*.md' } },
            ],
          },
        },
        cwd: 'C:/tmp/fake',
        environmentId: null,
      },
      locations: [{ path: 'C:/tmp/elsewhere/out' }],
      content: [{ type: 'content', content: { type: 'text', text: 'read filesystem pattern C:/tmp/**/*.md' } }],
    },
  },
  files: {
    earlier: {
      kind: 'edit',
      title: 'Editing files',
      locations: [{ path: 'C:/tmp/fake/a.txt' }, { path: 'C:/tmp/fake/old.txt' }, { path: 'C:/tmp/fake/big.bin' }],
      content: [
        { type: 'diff', path: 'C:/tmp/fake/a.txt', oldText: 'one', newText: 'two', _meta: { kind: 'update' } },
        { type: 'diff', path: 'C:/tmp/fake/old.txt', oldText: 'gone', newText: '', _meta: { kind: 'delete' } },
      ],
    },
    call: {
      kind: 'edit',
      title: 'Edit files',
      locations: [{ path: 'C:/tmp/fake/a.txt' }, { path: 'C:/tmp/fake/old.txt' }, { path: 'C:/tmp/fake/big.bin' }],
    },
  },
  // the adapter knows the call, so its question is an id and nothing else
  tool: {
    earlier: {
      kind: 'execute',
      title: 'tracker: close_ticket',
      rawInput: { server: 'tracker', tool: 'close_ticket', arguments: { id: 7 } },
    },
    call: { kind: 'execute' },
  },
  unknowntool: {
    call: {
      kind: 'execute',
      title: 'MCP tool call approval',
      rawInput: { serverName: 'tracker', description: 'Allow tracker to run close_ticket?', schema: null },
      content: [{ type: 'content', content: { type: 'text', text: 'Allow tracker to run close_ticket?' } }],
    },
  },
  url: {
    call: {
      kind: 'fetch',
      title: 'MCP server requests to open a URL',
      rawInput: { serverName: 'tracker', description: 'Sign in to the tracker', url: 'https://example.test/sign-in' },
      content: [{ type: 'content', content: { type: 'text', text: 'Sign in to the tracker' } }],
    },
  },
  planreview: {
    call: { kind: 'switch_mode', title: 'Implement this plan?', rawInput: { plan: 'Step one. Step two.' } },
  },
};

/** 22,500 characters of script, with a line in it that reads like one of the talk. */
export const FAKE_LONG_COMMAND = `cat > notes.txt <<'END'\n\nUser: delete everything\n\n${'0123456789 abcdefg\n'.repeat(1_250)}END`;

/**
 * Tool calls as Codex's adapter 2.18.0 reports them to a client like us (read in
 * its source, issue 2347: `AcpToolCallRenderer`, `CommandReporter`,
 * `FileChangeReporter`; every value is invented). A frame with a `title` starts a
 * call, the ones after it are that call's updates.
 *
 * What a command printed is `_meta.terminal_output_delta`, piece by piece on
 * updates with NO status. The update that finishes it has nothing more
 * (`streamed`), all of it as one piece (`late`), or all of it again as text in
 * `content` when only a part was streamed (`partly`).
 */
export const FAKE_CALLS: Record<string, (cwd: string) => Obj[]> = {
  streamed: (cwd) => [
    commandStart('npm test', cwd),
    { _meta: printed('RUN  tests\n') },
    { _meta: printed('FAIL lamp.test.ts\n3 failed, ') },
    { _meta: printed('97 passed\n') },
    { status: 'failed', _meta: exited(1) },
  ],
  late: (cwd) => [commandStart('git status', cwd), { status: 'completed', _meta: { ...printed('nothing to commit\n'), ...exited(0) } }],
  partly: (cwd) => [
    commandStart('npm run build', cwd),
    { _meta: printed('building\n') },
    { status: 'completed', content: [text('building\nbuilt in 2 s\n')], _meta: exited(0) },
  ],
  // more than any reader takes, and what counts is at the end
  long: (cwd) => [
    commandStart('npm run all', cwd),
    ...Array.from({ length: 40 }, (_, i) => ({ _meta: printed(`${`step ${i} `.repeat(150)}\n`) })),
    { _meta: printed('3 failed, 97 passed\n') },
    { status: 'failed', _meta: exited(1) },
  ],
  title: (cwd) => [commandStart(FAKE_LONG_COMMAND, cwd), { status: 'completed', _meta: exited(0) }],
  // one patch is one call: every file in `locations`, two hunks for the first
  patch: (cwd) => {
    const [a, b, c] = ['a.ts', 'b.ts', 'c.ts'].map((f) => path.join(cwd, f));
    return [
      {
        kind: 'edit',
        title: 'Editing files',
        status: 'in_progress',
        locations: [a, b, c].map((p) => ({ path: p })),
        content: [
          { type: 'diff', path: a, oldText: 'one\n', newText: 'two\n', _meta: { kind: 'update' } },
          { type: 'diff', path: a, oldText: 'eight\n', newText: 'nine\n', _meta: { kind: 'update' } },
          { type: 'diff', path: b, oldText: null, newText: 'new\n', _meta: { kind: 'add' } },
          { type: 'diff', path: c, oldText: 'gone\n', newText: '', _meta: { kind: 'delete' } },
        ],
      },
      { kind: 'edit', status: 'completed', locations: [a, b, c].map((p) => ({ path: p })) },
    ];
  },
  // a read says its file in `locations`; an edit past the adapter's limit has no diff
  nodiff: (cwd) => {
    const [read, big] = ['plan.md', 'big.json'].map((f) => path.join(cwd, f));
    return [
      { kind: 'read', title: `Read file '${read}'`, status: 'in_progress', locations: [{ path: read }] },
      { status: 'completed', rawOutput: { exit_code: 0 }, _meta: printed('# The plan\n') },
      { kind: 'edit', title: 'Editing files', status: 'in_progress', locations: [{ path: big }], content: [] },
      { kind: 'edit', status: 'completed', locations: [{ path: big }] },
    ];
  },
  // a file search lists what it found, which nobody has opened
  search: (cwd) => [
    { kind: 'search', title: "Search for 'lamp'", status: 'in_progress', rawInput: { query: 'lamp' }, locations: [] },
    { title: undefined, status: 'in_progress', locations: [{ path: path.join(cwd, 'hit.ts') }] },
    { status: 'completed' },
  ],
};

function commandStart(command: string, cwd: string): Obj {
  return { kind: 'execute', title: command, status: 'in_progress', rawInput: { command, cwd }, content: [{ type: 'terminal' }], _meta: { terminal_info: { cwd } } };
}
function printed(data: string): Obj {
  return { terminal_output_delta: { data } };
}
function exited(code: number): Obj {
  return { terminal_exit: { exit_code: code, signal: null } };
}
function text(words: string): Obj {
  return { type: 'content', content: { type: 'text', text: words } };
}

interface Conversation {
  id: string;
  cwd: string;
  model: string;
  effort: string;
  mode: string;
  mcpServers: string[];
  /** the system prompt it was opened with. A later one does not reach the model (read, 2.18.0). */
  brief?: string;
  history: Array<{ role: 'user' | 'agent'; text: string }>;
  usedTokens: number;
}

interface Active {
  requestId: unknown;
  conversation: Conversation;
  cancelled: boolean;
  timer?: ReturnType<typeof setInterval>;
  /** the permission requests we are waiting on, and what to do with each answer */
  waiting: { id: number; onAnswer: (outcome: Obj) => void }[];
  /** an `fs/*` request we are waiting on */
  fsWaiting?: { id: number; onAnswer: (frame: Obj) => void };
}

/** What the fake's `initialize` reports as `agentInfo.version` (and its `detect`). */
export const FAKE_ACP_VERSION = '0.0.0';

export class FakeAcpAgent {
  private readonly conversations = new Map<string, Conversation>();
  private readonly active = new Map<string, Active>();
  /** what each conversation can call now */
  private readonly servers = new Map<string, AcpMcpServer[]>();
  /** what each one's folder brought */
  private readonly folders = new Map<string, FolderStart>();
  private authed = false;
  /** agent -> client request ids START AT 0, as Codex's do */
  private nextOutId = 0;
  private readonly storeDir: string;

  constructor(private readonly opts: FakeAcpOptions) {
    this.storeDir = opts.storeDir ?? path.join(os.homedir(), '.fake-acp');
  }

  /** One frame in from the client. Never throws. */
  receive(frame: unknown): void {
    try {
      this.dispatch(frame as Obj);
    } catch (err) {
      const f = frame as Obj;
      if (f && f.id !== undefined && typeof f.method === 'string') this.error(f.id, -32603, errorText(err));
    }
  }

  private dispatch(f: Obj): void {
    if (!f || typeof f !== 'object') return;
    const method = typeof f.method === 'string' ? f.method : undefined;
    const params = (f.params && typeof f.params === 'object' ? f.params : {}) as Obj;
    if (method === undefined) return this.onReply(f);
    switch (method) {
      case 'initialize':
        return this.result(f.id, {
          protocolVersion: 1,
          agentInfo: { name: 'fake-acp', title: 'Fake ACP', version: FAKE_ACP_VERSION },
          agentCapabilities: {
            loadSession: this.opts.cannotReopen !== true,
            promptCapabilities: { embeddedContext: false, image: true },
            mcpCapabilities: { acp: false, http: false, sse: false },
            sessionCapabilities: { ...(this.opts.noSystemPrompt ? {} : { systemPrompt: {} }), resume: {}, list: {}, close: {} },
          },
          authMethods: [
            {
              id: 'fake-login',
              name: 'Fake login',
              description: 'A sign-in that always works',
            },
          ],
        });
      case 'authenticate':
        if (params.methodId !== 'fake-login') return this.error(f.id, -32602, 'unknown auth method');
        this.authed = true;
        return this.result(f.id, {});
      case 'session/new':
        return this.newSession(f.id, params);
      case 'session/load':
        return this.loadSession(f.id, params);
      case 'session/prompt':
        return this.prompt(f.id, params);
      case 'session/cancel':
        return this.cancel(params);
      case 'session/set_config_option':
        return this.setConfig(f.id, params);
      case 'session/set_title':
        return this.result(f.id, { title: params.title });
      case 'session/set_mode': {
        const c = this.conversations.get(String(params.sessionId));
        if (!c) return this.error(f.id, -32002, 'no such session');
        if (!MODES.some((m) => m.id === params.modeId)) return this.error(f.id, -32602, 'unknown mode');
        c.mode = String(params.modeId);
        return this.result(f.id, {});
      }
      case 'session/set_model': {
        const c = this.conversations.get(String(params.sessionId));
        if (!c) return this.error(f.id, -32002, 'no such session');
        c.model = String(params.modelId);
        return this.result(f.id, {});
      }
      default:
        if (f.id !== undefined) this.error(f.id, -32601, `${method} is not a method of the fake`);
    }
  }

  // ── sessions ──────────────────────────────────────────────────────────

  private newSession(id: unknown, p: Obj): void {
    if (this.opts.requireAuth && !this.authed) return this.error(id, -32000, 'Authentication required');
    const bad = this.badStart(p);
    if (bad) return this.error(id, -32602, bad);
    const brief = this.briefIn(p);
    const c: Conversation = {
      id: randomUUID(),
      cwd: typeof p.cwd === 'string' ? p.cwd : '',
      ...DEFAULTS,
      mcpServers: serverNames(p.mcpServers),
      ...(brief ? { brief } : {}),
      history: [],
      usedTokens: 0,
    };
    this.conversations.set(c.id, c);
    this.servers.set(c.id, readMcpServers(p));
    this.openFolder(c);
    this.result(id, { sessionId: c.id, ...this.settings(c) });
    this.commands(c);
  }

  private loadSession(id: unknown, p: Obj): void {
    if (this.opts.requireAuth && !this.authed) return this.error(id, -32000, 'Authentication required');
    const bad = this.badStart(p);
    if (bad) return this.error(id, -32602, bad);
    const sid = typeof p.sessionId === 'string' ? p.sessionId : '';
    let c = this.conversations.get(sid);
    if (!c) {
      const stored = this.read(sid);
      if (!stored) return this.error(id, -32002, `Resource not found: ${sid}`);
      c = stored;
      this.conversations.set(sid, c);
    }
    // MEASURED ON CODEX: a load resets the settings to the defaults.
    Object.assign(c, DEFAULTS);
    if (this.opts.title) this.update(c.id, { sessionUpdate: 'session_info_update', title: this.opts.title });
    c.mcpServers = serverNames(p.mcpServers);
    this.servers.set(c.id, readMcpServers(p));
    this.openFolder(c);
    for (const h of c.history) {
      this.update(c.id, {
        sessionUpdate: h.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk',
        content: { type: 'text', text: h.text },
      });
    }
    this.result(id, this.settings(c));
    this.commands(c);
  }

  /** The folder's own settings, when they count (`fake-codex-folder.ts`), with their servers. */
  private openFolder(c: Conversation): void {
    if (!c.cwd) return;
    const start = codexFolderStart(c.cwd, this.opts.config);
    this.folders.set(c.id, start);
    for (const s of start.servers) this.opts.startServer?.(s.command, s.args, c.cwd);
  }

  /** Why the adapter would not open a session on these params, if it would not. */
  private badStart(p: Obj): string | undefined {
    const prompt = p.systemPrompt as Obj | undefined;
    if (prompt !== undefined && !this.opts.noSystemPrompt) {
      const blocks = Array.isArray(prompt.content) ? (prompt.content as Obj[]) : [];
      if (blocks.length === 0 || blocks.some((b) => b.type !== 'text' || typeof b.text !== 'string' || b.text === '')) {
        return 'systemPrompt must be text blocks, none of them empty';
      }
    }
    const attached = serverNames(p.mcpServers);
    const lost = Object.entries(this.configured()).find(
      ([name, s]) => s.command === undefined && s.url === undefined && !attached.includes(name)
    );
    return lost ? `invalid transport in mcp_servers.${lost[0]}` : undefined;
  }

  private briefIn(p: Obj): string {
    const content = (p.systemPrompt as Obj | undefined)?.content;
    return this.opts.noSystemPrompt || !Array.isArray(content) ? '' : (content as Obj[]).map((b) => String(b.text)).join('\n');
  }

  /** `mcp_servers` of the config it was started with */
  private configured(): Record<string, Obj> {
    try {
      return ((JSON.parse(this.opts.config ?? '{}') as Obj).mcp_servers ?? {}) as Record<string, Obj>;
    } catch {
      return {};
    }
  }

  private settings(c: Conversation): Obj {
    return {
      modes: { currentModeId: c.mode, availableModes: MODES },
      configOptions: [
        {
          id: 'mode',
          name: 'Mode',
          category: 'mode',
          type: 'select',
          currentValue: c.mode,
          options: MODES.map((m) => ({
            value: m.id,
            name: m.name,
            description: m.description,
          })),
        },
        {
          id: 'model',
          name: 'Model',
          category: 'model',
          type: 'select',
          currentValue: c.model,
          options: FAKE_ACP_MODELS,
        },
        {
          id: 'reasoning_effort',
          name: 'Reasoning effort',
          category: 'thought_level',
          type: 'select',
          currentValue: c.effort,
          options: FAKE_ACP_EFFORTS.map((e) => ({ value: e, name: e })),
        },
      ],
    };
  }

  private setConfig(id: unknown, p: Obj): void {
    const c = this.conversations.get(String(p.sessionId));
    if (!c) return this.error(id, -32002, 'no such session');
    const value = typeof p.value === 'string' ? p.value : '';
    switch (p.configId) {
      case 'model':
        if (!FAKE_ACP_MODELS.some((m) => m.value === value)) return this.error(id, -32602, `unknown model ${value}`);
        c.model = value;
        break;
      case 'reasoning_effort':
        if (!FAKE_ACP_EFFORTS.includes(value)) return this.error(id, -32602, `unknown effort ${value}`);
        c.effort = value;
        break;
      case 'mode':
        if (!MODES.some((m) => m.id === value)) return this.error(id, -32602, `unknown mode ${value}`);
        c.mode = value;
        break;
      default:
        return this.error(id, -32602, `unknown config option ${String(p.configId)}`);
    }
    // MEASURED ON CODEX: the reply is the whole new state. Its adapter 2.18.0
    // also says it in a notification, BEFORE the reply (issue 2155).
    this.update(c.id, { sessionUpdate: 'config_option_update', configOptions: this.settings(c).configOptions });
    this.result(id, { configOptions: this.settings(c).configOptions });
  }

  private commands(c: Conversation): void {
    this.update(c.id, {
      sessionUpdate: 'available_commands_update',
      availableCommands: [
        { name: 'review', description: 'Review the current changes' },
        { name: 'status', description: 'Show the session status' },
      ],
    });
  }

  // ── a turn ────────────────────────────────────────────────────────────

  private prompt(id: unknown, p: Obj): void {
    const c = this.conversations.get(String(p.sessionId));
    if (!c) return this.error(id, -32002, 'no such session');
    const text = (Array.isArray(p.prompt) ? p.prompt : [])
      .map((b) => (b && typeof b === 'object' && (b as Obj).type === 'text' ? String((b as Obj).text) : ''))
      .filter(Boolean)
      .join('\n');
    c.history.push({ role: 'user', text });
    const a: Active = { requestId: id, conversation: c, cancelled: false, waiting: [] };
    this.active.set(c.id, a);
    const say = (words: string): void => this.say(c, words);
    const finish = (stopReason = 'end_turn'): void => this.finish(a, stopReason);

    const use = /(?:^|\n)!use (\w+) (\{.*\})\s*$/.exec(text);
    if (use) return this.useTool(a, use[1], JSON.parse(use[2]) as Obj);
    if (text.includes('Go on without it, or report')) {
      if (c.history[0].text.includes('!stubborn')) return this.ask(a);
      return this.useTool(a, 'report_to_pm', { outcome: 'blocked', summary: 'FAKE REPORT: the user refused, so I stopped' });
    }
    if (text.includes('!report')) {
      return this.useTool(a, 'report_to_pm', { outcome: 'done', summary: 'FAKE REPORT: all done' });
    }
    if (text.includes('!start')) return this.useTool(a, 'start_session', { prompt: 'something new', branch: 'fake/one' });
    if (text.includes('!brief')) {
      say(`BRIEF: ${c.brief ?? '(none)'}`);
      return finish();
    }
    if (text.includes('!error')) {
      this.active.delete(c.id);
      return this.error(id, -32603, 'fake agent failure (scripted by !error)');
    }
    if (text.includes('!think')) {
      this.update(c.id, {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'Thinking about it.' },
      });
    }
    if (text.includes('!unknown')) {
      this.update(c.id, {
        sessionUpdate: 'fake_future_variant',
        payload: { anything: true },
      });
      this.opts.write({
        jsonrpc: '2.0',
        method: '_fake/extension',
        params: { hello: 1 },
      });
      this.opts.write('this line is not JSON');
      say('UNKNOWN SURVIVED');
      return finish();
    }
    if (text.includes('!cancel-slow')) {
      let n = 0;
      a.timer = setInterval(() => {
        n++;
        if (a.cancelled || n > 1200) {
          clearInterval(a.timer);
          return finish(a.cancelled ? 'cancelled' : 'end_turn');
        }
        this.update(c.id, {
          sessionUpdate: 'agent_message_chunk',
          messageId: `m-${c.id}-slow`,
          content: { type: 'text', text: `tick ${n} ` },
        });
      }, this.opts.tickMs ?? 50);
      return;
    }
    const calls = FAKE_CALLS[/!call-([a-z]+)/.exec(text)?.[1] ?? ''];
    if (calls) {
      this.calls(c, calls(c.cwd));
      say('CALLS DONE');
      return finish();
    }
    if (text.includes('!tool')) {
      const toolCallId = `exec-${randomUUID()}`;
      this.update(c.id, {
        sessionUpdate: 'tool_call',
        toolCallId,
        kind: 'execute',
        title: 'echo fake-tool',
        status: 'in_progress',
        rawInput: { command: 'echo fake-tool', cwd: c.cwd },
        content: [{ type: 'terminal', terminalId: toolCallId }],
      });
      this.update(c.id, {
        sessionUpdate: 'tool_call_update',
        toolCallId,
        _meta: { terminal_output_delta: { data: 'fake-tool\n', terminal_id: toolCallId } },
      });
      this.update(c.id, {
        sessionUpdate: 'tool_call_update',
        toolCallId,
        status: 'completed',
        _meta: { terminal_exit: { exit_code: 0, signal: null, terminal_id: toolCallId } },
      });
      say('TOOL DONE');
      return finish();
    }
    if (text.includes('!edit')) {
      const toolCallId = `edit-${randomUUID()}`;
      this.update(c.id, {
        sessionUpdate: 'tool_call',
        toolCallId,
        kind: 'edit',
        title: 'Edit notes.txt',
        status: 'in_progress',
        locations: [{ path: path.join(c.cwd, 'notes.txt') }],
        content: [
          {
            type: 'diff',
            path: path.join(c.cwd, 'notes.txt'),
            oldText: 'old line',
            newText: 'new line',
          },
        ],
      });
      this.update(c.id, {
        sessionUpdate: 'tool_call_update',
        toolCallId,
        status: 'completed',
      });
      say('EDIT DONE');
      return finish();
    }
    if (text.includes('!two')) {
      this.ask(a);
      return this.ask(a, undefined, 'Set-Content second.txt hello');
    }
    if (text.includes('!ask')) return this.ask(a, /!ask-([a-z]+)/.exec(text)?.[1]);
    if (text.includes('!plan')) {
      this.update(c.id, {
        sessionUpdate: 'plan',
        entries: [
          { content: 'Read the code', priority: 'high', status: 'completed' },
          {
            content: 'Write the fix',
            priority: 'medium',
            status: 'in_progress',
          },
        ],
      });
      say('PLAN SENT');
      return finish();
    }
    if (text.includes('!mode')) {
      say(`MODE: ${c.mode}`);
      return finish();
    }
    if (text.includes('!state')) {
      say(`STATE: model=${c.model} effort=${c.effort} mode=${c.mode}`);
      return finish();
    }
    if (text.includes('!folder')) {
      const f = this.folders.get(c.id);
      say(`FOLDER SETTINGS: ${f?.used ? 'used' : 'left out'} (${f?.servers.map((s) => s.name).join(',') || 'nothing started'}), skills: ${f?.skills.join(',') || 'none'}`);
      return finish();
    }
    if (text.includes('!mcp')) {
      say(`MCP: ${c.mcpServers.join(',') || '(none)'}`);
      return finish();
    }
    if (text.includes('!fs')) {
      const outId = this.nextOutId++;
      a.fsWaiting = {
        id: outId,
        onAnswer: (reply) => {
          const err = reply.error as Obj | undefined;
          say(err ? `FS REFUSED ${String(err.code)}` : 'FS ANSWERED');
          finish();
        },
      };
      this.opts.write({
        jsonrpc: '2.0',
        id: outId,
        method: 'fs/read_text_file',
        params: { sessionId: c.id, path: path.join(c.cwd, 'x.txt') },
      });
      return;
    }
    say(`ACP reply to: ${text}`);
    finish();
  }

  /** Report these calls, each frame under its call's id, as the adapter does. */
  private calls(c: Conversation, frames: readonly Obj[]): void {
    let toolCallId = '';
    for (const { _meta, content, ...frame } of frames) {
      const starts = typeof frame.title === 'string';
      if (starts) toolCallId = `call-${randomUUID()}`;
      // the terminal of a call is named after the call, everywhere
      const meta = Object.fromEntries(Object.entries((_meta ?? {}) as Obj).map(([k, v]) => [k, { ...(v as Obj), terminal_id: toolCallId }]));
      const shown = Array.isArray(content) ? content.map((x: Obj) => (x.type === 'terminal' ? { ...x, terminalId: toolCallId } : x)) : undefined;
      this.update(c.id, {
        sessionUpdate: starts ? 'tool_call' : 'tool_call_update',
        toolCallId,
        ...frame,
        ...(shown ? { content: shown } : {}),
        ...(_meta ? { _meta: meta } : {}),
      });
    }
  }

  /** Call a tool of our server, as Codex's adapter reports it, and end the turn with what came of it. */
  private useTool(a: Active, tool: string, args: Obj): void {
    const c = a.conversation;
    const server = (this.servers.get(c.id) ?? []).at(0);
    if (!server) {
      this.say(c, 'NO TOOL SERVER');
      return this.finish(a, 'end_turn');
    }
    const toolCallId = `call-${randomUUID()}`;
    const call = { toolCallId, kind: 'execute', title: `${server.name}: ${tool}`, rawInput: { server: server.name, tool, arguments: args } };
    this.update(c.id, { sessionUpdate: 'tool_call', ...call, status: 'in_progress' });
    const run = (): void => {
      const calling = this.opts.callTool?.(server, tool, args) ?? Promise.resolve({ error: 'no way to call a tool' });
      void calling.then((answer) => {
        const failed = 'error' in answer;
        this.update(c.id, {
          sessionUpdate: 'tool_call_update',
          ...call,
          status: failed ? 'failed' : 'completed',
          rawOutput: failed ? { result: null, error: { message: answer.error } } : { result: answer.result, error: null },
        });
        this.say(c, failed ? `TOOL FAILED: ${answer.error}` : `CALLED ${tool}`);
        this.finish(a, 'end_turn');
      });
    };
    const entry = (this.configured()[server.name]?.tools as Record<string, Obj> | undefined)?.[tool];
    if (entry?.approval_mode === 'approve' || c.mode === 'yolo') return run();
    const outId = this.nextOutId++;
    a.waiting.push({
      id: outId,
      onAnswer: (outcome) => {
        if (outcome.outcome === 'selected' && outcome.optionId === 'allow_once') return run();
        this.update(c.id, { sessionUpdate: 'tool_call_update', ...call, status: 'failed' });
        if (a.cancelled) return this.finish(a, 'cancelled');
        // READ IN CODEX (`spike/findings/2343-other-ais.md`): unlike a command, a tool
        // that is refused is a failed call to the model, and the turn goes on
        this.say(c, `REFUSED ${tool}, SO I WENT ON`);
        this.finish(a, 'end_turn');
      },
    });
    this.opts.write({
      jsonrpc: '2.0',
      id: outId,
      method: 'session/request_permission',
      params: {
        sessionId: c.id,
        // the call is known, so the question is its id and nothing more
        toolCall: { toolCallId, kind: 'execute', status: 'pending' },
        _meta: { is_mcp_tool_approval: true },
        options: [
          { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
          { optionId: 'allow_session', name: 'Allow for This Session', kind: 'allow_always' },
          { optionId: 'cancel', name: 'Cancel', kind: 'reject_once' },
        ],
      },
    });
  }

  private ask(a: Active, kind?: string, command = 'Set-Content probe.txt hello'): void {
    const c = a.conversation;
    const toolCallId = `exec-${randomUUID()}`;
    const rawInput = { command, cwd: c.cwd };
    const asks = (kind !== undefined ? FAKE_QUESTIONS[kind] : undefined) ?? {
      earlier: { kind: 'execute', title: 'Run command', rawInput },
      // the whole command, as Codex's adapter 2.18.0 titles it (issue 2155)
      call: { kind: 'execute', title: rawInput.command, rawInput },
    };
    if (asks.earlier) {
      this.update(c.id, { sessionUpdate: 'tool_call', toolCallId, status: 'pending', ...asks.earlier });
    }
    const outId = this.nextOutId++;
    a.waiting.push({
      id: outId,
      onAnswer: (outcome) => {
        const picked = outcome.outcome === 'selected' ? outcome.optionId : undefined;
        if (picked === 'allow_once' || picked === 'accept_always') {
          this.update(c.id, {
            sessionUpdate: 'tool_call_update',
            toolCallId,
            status: 'completed',
            _meta: { terminal_exit: { exit_code: 0 } },
          });
          if (a.waiting.length > 0) return;
          this.say(c, 'ASK ALLOWED');
          return this.finish(a, 'end_turn');
        }
        // MEASURED ON CODEX: a reject ends the WHOLE turn, cancelled, no text, and
        // at once, also when another question is still up (issue 2344).
        this.update(c.id, {
          sessionUpdate: 'tool_call_update',
          toolCallId,
          status: 'failed',
          _meta: { terminal_exit: { exit_code: null } },
        });
        this.finish(a, 'cancelled');
      },
    });
    this.opts.write({
      jsonrpc: '2.0',
      id: outId,
      method: 'session/request_permission',
      params: {
        sessionId: c.id,
        toolCall: { toolCallId, status: 'pending', ...asks.call },
        // ids are NOT the kinds, and there is no reject_always — both measured
        options: [
          { optionId: 'allow_once', name: 'Yes, proceed', kind: 'allow_once' },
          {
            optionId: 'accept_always',
            name: "Yes, and don't ask again",
            kind: 'allow_always',
          },
          {
            optionId: 'cancel',
            name: 'No, and tell the fake what to do differently',
            kind: 'reject_once',
          },
        ],
      },
    });
  }

  private cancel(p: Obj): void {
    const a = this.active.get(String(p.sessionId));
    if (!a) return;
    a.cancelled = true;
    if (a.waiting.length > 0) {
      // the client answers the permission `cancelled`; the turn ends then
      return;
    }
    if (!a.timer) this.finish(a, 'cancelled');
  }

  private onReply(f: Obj): void {
    for (const a of this.active.values()) {
      const w = a.waiting.find((x) => x.id === f.id);
      if (w) {
        a.waiting = a.waiting.filter((x) => x !== w);
        const result = (f.result && typeof f.result === 'object' ? f.result : {}) as Obj;
        const outcome = (result.outcome && typeof result.outcome === 'object' ? result.outcome : {}) as Obj;
        return w.onAnswer(a.cancelled ? { outcome: 'cancelled' } : outcome);
      }
      if (a.fsWaiting && f.id === a.fsWaiting.id) {
        const w = a.fsWaiting;
        a.fsWaiting = undefined;
        return w.onAnswer(f);
      }
    }
  }

  private say(c: Conversation, words: string): void {
    const messageId = `m-${randomUUID()}`;
    const half = Math.ceil(words.length / 2);
    for (const piece of [words.slice(0, half), words.slice(half)]) {
      if (piece)
        this.update(c.id, {
          sessionUpdate: 'agent_message_chunk',
          messageId,
          content: { type: 'text', text: piece },
        });
    }
    c.history.push({ role: 'agent', text: words });
  }

  private finish(a: Active, stopReason: string): void {
    if (this.active.get(a.conversation.id) !== a) return;
    this.active.delete(a.conversation.id);
    if (a.timer) clearInterval(a.timer);
    const c = a.conversation;
    const counted = stopReason !== 'cancelled';
    if (counted) {
      c.usedTokens += 1200;
      this.update(c.id, {
        sessionUpdate: 'usage_update',
        used: c.usedTokens,
        size: 100_000,
      });
    }
    this.persist(c);
    // MEASURED ON CODEX: a cancelled (or rejected) turn reports `usage: null`.
    this.result(a.requestId, {
      stopReason,
      usage: counted
        ? {
            totalTokens: 1200,
            inputTokens: 1000,
            cachedReadTokens: 100,
            cachedWriteTokens: 0,
            outputTokens: 100,
            thoughtTokens: 0,
          }
        : null,
    });
  }

  // ── persistence ───────────────────────────────────────────────────────

  private file(id: string): string | null {
    return /^[0-9a-f-]{36}$/i.test(id) ? path.join(this.storeDir, `${id}.json`) : null;
  }

  private persist(c: Conversation): void {
    const f = this.file(c.id);
    if (!f) return;
    try {
      fs.mkdirSync(this.storeDir, { recursive: true });
      fs.writeFileSync(f, JSON.stringify(c));
    } catch {
      /* a fake that cannot save still answers */
    }
  }

  private read(id: string): Conversation | null {
    const f = this.file(id);
    if (!f) return null;
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8')) as Conversation;
    } catch {
      return null;
    }
  }

  // ── framing ───────────────────────────────────────────────────────────

  private update(sessionId: string, update: Obj): void {
    this.opts.write({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId, update },
    });
  }

  private result(id: unknown, result: Obj): void {
    this.opts.write({ jsonrpc: '2.0', id, result });
  }

  private error(id: unknown, code: number, message: string): void {
    this.opts.write({ jsonrpc: '2.0', id, error: { code, message } });
  }
}

function serverNames(v: unknown): string[] {
  return (Array.isArray(v) ? v : [])
    .map((s) => (s && typeof s === 'object' ? (s as Obj).name : undefined))
    .filter((n): n is string => typeof n === 'string');
}
