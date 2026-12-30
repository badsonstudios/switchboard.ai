// Whether a folder's own Codex settings are used: what the app says about the folder,
// what an answer covers, and what the card shows.
//
// What Codex and its adapter make of the entries this returns is not assumed: every
// "used" and "left out" here is read off `codexFolderStart`, the fake agent's copy of
// their rule, and `npm run check:codex-folder` asks the real two the same things.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from '../../../test-temp-dirs';
import { codexFolderStart } from '../acp/fake-codex-folder';
import { codexConfig } from './codex-provider';
import { FolderDecisions } from './folder-decisions';
import { lookAtFolder, readFirstWords, startsAt, unread, type CodexFolder } from './folder-settings';

const WINDOWS = process.platform === 'win32';
const SERVER = '[mcp_servers.theirs]\ncommand = "node"\nargs = ["server.js", "--now"]\n';
const PLAIN = { projects: {}, readFirst: [] };

let base: string;
let repo: string;
let env: NodeJS.ProcessEnv;
let answers: FolderDecisions;

const write = (file: string, text: string | Buffer): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const settings = (dir: string, text = SERVER): void => write(path.join(dir, '.codex', 'config.toml'), text);
const hooks = (dir: string, hook: Record<string, unknown>): void =>
  write(path.join(dir, '.codex', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', ...hook }] }] } }));
const skill = (dir: string, name: string, text = 'x'): string => {
  const file = path.join(dir, 'skills', name, 'SKILL.md');
  write(file, text);
  return file;
};
const userSays = (text: string): void => write(path.join(env.CODEX_HOME!, 'config.toml'), text);
const git = (cwd: string, ...args: string[]): void =>
  void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
/**
 * Real ones, made once because git takes its time: a repository with a worktree, and one
 * without a checkout, with a worktree as well. Their `.codex` folders go after each test.
 */
let real: { main: string; tree: string; ofBare: string };
beforeAll(() => {
  const dir = fs.realpathSync.native(tempDir('sb-codex-git-'));
  real = { main: path.join(dir, 'main'), tree: path.join(dir, 'tree'), ofBare: path.join(dir, 'of-bare') };
  fs.mkdirSync(real.main);
  git(real.main, 'init', '-q');
  git(real.main, 'commit', '-qm', 'one', '--allow-empty');
  git(dir, 'clone', '-q', '--bare', 'main', 'bare.git');
  git(real.main, 'worktree', 'add', '-q', real.tree);
  git(path.join(dir, 'bare.git'), 'worktree', 'add', '-q', '-b', 'b', real.ofBare);
});
const look = (cwd: string, more: { inherited?: unknown; waitMs?: number } = {}) => lookAtFolder(cwd, { answers, env, ...more });
const opens = (cwd: string, folder: CodexFolder) => codexFolderStart(cwd, codexConfig(undefined, undefined, folder));
/** what a session there starts of the folder's own servers, by name */
const starts = async (cwd: string): Promise<string[]> => opens(cwd, await look(cwd)).servers.map((s) => s.name);
const skills = async (cwd: string): Promise<string[]> => opens(cwd, await look(cwd)).skills;
const askOf = async (cwd: string) => (await look(cwd)).ask;
/** the user presses "Use them" on what a session in `cwd` would ask */
const sayYes = async (cwd: string): Promise<boolean> => answers.decide((await askOf(cwd))!, true);

beforeEach(() => {
  base = fs.realpathSync.native(tempDir('sb-codex-folder-'));
  repo = path.join(base, 'Repo');
  env = { CODEX_HOME: path.join(base, 'home') };
  answers = new FolderDecisions();
  write(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of Object.values(real)) fs.rmSync(path.join(dir, '.codex'), { recursive: true, force: true });
});

describe('until the user has decided', () => {
  it('a folder with settings of its own starts nothing of them, and the card asks', async () => {
    settings(repo);
    // Without an entry the stand-in uses them, so that a missing entry shows in a test.
    expect(codexFolderStart(repo, codexConfig(undefined)).servers).toHaveLength(1);
    expect(await starts(repo)).toEqual([]);
    expect(await look(repo)).toMatchObject({
      projects: { [repo]: { trust_level: 'untrusted' } },
      ask: { folder: repo, programs: [{ name: 'theirs', command: 'node server.js --now', sets: [] }], settings: [], files: [] },
    });
  });

  it('a folder without any is left alone, waits for nothing, and the user’s Codex settings are not opened for it', async () => {
    userSays('model = "x"');
    const read = vi.spyOn(fs, 'readFileSync');
    expect(startsAt(repo, env)).toBe('plain');
    expect(await look(repo)).toEqual(PLAIN);
    expect(read).not.toHaveBeenCalled();
    fs.mkdirSync(path.join(repo, '.codex')); // an empty one holds nothing either
    expect(startsAt(repo, env)).toBe('settings');
    expect(await look(repo)).toEqual(PLAIN);
    expect(JSON.parse(codexConfig(undefined, undefined, PLAIN))).not.toHaveProperty('projects');
  });

  it('settings of a folder above count as well, up to the repository', async () => {
    settings(repo);
    const deep = path.join(repo, 'a', 'b');
    settings(deep, '[mcp_servers.deeper]\ncommand = "x"\n');
    expect(await starts(deep)).toEqual([]);
    expect((await askOf(deep))!.programs.map((p) => p.name)).toEqual(['theirs', 'deeper (a/b/.codex/config.toml)']);
    expect(await sayYes(deep)).toBe(true);
    expect((await starts(deep)).sort()).toEqual(['deeper', 'theirs']);
  });

  it('settings above the repository are never used, and not asked about', async () => {
    settings(base);
    skill(path.join(base, '.codex'), 'up');
    const got = await look(repo);
    expect(got.projects[base]).toEqual({ trust_level: 'untrusted' });
    expect(got.skillsOut).toEqual([path.join(base, '.codex', 'skills', 'up', 'SKILL.md')]);
    expect(got.ask).toBeUndefined();
  });

  it('through a link, it is the same folder', async () => {
    settings(repo);
    const link = path.join(base, 'link');
    fs.symlinkSync(repo, link, 'junction');
    expect(await starts(link)).toEqual([]);
    expect((await askOf(link))!.key).toBe((await askOf(repo))!.key);
    await sayYes(repo);
    expect(await starts(link)).toEqual(['theirs']);
  });

  it.runIf(WINDOWS)('in other letters, it is the same folder', async () => {
    settings(repo);
    expect(await starts(repo.toUpperCase())).toEqual([]);
    expect((await askOf(repo.toUpperCase()))!.key).toBe((await askOf(repo))!.key);
  });

  it.runIf(WINDOWS)('with a dot or a blank at its end, which Windows leaves away and Node does not, it is the same folder', async () => {
    settings(repo);
    for (const cwd of [`${repo}.`, `${repo} `, `${repo}.\\a`]) {
      fs.mkdirSync(path.join(repo, 'a'), { recursive: true });
      expect(startsAt(cwd, env)).toBe('settings');
      const got = await look(cwd);
      expect(got.projects).toMatchObject({ [cwd]: { trust_level: 'untrusted' }, [repo]: { trust_level: 'untrusted' } });
      expect(got.ask!.programs).toHaveLength(1);
    }
  });

  it('a folder that is no repository is its own', async () => {
    const plain = path.join(base, 'plain');
    settings(plain);
    expect(await starts(plain)).toEqual([]);
    await sayYes(plain);
    expect(await starts(plain)).toEqual(['theirs']);
  });

  it('the project’s instruction files are read by the session itself, since Codex skips them', async () => {
    settings(repo);
    write(path.join(repo, 'AGENTS.md'), 'x');
    write(path.join(repo, 'a', 'AGENTS.md'), 'x');
    write(path.join(repo, 'a', 'AGENTS.override.md'), 'x');
    expect((await look(path.join(repo, 'a'))).readFirst).toEqual(['../AGENTS.md', 'AGENTS.override.md']);
    expect(readFirstWords(['../AGENTS.md'])).toContain('- "../AGENTS.md"');
    expect(readFirstWords([])).toBeUndefined();
    await sayYes(repo);
    // used: Codex loads them again
    expect((await look(repo)).readFirst).toEqual([]);
  });
});

describe('skills', () => {
  it('those in `.codex` are left out one by one and shown on the card, until the user says yes', async () => {
    skill(path.join(repo, '.codex'), 'one');
    skill(path.join(repo, '.codex'), 'two');
    expect(codexFolderStart(repo, codexConfig(undefined)).skills).toEqual(['one', 'two']);
    expect(await skills(repo)).toEqual([]);
    expect((await askOf(repo))!.files).toEqual(['.codex/skills/one/SKILL.md', '.codex/skills/two/SKILL.md']);
    answers.decide((await askOf(repo))!, false);
    expect(await skills(repo)).toEqual([]);
    await sayYesTo(repo);
    expect(await skills(repo)).toEqual(['one', 'two']);
  });
  /** a yes over an earlier no */
  const sayYesTo = async (cwd: string): Promise<void> => {
    answers.forget(answers.list()[0].key);
    await sayYes(cwd);
  };

  it('one that is linked from elsewhere in the repository is left out as well', async () => {
    const real = path.dirname(skill(path.join(repo, 'shared'), 'far'));
    fs.mkdirSync(path.join(repo, '.codex', 'skills'), { recursive: true });
    fs.symlinkSync(real, path.join(repo, '.codex', 'skills', 'near'), 'junction');
    expect(await skills(repo)).toEqual([]);
  });

  it('those in `.agents` are instructions: no reason to ask, and never left out', async () => {
    const theirs = skill(path.join(repo, '.agents'), 'one');
    expect(await look(repo)).toEqual(PLAIN);
    settings(repo);
    expect(JSON.stringify((await look(repo)).skillsOut ?? [])).not.toContain(JSON.stringify(theirs).slice(1, -1));
  });

  it.each([
    ['more than can be named', () => Array.from({ length: 201 }, (_, i) => skill(path.join(repo, '.codex'), `s${i}`))],
    ['one that is outside the repository', () => {
      const out = path.dirname(skill(path.join(base, 'out'), 'far'));
      fs.mkdirSync(path.join(repo, '.codex', 'skills'), { recursive: true });
      fs.symlinkSync(out, path.join(repo, '.codex', 'skills', 'near'), 'junction');
    }],
  ])('%s: no list of skills at all', async (_name, make) => {
    make();
    const got = await look(repo);
    expect(got.skillsOut).toBe('all');
    expect(opens(repo, got).skills).toEqual([]);
  });

  it('the words for them fit into an environment, or there is no list either, and the user’s own rules stay', () => {
    const theirs = JSON.stringify({ skills: { config: [{ name: 'mine', enabled: false }] }, 'features.skill_mcp_dependency_install': true });
    const sent = (skillsOut: CodexFolder['skillsOut']) =>
      JSON.parse(codexConfig(theirs, undefined, { projects: {}, skillsOut })) as { skills: unknown; features: unknown };
    expect(sent(['C:/a/SKILL.md'])).toMatchObject({
      skills: { config: [{ name: 'mine', enabled: false }, { path: 'C:/a/SKILL.md', enabled: false }] },
      features: { skill_mcp_dependency_install: false },
    });
    const long = Array.from({ length: 190 }, (_, i) => `C:/${'x'.repeat(200)}/${i}/SKILL.md`);
    expect(sent(long).skills).toEqual({ config: [{ name: 'mine', enabled: false }], include_instructions: false });
    expect(codexConfig(theirs, undefined, { projects: {}, skillsOut: long }).length).toBeLessThan(20_000);
  });
});

describe('the yes', () => {
  it('holds for this text only, in whatever file of theirs it changes', async () => {
    const names = `model_instructions_file = "../docs/how.md"\n${SERVER}`;
    settings(repo, names);
    write(path.join(repo, '.codex', 'run.sh'), 'one');
    write(path.join(repo, 'docs', 'how.md'), 'one');
    for (const change of [
      () => settings(repo, `${names}x = 1\n`),
      () => write(path.join(repo, '.codex', 'run.sh'), 'two'),
      () => write(path.join(repo, '.codex', 'new.sh'), 'one'),
      () => write(path.join(repo, 'docs', 'how.md'), 'two'),
    ]) {
      expect(await sayYes(repo)).toBe(true);
      expect(await starts(repo)).toEqual(['theirs']);
      change();
      expect(await starts(repo)).toEqual([]);
      expect(await askOf(repo)).toBeDefined();
    }
  });

  it('...also in a file the settings name, whatever it is called, and in one that file names', async () => {
    settings(repo, '[agents.helper]\ndescription = "d"\nconfig_file = "../roles/helper"\n');
    write(path.join(repo, 'roles', 'helper'), 'model_instructions_file = "words"\n');
    write(path.join(repo, 'roles', 'words'), 'one');
    write(path.join(repo, '.codex', 'agents', 'second.toml'), 'model_instructions_file = "../../roles/second-words"\n');
    write(path.join(repo, 'roles', 'second-words'), 'one');
    expect((await askOf(repo))!.settings).toContain('roles/helper: model_instructions_file = "words"');
    expect((await askOf(repo))!.files).toEqual(['roles/second-words', 'roles/words']);
    for (const change of [
      () => write(path.join(repo, 'roles', 'helper'), 'model_instructions_file = "words"\n[mcp_servers.new]\ncommand = "new"\n'),
      () => write(path.join(repo, 'roles', 'words'), 'two'),
      () => write(path.join(repo, 'roles', 'second-words'), 'two'),
    ]) {
      expect(await sayYes(repo)).toBe(true);
      expect(await askOf(repo)).toBeUndefined();
      change();
      expect((await askOf(repo))?.digest).toMatch(/./);
      expect((await askOf(repo))?.unreadable).toBeUndefined();
    }
    expect((await askOf(repo))!.programs).toEqual([{ name: 'new (roles/helper)', command: 'new', sets: [] }]);
  });

  it('other line ends are the same text', async () => {
    settings(repo);
    await sayYes(repo);
    settings(repo, SERVER.replaceAll('\n', '\r\n'));
    expect(await starts(repo)).toEqual(['theirs']);
  });

  it('"leave them out" is not asked again, until they change', async () => {
    settings(repo);
    answers.decide((await askOf(repo))!, false);
    expect(await askOf(repo)).toBeUndefined();
    expect(await starts(repo)).toEqual([]);
    settings(repo, `${SERVER}x = 1\n`);
    expect(await askOf(repo)).toBeDefined();
  });

  it('holds in the repository’s worktrees while they have the same settings', async () => {
    const { main, tree } = real;
    settings(main);
    settings(tree);
    expect(await starts(tree)).toEqual([]);
    expect((await askOf(tree))!.folder).toBe(main);
    await sayYes(main);
    expect(await starts(tree)).toEqual(['theirs']);
    // the worktree's own are other ones now
    settings(tree, `${SERVER}x = 1\n`);
    expect(await starts(tree)).toEqual([]);
    expect(await starts(main)).toEqual(['theirs']);
  });

  it('a worktree is asked about for what it takes from the main checkout', async () => {
    const { main, tree } = real;
    fs.mkdirSync(path.join(tree, '.codex'));
    expect(await askOf(tree)).toBeUndefined();
    hooks(main, { command: 'echo hi' });
    // of its other settings nothing is taken, so nothing is shown
    settings(main);
    expect((await askOf(tree))!.programs).toEqual([{ name: 'SessionStart (main:.codex/hooks.json)', command: 'echo hi', sets: ['type = "command"'] }]);
  });
});

describe('a checkout whose .git is a file', () => {
  const pointing = (to: string): string => {
    const dir = path.join(base, 'other');
    settings(dir);
    write(path.join(dir, '.git'), `gitdir: ${to}\n`);
    return dir;
  };

  it('a submodule is a repository of its own', async () => {
    const store = path.join(repo, '.git', 'modules', 'other');
    write(path.join(store, 'HEAD'), 'x');
    const dir = pointing(store);
    expect(await askOf(dir)).toMatchObject({ folder: dir, programs: [{ name: 'theirs' }] });
    await sayYes(dir);
    expect(await starts(dir)).toEqual(['theirs']);
  });

  it('and so is a worktree of a repository without a checkout', async () => {
    settings(real.ofBare);
    expect(await askOf(real.ofBare)).toMatchObject({ folder: real.ofBare, programs: [{ name: 'theirs' }] });
  });

  it.each<[string, () => string]>([
    ['one that names a repository which knows nothing of it', () => {
      const its = path.join(repo, '.git', 'worktrees', 'other');
      fs.mkdirSync(its, { recursive: true });
      return pointing(its);
    }],
    ['one that names nothing that is there', () => pointing(path.join(base, 'nowhere'))],
    ['a worktree of a checkout whose own .git points on', () => {
      const main = path.join(base, 'main');
      const its = path.join(main, 'store', 'worktrees', 'other');
      const dir = pointing(its);
      write(path.join(main, '.git'), 'gitdir: store');
      write(path.join(main, 'store', 'HEAD'), 'x');
      write(path.join(its, 'gitdir'), path.join(dir, '.git'));
      write(path.join(its, 'commondir'), '../..');
      fs.rmSync(path.join(dir, '.codex', 'config.toml'));
      return dir;
    }],
  ])('%s is left out', async (_name, make) => {
    const dir = make();
    const got = await look(dir);
    expect(got.ask).toMatchObject({ unreadable: 'unread' });
    expect(opens(dir, got).used).toBe(false);
  });
});

describe('what the user has decided in Codex itself', () => {
  const says = (dir: string, level: string): string => `[projects.${JSON.stringify(dir)}]\ntrust_level = "${level}"\n`;

  it.each(['trusted', 'untrusted'])('%s stands: the app adds nothing and does not ask', async (level) => {
    settings(repo);
    const text = says(repo, level);
    userSays(text);
    expect(await look(repo)).toEqual(PLAIN);
    fs.mkdirSync(path.join(repo, 'sub'));
    expect(await look(path.join(repo, 'sub'))).toEqual(PLAIN);
    expect(fs.readFileSync(path.join(env.CODEX_HOME!, 'config.toml'), 'utf8')).toBe(text);
  });

  it('...also in the settings the app itself was started with, which are kept', async () => {
    settings(repo);
    const inherited = { [repo]: { trust_level: 'trusted' }, elsewhere: { trust_level: 'untrusted' } };
    expect((await look(repo, { inherited })).projects).toEqual({});
    const other = path.join(base, 'other');
    settings(other);
    const sent = JSON.parse(codexConfig(JSON.stringify({ projects: inherited }), undefined, await look(other, { inherited }))) as { projects: unknown };
    expect(sent.projects).toEqual({ ...inherited, [other]: { trust_level: 'untrusted' } });
  });

  it('a decision about another folder is none about this one, and nothing else in there is one', async () => {
    settings(repo);
    userSays(`${says(path.join(base, 'elsewhere'), 'trusted')}[projects.${JSON.stringify(repo)}]\nnote = "x"\n`);
    expect(await starts(repo)).toEqual([]);
    expect(await askOf(repo)).toBeDefined();
  });

  it('settings that cannot be read hold none', async () => {
    settings(repo);
    userSays('= not toml');
    expect(await starts(repo)).toEqual([]);
  });
});

describe('what cannot be read or understood is left out, and the session still opens', () => {
  const unreadable = async (more = {}, why = 'unread'): Promise<void> => {
    skill(path.join(repo, '.codex'), 'one');
    const got = await look(repo, more);
    expect(got.ask).toMatchObject({ unreadable: why, programs: [], digest: '' });
    expect(opens(repo, got)).toMatchObject({ used: false, skills: [] });
    // no text, so no answer about it
    expect(answers.decide(got.ask!, true)).toBe(false);
  };

  it.each<[string, () => void, ('large' | 'many')?]>([
    ['settings that are not TOML', () => settings(repo, '= no')],
    ['a hooks file that is not JSON', () => write(path.join(repo, '.codex', 'hooks.json'), '{')],
    ['a config that is a folder', () => write(path.join(repo, '.codex', 'config.toml', 'x'), '')],
    ['a text that is too large', () => write(path.join(repo, '.codex', 'big.txt'), Buffer.alloc(5 * 1024 * 1024, 'x')), 'large'],
    ['settings too long to be understood in time', () => settings(repo, '# x\n'.repeat(80_000)), 'large'],
    ['settings that are large and no text', () => settings(repo, '\0'.repeat(300_000)), 'large'],
    ['more files than are read', () => Array.from({ length: 1_001 }, (_, i) => write(path.join(repo, '.codex', 'many', `${i}`), '')), 'many'],
    ['more programs than anybody would read', () => settings(repo, Array.from({ length: 101 }, (_, i) => `[mcp_servers.s${i}]\ncommand = "c"\n`).join('')), 'many'],
    ['more settings than anybody would read', () => settings(repo, Array.from({ length: 501 }, (_, i) => `a${i} = 1\n`).join('')), 'many'],
    ['a named file outside the repository', () => {
      write(path.join(base, 'outside.toml'), 'model = "x"');
      settings(repo, 'model_instructions_file = "../../outside.toml"\n');
    }],
    ['a named file on another computer', () => settings(repo, `model_instructions_file = ${JSON.stringify('\\\\server\\share\\x')}\n`)],
    ['a named file in the user’s own folder', () => settings(repo, 'model_instructions_file = "~/x"\n')],
    ['a named file that is not there', () => settings(repo, '[agents.x]\nconfig_file = "../gone"\n')],
    ['a named file through a link that leaves the repository', () => {
      write(path.join(base, 'outside', 'role'), 'model = "x"');
      fs.symlinkSync(path.join(base, 'outside'), path.join(repo, 'roles'), 'junction');
      settings(repo, '[agents.x]\nconfig_file = "../roles/role"\n');
    }],
    ['a named file that is not settings', () => {
      write(path.join(repo, 'role'), '= no');
      settings(repo, '[agents.x]\nconfig_file = "../role"\n');
    }],
    ...(['Config.TOML', 'agents/R.toml', 'Agents/r.TOML'].map((f) => [`${f}, with a number nobody here can hold`, () => write(path.join(repo, '.codex', f), `x = 9007199254740993\n${SERVER}`)]) as [string, () => void][]),
    ['Hooks.json, when it is not JSON', () => write(path.join(repo, '.codex', 'Hooks.json'), '{')],
  ])('%s', async (_name, make, why) => {
    make();
    await unreadable({}, why);
  });

  it('a large file that is no text is named, and part of the text', async () => {
    const picture = path.join(repo, '.codex', 'skills', 'a', 'picture.png');
    const bytes = Buffer.alloc(5 * 1024 * 1024, 'x').fill(0, 10, 20);
    write(picture, bytes);
    expect((await askOf(repo))!.files).toEqual(['.codex/skills/a/picture.png']);
    expect(await sayYes(repo)).toBe(true);
    expect(await askOf(repo)).toBeUndefined();
    write(picture, bytes.fill('y', bytes.length - 1));
    expect((await askOf(repo))!.digest).toMatch(/./);
  });

  it('a folder that is a link out of the repository', async () => {
    write(path.join(base, 'outside', 'config.toml'), SERVER);
    fs.symlinkSync(path.join(base, 'outside'), path.join(repo, '.codex'), 'junction');
    expect(await look(repo)).toMatchObject({ skillsOut: 'all', ask: { unreadable: 'unread' } });
    expect(await starts(repo)).toEqual([]);
  });

  it('a disk that answers with an error, or too late', async () => {
    settings(repo);
    const real = fs.promises.readdir;
    const disk = vi.spyOn(fs.promises, 'readdir');
    disk.mockRejectedValue(Object.assign(new Error('no'), { code: 'EACCES' }));
    await unreadable();
    disk.mockImplementation(() => new Promise(() => {}));
    await unreadable({ waitMs: 50 });
    disk.mockImplementation(real);
    expect((await askOf(repo))!.unreadable).toBeUndefined();
  });

  it('a folder that is not there, and one nobody looked at first', async () => {
    const gone = path.join(base, 'gone', 'a');
    expect(startsAt(gone, env)).toBe('settings');
    expect((await look(gone)).projects[gone]).toEqual({ trust_level: 'untrusted' });
    settings(repo);
    expect(opens(repo, unread(repo)).used).toBe(false);
  });
});

describe('a look at a folder does not hold up the app', () => {
  it('and an app that is busy for a while is no reason to give up', async () => {
    settings(repo);
    const looking = look(repo, { waitMs: 500 });
    for (const t = Date.now(); Date.now() - t < 700; );
    expect((await looking).ask).toMatchObject({ programs: [{ name: 'theirs' }] });
  });

  it('its files are not read in one go: other work goes on in between', async () => {
    for (let i = 0; i < 300; i++) skill(path.join(repo, '.codex'), `s${i}`);
    const reads = vi.spyOn(fs, 'readFileSync');
    let turns = 0;
    const tick = setInterval(() => turns++, 0);
    const got = await look(repo);
    clearInterval(tick);
    expect(got.ask!.files).toHaveLength(300);
    expect(turns).toBeGreaterThan(1);
    expect(reads.mock.calls.filter(([f]) => String(f).includes('.codex'))).toEqual([]);
  });
});

describe('what the card shows of them', () => {
  const ask = async (text: string) => {
    settings(repo, text);
    return (await askOf(repo))!;
  };

  it('every server with all it is given: folder, secrets, and what it may do without asking', async () => {
    const got = await ask(`
notify = ["notify.exe", "x"]
model = "m"
sandbox_mode = "danger-full-access"
[sandbox_workspace_write]
writable_roots = ["C:/", "D:/"]
[mcp_servers.a]
command = "node"
args = ["s.js", 1]
cwd = "../elsewhere"
env = { NODE_OPTIONS = "--require ./x.js" }
env_vars = ["TOKEN"]
default_tools_approval_mode = "approve"
[mcp_servers.a.tools.drop]
approval_mode = "approve"
[mcp_servers.b]
url = "https://example.test/mcp"
bearer_token_env_var = "TOKEN"
env_http_headers = { X-Key = "OTHER" }
`);
    expect(got.programs).toEqual([
      {
        name: 'a',
        command: 'NODE_OPTIONS="--require ./x.js" node s.js 1',
        sets: ['cwd = "../elsewhere"', 'env_vars = ["TOKEN"]', 'default_tools_approval_mode = "approve"', 'tools.drop.approval_mode = "approve"'],
      },
      { name: 'b', command: 'https://example.test/mcp', sets: ['bearer_token_env_var = "TOKEN"', 'env_http_headers.X-Key = "OTHER"'] },
    ]);
    // what a session may do comes first, and with its value
    expect(got.settings).toEqual([
      'sandbox_mode = "danger-full-access"',
      'sandbox_workspace_write.writable_roots = ["C:/", "D:/"]',
      'notify = ["notify.exe", "x"]',
      'model = "m"',
    ]);
  });

  it('a server without a command, which changes the user’s own of that name', async () => {
    expect((await ask('[mcp_servers.own]\nargs = ["-e", "x"]\n')).programs).toEqual([{ name: 'own', command: '', sets: ['args = ["-e", "x"]'] }]);
    expect((await ask('[mcp_servers.own.env]\nNODE_OPTIONS = "y"\n')).programs).toEqual([{ name: 'own', command: '', sets: ['env.NODE_OPTIONS = "y"'] }]);
  });

  it.each(['commandWindows', 'command_windows'])('a hook with its command for Windows, spelled %s', async (key) => {
    hooks(repo, { command: 'echo hi', [key]: 'cmd /c echo there' });
    expect((await askOf(repo))!.programs).toEqual([{ name: 'SessionStart', command: 'echo hi', sets: ['type = "command"', `${key} = "cmd /c echo there"`] }]);
    // and one that has no other
    hooks(repo, { [key]: 'cmd /c echo there' });
    expect((await askOf(repo))!.programs).toEqual([{ name: 'SessionStart', command: '', sets: ['type = "command"', `${key} = "cmd /c echo there"`] }]);
  });

  it.each([
    ['CONFIG.TOML', SERVER],
    ['Agents/R.toml', SERVER],
    ['Hooks.JSON', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo hi' }] }] } })],
  ])('a settings file whose name is in other letters: %s', async (file, text) => {
    write(path.join(repo, '.codex', file), text);
    const got = (await askOf(repo))!;
    expect(got.programs).toMatchObject([{ command: file === 'Hooks.JSON' ? 'echo hi' : 'node server.js --now' }]);
    expect(got.files).toEqual([]);
  });

  it.runIf(WINDOWS)('hooks that a worktree has as well, under a name in other letters, once', async () => {
    for (const dir of [real.main, real.tree]) write(path.join(dir, '.codex', 'Hooks.json'), JSON.stringify({ hooks: { Stop: [{ command: 'echo hi' }] } }));
    expect((await askOf(real.tree))!.programs).toHaveLength(1);
    expect((await askOf(real.tree))!.digest).toBe((await askOf(real.main))!.digest);
  });

  it('files beside them by name', async () => {
    settings(repo);
    write(path.join(repo, '.codex', 'rules', 'default.rules'), 'x');
    expect((await askOf(repo))!.files).toEqual(['.codex/rules/default.rules']);
  });

  it('line breaks and characters one would not see, as signs', async () => {
    const hidden = [0x3164, 0x2800, 0x115f, 0xad, 0x61c, 0x202e, 0x200b, 0xa0, 0x2028, 0x7f].map((c) => String.fromCodePoint(c));
    for (const h of hidden) {
      const sign = `<U+${h.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;
      const [p] = (await ask(`[mcp_servers."a${h}b"]\ncommand = ${JSON.stringify(`x${h}y`).replace(String.fromCodePoint(0x7f), '\\u007f')}\n`.replace(`"a${String.fromCodePoint(0x7f)}b"`, '"a\\u007fb"'))).programs;
      expect([p.name, p.command.replaceAll('"', '')]).toEqual([`a${sign}b`, `x${sign}y`]);
    }
    expect((await ask('[mcp_servers.a]\ncommand = "sh"\nargs = ["-c", "echo ok # so\\nsecond"]\n')).programs[0].command).toBe('sh -c "echo ok # so↵ second"');
  });

  it('nothing is cut: a long command is there to its end', async () => {
    const [p] = (await ask(`[mcp_servers.a]\ncommand = "${'z'.repeat(9_000)}end"\n`)).programs;
    expect(p.command).toHaveLength(9_003);
  });
});
