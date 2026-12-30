// The private words of a problem report (issue 2378), proved on the FINISHED
// zip: it is unzipped here and every file in it is searched. Every name below
// is invented.
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { buildReport, NOT_REPLACED, type BundleDeps } from './bundle';
import { ReportWords } from './report-files';
import { composeBrowserIssue, composeIssueBody } from './report-body';
import { CAPTURE_FILE } from './perf-capture';
import { tempDir, cleanupTempDirs } from '../../test-temp-dirs';
import { summarise } from '../../shared/perf';
import type { WorkspaceState } from '../workspace/store';

afterEach(() => {
  vi.restoreAllMocks();
  cleanupTempDirs();
});

/** The files of a zip, read back from its central directory. */
function unzip(file: string): Record<string, string> {
  const b = fs.readFileSync(file);
  const out: Record<string, string> = {};
  let at = b.readUInt32LE(b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])) + 16);
  while (b.readUInt32LE(at) === 0x02014b50) {
    const nameLength = b.readUInt16LE(at + 28);
    const name = b.toString('utf8', at + 46, at + 46 + nameLength);
    const local = b.readUInt32LE(at + 42);
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const data = b.subarray(from, from + b.readUInt32LE(at + 20));
    out[name] = (b.readUInt16LE(at + 10) === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return out;
}

const CARD = '11111111-1111-4111-8111-111111111111';
const PM = '22222222-2222-4222-8222-222222222222';
const PROJECT = '33333333-3333-4333-8333-333333333333';
const AT = '2026-12-01T10:00:00.000Z';

const ROOT = 'D:\\Klienten\\Zephyrbank\\Quillfeather';
const TREE = 'D:\\Klienten\\trees\\feature-ledger-export';
const GONE = 'D:\\Klienten\\Oldmonolith';

/** Every one of these is in the raw files, and none may be in the zip or the ticket. */
const PRIVATE = [
  'Quillfeather', 'Zephyrbank', 'Klienten', 'ledger', 'Oldmonolith', 'marigold', 'WORKBENCH-77', 'Pellucid', 'Wobbegong',
  'Tangerine', 'Snickerdoodle', 'Ptarmigan', 'Gallimaufry', 'Bumbershoot', 'zephyr-org', 'Cattywampus', 'lollygag',
  'Widdershins', 'Brouhaha', 'Skedaddle', 'Kerfuffle', 'Flibberti', 'Hullabaloo', 'Rigmarole', 'Taradiddle', 'Mumpsimus',
  'Codswallop', 'secretplan', 'Malarkey',
];

const session = (id: string, title: string, folder: string, more: object = {}): object => ({
  id,
  identity: { title, folder, providerId: 'claude-code', accentColor: '#39c5bb' },
  layoutSlot: 0,
  suspendedAt: '',
  ...more,
});

const STATE = {
  version: 6,
  sessions: [
    session(CARD, 'Pellucid login rework', TREE, {
      taskLabel: 'Untangling the Wobbegong importer',
      workFolder: ROOT,
      repoMark: { origin: 'github.com/zephyr-org/quillfeather', first: ['ba1333d5c232bfdaef7e11b3946daf03bd39f375'] },
      note: { text: 'Ask Tangerine about the invoice', by: 'user', at: AT },
      model: 'claude-opus-5-5',
      claudeExtraArgs: ['--append-system-prompt=Snickerdoodle'],
      standing: 'Snickerdoodle rules',
      startedBy: { cardId: PM, name: 'Ptarmigan lead', at: AT, reported: 'done', untold: 'The Gallimaufry report' },
      usage: { input: 1234, output: 567, cacheRead: 8, cacheCreate: 9 },
    }),
    session(PM, 'Ptarmigan lead', ROOT, { pm: true, autonomy: 'ask' }),
  ],
  window: { bounds: { x: 1, y: 2, width: 1280, height: 720 }, displayFingerprint: '0,0,2560,1392', isMaximized: false },
  layout: { panels: { [`session-${CARD}`]: { id: `session-${CARD}`, title: 'Pellucid login rework', params: { cardId: CARD, folder: TREE } } } },
  ui: {
    theme: 'nordic',
    railOrder: { [`project:${PROJECT}:d:/klienten/zephyrbank/quillfeather`]: [CARD] },
    [`composerDraft.${CARD}`]: 'please fix the Bumbershoot',
    pasteFoldMarks: [{ head: 'Bumbershoot head', len: 30, lines: 2 }],
  },
  suppressed: [{ id: 'x', kind: 'done', cardId: CARD, title: 'Pellucid login rework', body: 'Gallimaufry done', at: 5, actions: [], ruleIds: [], reason: 'quiet-hours' }],
  dispatchTemplates: [{ id: 'mine', name: 'Cattywampus critic', rolePrompt: 'Be a Cattywampus', autonomy: 'ask' }],
  projects: [
    {
      id: PROJECT, name: 'Quillfeather', color: '#8f6fd8', commonDir: `${ROOT}\\.git`, primaryPath: ROOT,
      worktreeRoot: 'D:\\Klienten\\trees', made: ['d:/klienten/trees/feature-ledger-export'],
      purposes: { 'd:/klienten/trees/feature-ledger-export': 'Widdershins export' },
      setupCommand: 'lollygag --now', baseRef: 'origin/main', copyFiles: ['.claude/.env', 'config/secretplan.json'],
    },
  ],
  pmRecords: [
    {
      cardId: PM,
      branch: 'feature/ledger-export',
      job: {
        id: PROJECT, text: 'Brouhaha for the whole team', instruction: 'Brouhaha', folder: ROOT, atOnce: 3, state: 'running',
        project: { id: PROJECT, name: 'Quillfeather' },
        template: { id: 'custom-1', name: 'Skedaddle flow', stages: ['Queued', 'Kerfuffle check', 'Done'] },
        start: { command: '/lollygag {item}' }, startedAt: AT, reportNote: 'Gallimaufry',
        items: [
          {
            id: 'FLIBBERTI-9', title: 'Flibberti gateway', stage: 'Kerfuffle check',
            link: 'https://github.com/zephyr-org/quillfeather/issues/41', pr: 'https://github.com/zephyr-org/quillfeather/pull/42',
            history: [{ stage: 'Queued', at: AT }], from: { base: 'origin/hullabaloo', into: 'hullabaloo' },
            sessions: [{ cardId: CARD, name: 'Pellucid login rework', at: AT, purpose: 'work', folder: TREE, branch: 'feature/ledger-export' }],
            needsYou: { reason: 'Say yes to the Rigmarole', at: AT },
          },
        ],
      },
    },
  ],
  editor: { choice: 'custom', customPath: 'D:\\Klienten\\tools\\codswallop.exe' },
  push: { push: true, webhook: false, service: 'ntfy', ntfyServer: 'https://ntfy.zephyr-org.example' },
  // fields this build has never heard of
  taradiddleOf: { Taradiddle: { name: 'Taradiddle' } },
  futureField: 'Taradiddle',
};

const line = (msg: string, fields: object, level = 'info'): string =>
  JSON.stringify({ ts: AT, level, subsystem: 'app', msg, ...fields });

const BEAT = line(
  'cpu heartbeat',
  {
    coreCount: 32, totalCores: 2.4, lagMaxMs: 1889, procs: [{ type: 'Browser', pid: 57604, cores: 0.4, rssMb: 249 }],
    children: { stream: 17, git: 3 }, git: { started: 47, startMs: 335, startMaxMs: 25, mostAlive: 6 }, sysTop: { 'svchost.exe': 97, 'Malarkey.exe': 12 }, loopP99Ms: 265.4,
  },
  'warn'
);

const LOG = [
  line('session created', { sessionId: CARD, folder: TREE, title: 'Pellucid login rework' }),
  // every spelling of one folder
  line('fs:read refused: outside', { path: `${ROOT}\\src\\secretplan.ts` }),
  line('x', { error: `Error: ENOENT: no such file or directory, open '${ROOT}\\src\\secretplan.ts'` }),
  line('x', { error: `EPERM at ${ROOT.toLowerCase().replaceAll('\\', '/')}/notes and more words` }),
  line('x', { error: `payload {"cwd":"${ROOT.replaceAll('\\', '\\\\')}"} was refused` }),
  line('x', { error: `GET /file?path=${encodeURIComponent(ROOT)} failed 404` }),
  line('x', { error: 'cannot read file:///D:/Klienten/Zephyrbank/Quillfeather/readme.md' }),
  line('x', { error: 'cd /d/Klienten/Zephyrbank/Quillfeather: No such file or directory' }),
  line('transcript bound', { file: `C:\\Users\\marigold\\.claude\\projects\\${ROOT.replace(/[^A-Za-z0-9]/g, '-')}\\${CARD}.jsonl` }),
  // things that are in no workspace.json
  line('session created', { sessionId: PM, folder: GONE, title: 'Mumpsimus cleanup' }),
  line('x', { error: 'the Mumpsimus-cleanup worktree of oldmonolith is gone' }),
  line('x', { error: "fatal: a branch named 'feature/taradiddle' already exists" }),
  line('x', { error: 'Command failed: git -C C:\\Users\\marigold\\x commit -m Taradiddle --author=marigold\nfatal: nope' }),
  line('x', { error: 'fatal: unable to access https://github.com/zephyr-org/quillfeather.git/: 503' }),
  line('x', { error: 'push to git@github.com:zephyr-org/quillfeather.git by marigold@zephyr-org.example on WORKBENCH-77' }),
  line('permission asked', { tool: 'mcp__taradiddle__lookup' }),
  line('hook refused', { host: '10.20.30.40:8080', origin: 'http://127.0.0.1:5000' }),
  line('some new line', { resource: 'Taradiddle resource', byFolder: { [GONE]: 3 } }),
  BEAT,
  '{"ts":"2026-12-01T10:00:00.000Z","msg":"Taradiddle cut off he',
].join('\n');

function deps(over: { state?: string; log?: string; backup?: string; ais?: string } = {}): BundleDeps {
  const root = tempDir('sb-private-');
  const logsDir = path.join(root, 'logs');
  fs.mkdirSync(logsDir);
  fs.writeFileSync(path.join(logsDir, 'switchboard.log'), over.log ?? LOG);
  fs.writeFileSync(path.join(logsDir, 'switchboard.log.1'), `${line('older', { folder: ROOT })}\n`);
  fs.writeFileSync(path.join(logsDir, 'Taradiddle notes.txt'), 'Taradiddle');
  fs.writeFileSync(path.join(root, 'workspace.json'), over.state ?? JSON.stringify(STATE));
  if (over.backup !== undefined) fs.writeFileSync(path.join(root, 'workspace.json.bak'), over.backup);
  if (over.ais !== undefined) fs.writeFileSync(path.join(root, 'ais.json'), over.ais);
  fs.writeFileSync(path.join(root, CAPTURE_FILE), '{"t":"2026-12-01T10:00:00.000Z","kind":"loop","p50":1.2,"p99":48}\n');
  return {
    logsDir,
    userDataDir: root,
    outDir: path.join(root, 'out'),
    version: '0.9.2',
    identity: { commit: 'abc1234', branch: 'feature/taradiddle', dirty: false, builtAt: AT },
    uptimeMs: 65_000,
    now: () => new Date(AT),
    perf: summarise({ interactions: [{ name: 'keystroke', ms: 41, at: 1 }], longTasks: [], keystrokes: null, loop: null }),
    machine: { users: ['marigold'], computers: ['WORKBENCH-77'], homes: ['C:\\Users\\marigold'] },
  };
}

async function build(d: BundleDeps) {
  const { bundle, words } = await buildReport(d);
  expect(bundle.ok).toBe(true);
  return { bundle, words, files: unzip(bundle.path as string) };
}

function expectNoneOf(text: string, where: string): void {
  const low = text.toLowerCase();
  for (const name of PRIVATE) expect(low.includes(name.toLowerCase()), `${name} in ${where}`).toBe(false);
}

/** The zip of one small workspace and log: its two files, and all of it as one text. */
async function zipOf(state: object, log: string[], ais?: object) {
  const raw = JSON.stringify(state) + log.join('\n');
  const { files } = await build(
    deps({ state: JSON.stringify(state), log: log.join('\n'), ...(ais ? { ais: JSON.stringify(ais) } : {}) })
  );
  const lines = files['logs/switchboard.log'].trim().split('\n').map((l) => JSON.parse(l) as Record<string, string>);
  return {
    raw,
    lines,
    state: JSON.parse(files['workspace.json']) as WorkspaceState,
    all: Object.entries(files).flat().join('\n'),
  };
}

/** The words are in the raw files, or the test proves nothing, and not in the zip. */
function expectGone(zip: { raw: string; all: string }, words: string[]): void {
  for (const w of words) {
    expect(zip.raw.toLowerCase().includes(w.toLowerCase()), `${w} in the raw files`).toBe(true);
    expect(zip.all.toLowerCase().includes(w.toLowerCase()), `${w} in the zip`).toBe(false);
  }
}

describe('a value that was built from something the user typed', () => {
  it('a custom AI: its name, and the id made from the name, in every field and in a message', async () => {
    const id = 'custom:umbrellabird-coder';
    const zip = await zipOf(
      {
        version: 6,
        sessions: [
          session(CARD, 'One', ROOT, {
            identity: { title: 'One', folder: ROOT, providerId: id },
            conversations: { [id]: { nativeSessionId: PM } },
            aiSwitches: [{ kind: 'ai-switch', id: PM, from: { providerId: 'claude-code', name: 'Claude Code' }, to: { providerId: id, name: 'Umbrellabird Coder' }, at: AT }],
          }),
        ],
      },
      [
        line('custom AI added', { id, command: 'umbrellabird-cli', args: 2 }),
        line('session started', { provider: id, sessionId: CARD }),
        line('switched', { to: id, installed: ['claude-code', id] }),
        // one that was taken away again: no file knows it any more
        line('custom AI removed', { id: 'custom:plumbago' }),
        line('x', { error: 'spawn umbrellabird-cli ENOENT: Umbrellabird Coder did not start' }),
        // only ais.json knows this one, and nothing in the message marks it as a name
        line('x', { error: 'the program did not start, wintergreen-key refused' }),
      ],
      { version: 1, custom: [{ id, name: 'Umbrellabird Coder', command: 'umbrellabird-cli', args: ['--key', 'wintergreen-key'], addedAt: 1 }] }
    );
    expectGone(zip, ['umbrellabird', 'plumbago', 'wintergreen']);
    // and it is still possible to see that they are all one AI
    const ai = zip.state.sessions[0].identity.providerId;
    expect(ai).toMatch(/^AI \d$/);
    expect(zip.lines[0].id).toBe(ai);
    expect(zip.lines[1].provider).toBe(ai);
    expect(zip.lines[2]).toMatchObject({ to: ai, installed: ['claude-code', ai] });
    expect(Object.keys(zip.state.sessions[0].conversations ?? {})).toEqual([ai]);
    expect(zip.lines[5].error).toMatch(/^the program did not start, (?:name|AI) \d refused$/);
  });

  it('a word an AI chose for its own messages: only the words of the ACP standard stay', async () => {
    const id = 'custom:nightjar';
    const say = (frameType: string): string => line('claude spoke first', { frameType });
    const standard = ['notification:session/update', 'request:session/request_permission', 'request:fs/read_text_file', 'session/update:tool_call', 'control_request:can_use_tool', 'tool_progress'];
    const zip = await zipOf(
      { version: 6, sessions: [session(CARD, 'One', ROOT, { identity: { title: 'One', folder: ROOT, providerId: id } })] },
      [
        ...['notification:_nightjar/status', 'request:nightjar/ask', 'session/update:nightjar_mood', 'nightjar_progress', 'notification:_quokka/ping'].map(say),
        line('session status', { cause: 'acp:nightjar_done' }),
        line('session status', { cause: 'stream:acp:quokka_done' }),
        ...standard.map(say),
        line('session status', { cause: 'acp:end_turn' }),
      ],
      { version: 1, custom: [{ id, name: 'Nightjar', command: 'nightjar-cli', args: [], addedAt: 1 }] }
    );
    expectGone(zip, ['nightjar', 'quokka']);
    expect(zip.lines[0].frameType).toMatch(/^notification:\D+ \d$/);
    expect(zip.lines[6].cause).toMatch(/^stream:acp:\D+ \d$/);
    expect(zip.lines.slice(7).map((l) => l.frameType ?? l.cause)).toEqual([...standard, 'acp:end_turn']);
  });

  it('an option for the CLI: the switch stays when it is a known one, the value never', async () => {
    const zip = await zipOf({ version: 6, sessions: [session(CARD, 'One', ROOT, { claudeExtraArgs: ['--agent=Plumbago'] })] }, [
      line('took an option out', { option: '--mcp-config=tamarisk.json' }),
      line('took an option out', { option: '--agent=Plumbago' }),
      line('took an option out', { option: '--moonraker-mode' }),
      line('x', { error: 'the agent Plumbago is not there' }),
    ]);
    expectGone(zip, ['plumbago', 'tamarisk', 'moonraker']);
    expect(zip.lines.slice(0, 3).map((l) => l.option)).toEqual(['--mcp-config=[...]', '--agent=[...]', '--[...]']);
  });

  it('a commit, in a field or in a message: a search for one finds a public repository', async () => {
    const [first, head] = ['3f786850e387550fdab836ed7e6dc881de23001b', '89e6c98d92887913cadf06b2adb97f26cde4849b'];
    const zip = await zipOf({ version: 6, sessions: [session(CARD, 'One', ROOT, { repoMark: { origin: 'github.com/a/b', first: [first] } })] }, [
      line('x', { error: `HEAD is now at ${head.slice(0, 7)}, was ${head}` }),
      line('x', { from: head, ref: head, resource: head }),
    ]);
    expectGone(zip, [first, head.slice(0, 7)]);
    expect(zip.lines[0].error).toMatch(/^HEAD is now at hash \d, was hash \d$/);
  });

  it('the server, the group and the repository of an address of their own, each by itself', async () => {
    const zip = await zipOf({ version: 6, sessions: [session(CARD, 'One', ROOT, { repoMark: { origin: 'git.octavia.example/platform-x/moonraker' } })] }, [
      line('x', { error: 'ssh: Could not resolve hostname git.octavia.example: Name or service not known' }),
      line('x', { error: 'remote: moonraker of platform-x is archived, ask Octavia' }),
    ]);
    expectGone(zip, ['octavia', 'platform-x', 'moonraker']);
    expect(zip.lines[0].error).toMatch(/^ssh: Could not resolve hostname address \d: Name or service not known$/);
  });

  it('a folder that only a path names, when a message says its name alone', async () => {
    const zip = await zipOf({ version: 6, sessions: [session(CARD, 'One', ROOT)] }, [
      // the line above the one that explains it
      line('x', { error: 'Marzipan stopped' }),
      line('fs:read refused: outside', { path: 'D:\\Tamarisk\\Marzipan\\src\\feed\\list.ts' }),
      line('x', { error: 'the feed of Tamarisk is empty' }),
    ]);
    expectGone(zip, ['marzipan', 'tamarisk']);
    // what is inside a project is not looked for: every project has a "feed"
    expect(zip.lines[2].error).toMatch(/^the feed of folder \d is empty$/);
  });

  it('a title of nothing but digits, a template, a rule, a model and an app link', async () => {
    const zip = await zipOf(
      {
        version: 6,
        sessions: [session(CARD, '0151-2345678', ROOT, { model: 'gemini-plumbago-tuned' })],
        rules: [{ id: 'rule-snorkelling', name: 'Snorkelling rule', on: true }],
        dispatchTemplates: [{ id: 'cattywampus', name: 'Cattywampus', rolePrompt: 'x' }],
      },
      [
        line('session created', { title: '0151-2345678' }),
        line('x', { error: 'session 0151-2345678 ended' }),
        line('fired', { ruleId: 'rule-snorkelling', rules: 'default:sound:done,rule-snorkelling', templateId: 'cattywampus' }),
        line('links:openApp opened', { scheme: 'ziggurat' }),
        line('some new table', { byName: { Quokka: 1 } }),
      ]
    );
    expectGone(zip, ['0151-2345678', 'plumbago', 'snorkelling', 'cattywampus', 'ziggurat', 'quokka']);
    expect(zip.lines[2].rules).toMatch(/^default:sound:done,name \d$/);
  });
});

describe('what the zip must not lose', () => {
  it('error codes, switches and our own words, also after one of them stood in quotes', async () => {
    const said = [
      '{"code":"ENOENT","syscall":"openat"}',
      "Error: ENOENT: no such file or directory, listen EADDRINUSE",
      "error: option '--effort <value>' argument 'plumbago' is invalid",
      "SyntaxError: Unexpected token 'export'",
      'EPIPE at afterWriteDispatched (node:internal/stream_base_commons:161:15)',
    ];
    const zip = await zipOf({ version: 6, sessions: [session(CARD, 'One', ROOT)] }, said.map((error) => line('x', { error })));
    expect(zip.lines.map((l) => l.error)).toEqual([
      '{"code":"ENOENT","syscall":"name 1"}', said[1], "error: option '--effort <value>' argument 'name 2' is invalid", said[3], said[4],
    ]);
  });

  it('the closed values of our own fields', async () => {
    const fields = {
      code: 'fetch-failed', status: 'needs-permission', op: 'set_item_stage', cause: 'stream:result:success', held: 'toast,sound', worktree: 'not asked',
      provider: 'claude-code', templateId: 'builtin:code-reviewer', ruleId: 'default:needs-you:needs-permission', tool: 'NotebookEdit', scope: 'project',
      model: 'claude-opus-5-5', frameType: 'tool_progress', arrangement: '0,0,2560,1392@1.5|2560,0,1920,1032', worker: 'a81f0c2d9b7e4f613',
    };
    const zip = await zipOf({ version: 6, sessions: [session(CARD, 'One', ROOT)] }, [
      line('x', fields),
      line('x', { error: 'worker a81f0c2d9b7e4f613 ended' }),
    ]);
    expect(zip.lines[0]).toMatchObject(fields);
    // an id of the app's own is not a commit
    expect(zip.lines[1].error).toBe('worker a81f0c2d9b7e4f613 ended');
  });

  it('a turn for the app, however long one line takes', async () => {
    const slow = line('x', { error: Array.from({ length: 1_500 }, (_, i) => `C:\\a b${i}`).join(' ') });
    const log = Array.from({ length: 150 }, (_, i) => slow.replace('a b0', `a z${i}`));
    let turns = 0;
    let done = false;
    const count = (): void => void (done || (turns++, setImmediate(count)));
    setImmediate(count);
    const words = await ReportWords.learn([], { users: [], computers: [], homes: [] });
    turns = 0;
    await words.rewrite({ name: 'l', kind: 'log', bytes: Buffer.from(log.join('\n')) });
    done = true;
    // by the line it was one turn for every 400: none at all here
    expect(turns).toBeGreaterThan(3);
  });
});

describe('the finished zip', () => {
  it('holds none of the private words, in any file or file name', async () => {
    const { files } = await build(deps());
    expect(Object.keys(files).sort()).toEqual([
      'bundle-info.txt', 'logs/switchboard.log', 'logs/switchboard.log.1', CAPTURE_FILE, 'performance-summary.txt', 'workspace.json',
    ]);
    // The fixture is only worth something if the raw files do hold them.
    const raw = (JSON.stringify(STATE) + LOG).toLowerCase();
    for (const name of PRIVATE) expect(raw.includes(name.toLowerCase()), name).toBe(true);
    for (const [name, text] of Object.entries(files)) expectNoneOf(name + text, name);
  });

  it('gives one folder one stand-in, in every file and every spelling', async () => {
    const { files } = await build(deps());
    const state = JSON.parse(files['workspace.json']) as WorkspaceState;
    const project = state.projects[0].primaryPath;
    expect(project).toMatch(/^folder \d+$/);
    expect(state.sessions[1].identity.folder).toBe(project);
    expect(state.sessions[0].workFolder).toBe(project);
    expect(Object.keys((state.ui as { railOrder: object }).railOrder)).toEqual([`project:${PROJECT}:${project}`]);
    expect(JSON.parse(files['logs/switchboard.log.1'])).toMatchObject({ folder: project });

    const lines = files['logs/switchboard.log'].trim().split('\n').map((l) => JSON.parse(l) as Record<string, string>);
    expect(lines[0].folder).toBe(state.sessions[0].identity.folder);
    expect(lines[0].title).toBe(state.sessions[0].identity.title);
    expect(lines[1].path.startsWith(`${project}\\src\\file `)).toBe(true);
    // the file in the field and the file in the error message are one file
    expect(lines[2].error).toBe(`Error: ENOENT: no such file or directory, open '${lines[1].path}'`);
    for (const l of lines.slice(3, 9)) expect(l.error ?? l.file, JSON.stringify(l)).toContain(project);
    expect(lines[3].error).toMatch(/and more words$/);
    expect(lines[8].file).toBe(`home folder\\.claude\\projects\\${project}\\${CARD}.jsonl`);
    // a folder and a session that only the log knows
    expect(lines[10].error).toBe(`the ${lines[9].title} worktree of ${lines[9].folder} is gone`);
  });

  it('keeps what the zip exists for: numbers, times, ids, states, messages, heartbeats', async () => {
    const { files } = await build(deps());
    const state = JSON.parse(files['workspace.json']) as WorkspaceState;
    expect(state.sessions[0]).toMatchObject({
      id: CARD, model: 'claude-opus-5-5', layoutSlot: 0, usage: { input: 1234, output: 567 }, note: { by: 'user', at: AT },
    });
    expect(state.window).toEqual(STATE.window);
    expect(state.pmRecords[0].job?.items[0].pr).toMatch(/^repository \d+\/pull\/42$/);
    const lines = files['logs/switchboard.log'].trim().split('\n');
    expect(lines).toHaveLength(LOG.split('\n').length);
    const beat = JSON.parse(BEAT) as Record<string, unknown>;
    expect(JSON.parse(lines[18])).toEqual({ ...beat, sysTop: { 'svchost.exe': 97, 'program 1': 12 } });
    expect(JSON.parse(lines[16])).toMatchObject({ host: 'address 3:8080', origin: 'http://127.0.0.1:5000' });
    expect(files['logs/switchboard.log']).toContain('fatal: a branch named');
    expect(files['bundle-info.txt']).toContain('commit:        abc1234');
    expect(files['bundle-info.txt']).toContain('branch:        a development branch');
    expect(files[CAPTURE_FILE]).toContain('"p99":48');
  });

  it('says how many programs run and which most, with the names nobody knows replaced (issue 2448)', async () => {
    // `qprocess` shortens a long name: a known one is still known
    const sysTop = { 'node.exe': 122, 'runtimebroke...': 40, 'msedgewebvie...': 31, 'malarkey too...': 12, 'malarkey.exe': 3 };
    const line = JSON.stringify({ ts: AT, level: 'info', subsystem: 'cpu', msg: 'running programs', why: 'slow', sysProcs: 812, sysEnumMs: 180, sysTop, tool: 'qprocess' });
    const d = { ...deps({ log: line }), programs: { sysProcs: 812, sysEnumMs: 180, sysTop, tool: 'qprocess' } };
    const { files } = await build(d);
    expect(files['bundle-info.txt']).toContain(
      'programs:      812 running, counted in 180 ms; most common: node.exe 122, runtimebroke... 40, msedgewebvie... 31, program 1 12, program 2 3\n'
    );
    expect(JSON.parse(files['logs/switchboard.log'])).toMatchObject({
      msg: 'running programs', why: 'slow', tool: 'qprocess', sysTop: { 'node.exe': 122, 'runtimebroke...': 40, 'msedgewebvie...': 31, 'program 1': 12, 'program 2': 3 },
    });
    for (const [name, text] of Object.entries(files)) expect(text.toLowerCase(), name).not.toContain('malarkey');
  });

  it('leaves out a field nobody listed, its name included', async () => {
    const { files } = await build(deps());
    const state = JSON.parse(files['workspace.json']) as Record<string, unknown>;
    expect(Object.entries(state).slice(-2)).toEqual([['left out field 2', '[left out]'], ['left out field 3', '[left out]']]);
    // in the log the name of the field is our own word and stays
    expect(files['logs/switchboard.log']).toContain('"resource":"[left out: 19 characters]"');
  });

  it('leaves a file out when the replacing fails, and says so', async () => {
    const real = Object.getOwnPropertyDescriptor(ReportWords.prototype, 'rewrite')?.value as ReportWords['rewrite'];
    vi.spyOn(ReportWords.prototype, 'rewrite').mockImplementation(function (this: ReportWords, f) {
      return f.name === 'logs/switchboard.log' ? Promise.reject(new Error('Taradiddle')) : real.call(this, f);
    });
    const { files, bundle } = await build(deps());
    expect(Object.keys(files)).not.toContain('logs/switchboard.log');
    expect(Object.keys(files)).toContain('logs/switchboard.log.1');
    expect(files['bundle-info.txt']).toContain(`logs/switchboard.log: ${NOT_REPLACED}`);
    expect(bundle.skipped).toContainEqual({ name: 'logs/switchboard.log', reason: NOT_REPLACED });
    for (const [name, text] of Object.entries(files)) expectNoneOf(text, name);
  });

  it('puts no file in when the names cannot be learned at all', async () => {
    vi.spyOn(ReportWords, 'learn').mockRejectedValue(new Error('Taradiddle'));
    const d = deps();
    const { files, words } = await build(d);
    expect(words).toBeNull();
    expect(Object.keys(files).sort()).toEqual(['bundle-info.txt', 'performance-summary.txt']);
    expectNoneOf(files['bundle-info.txt'], 'bundle-info.txt');
    // and the ticket sends no log line either
    const body = composeIssueBody({ ...ticket(d), words });
    expect(body).toContain('the names in the log could not be replaced');
    expect(body).not.toContain('cpu heartbeat"');
  });

  it('leaves a damaged workspace.json out, and takes the names from its backup', async () => {
    const { files } = await build(deps({ state: '{"sessions":[{"title":"Taradidd', backup: JSON.stringify(STATE) }));
    expect(files['workspace.json']).toBeUndefined();
    expect(files['bundle-info.txt']).toContain(`workspace.json: ${NOT_REPLACED}`);
    for (const [name, text] of Object.entries(files)) expectNoneOf(text, name);
    expect(files['logs/switchboard.log']).toContain('no such file or directory');
  });

  it('with no names to search for at all, leaves the error messages out too', async () => {
    const log = line('x', { error: 'the Bumbershoot failed', ms: 41 });
    const { files } = await build(deps({ state: 'not json', log }));
    expect(JSON.parse(files['logs/switchboard.log'])).toMatchObject({ ms: 41, error: '[left out: 22 characters]' });
  });
});

const ticket = (d: BundleDeps) => ({
  description: 'my own words',
  version: d.version,
  identity: d.identity,
  logsDir: d.logsDir,
  bundlePath: 'C:\\Users\\marigold\\AppData\\Roaming\\switchboard\\switchboard-logs-v0.9.2.zip',
  uptimeMs: 1000,
});

describe('the ticket’s own text', () => {
  it('holds none of them, says it is public, and says what is in the zip', async () => {
    const d = deps();
    const { words } = await build(d);
    const form = composeBrowserIssue({ ...ticket(d), words, title: 't' });
    if (!form.ok) throw new Error('expected a url');
    for (const body of [composeIssueBody({ ...ticket(d), words }), decodeURIComponent(form.url)]) {
      expectNoneOf(body, 'the ticket');
      expect(body).toContain('switchboard-logs-v0.9.2.zip');
      expect(body).toContain('This ticket is public, and the zip holds');
      expect(body).toContain('"lagMaxMs":1889');
      expect(body).toContain('"svchost.exe":97');
    }
  });
});
