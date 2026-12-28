// Where an item is worked on and its pull request (issue 2257), out of what the
// app already knows: the job's record, the project's worktrees, the sessions
// that are open, and the pull requests GitHub was asked about anyway.
import { describe, expect, it } from 'vitest';
import type { ItemSession } from '../../../shared/pm';
import type { ProjectPullRequests, PullRequestInfo, WorktreeInfo } from '../../../shared/projects';
import type { RailSession } from '../model/types';
import { itemBranches, itemPlace, itemPr, prStateOf } from './item-worktree';

const wt = (path: string, branch: string | null = path.split('/').at(-1)!, primary = false): WorktreeInfo => ({ path, primary, branch, head: 'a', detached: branch === null });
const MAIN = wt('/app', 'main', true);
const ONE = wt('/wt/one', 'feature/one');
const PROJECT = { worktrees: [MAIN, ONE, wt('/wt/two')] };
const on = (cardId: string, folder?: string, purpose: ItemSession['purpose'] = 'work'): ItemSession => ({
  cardId,
  name: cardId,
  at: '2026-12-22T10:00:00.000Z',
  purpose,
  ...(folder ? { folder } : {}),
});
const open = (id: string, folder: string, over: Partial<RailSession> = {}): RailSession => ({ id, title: id, status: 'idle', folder, autoKey: folder, ...over });

describe('itemPlace', () => {
  const place = (sessions: ItemSession[], cards: RailSession[] = [], project: typeof PROJECT | { worktrees: null } | undefined = PROJECT) =>
    itemPlace({ sessions }, project, cards);

  it('nobody has started on it: there is no place, whoever reviews it', () => {
    expect(place([])).toEqual({ at: 'none' });
    expect(place([on('r', '/wt/one', 'review')])).toEqual({ at: 'none' });
  });

  it('its worker session is open: the worktree that one is in now, for sure', () => {
    expect(place([on('w', '/app')], [open('w', '/wt/one')])).toEqual({ at: 'worktree', path: '/wt/one', sure: true });
    // its agent moved to a worktree of its own (#1616)
    expect(place([on('w', '/app')], [open('w', '/app', { autoKey: undefined, workFolder: '/wt/two' })])).toEqual({
      at: 'worktree',
      path: '/wt/two',
      sure: true,
    });
  });

  it('of two tries it is the last one that counts', () => {
    expect(place([on('first', '/wt/one'), on('again', '/wt/two')], [open('first', '/wt/one'), open('again', '/wt/two')])).toMatchObject({
      path: '/wt/two',
    });
  });

  it('closed: the worktree it was started in, as long as nobody else went on there', () => {
    expect(place([on('w', '/wt/one')])).toEqual({ at: 'worktree', path: '/wt/one', sure: true });
    expect(place([on('w', '/wt/one')], [open('next', '/wt/one')])).toEqual({ at: 'worktree', path: '/wt/one', sure: false });
    // its own reviewer is not somebody else
    expect(place([on('w', '/wt/one'), on('r', undefined, 'review')], [open('r', '/wt/one')])).toMatchObject({ sure: true });
  });

  it('closed, and it worked in the main folder: that one goes from branch to branch, so it is never sure', () => {
    expect(place([on('w', '/app')])).toEqual({ at: 'worktree', path: '/app', sure: false });
  });

  it('its worktree is gone, also when it was inside the main folder', () => {
    expect(place([on('w', '/wt/old')])).toEqual({ at: 'gone', folder: '/wt/old' });
    expect(place([on('w', '/app/.worktrees/old')])).toEqual({ at: 'gone', folder: '/app/.worktrees/old' });
  });

  it('says so when git could not be read, and when only the session knew where it was', () => {
    expect(place([on('w', '/wt/one')], [], { worktrees: null })).toEqual({ at: 'unreadable' });
    expect(itemPlace({ sessions: [on('w', '/wt/one')] }, undefined, [])).toEqual({ at: 'unreadable' });
    expect(place([on('w')])).toEqual({ at: 'unknown' });
  });
});

describe('itemPr', () => {
  const pr = (number: number, over: Partial<PullRequestInfo> = {}): PullRequestInfo =>
    ({ number, url: `https://github.com/acme/app/pull/${number}`, state: 'OPEN', draft: false, ...over });
  const known = (over: Partial<ProjectPullRequests>): ProjectPullRequests => ({ projectId: 'p', branches: {}, ...over });

  it('by the address its session wrote down, whichever list GitHub said it in', () => {
    const url = 'https://github.com/acme/app/pull/7';
    expect(itemPr({ pr: url }, undefined, known({ open: [pr(7, { draft: true })] }))).toEqual({ url, pr: pr(7, { draft: true }) });
    expect(itemPr({ pr: url }, undefined, known({ branches: { x: pr(7, { state: 'MERGED' }) } }))).toMatchObject({ url, pr: { state: 'MERGED' } });
    expect(itemPr({ pr: url }, undefined, known({ settled: [pr(7, { state: 'MERGED' })] }))).toMatchObject({ url, pr: { state: 'MERGED' } });
    // not in any: the link stands, and nothing is said of its state
    expect(itemPr({ pr: url }, ONE, known({ branches: { 'feature/one': pr(8) } }))).toEqual({ url, pr: undefined });
    expect(itemPr({ pr: 'https://example.com/r/1' }, ONE, undefined)).toEqual({ url: 'https://example.com/r/1', pr: undefined });
  });

  it('else by the branch of the worktree it is in', () => {
    expect(itemPr({}, ONE, known({ branches: { 'feature/one': pr(8) } }))).toEqual({ url: pr(8).url, pr: pr(8) });
  });

  it('"none" only when GitHub said there is none', () => {
    expect(itemPr({}, ONE, known({ branches: { 'feature/one': null } }))).toEqual({ pr: null });
    expect(itemPr({}, ONE, known({}))).toEqual({ pr: undefined });
    expect(itemPr({}, ONE, undefined)).toEqual({ pr: undefined });
    expect(itemPr({}, undefined, known({ branches: { 'feature/one': null } }))).toEqual({ pr: undefined });
    // the main folder's own branch has none, and nobody expects one
    expect(itemPr({}, MAIN, known({ branches: { main: null } }))).toEqual({ pr: undefined });
    // a branch may be called what an object has by itself
    expect(itemPr({}, wt('/wt/x', 'constructor'), known({}))).toEqual({ pr: undefined });
  });

  it('never makes a link of an address that is not a GitHub pull request', () => {
    const evil = pr(8, { url: 'https://evil.example/pull/8' });
    expect(itemPr({}, ONE, known({ branches: { 'feature/one': evil } }))).toEqual({ pr: evil });
  });

  it('has a word for each state', () => {
    expect([null, pr(1), pr(1, { draft: true }), pr(1, { state: 'MERGED' }), pr(1, { state: 'CLOSED' })].map(prStateOf)).toEqual([
      'none',
      'open',
      'draft',
      'merged',
      'closed',
    ]);
  });
});

describe('itemBranches (issue 2355)', () => {
  const from = { base: 'origin/docs', into: 'docs', own: 'docs' };
  const gh = (over: Partial<PullRequestInfo>): PullRequestInfo => ({ number: 1, url: 'https://github.com/o/r/pull/1', state: 'OPEN', draft: false, ...over });

  it('says what was written down when the work began, and nothing for an item from before', () => {
    expect(itemBranches({ from }, undefined)).toEqual({ base: 'origin/docs', into: 'docs' });
    expect(itemBranches({ from: { own: 'docs' } }, null)).toEqual({});
    expect(itemBranches({}, undefined)).toEqual({});
  });

  it('what GitHub says of the pull request goes first, and one that is merged went there', () => {
    expect(itemBranches({ from }, gh({ into: 'release' }))).toEqual({ base: 'origin/docs', into: 'release' });
    expect(itemBranches({}, gh({ into: 'docs', state: 'MERGED' }))).toEqual({ into: 'docs', landed: true });
    expect(itemBranches({ from }, gh({ state: 'CLOSED' }))).toEqual({ base: 'origin/docs', into: 'docs' });
  });
});
