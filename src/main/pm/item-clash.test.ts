// When an item is another PM's work already (issue 2352).
import { describe, expect, it } from 'vitest';
import type { ItemSession, Job, JobItem, PmRecord } from '../../shared/pm';
import { clashWith, type Claim } from './item-clash';
import { newJob } from './job-record';

const AT = '2026-12-27T10:00:00.000Z';
const run = (over: Partial<ItemSession> = {}): ItemSession => ({ cardId: 'w', name: 'W', at: AT, purpose: 'work', ...over });
const item = (id: string, over: Partial<JobItem> = {}): JobItem => ({ id, title: `Item ${id}`, stage: 'Queued', history: [], sessions: [run()], ...over });
const job = (items: JobItem[], state: Job['state'] = 'running'): Job => ({
  ...newJob({ text: 'Work', folder: '/repo', template: { id: 's', name: 'S', stages: ['Queued', 'Done'] }, atOnce: 1, overrides: {}, startedAt: AT }),
  state,
  items,
});
const other = (items: JobItem[], state?: Job['state']) => {
  const record: PmRecord = { cardId: 'two', job: job(items, state), past: [] };
  return [{ name: 'Docs', record }];
};
const mine = (id: string, over: Partial<JobItem> = {}): Claim['item'] => item(id, { sessions: [], ...over });
const key = (f: string): string => f.toLowerCase();
const said = (others: ReturnType<typeof other>, claim: Claim): string | undefined => clashWith(others, claim, key);

describe('the same ticket', () => {
  it('by its address, however it is written, whatever the ids are', () => {
    const others = other([item('footer', { link: 'https://x.test/issues/12/' })]);
    const no = said(others, { item: mine('12', { link: 'https://X.test/issues/12#comment-3' }) });
    expect(no).toContain('the PM "Docs" of this project is at work on that ticket already, as its item "footer" (Item footer)');
    expect(no).toContain('set needs_you on your item');
    expect(no).not.toContain('under another id');
  });

  it('by its id when one of the two has no address, and then it says what to do if it is other work', () => {
    const others = other([item('#12', { link: 'https://x.test/issues/12' })]);
    expect(said(others, { item: mine('12') })).toContain('add it again under another id');
    // renamed when two boards became one: the ticket is what it was called before
    expect(said(others, { item: mine('12-b', { was: '12' }) })).toBeDefined();
  });

  it('two addresses that differ are two tickets, with the same id too', () => {
    expect(said(other([item('1', { link: 'https://x.test/a?id=1' })]), { item: mine('1', { link: 'https://x.test/a?id=2' }) })).toBeUndefined();
  });

  it.each<[string, JobItem[], Job['state']]>([
    ['has ended', [item('12', { ending: { kind: 'done', at: AT } })], 'running'],
    ['nobody was started for', [item('12', { sessions: [] })], 'running'],
    ['is on a finished job', [item('12')], 'finished'],
  ])('one that %s is nobody’s', (_what, items, state) => {
    expect(said(other(items, state), { item: mine('12') })).toBeUndefined();
  });

  it('one that is starting, or whose job is paused, is at work', () => {
    const starting = [item('12', { sessions: [], starting: { at: AT, name: 'x', purpose: 'work' } })];
    expect(said(other(starting), { item: mine('12') })).toBeDefined();
    expect(said(other([item('12')], 'paused'), { item: mine('12') })).toBeDefined();
  });

  it('work that has begun on this board goes on: its retry is not refused', () => {
    expect(said(other([item('12')]), { item: mine('12', { sessions: [run({ folder: '/wt' })] }), folder: '/wt' })).toBeUndefined();
  });
});

describe('the same branch or worktree', () => {
  it('is refused for other work too, also while it is only being built', () => {
    const others = other([
      item('7', { sessions: [run({ branch: 'fix/7', folder: '/WT/7' })] }),
      item('8', { sessions: [], starting: { at: AT, name: 'x', purpose: 'work', branch: 'fix/8' } }),
    ]);
    expect(said(others, { item: mine('12'), branch: 'fix/7' })).toContain('has the branch "fix/7" at work, for its item "7"');
    expect(said(others, { item: mine('12'), branch: 'fix/8' })).toContain('its item "8"');
    // on Windows and macOS they are one branch
    expect(said(others, { item: mine('12'), branch: 'Fix/8' })).toContain('its item "8"');
    expect(said(others, { item: mine('12'), folder: '/wt/7' })).toContain('has that worktree at work, for its item "7"');
    expect(said(others, { item: mine('12'), branch: 'fix/12' })).toBeUndefined();
    expect(said(others, { item: mine('12') })).toBeUndefined();
  });
});
