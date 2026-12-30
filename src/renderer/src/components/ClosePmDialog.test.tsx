// @vitest-environment jsdom
// Closing a PM asks what is meant, and removing one says what goes and what stays
// (issue 2380). The question, what main is asked for, and what the window does
// with the answer; the row and the card themselves are `e2e/remove-pm.spec.ts`.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Job, PmRecord } from '../../../shared/pm';
import { initI18nForTests } from '../i18n/test-i18n';
import { closeOrRemovePm, removePm, setPmRetirer } from '../lib/close-pm';
import { clearDraft, loadDraft, saveDraft } from '../lib/composer-draft';
import { subscribeAnnouncements } from '../lib/live-region';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { resetStartedForTest, setStartedBy } from '../lib/started-sessions';
import { uiDelete, uiGet, uiSet } from '../lib/ui-state';
import { sessionStore } from '../store/session-store';
import { ClosePmHost } from './ClosePmDialog';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
const alerts = vi.hoisted(() => [] as unknown[][]);
vi.mock('../lib/native-dialog', () => ({ nativeAlert: (...a: unknown[]) => void alerts.push(a) }));

const remove = vi.fn<(id: string) => Promise<unknown>>();
const close = vi.fn();
const retired: string[] = [];
let root: Root;
let off = (): void => {};

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j',
  text: 'x',
  folder: '/r',
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Done'] },
  atOnce: 5,
  overrides: {},
  state: 'finished',
  startedAt: '2026-12-22T10:00:00Z',
  items: [],
  ...over,
});
const hold = (over: Partial<PmRecord>): void => act(() => setPmRecord({ cardId: 'pm', record: { cardId: 'pm', past: [], ...over } }));
const lay = (pm: object = {}): void => {
  sessionStore.setProjects([
    { id: 'p', name: 'Mill', color: 'red', commonDir: '/r/.git', primaryPath: '/r', hiddenWorktrees: [], pms: ['pm', 'two'], worktrees: null },
  ] as never);
  sessionStore.setSessions([
    { id: 'pm', title: 'PM: Mill', folder: '/r', status: 'idle', liveId: 'live', conversation: { id: 'c' }, ...pm },
    { id: 'two', title: 'PM: Mill 2', folder: '/r', status: 'idle' },
    { id: 'w', title: 'Worker', folder: '/r', status: 'idle' },
  ] as never);
};
const box = (): HTMLElement | null => document.querySelector('[data-testid="close-pm"]');
const says = (): string => box()?.textContent ?? '';
const button = (what: string): HTMLButtonElement | null => document.querySelector(`button[data-close-pm="${what}"]`);
const press = (what: string): Promise<void> => act(async () => button(what)!.click());
const askClose = (): Promise<void> => act(async () => void closeOrRemovePm('pm', undefined, close));
const askRemove = (): Promise<void> => act(async () => void removePm('pm'));

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(async () => {
  alerts.length = 0;
  retired.length = 0;
  close.mockReset();
  remove.mockReset().mockResolvedValue({ ok: true });
  (window as unknown as { switchboard: unknown }).switchboard = { pm: { remove } };
  resetPmRecordsForTest();
  resetStartedForTest();
  lay();
  hold({});
  off = setPmRetirer((id) => {
    // by now it is no PM, or its card would be put away and kept
    expect(sessionStore.isProjectPm(id)).toBe(false);
    retired.push(id);
  });
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<ClosePmHost />));
});
afterEach(async () => {
  off();
  clearDraft('pm');
  uiDelete(['effort.two']);
  sessionStore.initPlainOrder([]);
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  sessionStore.setProjects([]);
  sessionStore.setSessions([]);
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('Close on a PM', () => {
  it('asks which of the two is meant, and starts on the one that keeps it', async () => {
    await askClose();
    expect(says()).toContain('Close PM: Mill?');
    expect(says()).toContain('It stops working and stays in the Sessions list');
    expect(document.activeElement).toBe(button('keep'));
    await press('keep');
    expect(close).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
    expect(box()).toBeNull();
  });

  it('Cancel, and Escape, do neither', async () => {
    await askClose();
    await press('cancel');
    await askClose();
    await act(async () => void box()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(box()).toBeNull();
    expect([close.mock.calls.length, remove.mock.calls.length]).toEqual([0, 0]);
  });

  it('Remove takes it out of the list at once, with its card', async () => {
    const said: string[] = [];
    const stop = subscribeAnnouncements((s) => void said.push(typeof s === 'string' ? s : JSON.stringify(s)));
    sessionStore.initPlainOrder(['w', 'pm', 'two']);
    uiSet('effort.pm', 'high');
    uiSet('effort.two', 'low');
    await askClose();
    await press('remove');
    expect(remove).toHaveBeenCalledWith('pm');
    // what the window keeps for it by itself goes too, and nobody else's
    expect(sessionStore.getState().plainOrder).toEqual(['w', 'two']);
    expect([uiGet('effort.pm', null), uiGet('effort.two', null)]).toEqual([null, 'low']);
    expect(close).not.toHaveBeenCalled();
    expect(retired).toEqual(['pm']);
    expect(sessionStore.getState().sessions.map((s) => s.id)).toEqual(['two', 'w']);
    expect(sessionStore.getState().projects[0].pms).toEqual(['two']);
    expect(said.join()).toContain('PM: Mill is removed.');
    stop();
  });

  it('one that is not running is said to be that, and both are still offered', async () => {
    lay({ status: 'suspended', liveId: undefined });
    await askClose();
    expect(says()).toContain('PM: Mill is not running');
    expect(says()).not.toContain('stops working');
    expect([button('keep')?.disabled, button('remove')?.disabled]).toEqual([false, false]);
  });

  it('with a job open it can be closed and not removed, and that changes under the open question', async () => {
    hold({ job: job({ state: 'running' }) });
    await askClose();
    expect(button('remove')!.disabled).toBe(true);
    expect(says()).toContain('tell it to cancel what is left');
    hold({ job: job() });
    expect(button('remove')!.disabled).toBe(false);
    hold({ job: job({ state: 'paused' }) });
    expect(button('remove')!.disabled).toBe(true);
    expect(says()).toContain('Resume the work');
    await press('keep');
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('Remove this PM', () => {
  it('says what stays, and starts on Cancel', async () => {
    await askRemove();
    expect(says()).toContain('Remove PM: Mill?');
    expect(says()).toMatch(/its conversation, .* history as a plain session, and every file, branch and worktree/);
    expect(button('keep')).toBeNull();
    expect(document.activeElement).toBe(button('cancel'));
    await press('remove');
    expect(retired).toEqual(['pm']);
  });

  it('names what is lost, what is behind it, and what stays open', async () => {
    saveDraft('pm', 'Also do the\nexport tickets');
    hold({ past: [job({ id: 'a' })], job: job({ report: 'owed' }) });
    setStartedBy({ cardId: 'w', startedBy: { cardId: 'pm', name: 'PM', at: 'x' } });
    await askRemove();
    expect(document.querySelector('[data-close-pm-lost]')!.textContent).toContain('Also do the export tickets');
    expect(says()).toContain('Its 2 finished jobs leave the board.');
    expect(document.querySelector('[data-close-pm-unreported]')!.textContent).toBe(
      'The report of this job was never written, and will not be: “x”.'
    );
    expect(says()).toContain('The report of the other job is in the conversation.');
    expect(says()).toContain('1 worker session it started is still open.');
    await press('remove');
    expect(loadDraft('pm')).toBe('');
  });

  it('an item that is stuck is named, and so is the report that was never written; it can be removed', async () => {
    const stuck = { step: 'stuck', rule: 'keep', left: [] };
    const item = (id: string, title: string, after?: object): object => ({ id, title, ending: 'done', after, sessions: [] });
    // no `report`: it is not even asked for while an item is stuck
    hold({ job: job({ text: 'Mend the wheel\nand the axle', items: [item('1', 'The axle', stuck), item('2', 'The cat')] as never }) });
    await askRemove();
    const lost = document.querySelector('[data-close-pm-lost]')!.textContent;
    expect(lost).toContain('This item is stuck, and nobody goes on with it when the PM is gone: “The axle”.');
    expect(lost).toContain('was never written, and will not be: “Mend the wheel”.');
    expect(says()).not.toContain('The cat');
    expect(says()).toContain('Its finished job leaves the board.');
    expect(says()).not.toContain('is in the conversation');
    expect(button('remove')!.disabled).toBe(false);
    // all of it reported: the one sentence, and nothing is lost
    act(() => setPmRecord({ cardId: 'pm', record: { cardId: 'pm', past: [job({ id: 'a' })], job: job({ report: 'written' }) } }));
    expect(document.querySelector('[data-close-pm-lost]')).toBeNull();
    expect(says()).toContain('The reports are in the conversation.');
  });

  it('with work it says why not and what to do, and has no button for it', async () => {
    for (const [record, block] of [
      [{ job: job({ state: 'running' }) }, 'job-open'],
      [{ job: job({ state: 'paused' }) }, 'job-paused'],
      [{ job: job({ report: 'wrap-up' }) }, 'commands-run'],
    ] as const) {
      hold(record);
      await askRemove();
      expect(says()).toContain('PM: Mill cannot be removed yet');
      expect(document.querySelector<HTMLElement>('[data-close-pm-block]')!.dataset.closePmBlock).toBe(block);
      expect(button('remove')).toBeNull();
      await press('cancel');
    }
    expect(remove).not.toHaveBeenCalled();
  });

  it('one nobody has written to goes without a question, unless there is text in its box', async () => {
    lay({ status: 'not-started', liveId: undefined, conversation: undefined });
    await askRemove();
    expect(box()).toBeNull();
    expect(retired).toEqual(['pm']);
    lay({ status: 'not-started', liveId: undefined, conversation: undefined });
    saveDraft('pm', 'Half a thought');
    await askRemove();
    expect(says()).toContain('Half a thought');
    await press('cancel');
    expect(retired).toEqual(['pm']);
  });

  it('when main refuses, or does not answer, everything stays and the window says why', async () => {
    remove.mockResolvedValueOnce({ ok: false, reason: 'starting', message: 'x' });
    await askRemove();
    await press('remove');
    remove.mockRejectedValueOnce(new Error('gone'));
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    await askRemove();
    await press('remove');
    expect(alerts.map((a) => a[0])).toEqual([expect.stringContaining('is starting'), expect.stringContaining('did not answer')]);
    expect(retired).toEqual([]);
    expect(sessionStore.isProjectPm('pm')).toBe(true);
  });

  it('gone some other way while the question stands there: the question goes too', async () => {
    await askRemove();
    await act(async () => sessionStore.dropSession('pm'));
    expect(box()).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });
});
