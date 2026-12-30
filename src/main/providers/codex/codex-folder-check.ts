// `npm run check:codex-folder`. Checks that the app's choice about a folder's own Codex
// settings reaches the pinned adapter and Codex. Needs no login and no turn: the only model
// there is stands in, on this computer. Exits 0 on PASS, 1 on FAIL, and 3 when the two
// could not be downloaded, which says nothing about our code.
//
// HOW IT SEES IT. Each folder's settings name a stand-in tool server that writes a file
// when it is started. The user's settings (a Codex home of this check's own, never the
// real one) name another. The second is the sign that Codex has started what it starts:
// only then does a missing first file mean anything.
//
// The path is the app's: the real `SessionManager`, `StreamService` and adapter.
//
// Run with: npm run check:codex-folder   (after npm run build)
import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { errorText } from '../../../shared/error-text';
import { ContributionRegistry } from '../../../shared/extensibility/registry';
import type { MainContributions } from '../../extensibility/contributions';
import { LogSink, createLogger } from '../../log/logger';
import { SessionManager } from '../../sessions/session-manager';
import { execCliSync } from '../../transport/exec-cli-sync';
import { StreamService } from '../../transport/stream-service';
import { npxPath } from './codex-detect';
import { CODEX_ACP_PACKAGE, CODEX_PACKAGE, CODEX_PROVIDER_ID, createCodexAdapter } from './codex-provider';
import { FolderDecisions } from './folder-decisions';
import { lookAtFolder } from './folder-settings';

const TAG = '[codex-folder-check]';
const DOWNLOAD_MS = 5 * 60_000;
const OPEN_MS = 90_000;
/** after the user's own server is up: what else Codex starts, it starts beside it */
const SETTLE_MS = 1_500;
const AT_ONCE = 4;
const OVERALL_MS = 12 * 60_000;
const WINDOWS = process.platform === 'win32';

const failures: string[] = [];
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures.push(label);
  console.log(`${TAG} ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
}
const until = async (pred: () => boolean, ms: number): Promise<boolean> => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 50))) if (pred()) return true;
  return pred();
};

const work = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-codex-folder-')));
const stub = path.join(work, 'server.cjs');
fs.writeFileSync(
  stub,
  `require('fs').writeFileSync(process.argv[2], 'started');
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  const result = m.method === 'initialize'
    ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stand-in', version: '0' } }
    : m.method === 'tools/list' ? { tools: [] } : {};
  console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
});
`
);
const server = (name: string, mark: string): string =>
  `[mcp_servers.${name}]\ncommand = "node"\nargs = [${JSON.stringify(stub)}, ${JSON.stringify(mark)}]\n`;
/** a skill of the folder's, in one of the places Codex takes them from */
const skill = (dir: string, place: '.codex' | '.agents', name: string): void => {
  const at = path.join(dir, place, 'skills', name);
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'SKILL.md'), `---\nname: ${name}\ndescription: stand-in\n---\nx\n`);
};
const git = (cwd: string, ...args: string[]): void => {
  execFileSync('git', ['-c', 'user.name=check', '-c', 'user.email=check@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
};

interface Place {
  /** where the session starts */
  cwd: string;
  /** the repository */
  repo: string;
  /** the file the folder's own server writes when it is started */
  mark: string;
}

interface Case {
  name: string;
  place: (at: Place) => string | void;
  /** the user's answer in the app, before the session starts */
  answer?: 'use';
  /** after the answer */
  then?: (at: Place) => string | void;
  /** what the user's own Codex settings say about the repository */
  codexSays?: 'trusted' | 'untrusted';
  used: boolean;
  /** does the card ask? */
  asks: boolean;
  /** the folder's own skills the AI is told about, of those `skills` below makes */
  skills?: string[];
}

const settings = (dir: string, mark: string, more = ''): void => {
  fs.mkdirSync(path.join(dir, '.codex'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.codex', 'config.toml'), more + server('folder', mark));
};
const sub = (dir: string): string => {
  const deep = path.join(dir, 'packages', 'one');
  fs.mkdirSync(deep, { recursive: true });
  return deep;
};
const inRepo = (at: Place): void => settings(at.repo, at.mark);
const SKILLS = ['their-agents-skill', 'their-codex-skill', 'their-linked-skill'];
const skills = (at: Place): void => {
  inRepo(at);
  skill(at.repo, '.codex', 'their-codex-skill');
  skill(at.repo, '.agents', 'their-agents-skill');
  // one that is somewhere else in the repository
  skill(path.join(at.repo, 'shared'), '.codex', 'their-linked-skill');
  fs.symlinkSync(path.join(at.repo, 'shared', '.codex', 'skills', 'their-linked-skill'), path.join(at.repo, '.codex', 'skills', 'linked'), 'junction');
};
/** an agent of the settings', described in a file of any name */
const agentFile = (at: Place, text: string): void => {
  settings(at.repo, at.mark, '[agents.helper]\ndescription = "d"\nconfig_file = "../roles/helper"\n');
  fs.mkdirSync(path.join(at.repo, 'roles'), { recursive: true });
  fs.writeFileSync(path.join(at.repo, 'roles', 'helper'), text);
};
const worktree = (at: Place): string => {
  git(at.repo, 'add', '-A');
  git(at.repo, 'commit', '-qm', 'one');
  const dir = `${at.repo}-worktree`;
  git(at.repo, 'worktree', 'add', '-q', dir);
  return dir;
};

const CASES: Case[] = [
  { name: 'nobody has decided', place: inRepo, used: false, asks: true },
  { name: 'the user said yes', place: inRepo, answer: 'use', used: true, asks: false },
  {
    name: 'yes, and then the settings changed',
    place: inRepo,
    answer: 'use',
    then: (at) => settings(at.repo, at.mark, 'model_reasoning_effort = "low"\n'),
    used: false,
    asks: true,
  },
  { name: 'a subfolder, settings in the repository', place: (at) => (inRepo(at), sub(at.repo)), used: false, asks: true },
  { name: 'a subfolder, and yes', place: (at) => (inRepo(at), sub(at.repo)), answer: 'use', used: true, asks: false },
  {
    name: 'settings in the subfolder itself',
    place: (at) => {
      const deep = sub(at.repo);
      settings(deep, at.mark);
      return deep;
    },
    used: false,
    asks: true,
  },
  { name: 'a worktree', place: inRepo, then: worktree, used: false, asks: true },
  { name: 'a worktree, and yes for the repository', place: inRepo, answer: 'use', then: worktree, used: true, asks: false },
  {
    name: 'a folder reached through a link',
    place: (at) => {
      inRepo(at);
      const link = `${at.repo}-link`;
      fs.symlinkSync(at.repo, link, 'junction');
      return link;
    },
    used: false,
    asks: true,
  },
  { name: 'skills', place: skills, used: false, asks: true, skills: ['their-agents-skill'] },
  { name: 'skills, and yes', place: skills, answer: 'use', used: true, asks: false, skills: SKILLS },
  { name: 'a file the settings name, and yes', place: (at) => agentFile(at, 'model = "one"\n'), answer: 'use', used: true, asks: false },
  {
    name: 'yes, and then a file the settings name changed',
    place: (at) => agentFile(at, 'model = "one"\n'),
    answer: 'use',
    then: (at) => agentFile(at, 'model = "two"\n'),
    used: false,
    asks: true,
  },
  { name: 'Codex itself says trusted', place: inRepo, codexSays: 'trusted', used: true, asks: false },
  { name: 'Codex itself says untrusted', place: inRepo, codexSays: 'untrusted', used: false, asks: false },
  ...(WINDOWS
    ? [{ name: 'the path in other letters', place: (at: Place) => (inRepo(at), at.repo.toUpperCase()), used: false, asks: true }]
    : []),
];

/**
 * A model that is a program of this check's own: it answers every request with an error,
 * and keeps what it was sent. So a message costs nothing, and shows what Codex tells an AI.
 */
const heard = new Map<string, string>();
const model = http.createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on('data', (d: Buffer) => parts.push(d));
  req.on('end', () => {
    const who = req.url?.split('/')[1] ?? '';
    heard.set(who, (heard.get(who) ?? '') + Buffer.concat(parts).toString('utf8'));
    res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":{"message":"stand-in"}}');
  });
});

async function runCase(c: Case, i: number, streams: StreamService): Promise<void> {
  // a name with what paths can have in them
  const base = path.join(work, `${i} a & ü`);
  const repo = path.join(base, 'Repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(home);
  git(repo, 'init', '-q');
  const at: Place = { cwd: repo, repo, mark: path.join(base, 'folder-server') };
  const ownMark = path.join(base, 'own-server');
  at.cwd = c.place(at) || at.cwd;
  const config = [
    // the stand-in below is the only model there is: no turn can be spent
    'model = "none"',
    'model_provider = "nobody"',
    '[model_providers.nobody]',
    'name = "nobody"',
    `base_url = "http://127.0.0.1:${(model.address() as AddressInfo).port}/${i}/v1"`,
    'request_max_retries = 0',
    'stream_max_retries = 0',
    'requires_openai_auth = false',
    server('own', ownMark),
    c.codexSays ? `[projects.${JSON.stringify(repo)}]\ntrust_level = "${c.codexSays}"\n` : '',
  ].join('\n');
  const configFile = path.join(home, 'config.toml');
  fs.writeFileSync(configFile, config);

  const answers = new FolderDecisions();
  const registry = new ContributionRegistry<MainContributions>();
  registry.register('provider-adapter', createCodexAdapter(answers, { CODEX_HOME: home }));
  const m = new SessionManager(registry, streams, createLogger(new LogSink({ dir: base }), 'sessions'), base);
  if (c.answer) {
    const asked = (await lookAtFolder(at.cwd, { answers, env: { CODEX_HOME: home } })).ask;
    if (!asked || !answers.decide(asked, true)) return check(`${c.name}: the answer was taken`, false);
  }
  at.cwd = c.then?.(at) || at.cwd;

  let opened = false;
  m.onEngineEvent((_id, ev) => {
    if (ev.type === 'conversation') opened = true;
  });
  const looked = await m.lookBefore(at.cwd);
  // read when Codex is started, which is before `create` returns
  process.env.CODEX_HOME = home;
  const record = m.create({ title: c.name, folder: at.cwd, providerId: CODEX_PROVIDER_ID }, { autonomy: 'ask', looked });
  try {
    if (!(await until(() => opened, OPEN_MS))) return check(`${c.name}: the session opened`, false);
    if (!(await until(() => fs.existsSync(ownMark), 30_000))) return check(`${c.name}: the user's own server started`, false);
    if (c.used) await until(() => fs.existsSync(at.mark), 20_000);
    else await new Promise((r) => setTimeout(r, SETTLE_MS));
    check(`${c.name}: opened, the folder's settings are ${c.used ? 'used' : 'left out'}`, fs.existsSync(at.mark) === c.used);
    const named = record.folderSettings?.programs.map((p) => `${p.name}: ${p.command}`) ?? [];
    check(`${c.name}: the card ${c.asks ? 'asks, and names the program' : 'does not ask'}`, c.asks ? named.some((n) => n.startsWith('folder') && n.includes(': node ')) : named.length === 0 && !record.folderSettings, named.join(' | '));
    if (c.skills) {
      m.submitPrompt(record.id, 'hello');
      const told = await until(() => heard.has(String(i)), 30_000);
      // whoever else the adapter asks about this message, it asks beside it
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      const got = SKILLS.filter((s) => heard.get(String(i))?.includes(s));
      check(`${c.name}: the AI is told about ${c.skills.join(' and ')}`, told && got.join() === c.skills.join(), got.join(', '));
    }
    check(`${c.name}: the user's Codex settings are as they were`, fs.readFileSync(configFile, 'utf8') === config);
  } finally {
    m.kill(record.id);
  }
}

const NOT_DOWNLOADED = 3;
/** Fetches the adapter and Codex, and nothing else: what goes wrong here is npm's or the line's. */
function download(npx: string): boolean {
  try {
    execCliSync(npx, ['-y', '-p', CODEX_ACP_PACKAGE, '-p', CODEX_PACKAGE, 'codex-acp', '--version'], { timeout: DOWNLOAD_MS });
    return true;
  } catch (e) {
    console.log(`${TAG} download failed: ${errorText(e).trim().slice(-600)}`);
    return false;
  }
}

async function main(): Promise<number> {
  const npx = npxPath();
  check('npx is on PATH (it runs the adapter)', npx !== null);
  if (!npx) return 1;
  console.log(`${TAG} ${CODEX_ACP_PACKAGE} with ${CODEX_PACKAGE}, in ${work}`);
  if (!download(npx) && !download(npx)) return NOT_DOWNLOADED;
  delete process.env.CODEX_CONFIG;
  const streams = new StreamService({
    onDiagnostic: (d) => {
      if (d.kind !== 'stderr') console.log(`${TAG} diag ${d.kind}: ${d.detail.slice(0, 200)}`);
    },
  });
  try {
    await new Promise<void>((up) => model.listen(0, '127.0.0.1', up));
    const rest = CASES.map((c, i) => [c, i] as const);
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let next = rest.shift(); next; next = rest.shift()) await runCase(next[0], next[1], streams);
      })
    );
  } finally {
    await streams.shutdownAll();
  }
  return failures.length ? 1 : 0;
}

const backstop = setTimeout(() => {
  console.log(`${TAG} FAIL still running after ${OVERALL_MS / 60_000} minutes`);
  process.exit(1);
}, OVERALL_MS);
void main()
  .catch((err: unknown) => {
    console.log(`${TAG} FAIL ${errorText(err)}`);
    return 1;
  })
  .then(async (code) => {
    clearTimeout(backstop);
    // Codex lets go of its files a moment after it ends
    for (let i = 0; i < 20; i++) {
      try {
        fs.rmSync(work, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (code === NOT_DOWNLOADED) console.log(`${TAG} NOT CHECKED: the adapter and Codex could not be downloaded, twice. Nothing is said about our code; run it again.`);
    else console.log(`${TAG} ${code === 0 ? 'PASS' : `FAIL: ${failures.join('; ')}`}`);
    process.exit(code);
  });
