import { describe, it, expect } from 'vitest';
import { pathKey, warningKey, type WorktreeJob, type WorktreeWarning } from '../../../shared/projects';
import { dismissals, sortNotes, type NotesCard } from './worktree-notes';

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
/** a card that draws these worktrees, each with a place of its own */
const drawn = (...ns: number[]): NotesCard => {
  const keys = new Set(ns.map((n) => pathKey(`/wt/${n}`)));
  return { placeOf: (k) => (keys.has(k) ? { at: k } : undefined), nameOf: () => undefined };
};

describe('sortNotes (issue 2175)', () => {
  it('one drawn worktree keeps its notes to itself, and needs no card', () => {
    const s = sortNotes([job(1, [ENV, OFFLINE])], drawn(1));
    expect(s.shared).toEqual([]);
    expect(s.cards).toEqual([]);
    expect(s.own.get(pathKey('/wt/1'))?.map((n) => n.warning)).toEqual([ENV, OFFLINE]);
  });

  it('the same warning on several is said once, and what only one says stays on that one', () => {
    const s = sortNotes([job(1, [ENV]), job(2, [ENV, OFFLINE]), job(3, [ENV])], drawn(1, 2, 3));
    expect(s.shared).toHaveLength(1);
    expect(s.shared[0].from.map((f) => f.name)).toEqual(['feature/1', 'feature/2', 'feature/3']);
    expect(s.shared[0].named).toBe(true);
    expect([...s.own.keys()]).toEqual([pathKey('/wt/2')]);
    expect(s.own.get(pathKey('/wt/2'))?.map((n) => n.warning)).toEqual([OFFLINE]);
    expect(s.cards).toEqual([]);
  });

  it('a different reason in the system’s own words is a different thing to say', () => {
    const s = sortNotes([job(1, [OFFLINE]), job(2, [{ ...OFFLINE, detail: 'timed out' }])], drawn(1, 2));
    expect(s.shared).toEqual([]);
    expect(s.own.size).toBe(2);
  });

  it('a warning one build gives twice is still one worktree', () => {
    const s = sortNotes([job(1, [ENV, ENV])], drawn(1));
    expect(s.shared).toEqual([]);
    expect(s.own.get(pathKey('/wt/1'))).toHaveLength(1);
  });

  it('a noted worktree that is not drawn keeps a card, with only what is not said elsewhere', () => {
    const s = sortNotes([job(1, [ENV]), job(2, [ENV, OFFLINE])], drawn(1));
    expect(s.shared).toHaveLength(1);
    expect(s.cards.map((c) => [c.id, c.warnings])).toEqual([['j2', [OFFLINE]]]);
    // nothing of its own left to say: no card either
    expect(sortNotes([job(1, [ENV]), job(2, [ENV])], drawn(1)).cards).toEqual([]);
  });

  it('builds under way and failed ones keep their cards, whole, drawn or not', () => {
    const jobs = (['copying', 'setup', 'ready', 'failed', 'setup-failed', 'discarding'] as const).map((phase, i) =>
      job(i, [ENV], { phase })
    );
    const s = sortNotes(jobs, drawn(0, 1, 2, 3, 4, 5));
    expect(s.cards).toEqual(jobs);
    expect(s.shared).toEqual([]);
    expect(s.own.size).toBe(0);
  });

  it('matches by git’s spelling of the folder when there is one (an 8.3 name on Windows)', () => {
    const s = sortNotes([job(1, [ENV], { path: '/RUNNER~1/1', key: pathKey('/wt/1') })], drawn(1));
    expect(s.cards).toEqual([]);
    expect(s.own.has(pathKey('/wt/1'))).toBe(true);
  });

  it('names a worktree by what it is called now, not by the branch it was built with', () => {
    const card: NotesCard = { ...drawn(1, 2), nameOf: (k) => (k === pathKey('/wt/2') ? 'renamed' : undefined) };
    const s = sortNotes([job(1, [ENV]), job(2, [ENV])], card);
    expect(s.shared[0].from.map((f) => f.name)).toEqual(['feature/1', 'renamed']);
  });

  it('a place that holds the notes of worktrees folded into it names each; its own it does not', () => {
    const card: NotesCard = {
      placeOf: (k) => ({ at: 'box', away: k !== pathKey('/wt/1') }),
      nameOf: () => undefined,
    };
    const s = sortNotes([job(1, [ENV]), job(2, [OFFLINE])], card);
    expect(s.own.get('box')?.map((n) => [n.from[0].name, n.named])).toEqual([
      ['feature/1', false],
      ['feature/2', true],
    ]);
  });

  it('dismissing a shared note asks for that note of every build, and nothing else of them', () => {
    const { shared } = sortNotes([job(1, [ENV]), job(2, [ENV, OFFLINE])], drawn(1, 2));
    expect([...dismissals(shared)]).toEqual([
      ['j1', [warningKey(ENV)]],
      ['j2', [warningKey(ENV)]],
    ]);
  });
});
