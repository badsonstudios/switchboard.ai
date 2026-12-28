// A PM works on the branch it is on (issue 2355), against a REAL git with a bare
// "remote" on disk: the real PM record, `start_session`, the reading of a checkout
// and the worktree builds together. Only the window and `gh` are left out.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { copyGitFixture } from '../../test-git-fixture';
import { tempDir } from '../../test-temp-dirs';
import { allJobs, pmDefaults, pmRecordsOf, type JobItem, type PmRecord } from '../../shared/pm';
import { NO_RULES, type ProjectRules } from '../../shared/pm-rules';
import { pathKey, type ProjectRecord } from '../../shared/projects';
import type { StartCardRequest, StartedBy } from '../../shared/started-sessions';
import { GitService } from '../git/git-service';
import type { Logger } from '../log/logger';
import { StartedSessions } from '../sessions/started-sessions';
import { longSpelling, WorktreeJobs } from '../workspace/worktree-jobs';
import { checkoutAt } from './checkout';
import { itemBranchLine } from './pm-branch';
import { PmSessions } from './pm-sessions';

const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
const service = new GitService();
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function commit(cwd: string, file: string): string {
  fs.writeFileSync(path.join(cwd, file), file);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', file);
  return git(cwd, 'rev-parse', 'HEAD');
}

let template: string;
let repo: string;
let base: string;
let w: ReturnType<typeof world>;

// built once, copied for each test: the budget every real-git block has (issue 1937)
beforeAll(() => {
  template = tempDir('sb-pmbranch-tpl-');
  const remote = path.join(template, 'remote.git');
  const at = path.join(template, 'shop');
  fs.mkdirSync(at);
  git(template, 'init', '-q', '--bare', '-b', 'main', remote);
  git(at, 'init', '-q', '-b', 'main');
  git(at, 'config', 'user.name', 't');
  git(at, 'config', 'user.email', 't@t');
  git(at, 'config', 'core.autocrlf', 'false');
  commit(at, 'first.txt');
  git(at, 'remote', 'add', 'origin', remote);
  git(at, 'push', '-q', '-u', 'origin', 'main');
  git(at, 'remote', 'set-head', 'origin', 'main');
  for (const b of ['release', 'develop']) {
    git(at, 'checkout', '-q', '-b', b, 'main');
    commit(at, `${b}.txt`);
    git(at, 'push', '-q', 'origin', b);
  }
  git(at, 'checkout', '-q', 'main');
}, 180_000);

function world() {
  const project: ProjectRecord = {
    id: 'p',
    name: 'Shop',
    commonDir: path.join(repo, '.git'),
    primaryPath: repo,
    hiddenWorktrees: [],
    pms: ['main', 'rel', 'dev'],
  } as unknown as ProjectRecord;
  const s = {
    project,
    cards: new Map<string, string>([['main', repo], ['rel', path.join(base, 'rel')], ['dev', path.join(base, 'dev')]]),
    links: new Map<string, StartedBy>(),
    records: new Map<string, PmRecord>(),
    settings: pmDefaults(),
    rules: null as ProjectRules | null,
    pushed: [] as StartCardRequest[],
    pms: ['main', 'rel', 'dev'],
    pm: undefined as unknown as PmSessions,
    starts: undefined as unknown as StartedSessions,
    jobs: undefined as unknown as WorktreeJobs,
  };
  const live = (cardId: string): string => `s-${cardId}`;
  const cardOf = (liveId: string): string | null => (s.cards.has(liveId.slice(2)) ? liveId.slice(2) : null);
  s.jobs = new WorktreeJobs({
    git: service,
    store: { listProjects: () => [s.project], upsertProject: (p: ProjectRecord) => ((s.project = p), true) },
    root: () => path.join(base, 'made'),
    emit: (job) => s.starts.jobChanged(job),
    log,
  });
  s.pm = new PmSessions({
    store: {
      card: (id) =>
        s.cards.has(id)
          ? { providerId: 'claude-code', name: `PM ${id}`, folder: s.cards.get(id)!, begun: true, ...(s.links.has(id) ? { startedBy: s.links.get(id)! } : {}) }
          : undefined,
      pmCards: () => s.pms,
      boards: () => [...s.records.keys()],
      // through the saved form each time, so that what is not read back is missed here
      record: (id) => pmRecordsOf([JSON.parse(JSON.stringify(s.records.get(id) ?? {}))], () => true)[0],
      setRecord: (r) => void s.records.set(r.cardId, structuredClone(r)),
      settings: () => s.settings,
    },
    cardIdFor: cardOf,
    runningFor: (c) => (s.cards.has(c) ? live(c) : null),
    text: (k) => (k === 'playbook' ? 'THE PLAYBOOK' : 'THE BRIEF'),
    hasCi: () => Promise.resolve(true),
    projectOf: () => Promise.resolve({ id: 'p', name: 'Shop' }),
    projects: () => [s.project],
    rules: () => s.rules && { rules: s.rules },
    isFolder: (f) => fs.existsSync(f),
    checkout: checkoutAt,
    treeMadeAt: (f) => (fs.existsSync(path.join(f, '.git')) ? 0 : undefined),
    stateOf: () => 'done',
    inTurn: () => false,
    tell: () => true,
    closeWorker: () => Promise.resolve({ closed: true }),
    limits: () => [],
    copy: () => {},
    push: () => {},
    // the temp folder can have a short name (RUNNER~1 on CI), and git answers the long one
    spell: longSpelling,
    log,
  });
  s.starts = new StartedSessions({
    pm: s.pm,
    resolve: (ref) => {
      const c = cardOf(ref);
      return c
        ? { ok: true, value: { id: ref, name: c, folder: s.cards.get(c)!, providerId: 'claude-code', status: 'working', exited: false } }
        : { ok: false, reason: 'no such session' };
    },
    cardIdFor: cardOf,
    liveIdFor: live,
    store: {
      cardStartedBy: (id) => s.links.get(id),
      setCardStartedBy: (id, by) => (by ? void s.links.set(id, by) : void s.links.delete(id), by),
      startedCards: () => [...s.links].map(([cardId, startedBy]) => ({ cardId, startedBy })),
      keptNews: () => [],
      setKeptNews: () => true,
    },
    worktrees: (f) => service.worktreeList(f),
    projectFor: () => Promise.resolve({ id: 'p', primaryPath: repo }),
    branches: (f) => service.branches(f, undefined, s.project.baseRef),
    remotes: (f) => service.remoteNames(f),
    countNotOn: (f, rev, b) => service.countNotOn(f, rev, b),
    startJob: (req) => s.jobs.start(req),
    pushCard: (req) => (s.pushed.push(req), true),
    submit: () => true,
    push: () => {},
    spell: longSpelling,
    log,
    startWaitMs: 1,
  });
  return s;
}

beforeEach(async () => {
  base = copyGitFixture(template, 'sb-pmbranch-', ['shop']);
  repo = path.join(base, 'shop');
  git(repo, 'worktree', 'add', '-q', path.join(base, 'rel'), 'release');
  git(repo, 'worktree', 'add', '-q', path.join(base, 'dev'), 'develop');
  w = world();
  for (const c of ['main', 'rel', 'dev']) {
    await w.pm.startJob(`s-${c}`, { words: 'Tickets' });
    w.pm.addItems(`s-${c}`, { items: [{ id: `${c}-1`, title: 'One' }, { id: `${c}-2`, title: 'Two' }] });
    // as its first start does
    w.pm.cardOpened(c, false);
  }
}, 60_000);

const start = (pm: string, args: object = {}) =>
  w.starts.start(`s-${pm}`, { prompt: 'Do it', item: `${pm}-1`, branch: `feature/${pm}-1`, ...args });
const reason = (r: { ok: boolean }): string => (r as { reason?: string }).reason ?? '';
const itemOf = (pm: string, id = `${pm}-1`): JobItem | undefined => allJobs(w.records.get(pm)).flatMap((j) => j.items).find((i) => i.id === id);

/** The worktree is made and the window opens a card in it. */
async function made(name: string, branch: string): Promise<{ folder: string; prompt: string; standing: string; tip: string }> {
  const job = () => w.jobs.list().find((j) => j.branch === branch);
  await expect.poll(() => job()?.phase, { timeout: 30_000 }).toMatch(/^(ready|failed)$/);
  const { startId, path: folder, detail } = job()!;
  expect(detail).toBeUndefined();
  return { folder, ...openCard(name, startId!, folder), tip: git(folder, 'rev-parse', 'HEAD') };
}
function openCard(name: string, startId: string, folder: string): { prompt: string; standing: string } {
  const held = w.starts.peek(startId, folder, name)!;
  expect(held).toBeDefined();
  w.starts.claim(startId);
  w.cards.set(name, folder);
  w.starts.began(startId, name, `s-${name}`, true);
  return { prompt: held.prompt, standing: held.standing ?? '' };
}

describe('worker sessions start from the branch of their PM', () => {
  it('two PMs on two branches and one in the main folder: each from its own', async () => {
    expect((await start('rel')).ok).toBe(true);
    expect((await start('dev')).ok).toBe(true);
    expect(await start('main')).toEqual({ ok: true, value: expect.not.objectContaining({ from: expect.anything() as unknown }) as unknown });
    const [rel, dev, main] = [await made('w1', 'feature/rel-1'), await made('w2', 'feature/dev-1'), await made('w3', 'feature/main-1')];
    expect(rel.tip).toBe(git(repo, 'rev-parse', 'release'));
    expect(dev.tip).toBe(git(repo, 'rev-parse', 'develop'));
    expect(main.tip).toBe(git(repo, 'rev-parse', 'main'));
    // what the worker is told, and what the item keeps for its Details
    expect(rel.prompt).toContain('Its pull request goes against "release" (gh pr create --base release)');
    expect(dev.prompt).toContain('Its pull request goes against "develop"');
    // for a PM in the main folder nothing changes
    expect(main.prompt).not.toContain('Branches:');
    expect(itemOf('rel')?.from).toEqual({ base: 'origin/release', into: 'release', own: 'release' });
    expect(itemOf('dev')?.from).toEqual({ base: 'origin/develop', into: 'develop', own: 'develop' });
    expect(itemOf('main')?.from).toEqual({ base: 'origin/main', into: 'main' });
    // what the work in those folders is compared with
    expect(w.pm.baseOfFolder(rel.folder)).toBe('release');
    expect(w.pm.baseOfFolder(main.folder)).toBeUndefined();
    expect(w.pm.baseOfFolder(repo)).toBeUndefined();
  }, 60_000);

  it('from what origin has by then, and it says which commits of the PM’s own are not in it', async () => {
    // another clone has merged something into the branch
    const other = path.join(base, 'other');
    git(base, 'clone', '-q', '-b', 'release', path.join(base, 'remote.git'), other);
    git(other, 'config', 'user.name', 't');
    git(other, 'config', 'user.email', 't@t');
    const landed = commit(other, 'landed.txt');
    git(other, 'push', '-q', 'origin', 'release');
    commit(w.cards.get('rel')!, 'mine.txt');
    expect(await start('rel')).toMatchObject({ ok: true, value: { from: { own: 'release', base: 'origin/release', unpushed: 1 } } });
    expect((await made('w1', 'feature/rel-1')).tip).toBe(landed);
  }, 60_000);

  it('a branch origin does not have: from the PM’s own copy, and it is told to push it', async () => {
    git(w.cards.get('rel')!, 'checkout', '-q', '-b', 'only-here');
    const tip = commit(w.cards.get('rel')!, 'here.txt');
    expect(w.pm.context('rel')).toContain('"only-here"');
    expect(await start('rel')).toMatchObject({ value: { from: { own: 'only-here', base: 'only-here', notOnRemote: true } } });
    expect((await made('w1', 'feature/rel-1')).tip).toBe(tip);
  }, 60_000);

  it('a base the PM names goes first for the start; its pull request goes against the PM’s branch all the same', async () => {
    expect(await start('rel', { base: 'origin/main' })).toMatchObject({ value: { from: { base: 'origin/main' } } });
    const got = await made('w1', 'feature/rel-1');
    expect(got.tip).toBe(git(repo, 'rev-parse', 'main'));
    // still told where it belongs, unless its task says another
    expect(got.prompt).toContain('against "release"');
    expect(got.prompt).toContain('name another branch, they go first');
    expect(itemOf('rel')?.from).toEqual({ base: 'origin/main', into: 'release', own: 'release' });
    expect(w.pm.baseOfFolder(got.folder)).toBe('release');
    // the project's own setting is not such a word: that is for the main folder
    w.project = { ...w.project, baseRef: 'develop' };
    await start('rel', { item: 'rel-2', branch: 'feature/rel-2' });
    await start('main', { item: 'main-2', branch: 'feature/main-2' });
    expect((await made('w2', 'feature/rel-2')).tip).toBe(git(repo, 'rev-parse', 'release'));
    expect((await made('w3', 'feature/main-2')).tip).toBe(git(repo, 'rev-parse', 'develop'));
  }, 60_000);

  it('a tag as the base decides the start and nothing else; "HEAD" is the PM’s own commit, not the main folder’s', async () => {
    git(repo, 'tag', 'v1', 'main');
    await start('rel', { base: 'v1' });
    expect((await made('w1', 'feature/rel-1')).tip).toBe(git(repo, 'rev-parse', 'main'));
    expect(itemOf('rel')?.from).toEqual({ base: 'v1', into: 'release', own: 'release' });
    const mine = commit(w.cards.get('rel')!, 'mine.txt');
    await start('rel', { base: 'HEAD', item: 'rel-2', branch: 'feature/rel-2' });
    expect((await made('w2', 'feature/rel-2')).tip).toBe(mine);
    // what is written down still means the same tomorrow
    expect(itemOf('rel', 'rel-2')?.from).toEqual({ base: 'release', into: 'release', own: 'release' });
    expect(reason(await start('dev', { base: 'develop@{1}' }))).toContain('another commit from one day to the next');
  }, 60_000);

  it('a PM on no branch cannot mean its own commit with "HEAD": that is read in the main folder', async () => {
    git(w.cards.get('dev')!, 'checkout', '-q', '--detach');
    w.pm.context('dev');
    expect(reason(await start('dev', { base: 'HEAD' }))).toContain('not HEAD');
    expect(w.jobs.list()).toEqual([]);
  }, 60_000);

  it.each(['fix/#12', 'gr\u00fcn'])('a branch called %s cannot be started from: it is named, with what can be done', async (name) => {
    git(w.cards.get('rel')!, 'checkout', '-q', '-b', name);
    w.pm.context('rel');
    const said = reason(await start('rel'));
    expect(said).toContain(`your own branch is called "${name}"`);
    expect(said).toContain('rename the branch');
    expect(w.jobs.list()).toEqual([]);
    // the way out it names works
    expect((await start('rel', { base: git(repo, 'rev-parse', name) })).ok).toBe(true);
    await made('w1', 'feature/rel-1');
  }, 60_000);

  it('a remote that is not called origin counts, when there is no origin', async () => {
    git(repo, 'remote', 'rename', 'origin', 'github');
    commit(w.cards.get('rel')!, 'mine.txt');
    expect(await start('rel')).toMatchObject({ ok: true, value: { from: { base: 'github/release', unpushed: 1 } } });
    expect((await made('w1', 'feature/rel-1')).tip).toBe(git(repo, 'rev-parse', 'github/release'));
    expect(itemOf('rel')?.from).toEqual({ base: 'github/release', into: 'release', own: 'release' });
  }, 60_000);

  it('without a remote nobody is told to open a pull request', async () => {
    git(repo, 'remote', 'remove', 'origin');
    await start('rel');
    const { prompt } = await made('w1', 'feature/rel-1');
    expect(prompt).toContain('this item belongs there');
    expect(prompt).not.toContain('gh pr create --base');
    expect(itemOf('rel')?.from).toEqual({ base: 'release', own: 'release' });
  }, 60_000);

  it('the PM made a plain session: its items still belong on its branch', async () => {
    await start('rel');
    const { folder } = await made('w1', 'feature/rel-1');
    w.pms = ['main', 'dev'];
    expect(w.pm.baseOfFolder(folder)).toBe('release');
    // and its own folder is still no item's
    expect(w.pm.baseOfFolder(w.cards.get('rel')!)).toBeUndefined();
  }, 60_000);

  it('a retry and a review stay with what the item began with, wherever the PM is by then', async () => {
    await start('rel');
    const { folder } = await made('w1', 'feature/rel-1');
    w.starts.report('s-w1', 'failed', 'no');
    git(w.cards.get('rel')!, 'checkout', '-q', '-b', 'hotfix');
    w.pm.context('rel');
    for (const [name, args] of [['w2', {}], ['r1', { purpose: 'review' }]] as const) {
      expect((await start('rel', { branch: undefined, folder, ...args })).ok).toBe(true);
      const { prompt } = openCard(name, w.pushed.at(-1)!.startId, folder);
      expect(prompt).toContain('"release"');
      expect(prompt).not.toContain('hotfix');
      w.starts.report(`s-${name}`, 'done', 'ok');
    }
    expect(itemOf('rel')?.from).toEqual({ base: 'origin/release', into: 'release', own: 'release' });
  }, 60_000);

  it('a start command that makes its own worktree is told which branch the item belongs on', async () => {
    w.rules = { ...NO_RULES, startCommand: '/start-ticket {item}', ownBranch: true };
    await w.pm.startJob('s-rel', { words: 'More' });
    w.pm.addItems('s-rel', { job: 2, items: [{ id: '7', title: 'Seven' }] });
    expect((await start('rel', { item: '7', branch: undefined })).ok).toBe(true);
    const { prompt, standing } = openCard('w7', w.pushed.at(-1)!.startId, w.pushed.at(-1)!.folder);
    expect(prompt).toBe('/start-ticket 7');
    expect(standing).toContain('Start its branch from "release"');
    // whether it did is not known, so its details claim nothing
    expect(itemOf('rel', '7')?.from).toEqual({ own: 'release' });
    // it began in the main folder, which is not the PM's for that, and neither is the PM's own folder an item's
    expect(w.pm.baseOfFolder(repo)).toBeUndefined();
    w.rules = null;
    expect((await start('rel', { item: '7', branch: undefined, folder: w.cards.get('rel'), purpose: 'review' })).ok).toBe(true);
    openCard('r7', w.pushed.at(-1)!.startId, w.pushed.at(-1)!.folder);
    expect(w.pm.baseOfFolder(w.cards.get('rel')!)).toBeUndefined();
  }, 60_000);

  it('work that stays on its branch has no pull request to send anywhere', async () => {
    w.settings.mergePolicy = 'leave-branch';
    await start('rel');
    const { prompt } = await made('w1', 'feature/rel-1');
    expect(prompt).toContain('starts from origin/release');
    expect(prompt).not.toContain('Its pull request goes');
    expect(itemOf('rel')?.from).toEqual({ base: 'origin/release', own: 'release' });
  }, 60_000);
});

describe('the branch is switched, renamed or deleted under the PM', () => {
  const at = (): string => w.cards.get('rel')!;

  it.each([
    ['switched', () => git(at(), 'checkout', '-q', '-b', 'hotfix')],
    ['renamed', () => git(repo, 'branch', '-m', 'release', 'hotfix')],
  ])('%s: nothing starts before it has heard, however many it asks for at once', async (_how, change) => {
    expect(w.pm.context('rel')).toBeUndefined();
    change();
    const both = await Promise.all([start('rel'), start('rel', { item: 'rel-2', branch: 'feature/rel-2' })]);
    for (const r of both) {
      expect(reason(r)).toContain('Your folder was on the branch "release", and it is on "hotfix" now');
      expect(reason(r)).toContain('read_job');
    }
    expect(w.jobs.list()).toEqual([]);
    // the refusal is not what makes it know: a second try is refused as well
    expect((await start('rel')).ok).toBe(false);
    const said = w.pm.readJob('s-rel', {});
    expect(said).toMatchObject({ ok: true, value: { text: expect.stringContaining('You work on a branch of your own: "hotfix"') as unknown } });
    expect(await start('rel')).toMatchObject({ ok: true, value: { from: { own: 'hotfix', base: 'hotfix' } } });
    expect(git((await made('w1', 'feature/rel-1')).folder, 'merge-base', '--is-ancestor', 'hotfix', 'HEAD')).toBe('');
  }, 60_000);

  it('renamed while an item is under way: its retry is not told to open a pull request into a branch that is not there', async () => {
    git(repo, 'push', '-q', 'origin', '--delete', 'release');
    git(repo, 'fetch', '-q', '--prune');
    await start('rel');
    const { folder } = await made('w1', 'feature/rel-1');
    w.starts.report('s-w1', 'failed', 'no');
    git(repo, 'branch', '-m', 'release', 'hotfix');
    w.pm.context('rel');
    expect(await start('rel', { branch: undefined, folder })).toMatchObject({ ok: true, value: { from: { own: 'release', gone: true } } });
    const { prompt } = openCard('w2', w.pushed.at(-1)!.startId, folder);
    expect(prompt).toContain('"release" is NOT there any more');
    expect(prompt).toContain('open no pull request');
    expect(prompt).not.toContain('gh pr create --base');
    // it does not go over to the new name by itself either: that is the user's to say
    expect(itemOf('rel')?.from?.own).toBe('release');
  }, 60_000);

  it.runIf(process.platform === 'win32')('checked out in other letters it is still that branch', async () => {
    git(at(), 'checkout', '-q', '--detach');
    git(at(), 'checkout', '-q', 'RELEASE');
    w.pm.context('rel');
    expect(await start('rel')).toMatchObject({ ok: true, value: { from: { own: 'release', base: 'origin/release' } } });
    await made('w1', 'feature/rel-1');
  }, 60_000);

  it('beside its next message it hears so once, and may start again', async () => {
    git(at(), 'checkout', '-q', '-b', 'hotfix');
    const news = w.pm.context('rel')!;
    expect(news).toContain('was on the branch "release", and it is on "hotfix" now');
    expect(w.pm.context('rel')).toBeUndefined();
    expect((await start('rel')).ok).toBe(true);
    await made('w1', 'feature/rel-1');
  }, 60_000);

  it('deleted: nothing starts from it, nor from the project’s base in its place', async () => {
    git(repo, 'update-ref', '-d', 'refs/heads/release');
    expect(reason(await start('rel'))).toContain('"release", is not there any more: it was deleted');
    expect(w.jobs.list()).toEqual([]);
    // the user can say what to start from instead
    expect((await start('rel', { base: 'origin/release' })).ok).toBe(true);
    await made('w1', 'feature/rel-1');
  }, 60_000);

  it('on no branch at all: it is told, and nothing starts', async () => {
    git(at(), 'checkout', '-q', '--detach');
    expect(w.pm.context('rel')).toContain('on NO branch');
    expect(reason(await start('rel'))).toContain('your worktree is on no branch');
    expect(w.pm.standingFor('rel')).toContain('on NO branch');
    expect(w.jobs.list()).toEqual([]);
  }, 60_000);

  it('its own branch is not one to give an item', async () => {
    expect(reason(await start('rel', { branch: 'release' }))).toContain('the branch you work on yourself');
  }, 60_000);
});

describe('what the PM is told', () => {
  it('its instructions say which branch; in the main folder they say nothing of it', () => {
    const said = w.pm.standingFor('rel')!;
    expect(said).toContain('You work on a branch of your own: "release"');
    expect(said).toContain("The project's rules and what the user says go first");
    expect(said.indexOf('release')).toBeLessThan(said.indexOf('THE PLAYBOOK'));
    expect(w.pm.standingFor('main')).not.toContain('## The branch you work on');
    expect(w.pm.readJob('s-main', {})).toMatchObject({ value: { text: expect.not.stringContaining('branch of your own') as unknown } });
    expect(w.pm.context('main')).toBeUndefined();
  });

  it('a clear takes that with the conversation, so it hears it again', () => {
    expect(w.pm.context('rel')).toBeUndefined();
    w.pm.cleared('rel');
    expect(w.pm.context('rel')).toContain('"release"');
    expect(w.pm.context('rel')).toBeUndefined();
  });

  it('a conversation from before it worked on a branch hears it beside the next message', () => {
    w.records.set('dev', { cardId: 'dev', past: [], standing: true });
    expect(w.pm.context('dev')).toMatch(/^\[switchboard: You work on a branch of your own: "develop"/);
  });
});

it('a name that a command line would take apart is not put in a command', () => {
  const line = (own: string): string => itemBranchLine({ own }, { purpose: 'work', prs: true })!;
  expect(line('release/1.2')).toContain('gh pr create --base release/1.2');
  expect(line('a;b')).not.toContain('gh pr create');
  expect(itemBranchLine({ base: 'origin/main', into: 'main' }, { purpose: 'work', prs: true })).toBeUndefined();
});

describe('reading a checkout', () => {
  it('says what git says, from a folder inside it too, and nothing of a folder that is gone', () => {
    const rel = w.cards.get('rel')!;
    const deep = path.join(rel, 'a', 'b');
    fs.mkdirSync(deep, { recursive: true });
    expect(checkoutAt(deep)).toMatchObject({ branch: 'release', primary: false });
    expect(pathKey(checkoutAt(deep)!.path)).toBe(pathKey(rel));
    expect(checkoutAt(repo)).toMatchObject({ branch: 'main', primary: true });
    expect(checkoutAt(path.join(rel, 'gone'))).toBeUndefined();
    expect(checkoutAt(tempDir('sb-nogit-'))).toBeUndefined();
    git(rel, 'checkout', '-q', '--detach');
    expect(checkoutAt(rel)?.branch).toBeNull();
  });
});
