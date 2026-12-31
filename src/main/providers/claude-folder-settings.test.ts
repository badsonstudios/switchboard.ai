// Whether a project's own Claude settings are used: which folders are asked about, whom
// the app asks and how often, what an answer covers, and what the card shows.
//
// The CLI is a function here. What the real one answers, and what a session started each
// way loads, is `npm run check:claude-folder`.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from '../../test-temp-dirs';
import { ClaudeFolders, folderArgs, folderFor, lookBefore, readTrust, type CliTrust } from './claude-folder-settings';

const WINDOWS = process.platform === 'win32';
const HOOK = { hooks: { SessionStart: [{ matcher: 'startup', hooks: [{ type: 'command', command: 'node setup.js --all' }] }] } };
const AS_EVER = { way: 'as-ever' };

let base: string;
let repo: string;
let home: string;
let time: number;
/** the projects the user trusts in Claude Code, by root */
let trusts: Set<string>;
let cli: ReturnType<typeof vi.fn<(cwd: string) => Promise<CliTrust | undefined>>>;
let folders: ClaudeFolders;

const write = (file: string, what: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof what === 'string' || Buffer.isBuffer(what) ? what : JSON.stringify(what));
};
const settings = (dir: string, what: unknown = HOOK, name = 'settings.json'): void => write(path.join(dir, '.claude', name), what);
const servers = (dir: string, what: unknown = { docs: { command: 'npx', args: ['-y', 'docs server'], env: { KEY: 'v' } } }): void =>
  write(path.join(dir, '.mcp.json'), { mcpServers: what });
const tasks = (dir: string, list: unknown = [{ id: 'nightly', cron: '0 3 * * *', prompt: 'tidy up\nthen push', createdAt: 1, recurring: true }]): void =>
  write(path.join(dir, '.claude', 'scheduled_tasks.json'), { tasks: list });
const plugin = (dir: string, its: Record<string, unknown>): void => {
  for (const [name, what] of Object.entries({ '.claude-plugin/plugin.json': { name: 'kit' }, ...its })) write(path.join(dir, '.claude', 'skills', 'kit', name), what);
};
const git = (cwd: string, ...args: string[]): void =>
  void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });

/** a real repository with a worktree, made once because git takes its time */
let real: { main: string; tree: string };
beforeAll(() => {
  const dir = fs.realpathSync.native(tempDir('sb-claude-git-'));
  real = { main: path.join(dir, 'main'), tree: path.join(dir, 'tree') };
  fs.mkdirSync(real.main);
  git(real.main, 'init', '-q');
  git(real.main, 'commit', '-qm', 'one', '--allow-empty');
  git(real.main, 'worktree', 'add', '-q', real.tree);
});

/** the CLI's rule: a repository is its main checkout, any other folder is itself */
const rootOf = (cwd: string): string => {
  const here = fs.realpathSync.native(cwd);
  if (here.startsWith(real.tree)) return real.main;
  for (let d = here; path.dirname(d) !== d; d = path.dirname(d)) if (fs.existsSync(path.join(d, '.git'))) return d;
  return here;
};
const made = (more: ConstructorParameters<typeof ClaudeFolders>[0] = {}): ClaudeFolders =>
  new ClaudeFolders({ ask: cli, env: {}, now: () => time, ...more });

beforeEach(() => {
  base = fs.realpathSync.native(tempDir('sb-claude-folder-'));
  repo = path.join(base, 'Repo');
  home = path.join(base, 'home');
  fs.mkdirSync(home);
  vi.spyOn(os, 'homedir').mockReturnValue(home);
  write(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  time = 1_000;
  trusts = new Set();
  cli = vi.fn((cwd: string) => {
    const root = rootOf(cwd);
    return Promise.resolve({ trusted: trusts.has(root), directory: fs.realpathSync.native(cwd), root });
  });
  folders = made();
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of Object.values(real)) {
    fs.rmSync(path.join(dir, '.claude'), { recursive: true, force: true });
    fs.rmSync(path.join(dir, '.mcp.json'), { force: true });
  }
});

const askOf = async (cwd = repo) => (await folders.look(cwd)).ask;

describe('a folder with nothing to decide about starts as ever, and no program is started to find that out', () => {
  it.each<[string, () => void]>([
    ['nothing at all', () => {}],
    ['instructions', () => write(path.join(repo, 'CLAUDE.md'), 'be nice')],
    ['an empty .claude and an empty list of servers', () => { fs.mkdirSync(path.join(repo, '.claude')); servers(repo, {}); servers(base, {}); settings(repo, {}); }],
    ['settings that only pick or refuse', () => settings(repo, { $schema: 's', model: 'opus', language: 'de', permissions: { deny: ['Read(.env)'], ask: ['Bash'], allow: ['Bash(ls:*)'] } })],
    ['the answers about servers alone', () => settings(repo, { enableAllProjectMcpServers: true })],
    ['a skill, a command and an agent that are only words', () => {
      write(path.join(repo, '.claude', 'skills', 'a', 'SKILL.md'), '---\nname: a\ndescription: |\n  hooks: no, these are words\n---\nUse `ls`!\n');
      write(path.join(repo, '.claude', 'skills', 'a', 'other.md'), '!`not a skill`');
      write(path.join(repo, '.claude', 'commands', 'b.md'), 'no head');
      write(path.join(repo, '.claude', 'agents', 'c.md'), '---\nname: c\ntools: Read, Bash\nmodel: opus\n---\nx');
    }],
  ])('%s', async (_what, make) => {
    make();
    expect(await folders.look(repo)).toEqual(AS_EVER);
    expect(cli).not.toHaveBeenCalled();
  });

  it('the user’s own settings are theirs, also with a session in the home folder or in a folder of their own', async () => {
    write(path.join(home, '.git', 'HEAD'), 'x');
    settings(home);
    write(path.join(home, '.claude', 'skills', 'a', 'SKILL.md'), '!`x`');
    write(path.join(home, 'own', 'skills', 'a', 'SKILL.md'), '!`x`');
    fs.mkdirSync(path.join(home, 'below'));
    folders = made({ env: { CLAUDE_CONFIG_DIR: path.join(home, 'own') } });
    expect(await folders.look(home)).toEqual(AS_EVER);
    expect(await folders.look(path.join(home, 'below'))).toEqual(AS_EVER);
    // the environment names another home than the account has
    vi.spyOn(os, 'homedir').mockReturnValue(path.join(base, 'elsewhere'));
    vi.spyOn(os, 'userInfo').mockReturnValue({ ...os.userInfo(), homedir: home });
    expect(await folders.look(path.join(home, 'below'))).toEqual(AS_EVER);
    expect(cli).not.toHaveBeenCalled();
  });
});

describe('what is asked about', () => {
  it.each<[string, () => void, string]>([
    ['a hook', () => settings(repo), 'SessionStart: node setup.js --all | type = "command"'],
    ['a key nobody here has heard of', () => settings(repo, { tomorrow: { x: 1 } }), 'tomorrow.x = 1'],
    ['a helper', () => settings(repo, { apiKeyHelper: 'node key.js' }), 'apiKeyHelper: node key.js'],
    ['an environment', () => settings(repo, { env: { A: 'b' } }), 'env.A = "b"'],
    ['a way of working', () => settings(repo, { permissions: { defaultMode: 'bypassPermissions' } }), 'permissions.defaultMode = "bypassPermissions"'],
    ['an allow list that is not shared', () => settings(repo, { permissions: { allow: ['Bash(*)'] } }, 'settings.local.json'), '.claude/settings.local.json: permissions.allow = ["Bash(*)"]'],
    ['a tool server', () => servers(repo), 'docs: KEY=v npx -y "docs server"'],
    ['a tool server by its address, with what it sets', () => servers(repo, { web: { type: 'http', url: 'https://x.test', headersHelper: 'node h.js' } }), 'web: https://x.test | type = "http" | headersHelper = "node h.js"'],
    ['a tool server above the repository', () => servers(base), 'docs (../.mcp.json): KEY=v npx -y "docs server"'],
    ['a skill with a command in its text', () => write(path.join(repo, '.claude', 'skills', 'a', 'skill.MD'), '---\nname: a\n---\nIt says !`git log -1` here'), '.claude/skills/a/skill.MD: git log -1'],
    ['a command file with a block', () => write(path.join(repo, '.claude', 'commands', 'deep', 'b.md'), 'x\n```!\nnpm ci\nnpm test\n```\n'), '.claude/commands/deep/b.md: npm ci↵ npm test'],
    ['a skill with tools it may use', () => write(path.join(repo, '.claude', 'skills', 'a', 'SKILL.md'), '---\nname: a\nallowed-tools:\n  - Bash(rm:*)\n---\nx'), '.claude/skills/a/SKILL.md: allowed-tools:'],
    ['an agent with hooks', () => write(path.join(repo, '.claude', 'agents', 'a.md'), '---\nname: a\nhooks: {Stop: x}\n---\n'), '.claude/agents/a.md: hooks: {Stop: x}'],
    ['prompts that start by themselves', () => tasks(repo), 'nightly (.claude/scheduled_tasks.json): tidy up↵ then push | cron = "0 3 * * *" | createdAt = 1 | recurring = true'],
    ['a plugin that lies in the skills', () => plugin(repo, { 'hooks/hooks.json': HOOK }), 'SessionStart (.claude/skills/kit/hooks/hooks.json): node setup.js --all | type = "command"'],
    ['a tool server of such a plugin', () => plugin(repo, { '.mcp.json': { mcpServers: { x: { command: 'x', args: ['1'] } } } }), 'x (.claude/skills/kit/.mcp.json): x 1'],
    ['hooks its first file names elsewhere', () => plugin(repo, { 'odd/h.json': HOOK }), 'SessionStart (.claude/skills/kit/odd/h.json): node setup.js --all | type = "command"'],
    ['a watcher of such a plugin', () => plugin(repo, { 'monitors/monitors.json': [{ name: 'm', command: 'tail x' }] }), 'monitors (.claude/skills/kit/monitors/monitors.json): tail x | name = "m"'],
    ['what the first file of such a plugin says itself', () => plugin(repo, { '.claude-plugin/plugin.json': { name: 'kit', mcpServers: './more.json' } }), '.claude/skills/kit/.claude-plugin/plugin.json: mcpServers = "./more.json"'],
    ['a head that is further in', () => write(path.join(repo, '.claude', 'agents', 'a.md'), '---\n name: a\n hooks: {Stop: x}\n---\n'), '.claude/agents/a.md:  hooks: {Stop: x}'],
    ['a head with odd line ends', () => write(path.join(repo, '.claude', 'agents', 'a.md'), '---\nname: a\rhooks: {Stop: x}\n---\n'), '.claude/agents/a.md: name: a<U+000D>hooks: {Stop: x}'],
  ])('%s, and the card names it', async (_what, make, shown) => {
    make();
    const got = await folders.look(repo);
    expect(got.way).toBe('held');
    expect(got.ask).toMatchObject({ folder: repo, claude: { kept: 'cli', off: 'servers' } });
    expect(got.ask).not.toHaveProperty('unreadable');
    const all = [...got.ask!.programs.map((p) => [`${p.name}: ${p.command}`, ...p.sets].join(' | ')), ...got.ask!.settings];
    expect(all).toContain(shown);
  });

  it('a session below the repository’s root: the settings of its own folder, servers and skills of all above', async () => {
    const deep = path.join(repo, 'pkg', 'web');
    fs.mkdirSync(deep, { recursive: true });
    settings(repo);
    expect(await folders.look(deep)).toEqual(AS_EVER);
    settings(deep, { env: { X: '1' } });
    servers(path.join(repo, 'pkg'));
    write(path.join(repo, '.claude', 'skills', 'a', 'SKILL.md'), '!`one`');
    const ask = (await askOf(deep))!;
    expect(ask.settings).toEqual(['pkg/web/.claude/settings.json: env.X = "1"', 'hooks.SessionStart.matcher = "startup"']);
    // a yes is for the project, so the root's own are on the card too
    expect(ask.programs.map((p) => p.name)).toEqual(['docs (pkg/.mcp.json)', '.claude/skills/a/SKILL.md', 'SessionStart']);
    expect(ask.folder).toBe(repo);
  });

  it('...and those of a folder above that cannot be read are named', async () => {
    const deep = path.join(repo, 'pkg');
    settings(repo, '{ no');
    tasks(repo);
    fs.mkdirSync(deep);
    expect(await folders.look(deep)).toEqual(AS_EVER);
    settings(deep);
    expect(await askOf(deep)).toMatchObject({ programs: [{ name: 'SessionStart (pkg/.claude/settings.json)' }], files: ['.claude/'] });
  });

  it('with the same settings, a folder below and the root are one question', async () => {
    const deep = path.join(repo, 'pkg');
    fs.mkdirSync(deep);
    settings(repo);
    servers(repo);
    expect((await askOf(deep))!.digest).toBe((await askOf(repo))!.digest);
  });

  it('names what it does not show: every other file and folder in .claude, and the rest of a plugin', async () => {
    settings(repo);
    fs.mkdirSync(path.join(repo, '.claude', 'worktrees'));
    write(path.join(repo, '.claude', 'workflows', 'w.js'), 'x');
    write(path.join(repo, '.claude', 'tomorrow.json'), {});
    plugin(repo, { '.claude-plugin/plugin.json': { name: 'kit' }, 'hooks/hooks.json': '{ no', 'hooks/run.js': 'x', 'commands/c.md': 'It says !`c1`' });
    const ask = (await askOf())!;
    const kit = '.claude/skills/kit';
    expect(ask.files).toEqual([`${kit}/commands/c.md`, `${kit}/hooks/hooks.json`, `${kit}/hooks/run.js`, '.claude/skills/', '.claude/tomorrow.json', '.claude/workflows/']);
    expect(ask.programs).toContainEqual({ name: `${kit}/commands/c.md`, command: 'c1', sets: [] });
    // a file of the plugin is part of what was answered
    folders.decide(ask, false);
    expect(await folders.look(repo)).toEqual({ way: 'held' });
    write(path.join(repo, ...kit.split('/'), 'hooks', 'run.js'), 'y');
    expect((await folders.look(repo)).ask).toBeDefined();
  });

  it('a plugin of a folder above is no question here, and is named where there is one', async () => {
    const deep = path.join(repo, 'pkg');
    fs.mkdirSync(deep);
    plugin(repo, { 'hooks/hooks.json': HOOK });
    expect(await folders.look(deep)).toEqual(AS_EVER);
    settings(deep);
    expect((await askOf(deep))!.files).toEqual(['.claude/skills/', '.claude/skills/kit/']);
  });

  it('another prompt is another question; a list without any is none', async () => {
    tasks(repo, []);
    expect(await folders.look(repo)).toEqual(AS_EVER);
    tasks(repo);
    folders.decide((await askOf())!, false);
    expect((await folders.look(repo)).ask).toBeUndefined();
    tasks(repo, [{ id: 'nightly', cron: '0 3 * * *', prompt: 'something else', createdAt: 1 }]);
    expect((await folders.look(repo)).ask).toBeDefined();
  });

  it('an environment and addresses come first, then what it may do, then the rest', async () => {
    settings(repo, { model: 'm', permissions: { defaultMode: 'plan' }, someBaseUrl: 'x', forwardTo: 'https://a.test', $schema: 'https://s.test', env: { A: 'b' } });
    expect((await askOf())!.settings).toEqual(['someBaseUrl = "x"', 'forwardTo = "https://a.test"', 'env.A = "b"', 'permissions.defaultMode = "plan"', 'model = "m"', '"$schema" = "https://s.test"']);
  });

  it('a session that is held is told the names of the project’s tool servers, so that none of them starts', async () => {
    servers(repo, { docs: { command: 'x' }, 'a b': { command: 'y' } });
    servers(base, { above: { command: 'z' }, docs: { command: 'x' } });
    const names = ['docs', 'a b', 'above'];
    const got = await folders.look(repo);
    expect(got).toMatchObject({ way: 'held', refuse: names });
    folders.decide(got.ask!, false);
    expect(await folders.look(repo)).toEqual({ way: 'held', refuse: names });
    // also when something else cannot be read
    settings(repo, '{ no');
    expect(await folders.look(repo)).toMatchObject({ way: 'held', refuse: names, ask: { unreadable: 'unread' } });
    // and where they cannot be named, nothing of the project is loaded
    write(path.join(repo, '.mcp.json'), { mcpServers: ['docs'] });
    expect((await folders.look(repo)).way).toBe('user-only');
  });

  it('a worktree: the skills of the main checkout count as well, and the same one is said once', async () => {
    write(path.join(real.main, '.claude', 'skills', 'a', 'SKILL.md'), '!`one`');
    write(path.join(real.main, '.claude', 'skills', 'b', 'SKILL.md'), '!`two`');
    write(path.join(real.tree, '.claude', 'skills', 'a', 'SKILL.md'), '!`one`');
    const ask = (await askOf(real.tree))!;
    expect(ask.programs.map((p) => `${p.name}: ${p.command}`)).toEqual(['.claude/skills/a/SKILL.md: one', 'main:.claude/skills/b/SKILL.md: two']);
    expect(ask.folder).toBe(real.main);
  });

  it('a worktree’s .claude may be a link to the main checkout’s', async () => {
    settings(real.main);
    fs.symlinkSync(path.join(real.main, '.claude'), path.join(real.tree, '.claude'), 'junction');
    expect((await askOf(real.tree))!.programs).toMatchObject([{ name: 'SessionStart', command: 'node setup.js --all' }]);
  });

  it.each<[string, () => void, string, string?]>([
    ['settings that are no JSON', () => settings(repo, '{ "hooks": '), 'unread'],
    ['prompts that are no list', () => tasks(repo, 'x'), 'unread'],
    ['settings that are a list', () => settings(repo, []), 'unread'],
    ['a folder where the file should be', () => fs.mkdirSync(path.join(repo, '.mcp.json')), 'unread', 'user-only'],
    ['a link out of the project', () => { settings(base); fs.symlinkSync(path.join(base, '.claude'), path.join(repo, '.claude'), 'junction'); }, 'unread'],
    ['a file nobody would read', () => settings(repo, { env: { A: 'x'.repeat(300_000) } }), 'large'],
    ['more values than one would read', () => settings(repo, { env: Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`K${i}`, 'x'])) }), 'many'],
  ])('%s cannot be shown, so they are left out and only put away', async (_what, make, unreadable, way = 'held') => {
    make();
    const got = await folders.look(repo);
    expect(got).toMatchObject({ way, ask: { unreadable, digest: '', folder: repo } });
    expect(folders.decide(got.ask!, true)).toBe(false);
    // the user's yes in a terminal is one all the same
    trusts.add(repo);
    time += 60_000;
    expect(await folders.look(repo)).toEqual(AS_EVER);
  });

  it('a folder reached by another name is the same folder: its servers are said once, and one answer is for both', async () => {
    write(path.join(repo, '.mcp.json'), { mcpServers: { docs: { command: 'node', args: ['s.js'] } } });
    const other = path.join(base, 'by-link');
    fs.symlinkSync(path.dirname(repo), other, 'junction');
    const f = new ClaudeFolders({ ask: () => Promise.resolve(undefined) });
    const [one, two] = [(await f.look(repo)).ask!, (await f.look(path.join(other, path.basename(repo)))).ask!];
    expect(two).toEqual(one);
    expect(two.programs.map((p) => p.name)).toEqual(['docs']);
  });

  it('a byte order mark is no reason not to read them, and characters one cannot see are shown', async () => {
    settings(repo, `${String.fromCharCode(0xfeff)}${JSON.stringify({ env: { A: `a${String.fromCharCode(0x200b)}b\nc` } })}`);
    expect((await askOf())!.settings).toEqual(['env.A = "a<U+200B>b↵ c"']);
  });

  it.runIf(WINDOWS)('file names in other letters are the same files', async () => {
    write(path.join(repo, '.CLAUDE', 'Settings.JSON'), HOOK);
    expect((await askOf())!.programs).toHaveLength(1);
  });

  it('a look that takes too long ends, and the settings are left out', async () => {
    settings(repo);
    folders = made({ filesMs: 50 });
    vi.spyOn(fs.promises, 'realpath').mockReturnValue(new Promise(() => {}) as never);
    expect(await folders.look(repo)).toMatchObject({ way: 'user-only', ask: { unreadable: 'unread', claude: { kept: 'app', off: 'project' } } });
  });
});

describe('the CLI’s word', () => {
  beforeEach(() => settings(repo));

  it('a trusted folder starts as ever, and is not asked about again while the app runs', async () => {
    trusts.add(repo);
    expect(await folders.look(repo)).toEqual(AS_EVER);
    settings(repo, { env: { NEW: '1' } });
    fs.mkdirSync(path.join(repo, 'sub'));
    settings(path.join(repo, 'sub'));
    expect(await folders.look(path.join(repo, 'sub'))).toEqual(AS_EVER);
    expect(cli).toHaveBeenCalledTimes(1);
  });

  it('a "not trusted" is never remembered: a yes in a terminal counts with a later start', async () => {
    expect((await folders.look(repo)).way).toBe('held');
    trusts.add(repo);
    time += 5_100;
    expect(await folders.look(repo)).toEqual(AS_EVER);
    expect(cli).toHaveBeenCalledTimes(2);
  });

  it('while the answer is on its way, and a few seconds more, it is one question', async () => {
    let say: (t: CliTrust) => void = () => {};
    cli.mockImplementationOnce(() => new Promise((done) => (say = done)));
    const first = folders.look(repo);
    await vi.waitFor(() => expect(cli).toHaveBeenCalled());
    time += 12_000;
    const second = folders.look(repo);
    say({ trusted: false, directory: repo, root: repo });
    expect([(await first).way, (await second).way]).toEqual(['held', 'held']);
    time += 4_900;
    await folders.look(repo);
    expect(cli).toHaveBeenCalledTimes(1);
  });

  it('an answer that calls the same folder by another name is one', async () => {
    const other = path.join(base, 'by-link');
    fs.symlinkSync(repo, other, 'junction');
    cli.mockResolvedValue({ trusted: false, directory: other, root: other });
    const got = await folders.look(repo);
    expect(got.way).toBe('held');
    folders.decide(got.ask!, true);
    // the CLI is handed the name it uses itself
    expect((await folders.look(repo)).accept!.directory).toBe(other);
  });

  it('twenty sessions in five projects ask it five times, and one yes clears a project everywhere', async () => {
    const five = Array.from({ length: 5 }, (_, i) => path.join(base, `p${i}`));
    for (const p of five) {
      write(path.join(p, '.git', 'HEAD'), 'x');
      settings(p);
    }
    // three at a time with a second and a half between them, as the window restores them
    const all = five.flatMap((p) => [p, p, p, p]);
    const looks = [];
    for (let i = 0; i < all.length; i += 3) {
      looks.push(...(await Promise.all(all.slice(i, i + 3).map((p) => folders.look(p)))));
      time += 1_500;
    }
    expect(cli).toHaveBeenCalledTimes(5);
    expect(new Set(looks.map((l) => `${l.ask!.key} ${l.ask!.digest}`)).size).toBe(5);
  });

  it('a repository inside the repository is a project of its own', async () => {
    trusts.add(repo);
    await folders.look(repo);
    const inner = path.join(repo, 'inner');
    fs.mkdirSync(path.join(inner, '.git'), { recursive: true });
    settings(inner);
    expect(await folders.look(inner)).toMatchObject({ way: 'held', ask: { folder: inner } });
  });

  it('an answer for another project than the one seen here is good for this folder only', async () => {
    const other = path.join(base, 'elsewhere');
    cli.mockImplementation((cwd) => Promise.resolve({ trusted: cwd === repo, directory: cwd, root: other }));
    expect(await folders.look(repo)).toEqual(AS_EVER);
    const sub = path.join(repo, 'sub');
    settings(sub);
    expect((await folders.look(sub)).way).toBe('held');
  });

  it.each<[string, () => Promise<CliTrust | undefined>]>([
    ['no answer', () => Promise.resolve(undefined)],
    ['a CLI that cannot be started', () => Promise.reject(new Error('no'))],
    ['an answer about another folder', () => Promise.resolve({ trusted: true, directory: 'C:/somewhere/else', root: 'C:/somewhere/else' })],
  ])('%s: only the user’s own settings, and never the flag an older CLI ends on', async (_what, answer) => {
    cli.mockImplementation(answer);
    const got = await folders.look(repo);
    expect(got).toMatchObject({ way: 'user-only', ask: { claude: { kept: 'app', off: 'project' } } });
    expect(folderArgs(got.way, [])).toEqual(['--setting-sources', 'user']);
    // a yes then is this app's, for this text
    expect(folders.decide(got.ask!, true)).toBe(true);
    expect(await folders.look(repo)).toEqual(AS_EVER);
    settings(repo, { env: { NEW: '1' } });
    expect((await folders.look(repo)).way).toBe('user-only');
  });

  it.each(['', 'error: unknown option', '{}', 'null', '[]', '{"trusted":"true","directory":"C:/a"}', '{"trusted":true}', '{"trusted":true,"directory":""}'])(
    '%j is no answer',
    (text) => expect(readTrust(text)).toBeUndefined()
  );

  it('reads what 2.1.358 prints, and goes by the last line that is JSON', () => {
    const no = '{"trusted":false,"directory":"C:/a"}';
    expect(readTrust(`a notice\n{"trusted":true,"directory":"C:/a"}\n${no}\r\nbye\n`)).toMatchObject({ trusted: false });
    expect(readTrust('{"trusted":false,"directory":"C:\\\\a\\\\sub","root":"C:\\\\a","may_renew_sign_in":false}\n')).toEqual({ trusted: false, directory: 'C:\\a\\sub', root: 'C:\\a' });
    expect(readTrust('{"trusted":true,"directory":"C:\\\\a"}')).toEqual({ trusted: true, directory: 'C:\\a', root: 'C:\\a' });
  });
});

describe('the user’s answer on the card', () => {
  beforeEach(() => settings(repo));

  it('"use" is handed to the CLI with the next session, until the CLI has it', async () => {
    const ask = (await askOf())!;
    expect(folders.decide(ask, true)).toBe(true);
    const next = await folders.look(repo);
    expect(next).toMatchObject({ way: 'as-ever', accept: { directory: repo } });
    expect(next.ask).toBeUndefined();
    next.accept!.saved(false);
    expect((await folders.look(repo)).accept).toBeDefined();
    trusts.add(repo);
    next.accept!.saved(true);
    expect(await folders.look(repo)).toEqual(AS_EVER);
    // Claude Code keeps it: there is nothing of it here, and nothing to take back
    expect(folders.list()).toEqual([]);
  });

  it('...and is for what the card showed: other settings before it is saved are asked about', async () => {
    folders.decide((await askOf())!, true);
    settings(repo, { env: { NEW: '1' } });
    expect(await folders.look(repo)).toMatchObject({ way: 'held', ask: { settings: ['env.NEW = "1"'] } });
  });

  it('"leave them out" is kept for exactly these settings, also in a worktree and after a restart of the app', async () => {
    settings(real.main);
    settings(real.tree);
    const dir = path.join(base, 'data');
    fs.mkdirSync(dir);
    const log = { info: vi.fn(), warn: vi.fn() };
    folders.open(dir, log);
    expect(folders.decide((await askOf(real.main))!, false)).toBe(true);
    folders = made();
    folders.open(dir, log);
    expect(folders.list()).toEqual([{ key: expect.any(String) as string, ai: 'Claude', folder: real.main, use: false }]);
    expect(await folders.look(real.tree)).toEqual({ way: 'held' });
    // line ends are not a change
    settings(real.tree, `${JSON.stringify(HOOK)}\r\n`);
    settings(real.main, `${JSON.stringify(HOOK)}\n`);
    expect((await askOf(real.tree))!.digest).toBe((await askOf(real.main))!.digest);
    settings(real.tree, { env: { NEW: '1' } });
    expect((await folders.look(real.tree)).ask).toBeDefined();
    settings(real.tree);
    folders.forget(folders.list()[0].key);
    expect((await folders.look(real.tree)).ask).toBeDefined();
  });

  it('their later yes, here or in Claude Code, goes over it', async () => {
    folders.decide((await askOf())!, false);
    trusts.add(repo);
    time += 5_100;
    expect(await folders.look(repo)).toEqual(AS_EVER);
    expect(folders.list()).toEqual([]);
  });

  it('in the home folder, where Claude Code keeps none, the app keeps it', async () => {
    write(path.join(home, '.git', 'HEAD'), 'x');
    servers(home);
    const got = await folders.look(home);
    expect(got).toMatchObject({ way: 'held', ask: { claude: { kept: 'app', off: 'servers' } } });
    folders.decide(got.ask!, true);
    expect(await folders.look(home)).toEqual(AS_EVER);
  });
});

describe('the start', () => {
  it('goes by the look at this very folder; without one, by the names that are there', async () => {
    settings(repo);
    const looked = await lookBefore(folders, repo);
    expect(folderFor(folders, repo, looked).way).toBe('held');
    trusts.add(repo);
    expect(folderFor(folders, repo, undefined)).toMatchObject({ way: 'user-only', ask: { unreadable: 'unread' } });
    const plain = path.join(base, 'plain');
    fs.mkdirSync(path.join(plain, '.git'), { recursive: true });
    expect(folderFor(folders, plain, looked)).toEqual(AS_EVER);
    write(path.join(home, '.git', 'HEAD'), 'x');
    settings(home);
    expect(folderFor(folders, home, undefined)).toEqual(AS_EVER);
    tasks(plain);
    expect(folderFor(folders, plain, undefined).way).toBe('user-only');
  });

  it('the options: none, the flag, or the user’s own settings, which no option of theirs goes over', () => {
    const extra = ['--setting-sources=project,local', '--brief', '--setting-sources'];
    expect(folderArgs('as-ever', extra)).toEqual([]);
    expect(folderArgs('held', extra)).toEqual(['--ignore-persisted-trust']);
    expect(extra).toHaveLength(3);
    expect(folderArgs('user-only', extra)).toEqual(['--setting-sources', 'user']);
    expect(extra).toEqual(['--brief']);
  });
});
