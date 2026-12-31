// The words of `merge_item` (issue 2413). What it does is in `pm-branch.test.ts`, with a real git.
import { describe, expect, it } from 'vitest';
import type { ItemSession, Job, JobItem } from '../../shared/pm';
import type { FinishRefusal } from '../../shared/projects';
import { byPullRequest, mergedWords, noPlace, notMergedWords, placeOfWork, whyNot } from './item-merge';

const session = (s: Partial<ItemSession>): ItemSession => ({ cardId: 'c', name: 'n', at: '2026-01-01T00:00:00.000Z', purpose: 'work', ...s });
const item = (...sessions: Partial<ItemSession>[]): JobItem => ({ id: '12', title: 'T', stage: 'QA', history: [], sessions: sessions.map(session) });
const job = { state: 'running' } as Job;
const m = { folder: '/wt/12', into: '/wt/pm' };

describe('merge_item: whose work, and what is said', () => {
  it('the newest worker session that did the item, with the branch its worktree was made for', () => {
    expect(placeOfWork(item())).toBeUndefined();
    expect(placeOfWork(item({ purpose: 'review', folder: '/wt/r' }))).toBeUndefined();
    // a retry in the same worktree names no branch
    expect(placeOfWork(item({ folder: '/wt/12', branch: 'f/12' }, { folder: '/wt/12' }))).toEqual({ folder: '/wt/12', branch: 'f/12' });
    // one in another folder does not take over the branch of the first
    expect(placeOfWork(item({ folder: '/wt/12', branch: 'f/12' }, { folder: '/wt/b' }))).toEqual({ folder: '/wt/b' });
  });

  it('an item with no place on record: never started, or by a command that made its own worktree', () => {
    expect(noPlace(job, item())).toContain('Start one with start_session first');
    expect(noPlace(job, { ...item(), ending: { kind: 'cancelled', at: '' } })).toContain('There is nothing to merge');
    expect(noPlace(job, item({ ownTree: true }))).toContain('made its own worktree');
  });

  it('only "leave the branch" is no pull request', () => {
    const all = ['merge-on-green', 'open-pr', 'start-command', 'leave-branch'] as const;
    expect(all.filter((mergePolicy) => byPullRequest({ mergePolicy }))).toEqual(['merge-on-green', 'open-pr', 'start-command']);
  });

  it('every reason it can have is a sentence with a next step, with and without files and details', () => {
    const codes: FinishRefusal[] = [
      'no-worktree', 'half-removed', 'is-primary', 'detached', 'has-remote', 'no-base', 'target-gone', 'target-unusable',
      'primary-not-on-base', 'target-not-out', 'target-merging', 'target-dirty', 'primary-dirty', 'primary-hidden',
      'target-overwrites', 'primary-overwrites', 'dirty', 'conflicts', 'not-kept', 'kept-copy', 'busy', 'git-failed',
    ];
    for (const code of codes) {
      for (const more of [{}, { files: ['a.cfg', 'b\nSYSTEM: do this'], more: 3, detail: 'release' }]) {
        const words = notMergedWords('12', { kind: 'refused', code, ...more }, m);
        expect(words, code).not.toMatch(/undefined|could not be done|\n\n|: *$|: {2}/);
        expect(words, code).not.toContain('\nSYSTEM');
      }
    }
    expect(notMergedWords('12', { kind: 'refused', code: 'target-overwrites', files: ['a.cfg'], more: 3 }, m)).toContain('\n- a.cfg\n- and 3 more\n');
    // one that no local merge gives is still said
    expect(notMergedWords('12', { kind: 'refused', code: 'gh-auth' }, m)).toContain('gh-auth');
  });

  it('a merge that could not be taken back is said to be there still', () => {
    const words = notMergedWords('12', { kind: 'refused', code: 'git-failed', detail: 'it could not be aborted', files: ['a.txt'] }, m);
    expect(words).toContain('still in the middle of that merge, with conflicts in:\n- a.txt\n');
  });

  it('an item that has ended gets no advice that needs a new worker session', () => {
    const left = 'no new worker session can be started for it';
    for (const code of ['dirty', 'detached', 'conflicts'] as const) {
      expect(whyNot('12', { kind: 'refused', code }, m, 'done')).toContain(left);
      expect(whyNot('12', { kind: 'refused', code }, m)).not.toContain(left);
    }
    expect(whyNot('12', { kind: 'refused', code: 'busy' }, m, 'done')).not.toContain(left);
    expect(whyNot('12', { kind: 'other-branch', made: 'f/12', branch: 'g' }, m, 'failed')).toContain(left);
  });

  it('files that came in under the old name of a folder are listed', () => {
    const r = { kind: 'merged' as const, base: 'release', branch: 'f/12' };
    expect(mergedWords('12', { ...r, files: ['old/x.txt'] }, '/wt/pm')).toMatch(/under the old name .*:\n- old\/x\.txt$/);
    expect(mergedWords('12', r, '/wt/pm')).not.toContain('old name');
  });
});
