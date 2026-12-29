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
    children: { stream: 17, git: 3 }, sysTop: { 'svchost.exe': 97, 'Malarkey.exe': 12 }, loopP99Ms: 265.4,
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

function deps(over: { state?: string; log?: string; backup?: string; extraLog?: string } = {}): BundleDeps {
  const root = tempDir('sb-private-');
  const logsDir = path.join(root, 'logs');
  fs.mkdirSync(logsDir);
  fs.writeFileSync(path.join(logsDir, 'switchboard.log'), over.log ?? LOG);
  fs.writeFileSync(path.join(logsDir, 'switchboard.log.1'), `${line('older', { folder: ROOT })}\n`);
  fs.writeFileSync(path.join(logsDir, 'Taradiddle notes.txt'), 'Taradiddle');
  fs.writeFileSync(path.join(root, 'workspace.json'), over.state ?? JSON.stringify(STATE));
  if (over.backup !== undefined) fs.writeFileSync(path.join(root, 'workspace.json.bak'), over.backup);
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
