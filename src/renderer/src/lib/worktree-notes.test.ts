import { describe, it, expect } from 'vitest';
import { pathKey, warningKey, type WorktreeJob, type WorktreeWarning } from '../../../shared/projects';
import { dismissals, sortNotes } from './worktree-notes';

const ENV: WorktreeWarning = { code: 'copy-missing', entry: '.claude/.env' };
const OFFLINE: WorktreeWarning = { code: 'fetch-failed', entry: 'origin/main', detail: 'no host' };
const job = (n: number, warnings: WorktreeWarning[], over: Partial<WorktreeJob> = {}): WorktreeJob => ({
  id: `j${n}`,
  projectId: 'p',
  branch: `feature/${n}`,
  path: `/wt/${n}`,
  title: `T${n}`,
  phase: 'noted',
  warnings,
  ...over,
});
/** what the worktrees git lists are called now */
const named = (...ns: number[]) => {
  const names = new Map(ns.map((n) => [pathKey(`/wt/${n}`), `feature/${n}`]));
  return (k: string): string | undefined => names.get(k);
};

describe('sortNotes (issue 2175)', () => {
  it('a finished build has its notes behind the button, each naming its worktree, and needs no card', () => {
    const s = sortNotes([job(1, [ENV, OFFLINE])], named(1));
    expect(s.cards).toEqual([]);
    expect(s.notes.map((n) => [n.warning, n.from.map((f) => f.name)])).toEqual([
      [ENV, ['feature/1']],
      [OFFLINE, ['feature/1']],
    ]);
  });

  it('the same warning on several is said once, with all of them', () => {
    const s = sortNotes([job(1, [ENV]), job(2, [ENV, OFFLINE]), job(3, [ENV])], named(1, 2, 3));
    expect(s.notes.map((n) => n.from.map((f) => f.name))).toEqual([
      ['feature/1', 'feature/2', 'feature/3'],
      ['feature/2'],
    ]);
  });

  it('a different reason in the system’s own words is a different thing to say', () => {
    const s = sortNotes([job(1, [OFFLINE]), job(2, [{ ...OFFLINE, detail: 'timed out' }])], named(1, 2));
    expect(s.notes).toHaveLength(2);
  });

  it('a warning one build gives twice is still one worktree', () => {
    expect(sortNotes([job(1, [ENV, ENV])], named(1)).notes.map((n) => n.from)).toEqual([
      [{ jobId: 'j1', name: 'feature/1' }],
    ]);
  });

  it('a noted worktree git does not list keeps a card, whole', () => {
    const lost = job(2, [ENV, OFFLINE]);
    const s = sortNotes([job(1, [ENV]), lost], named(1));
    expect(s.cards).toEqual([lost]);
    expect(s.notes.map((n) => n.from.map((f) => f.jobId))).toEqual([['j1']]);
  });

  it('builds under way and failed ones keep their cards, whole, listed or not', () => {
    const jobs = (['copying', 'setup', 'ready', 'failed', 'setup-failed', 'discarding'] as const).map((phase, i) =>
      job(i, [ENV], { phase })
    );
    expect(sortNotes(jobs, named(0, 1, 2, 3, 4, 5))).toEqual({ notes: [], cards: jobs });
  });

  it('matches by git’s spelling of the folder when there is one (an 8.3 name on Windows)', () => {
    const s = sortNotes([job(1, [ENV], { path: '/RUNNER~1/1', key: pathKey('/wt/1') })], named(1));
    expect(s.cards).toEqual([]);
    expect(s.notes).toHaveLength(1);
  });

  it('names a worktree by what it is called now, not by the branch it was built with', () => {
    const s = sortNotes([job(1, [ENV])], () => 'renamed');
    expect(s.notes[0].from[0].name).toBe('renamed');
  });

  it('dismissing asks for each note of every build it came from', () => {
    const { notes } = sortNotes([job(1, [ENV]), job(2, [ENV, OFFLINE])], named(1, 2));
    expect([...dismissals(notes)]).toEqual([
      ['j1', [warningKey(ENV)]],
      ['j2', [warningKey(ENV), warningKey(OFFLINE)]],
    ]);
  });
});
