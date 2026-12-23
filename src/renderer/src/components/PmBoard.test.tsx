// @vitest-environment jsdom
// The board of a PM session (issue 2144), mounted: both layouts draw the same
// record, the pick is remembered per PM session, a click opens the worker
// session or says why it cannot, and every state a record can be in has
// something sensible on screen.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import type { Job, JobItem, PmRecord } from '../../../shared/pm';
import { pmDefaults } from '../../../shared/pm';
import type { RailSession } from '../model/types';
import { boardLayoutKey, resetPmRecordsForTest, setPmRecord, setPmSettings } from '../lib/pm-records';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { resetStartedForTest, setStartedBy } from '../lib/started-sessions';
import { uiDelete, uiGet, uiSet } from '../lib/ui-state';
import { sessionStore } from '../store/session-store';
import { PmBoard } from './PmBoard';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const AT = '2026-12-22T10:00:00.000Z';
const PM = 'pm';
let host: HTMLDivElement;
let root: Root;
const opened: string[] = [];
const setAtOnce = vi.fn(async () => true);
const openExternal = vi.fn(async () => true);

const work = (cardId: string, over: object = {}) => ({ cardId, name: `${cardId} at start`, at: AT, purpose: 'work' as const, ...over });
const item = (id: string, stage: string, over: Partial<JobItem> = {}): JobItem => ({
  id,
  title: `Title ${id}`,
  stage,
  history: [{ stage, at: AT }],
  sessions: [],
  ...over,
});
const ITEMS: JobItem[] = [
  item('T-1', 'Done', { ending: { kind: 'done', at: AT }, sessions: [work('gone')], pr: 'https://github.com/a/b/pull/7' }),
  item('T-2', 'Working', { link: 'https://t.dev/2', sessions: [work('w2', { youAt: AT })] }),
  item('T-3', 'QA', { sessions: [work('w3'), { ...work('r3'), purpose: 'review' as const }] }),
  item('T-4', 'PR', { needsYou: { reason: 'Merge it', at: AT }, sessions: [work('w4')] }),
  item('T-5', 'Queued'),
  item('T-6', 'Working', { sessions: [work('closed')] }),
];
const job = (over: Partial<Job> = {}): Job => ({
  id: 'j',
  text: 'Close the export tickets',
  folder: '/r',
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'PR', 'Done'] },
  atOnce: 5,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items: ITEMS,
  ...over,
});
const session = (id: string, status = 'working'): RailSession => ({ id, title: `Card ${id}`, status: status as RailSession['status'], liveId: `live-${id}` });
const SESSIONS = [session(PM), session('w2'), session('w3', 'idle'), session('r3'), session('w4', 'idle')];

const put = (record: PmRecord): Promise<void> => act(async () => setPmRecord({ cardId: PM, record }));
async function show(j?: Job): Promise<void> {
  await put({ cardId: PM, ...(j ? { job: j } : {}), past: [] });
  await act(async () => root.render(<PmBoard cardId={PM} title="Export work" />));
}
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T => host.querySelector<T>(sel)!;
const all = (sel: string): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(sel)];
const rowIds = (): string[] => all('[data-pm-row]').map((r) => r.dataset.pmRow!);
const rowOf = (id: string): HTMLElement => $(`[data-pm-row="${id}"]`);
const click = (el: HTMLElement): Promise<void> => act(async () => el.click());

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  opened.length = 0;
  setAtOnce.mockClear();
  openExternal.mockClear();
  (window as unknown as { switchboard: unknown }).switchboard = { pm: { setAtOnce }, files: { openExternal } };
  sessionStore.setSessions(SESSIONS);
  setSessionOpener((cardId) => opened.push(cardId));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetSessionOpenerForTest();
  resetStartedForTest();
  resetPmRecordsForTest();
  sessionStore.setSessions([]);
  uiDelete([boardLayoutKey(PM)]);
  delete (window as unknown as { switchboard?: unknown }).switchboard;
});

describe('the two layouts are one record', () => {
  it('the list: what needs the user first, then what is open, then what ended', async () => {
    await show(job());
    expect(rowIds()).toEqual(['T-4', 'T-2', 'T-3', 'T-5', 'T-6', 'T-1']);
    expect(rowOf('T-4').dataset.needsYou).toBe('true');
    expect(rowOf('T-4').querySelector('[data-pm-chip]')!.textContent).toBe('Needs you');
    expect(rowOf('T-4').textContent).toContain('Merge it');
    // the chip stopped saying the stage, so the row says it in words
    expect(rowOf('T-4').textContent).toContain('at PR');
    expect(rowOf('T-3').querySelector('[data-pm-chip]')!.textContent).toBe('QA');
  });

  it('the columns: one per stage of THIS JOB, with the same items', async () => {
    await show(job());
    const listed = rowIds();
    await click($('[data-board-layout="columns"]'));
    expect(all('[data-pm-column]').map((c) => c.dataset.pmColumn)).toEqual(['Queued', 'Working', 'QA', 'PR', 'Done']);
    expect([...rowIds()].sort()).toEqual([...listed].sort());
    expect(all('[data-pm-column-count]').map((c) => c.textContent)).toEqual(['1', '2', '1', '1', '1']);
    expect($('[data-pm-column="PR"] [data-pm-row="T-4"]').dataset.needsYou).toBe('true');
  });

  it('the job’s own stages, whatever the template setting says now', async () => {
    setPmSettings({ ...pmDefaults(), stageTemplates: [{ id: 'code', name: 'Code', stages: ['A', 'B'] }], boardLayout: 'columns' });
    await show(job({ template: { id: 'code', name: 'Code', stages: ['Plan', 'Write', 'Done'] }, items: [item('1', 'Write')] }));
    expect(all('[data-pm-column]').map((c) => c.dataset.pmColumn)).toEqual(['Plan', 'Write', 'Done']);
  });

  it('starts as Settings says; the pick is this PM session’s, and is still there next time', async () => {
    setPmSettings({ ...pmDefaults(), boardLayout: 'columns' });
    await show(job());
    expect($('[data-pm-board]').dataset.layout).toBe('columns');
    await click($('[data-board-layout="list"]'));
    expect(uiGet(boardLayoutKey(PM), null)).toBe('list');
    expect($('[data-board-layout="list"]').getAttribute('aria-pressed')).toBe('true');
    await act(async () => root.unmount());
    root = createRoot(host);
    await show(job());
    expect($('[data-pm-board]').dataset.layout).toBe('list');
  });

  it('a layout this version does not know falls back to the setting', async () => {
    uiSet(boardLayoutKey(PM), 'spiral');
    await show(job());
    expect($('[data-pm-board]').dataset.layout).toBe('list');
  });
});

describe('opening an item', () => {
  it('goes to the session that has it: the reviewer while one is on it', async () => {
    await show(job());
    await click($('[data-pm-open="T-2"]'));
    await click(rowOf('T-3'));
    expect(opened).toEqual(['w2', 'r3']);
  });

  it('goes to the session that is asking, when that is why it needs the user', async () => {
    sessionStore.setSessions(SESSIONS.map((s) => (s.id === 'w3' ? { ...s, status: 'needs-input' } : s)));
    await show(job());
    expect(rowOf('T-3').dataset.needsYou).toBe('true');
    expect(rowIds().slice(0, 2)).toEqual(['T-3', 'T-4']);
    await click($('[data-pm-open="T-3"]'));
    expect(opened).toEqual(['w3']);
  });

  it('a closed worker session says so instead of doing nothing, and so does one that never started', async () => {
    await show(job());
    expect(rowOf('T-6').querySelector('[data-pm-who]')!.textContent).toBe('(closed)');
    await click($('[data-pm-open="T-6"]'));
    expect($('[data-pm-said]').textContent).toBe('The worker session of T-6 has been closed, so there is nothing to open.');
    await click($('[data-pm-open="T-5"]'));
    expect($('[data-pm-said]').textContent).toContain('No worker session has started on T-5 yet');
    expect(opened).toEqual([]);
    // and it is not left standing once a click does work
    await click($('[data-pm-open="T-2"]'));
    expect($('[data-pm-said]').textContent).toBe('');
  });

  it('the links go to the web and do not open the session too', async () => {
    await show(job());
    await click(rowOf('T-2').querySelector<HTMLElement>('[data-pm-link]')!);
    await click(rowOf('T-1').querySelector<HTMLElement>('[data-pm-link]')!);
    expect(openExternal.mock.calls).toEqual([['https://t.dev/2'], ['https://github.com/a/b/pull/7']]);
    expect(rowOf('T-1').querySelector('.pmb-cell-pr')!.textContent).toBe('#7');
    expect(opened).toEqual([]);
  });
});

describe('what a row says about its worker session', () => {
  it('its name as the card has it now, and whether the user is in it', async () => {
    await show(job());
    expect(rowOf('T-2').querySelector('[data-pm-who]')!.textContent).toContain('Card w2');
    expect(all('[data-pm-yours]').map((e) => e.closest<HTMLElement>('[data-pm-row]')!.dataset.pmRow)).toEqual(['T-2']);
    expect(rowOf('T-3').querySelector('[data-pm-who]')!.textContent).toContain('Review: Card r3');
  });

  it('nobody is in a session that has reported, or that is not running', async () => {
    await show(job());
    const mark = (): number => all('[data-pm-yours]').length;
    expect(mark()).toBe(1);
    await act(async () => setStartedBy({ cardId: 'w2', startedBy: { cardId: PM, name: 'PM', at: AT, reported: 'done' } }));
    expect(mark()).toBe(0);
    await act(async () => setStartedBy({ cardId: 'w2', startedBy: { cardId: PM, name: 'PM', at: AT } }));
    expect(mark()).toBe(1);
    await act(async () => sessionStore.setSessions(SESSIONS.map((s) => (s.id === 'w2' ? { ...s, status: 'ended' } : s))));
    expect(mark()).toBe(0);
  });

  it('Now follows the record and the session', async () => {
    const now = (id: string): string => rowOf(id).querySelector<HTMLElement>('[data-pm-now]')!.dataset.pmNow!;
    await show(job());
    expect(Object.fromEntries(rowIds().map((id) => [id, now(id)]))).toEqual({
      'T-1': 'done',
      'T-2': 'working',
      'T-3': 'working',
      'T-4': 'needsYou',
      'T-5': 'notStarted',
      'T-6': 'closed',
    });
    await act(async () => {
      sessionStore.setSessions(SESSIONS.map((s) => (s.id === 'w2' ? { ...s, status: 'idle' } : s)));
      setStartedBy({ cardId: 'w2', startedBy: { cardId: PM, name: 'PM', at: AT, reported: 'done' } });
    });
    expect(now('T-2')).toBe('reported.done');
  });
});

describe('the header', () => {
  const fact = (id: string): string => $(`[data-pm-fact="${id}"] dd`).textContent;

  it('says the job, its template, how many at once, what happens to a branch, and the week', async () => {
    await act(async () => {
      for (const c of ['w2', 'w3']) setStartedBy({ cardId: c, startedBy: { cardId: PM, name: 'PM', at: AT } });
    });
    await show(job());
    expect($('h2').textContent).toBe('Close the export tickets');
    expect(fact('template')).toBe('Code');
    expect($('[data-pm-running]').textContent).toBe('2 of');
    expect($<HTMLInputElement>('[data-pm-at-once]').value).toBe('5');
    expect(fact('merge')).toBe('on green CI');
    expect(fact('week')).toBe('not reported yet');
  });

  it('says when merging fell back because there is no CI', async () => {
    await show(job({ noCi: true }));
    expect(fact('merge')).toBe('waits for you (no CI found)');
  });

  it('says that the start command decides about the merge, CI or not (issue 2145)', async () => {
    await show(job({ noCi: true, start: { command: '/start-ticket {item}' } }));
    expect(fact('merge')).toBe('the start command decides');
  });

  it('the number at once is changed for this PM session only, and only to one it can be', async () => {
    await show(job());
    const input = $<HTMLInputElement>('[data-pm-at-once]');
    const type = (v: string): Promise<void> =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, v);
        input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
      });
    const enter = (): Promise<void> => act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    await type('3');
    expect(setAtOnce).not.toHaveBeenCalled();
    await enter();
    expect(setAtOnce.mock.calls).toEqual([[PM, 3]]);
    // what is held is what is shown, until main sends the new number back
    expect(input.value).toBe('5');
    await type('');
    await enter();
    expect(setAtOnce).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('5');
    await put({ cardId: PM, job: job({ atOnce: 3 }), past: [] });
    expect(input.value).toBe('3');
  });
});

describe('a record with less in it', () => {
  it('no job yet', async () => {
    await show();
    expect($('[data-pm-empty="no-job"]').textContent).toContain('no job yet');
    expect($('header')).toBeNull();
  });

  it('a job that is still being split into items, in both layouts', async () => {
    await show(job({ items: [] }));
    expect($('[data-pm-empty="no-items"]')).not.toBeNull();
    await click($('[data-board-layout="columns"]'));
    expect($('[data-pm-empty="no-items"]')).not.toBeNull();
  });

  it('a finished job keeps its items, says when, and its number at once is not a control', async () => {
    const ended = (id: string, kind: 'done' | 'failed' | 'cancelled') =>
      item(id, kind === 'done' ? 'Done' : 'QA', { ending: { kind, at: AT, ...(kind === 'done' ? {} : { reason: `because ${id}` }) } });
    await show(job({ state: 'finished', finishedAt: AT, items: [ended('a', 'done'), ended('b', 'failed'), ended('c', 'cancelled')] }));
    expect($('[data-pm-fact="state"]').textContent).toContain('finished');
    expect($('[data-pm-at-once]')).toBeNull();
    expect(all('[data-pm-chip]').map((c) => c.textContent)).toEqual(['Done', 'Failed', 'Cancelled']);
    expect(rowOf('b').textContent).toContain('Failed: because b');
    expect(rowOf('c').textContent).toContain('Cancelled: because c');
    expect(all('[data-needs-you]')).toEqual([]);
  });
});
