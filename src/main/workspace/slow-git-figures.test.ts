// The worktree figures on a computer where each git takes seconds (issue 2376).
//
// Everything is the real thing but git: the window's rules for what is read
// again, the finisher, `GitService` with its limits, and the app's gate. The
// clock is a fake one, so ten minutes of a slow laptop take a second.
import type { ExecFileException } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { projectReads } from '../../renderer/src/lib/project-reads';
import type { RailProject } from '../../renderer/src/model/types';
import type { ProjectRecord, ProjectStats } from '../../shared/projects';
import { FIGURES_AT_ONCE, gitGate, READS_AT_ONCE, type Leave } from '../git/git-gate';
import { GitService, KILLED_WAIT_MS } from '../git/git-service';
import type { Logger } from '../log/logger';
import { STATS_BUDGET_MS, WorktreeFinisher } from './worktree-finish';

const WORKTREES = 20;
const git = vi.hoisted(() => ({
  takesMs: 0,
  /** in this project's folders git never ends, whatever is done to it */
  dead: '',
  alive: 0,
  most: 0,
}));

type Done = (err: ExecFileException | null, out: string, err2: string) => void;
vi.mock('child_process', async (real) => ({
  ...(await real<typeof import('child_process')>()),
  execFile: (_file: string, args: string[], opts: { cwd: string }, done: Done) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: { destroy: () => undefined },
      stderr: { destroy: () => undefined },
      exitCode: null as number | null,
      signalCode: null,
    });
    git.most = Math.max(git.most, ++git.alive);
    if (git.dead && opts.cwd.includes(git.dead)) return child;
    const end = (out: string | null): void => {
      if (child.exitCode !== null) return;
      git.alive--;
      child.exitCode = out === null ? 1 : 0;
      child.emit('exit', child.exitCode);
      child.emit('close', child.exitCode);
      done(out === null ? Object.assign(new Error('git'), { code: 1 }) : null, out ?? '', '');
    };
    setTimeout(() => end(answer(args, opts.cwd)), git.takesMs);
    return Object.assign(child, { killed: () => end(null) });
  },
}));
// a kill ends one that is slow and not one that hangs, and never reaches a real process
vi.mock('../transport/kill-tree', () => ({
  killTree: (child: { killed?: () => void }) => child.killed?.(),
  endTree: () => Promise.resolve(false),
}));

/** What git says; null: it fails. */
function answer(args: string[], cwd: string): string | null {
  const has = (a: string): boolean => args.includes(a);
  const sha = 'a'.repeat(40);
  if (has('worktree'))
    return Array.from({ length: WORKTREES }, (_, i) => `worktree ${cwd}-w${i}\nHEAD ${sha}\nbranch refs/heads/w${i}\n`).join('\n');
  if (has('for-each-ref')) return ['main', ...Array.from({ length: WORKTREES }, (_, i) => `w${i}`)].map((b) => `refs/heads/${b}\n`).join('');
  if (has('rev-list')) return '0\t3\n';
  if (has('merge-base')) return `${sha}\n`;
  if (has('--shortstat')) return ' 1 file changed, 5 insertions(+), 2 deletions(-)\n';
  if (has('--is-inside-work-tree')) return 'true\n';
  if (has('symbolic-ref') || has('MERGE_HEAD')) return null;
  return '';
}

const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
// folders that do not exist: only the fake git "runs" in them
const project = (id: string): ProjectRecord => ({
  id,
  name: id,
  color: 'red',
  commonDir: `/nowhere/${id}`,
  primaryPath: `/nowhere/${id}`,
  hiddenWorktrees: [],
});

function app(ids: string[]) {
  const svc = new GitService();
  const records = ids.map(project);
  const finisher = new WorktreeFinisher({
    git: svc,
    gh: async () => ({ ok: true, out: '[]', err: '' }),
    log,
    store: { listProjects: () => records, upsertProject: () => true },
    // one item of a PM in each project: its figures read the status of the PM's checkout too
    ownBase: (folder) => (folder.endsWith('-w1') ? 'w0' : undefined),
  });
  let screen: RailProject[] = [];
  const landed: ProjectStats[] = [];
  const reads = projectReads({
    list: () => Promise.resolve(records),
    // the handler's own limit (`project-ipc.ts`)
    worktrees: (id) => svc.worktreeList(`/nowhere/${id}`, 5_000),
    stats: (id) => finisher.stats(id),
    shown: () => screen,
    show: (got) => void (screen = got),
    showStats: (_id, got) => void landed.push(got),
    edits: () => 0,
  });
  return { reads, finisher, landed };
}

/** Let the disk, which is a real one, answer. */
async function settle(): Promise<void> {
  for (let i = 0; i < 3; i++) await fs.promises.stat('/nowhere/at/all').catch(() => undefined);
}
async function pass(ms: number, each?: (atMs: number) => void): Promise<void> {
  for (let t = 0; t < ms; t += 500) {
    each?.(t);
    vi.advanceTimersByTime(500);
    await settle();
  }
}

beforeEach(() => {
  Object.assign(git, { takesMs: 0, dead: '', alive: 0, most: 0 });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});
afterEach(() => void vi.useRealTimers());

it.each([1, 2, 5])(
  'where one git takes %i s, the figures of three projects with 20 worktrees each arrive, with a focus every minute',
  async (seconds) => {
    git.takesMs = seconds * 1_000;
    const { reads, landed } = app(['p1', 'p2', 'p3']);
    void reads.refresh();
    // what there is to do, by four at a time, and as much again for luck
    const work = ((3 * WORKTREES * 6 * seconds) / FIGURES_AT_ONCE) * 1_000;
    await pass(work * 2, (t) => t > 0 && t % 60_000 === 0 && reads.comeBack());
    expect(new Set(landed.map((s) => s.projectId))).toEqual(new Set(['p1', 'p2', 'p3']));
    // all of them, and not the nothing that is left when a git was given up on
    for (const s of landed) {
      expect(s.worktrees).toHaveLength(WORKTREES);
      for (const w of s.worktrees) expect(w).toMatchObject({ ahead: 3, behind: 0, added: 5, removed: 2 });
    }
    expect(git.most).toBeLessThanOrEqual(READS_AT_ONCE);
    reads.stop();
    // the last reads end, and leave nothing behind
    await pass(work * 2);
    expect(git.alive).toBe(0);
    const places: Leave[] = [];
    for (let i = 0; i < READS_AT_ONCE; i++) gitGate.enter('figures', (leave) => void places.push(leave));
    expect(places).toHaveLength(FIGURES_AT_ONCE);
    places.forEach((leave) => leave());
    places.slice(FIGURES_AT_ONCE).forEach((leave) => leave());
  },
  60_000
);

it('a git that never ends costs the figures its limit, and the next request reads afresh', async () => {
  git.takesMs = 100;
  const { finisher } = app(['p1', 'p2']);
  let healthy: ProjectStats | null | undefined;
  let stuck: ProjectStats | null | undefined;
  let later: ProjectStats | null | undefined;
  git.dead = 'p1';
  void finisher.stats('p1').then((s) => (stuck = s));
  void finisher.stats('p1').then((s) => (later = s));
  void finisher.stats('p2').then((s) => (healthy = s));
  await pass(STATS_BUDGET_MS);
  git.dead = '';
  await pass(KILLED_WAIT_MS + 60_000);
  expect(stuck).toBeNull();
  expect(healthy?.worktrees).toHaveLength(WORKTREES);
  expect(later?.worktrees[0]).toMatchObject({ ahead: 3, added: 5 });
});
