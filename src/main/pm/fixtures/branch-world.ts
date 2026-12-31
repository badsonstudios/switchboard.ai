// PMs on branches of their own, against a REAL git with a bare "remote" on disk: the
// real PM record, `start_session`, the reading of a checkout, the worktree builds and
// the local merge together. Only the window and `gh` are left out. Used by
// `pm-branch.test.ts` and `pm-merge.test.ts`: two files, because each takes a while.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { beforeAll, beforeEach, expect } from 'vitest';
import { copyGitFixture } from '../../../test-git-fixture';
import { tempDir } from '../../../test-temp-dirs';
import { allJobs, pmDefaults, pmRecordsOf, type JobItem, type PmRecord } from '../../../shared/pm';
import type { ProjectRules } from '../../../shared/pm-rules';
import type { ProjectRecord } from '../../../shared/projects';
import type { StartCardRequest, StartedBy } from '../../../shared/started-sessions';
import { GitService } from '../../git/git-service';
import type { Logger } from '../../log/logger';
import { StartedSessions } from '../../sessions/started-sessions';
import { WorktreeFinisher } from '../../workspace/worktree-finish';
import { longSpelling, WorktreeJobs } from '../../workspace/worktree-jobs';
import { checkoutAt, hasRemoteAt } from '../checkout';
import { PmSessions } from '../pm-sessions';

const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
export const service = new GitService();
export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export function commit(cwd: string, file: string): string {
  fs.writeFileSync(path.join(cwd, file), file);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', file);
  return git(cwd, 'rev-parse', 'HEAD');
}

let template: string;
export let repo: string;
export let base: string;
export let w: ReturnType<typeof world>;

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
  const finisher = new WorktreeFinisher({
    git: service,
    gh: () => Promise.reject(new Error('nobody asks GitHub here')),
    store: { listProjects: () => [s.project], upsertProject: () => true },
    log,
  });
  s.pm = new PmSessions({
    merge: (projectId, item) => finisher.mergeItem(projectId, item),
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
    hasRemote: hasRemoteAt,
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

/** Call it once in a test file: `repo`, `base` and `w` are made anew for each test. */
export function useBranchWorld(): void {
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
}

export const start = (pm: string, args: object = {}) =>
  w.starts.start(`s-${pm}`, { prompt: 'Do it', item: `${pm}-1`, branch: `feature/${pm}-1`, ...args });
export const reason = (r: { ok: boolean }): string => (r as { reason?: string }).reason ?? '';
export const itemOf = (pm: string, id = `${pm}-1`): JobItem | undefined => allJobs(w.records.get(pm)).flatMap((j) => j.items).find((i) => i.id === id);

/** The worktree is made and the window opens a card in it. */
export async function made(name: string, branch: string): Promise<{ folder: string; prompt: string; standing: string; tip: string }> {
  const job = () => w.jobs.list().find((j) => j.branch === branch);
  await expect.poll(() => job()?.phase, { timeout: 30_000 }).toMatch(/^(ready|failed)$/);
  const { startId, path: folder, detail } = job()!;
  expect(detail).toBeUndefined();
  return { folder, ...openCard(name, startId!, folder), tip: git(folder, 'rev-parse', 'HEAD') };
}
export function openCard(name: string, startId: string, folder: string): { prompt: string; standing: string } {
  const held = w.starts.peek(startId, folder, name)!;
  expect(held).toBeDefined();
  w.starts.claim(startId);
  w.cards.set(name, folder);
  w.starts.began(startId, name, `s-${name}`, true);
  return { prompt: held.prompt, standing: held.standing ?? '' };
}
