// @vitest-environment jsdom
// The board of a PM session (issue 2144), mounted: both layouts draw the same
// record, the pick is remembered per PM session, a click opens the worker
// session or says why it cannot, and every state a record can be in has
// something sensible on screen.
import i18next from 'i18next';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initI18nForTests } from '../i18n/test-i18n';
import type { Job, JobItem, PmRecord } from '../../../shared/pm';
import { pmDefaults, WORKTREE_STAYED } from '../../../shared/pm';
import type { RailSession } from '../model/types';
import { boardLayoutKey, resetPmRecordsForTest, setPmRecord, setPmSettings } from '../lib/pm-records';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { resetStartedForTest, setStartedBy } from '../lib/started-sessions';
import { uiDelete, uiGet, uiSet } from '../lib/ui-state';
import { resetAisStoreForTests } from '../lib/ais-store';
import { sessionStore } from '../store/session-store';
import { PmBoard } from './PmBoard';
import { TRAIL_CLOSE_MS, TRAIL_OPEN_MS } from './PmStageChip';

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

describe('the week, for a PM on another AI (issue 2345)', () => {
  const RESET = new Date(Date.now() + 3 * 24 * 3600_000).toISOString();
  const usage = (sessionId: string, usedPercent: number): object => ({ sessionId, usage: {}, limits: [{ id: 'secondary', usedPercent, windowMinutes: 10080, resetsAt: RESET }] });
  const item2 = (id: string, name: string, more: object = {}): object => ({ kind: 'provider', entry: { id, name }, providerId: id, registered: true, ...more });
  const facts = (): string[] => all('[data-pm-fact^="week"]').map((f) => f.textContent);
  let push: ((snap: unknown) => void) | undefined;
  const on = async (providerId: string): Promise<void> => {
    resetAisStoreForTests({ items: [item2('claude-code', 'Claude Code', { weekLimit: true }), item2('codex', 'Codex', { weekLimit: true }), item2('mine', 'My Own')] as never, defaultId: null });
    Object.assign((window as unknown as { switchboard: object }).switchboard, {
      sessions: {
        usageAll: () => Promise.resolve([usage('live-w2', 11), usage(`live-${PM}`, 41.7)]),
        onUsage: (f: (snap: unknown) => void) => {
          push = f;
          return () => (push = undefined);
        },
      },
    });
    sessionStore.setSessions([{ ...session(PM), providerId }, { ...session('w2'), providerId: 'claude-code' }]);
    await show(job());
  };
  afterEach(() => resetAisStoreForTests());

  it('shows that one’s, from any session on it, and follows it; Claude’s as long as an open worker session runs on it', async () => {
    await on('codex');
    expect(facts()).toEqual(['Week on Claude Codenot reported yet', 'Week on Codex41% used']);
    await act(async () => push!(usage('live-w2', 99)));
    expect(facts()[1]).toBe('Week on Codex41% used');
    await act(async () => push!(usage(`live-${PM}`, 100)));
    expect(facts()[1]).toBe('Week on Codexlimit reached');
    await act(async () => setStartedBy({ cardId: 'w2', startedBy: { cardId: PM, name: 'PM', at: AT, reported: 'done' } }));
    expect(facts()).toEqual(['Week on Codexlimit reached']);
  });

  it('says so when it cannot be read, and what that means', async () => {
    await on('mine');
    expect(facts()[1]).toBe('Week on My Owncannot be read');
    expect($('[data-pm-fact="week-mine"]').title).toContain('the work of this PM does not pause for that limit');
  });

  it('a PM on Claude has the one week it always had', async () => {
    await on('claude-code');
    expect(facts()).toEqual(['Weeknot reported yet']);
  });

  it('a worker session on Codex under a PM on Claude shows both', async () => {
    await on('claude-code');
    await act(async () => sessionStore.setSessions([{ ...session(PM), providerId: 'claude-code' }, { ...session('w2'), providerId: 'codex' }]));
    expect(facts()).toEqual(['Week on Claude Codenot reported yet', 'Week on Codex11% used']);
  });

  it('a pause says whose week it was', async () => {
    await on('codex');
    await show(job({ state: 'paused', paused: { why: 'week', at: AT, percent: 93, resetsAt: RESET, ai: 'codex' } }));
    const line = (): string => $('[data-pm-paused="week"]').textContent;
    expect(line()).toMatch(/: 93% of your weekly limit with Codex is used\. The work goes on by itself when the limit resets/);
    // one without an AI is Claude's: that is how 0.9.2 wrote it
    await show(job({ state: 'paused', paused: { why: 'week', at: AT, percent: 91, resetsAt: RESET } }));
    expect(line()).toContain('91% of your weekly limit with Claude Code is used');
    const also = [{ percent: 91, resetsAt: new Date(Date.now() + 3600_000).toISOString() }];
    await show(job({ state: 'paused', paused: { why: 'week', at: AT, percent: 93, resetsAt: RESET, ai: 'codex', also } }));
    expect(line()).toMatch(/93% of your weekly limit with Codex is used; 91% of your weekly limit with Claude Code is used\. .*when each of these limits has reset/);
  });
});

describe('the two layouts are one record', () => {
  it('the list: what is the user\u2019s move first, then what is open, then what ended', async () => {
    await show(job());
    expect(rowIds()).toEqual(['T-4', 'T-2', 'T-3', 'T-5', 'T-6', 'T-1']);
    // the PM marked it: nothing holds an approval or asks (issue 2341)
    expect(rowOf('T-4').dataset.call).toBe('waiting');
    expect(rowOf('T-4').dataset.needsYou).toBeUndefined();
    expect(rowOf('T-4').querySelector('[data-pm-chip]')!.textContent).toBe('Waiting for you');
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
    expect($('[data-pm-column="PR"] [data-pm-row="T-4"]').dataset.call).toBe('waiting');
    expect($('[data-pm-column="PR"] [data-pm-chip]').textContent).toBe('Waiting for you');
    expect($('[data-pm-board]').textContent).not.toMatch(/needs? you/i);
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

describe('rounds and the trail', () => {
  const OWN = { id: 'own', name: 'Own', stages: ['Ingest', 'Plan', 'Implement', 'QA', 'Code review', 'PR', 'Done'] };
  /** an item that has been through these, one an hour */
  const been = (id: string, stages: string[], over: Partial<JobItem> = {}): JobItem =>
    item(id, stages.at(-1)!, {
      history: stages.map((stage, i) => ({ stage, at: new Date(Date.parse(AT) + i * 3_600_000).toISOString() })),
      ...over,
    });
  const BACK = ['Ingest', 'Plan', 'Implement', 'QA', 'Implement'];
  const chip = (id: string): HTMLButtonElement => rowOf(id).querySelector<HTMLButtonElement>('[data-pm-chip]')!;
  const trail = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-pm-trail]');
  const steps = (): string[] => [...trail()!.querySelectorAll('li > span')].map((s) => s.textContent);
  const press = (el: Element, key: string): Promise<void> =>
    act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  const columns = (): Promise<void> => click($('[data-board-layout="columns"]'));

  it('an item that went back says which round it is in, in both layouts, in the column it went back to', async () => {
    await show(job({ template: OWN, items: [been('a', BACK), been('b', ['Ingest', 'Plan'])] }));
    expect(chip('a').textContent).toBe('Implement · round 2');
    expect(chip('b').textContent).toBe('Plan');
    await columns();
    const inColumn = (stage: string): HTMLElement => $(`[data-pm-column="${stage}"] [data-pm-row="a"]`);
    expect(inColumn('Implement').querySelector('[data-pm-chip]')!.textContent).toBe('Implement · round 2');
    // the column says the stage of one that only ever went forward
    expect(chip('b')).toBeNull();
    // and it moves on: there for the first time, but its trail is still at hand
    await put({ cardId: PM, job: job({ template: OWN, items: [been('a', [...BACK, 'QA', 'Code review'])] }), past: [] });
    expect(inColumn('Code review').querySelector('[data-pm-chip]')!.textContent).toBe('Code review');
  });

  it('the round is still said when the chip says something else', async () => {
    const items = [
      been('needs', BACK, { needsYou: { reason: 'Look', at: AT } }),
      been('failed', BACK, { ending: { kind: 'failed', reason: 'no', at: AT } }),
      been('done', ['Ingest', 'Done', 'Plan', 'Done'], { ending: { kind: 'done', at: AT } }),
    ];
    const said = (id: string): (string | undefined)[] => [chip(id).textContent, rowOf(id).querySelector('[data-pm-at]')?.textContent];
    await show(job({ template: OWN, items }));
    for (const layout of ['list', 'columns']) {
      await click($(`[data-board-layout="${layout}"]`));
      expect(said('needs'), layout).toEqual(['Waiting for you', 'at Implement · round 2']);
      expect(said('failed'), layout).toEqual(['Failed', 'at Implement · round 2']);
      expect(said('done'), layout).toEqual(['Done', undefined]);
    }
  });

  it('hovering the chip shows every stage with its time; leaving takes it away', async () => {
    vi.useFakeTimers();
    try {
      await show(job({ template: OWN, items: [been('a', BACK)] }));
      const over = (el: Element, on: boolean): Promise<void> =>
        act(async () => void el.dispatchEvent(new MouseEvent(on ? 'mouseover' : 'mouseout', { bubbles: true, relatedTarget: document.body })));
      const wait = (ms: number): Promise<void> => act(async () => void vi.advanceTimersByTime(ms));
      await over(chip('a'), true);
      expect(trail()).toBeNull();
      await wait(TRAIL_OPEN_MS);
      expect(steps()).toEqual(['Ingest', 'Plan', 'Implement', 'QA', 'Implement · round 2']);
      const times = [...trail()!.querySelectorAll('time')];
      expect(times.map((x) => x.dateTime)).toEqual([10, 11, 12, 13, 14].map((h) => `2026-12-22T${h}:00:00.000Z`));
      for (const x of times) expect(x.textContent).toMatch(/\d/);
      // over to the trail itself, which may have to be scrolled
      await over(chip('a'), false);
      await over(trail()!, true);
      await wait(TRAIL_CLOSE_MS + TRAIL_OPEN_MS);
      expect(trail()).not.toBeNull();
      // a click in it is not a click on the row
      await click(trail()!);
      expect(opened).toEqual([]);
      await over(trail()!, false);
      await wait(TRAIL_CLOSE_MS);
      expect(trail()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the keyboard gets it too: focus opens it, Escape closes it and goes no further', async () => {
    const heard = vi.fn();
    host.addEventListener('keydown', heard);
    await show(job({ template: OWN, items: [been('a', BACK, { ending: { kind: 'cancelled', reason: 'no', at: AT } }), been('b', ['Ingest'])] }));
    await act(async () => chip('a').focus());
    // what became of it is the last line
    expect(steps()).toEqual(['Ingest', 'Plan', 'Implement', 'QA', 'Implement · round 2', 'Cancelled']);
    expect(chip('a').getAttribute('aria-describedby')).toBe(trail()!.id);
    expect(chip('a').getAttribute('aria-label')).toBe('Cancelled. Show its stages so far');
    await press(chip('a'), 'Escape');
    expect(trail()).toBeNull();
    expect(heard).not.toHaveBeenCalled();
    // Enter is a click on the chip: the trail, not the session
    await click(chip('a'));
    expect(trail()).not.toBeNull();
    expect(opened).toEqual([]);
    await act(async () => chip('b').focus());
    expect(steps()).toEqual(['Ingest']);
    // a long one is scrolled from the chip
    const at = trail()!.scrollTop;
    await press(chip('b'), 'ArrowDown');
    expect(trail()!.scrollTop).toBeGreaterThan(at);
    await act(async () => chip('b').blur());
    expect(trail()).toBeNull();
  });

  it('the pointer passing over the chip the keyboard is on leaves its trail; another chip’s takes its place', async () => {
    vi.useFakeTimers();
    try {
      await show(job({ template: OWN, items: [been('a', BACK), been('b', ['Ingest'])] }));
      const pass = (id: string, kind: 'mouseover' | 'mouseout', ms: number): Promise<void> =>
        act(async () => {
          chip(id).dispatchEvent(new MouseEvent(kind, { bubbles: true, relatedTarget: document.body }));
          vi.advanceTimersByTime(ms);
        });
      await act(async () => chip('a').focus());
      await pass('a', 'mouseover', TRAIL_OPEN_MS);
      await pass('a', 'mouseout', TRAIL_CLOSE_MS);
      expect(steps()).toHaveLength(5);
      await pass('b', 'mouseover', TRAIL_OPEN_MS);
      expect(document.querySelectorAll('[data-pm-trail]')).toHaveLength(1);
      expect(steps()).toEqual(['Ingest']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes when its chip is out of sight, and does not come back with the window', async () => {
    let sight: ((seen: { isIntersecting: boolean }[]) => void) | undefined;
    const watching = new Set<Element>();
    class Observer {
      constructor(f: typeof sight) {
        sight = f;
      }
      observe = (el: Element) => void watching.add(el);
      disconnect = () => watching.clear();
    }
    vi.stubGlobal('IntersectionObserver', Observer);
    try {
      await show(job({ template: OWN, items: [been('a', BACK)] }));
      await act(async () => chip('a').focus());
      expect([...watching]).toEqual([chip('a')]);
      await act(async () => sight!([{ isIntersecting: true }]));
      expect(trail()).not.toBeNull();
      await act(async () => sight!([{ isIntersecting: false }]));
      expect(trail()).toBeNull();
      expect(watching.size).toBe(0);
      // the window goes and comes back: the browser blurs and focuses a chip that never lost its place
      const tell = (type: string): Promise<void> => act(async () => void chip('a').dispatchEvent(new FocusEvent(type, { bubbles: true })));
      await tell('focusout');
      await tell('focusin');
      expect(trail()).toBeNull();
      await click(chip('a'));
      expect(trail()).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Escape for another box closes a trail the pointer rests on, and still reaches that box', async () => {
    vi.useFakeTimers();
    const box = document.body.appendChild(document.createElement('textarea'));
    try {
      await show(job({ template: OWN, items: [been('a', BACK)] }));
      const heard = vi.fn();
      box.addEventListener('keydown', heard);
      box.focus();
      await act(async () => {
        chip('a').dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
        vi.advanceTimersByTime(TRAIL_OPEN_MS);
      });
      expect(trail()).not.toBeNull();
      await press(box, 'Escape');
      expect(trail()).toBeNull();
      expect(heard).toHaveBeenCalledTimes(1);
    } finally {
      box.remove();
      vi.useRealTimers();
    }
  });

  it('an open trail follows the item, and a stream frame reads no history at all', async () => {
    let block: ((p: { sessionId: string; block: unknown }) => void) | undefined;
    (window as unknown as { switchboard: object }).switchboard = {
      transcripts: { onBlock: (f: typeof block) => ((block = f), () => undefined), blocks: async () => [] },
    };
    let reads = 0;
    const watched = (stages: string[]): JobItem => {
      const it = been('a', stages, { sessions: [work('w2')] });
      const { history } = it;
      return Object.defineProperty(it, 'history', { enumerable: true, get: () => (reads++, history) });
    };
    await show(job({ template: OWN, items: [watched(BACK)] }));
    await act(async () => chip('a').focus());
    await put({ cardId: PM, job: job({ template: OWN, items: [watched([...BACK, 'QA'])] }), past: [] });
    expect(steps().at(-1)).toBe('QA · round 2');
    expect(reads).toBeGreaterThan(0);
    reads = 0;
    const tool = { name: 'Read', category: 'read', summary: 'x', filePath: '/r/cart.ts' };
    await act(async () => block!({ sessionId: 'live-w2', block: { seq: 5, kind: 'tool', tool } }));
    expect(rowOf('a').querySelector('[data-pm-now]')!.textContent).toContain('cart.ts');
    expect(reads).toBe(0);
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
    expect(rowOf('T-3').querySelector('[data-pm-chip]')!.textContent).toBe('Needs you');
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
  it('which AI it is on, by its card, and by the job when the card is closed (issue 2344)', async () => {
    const on = (row: string): (string | null | undefined)[] => {
      const el = rowOf(row).querySelector<HTMLElement>('[data-pm-ai]');
      return [el?.dataset.pmAi, el?.getAttribute('aria-label')];
    };
    const j = job();
    for (const i of j.items) for (const s of i.sessions) if (['w2', 'closed'].includes(s.cardId)) s.ai = 'codex';
    resetAisStoreForTests({
      items: [
        { kind: 'catalog', entry: { id: 'codex', name: 'Codex' }, providerId: 'codex' },
        { kind: 'catalog', entry: { id: 'claude-code', name: 'Claude Code' }, providerId: 'claude-code' },
      ] as never,
      defaultId: null,
    });
    await show(j);
    expect(on('T-2')).toEqual(['codex', 'On Codex']);
    expect(on('T-6')).toEqual(['codex', 'On Codex']);
    // a record from before, and one on Claude, name none
    expect(on('T-3')).toEqual(['claude-code', 'On Claude Code']);
    // not started: nobody is at work
    expect(on('T-5')).toEqual([undefined, undefined]);
    // the user moved it back: its card says so first
    await act(async () => {
      sessionStore.setSessions(sessionStore.getState().sessions.map((s) => (s.id === 'w2' ? { ...s, providerId: 'claude-code' } : s)));
    });
    expect(on('T-2')).toEqual(['claude-code', 'On Claude Code']);
    resetAisStoreForTests();
  });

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
      'T-4': 'waiting',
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
    expect($('[data-pm-job="j"]').textContent).toContain('Close the export tickets');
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

  it('the number at once is changed for this project only, and only to one it can be', async () => {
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
    // the project's own numbers and the choice of layout are the board's, and that is always there
    expect($('[data-pm-at-once]')).not.toBeNull();
    expect(all('[data-board-layout]')).toHaveLength(2);
    expect(all('[data-pm-control], [data-pm-jobs], [data-pm-filter]')).toEqual([]);
  });

  it('a job that is still being split into items, in both layouts', async () => {
    await show(job({ items: [] }));
    expect($('[data-pm-empty="no-items"]')).not.toBeNull();
    await click($('[data-board-layout="columns"]'));
    expect($('[data-pm-empty="no-items"]')).not.toBeNull();
  });

  it('a job whose items have all ended keeps them until it is reported, and says so; the number at once is the project’s, so it can still be changed', async () => {
    const ended = (id: string, kind: 'done' | 'failed' | 'cancelled') =>
      item(id, kind === 'done' ? 'Done' : 'QA', { ending: { kind, at: AT, ...(kind === 'done' ? {} : { reason: `because ${id}` }) } });
    await show(job({ state: 'finished', finishedAt: AT, report: 'asked', items: [ended('a', 'done'), ended('b', 'failed'), ended('c', 'cancelled')] }));
    expect($('[data-pm-job-state="reporting"]').textContent).toBe('all ended, the report is next');
    expect($('[data-pm-job-left]').textContent).toBe('0 of 3 left');
    expect($('[data-pm-at-once]')).not.toBeNull();
    expect(all('[data-pm-control]')).toEqual([]);
    expect(all('[data-pm-chip]').map((c) => c.textContent)).toEqual(['Done', 'Failed', 'Cancelled']);
    expect(rowOf('b').textContent).toContain('Failed: because b');
    expect(rowOf('c').textContent).toContain('Cancelled: because c');
    expect(all('[data-needs-you], [data-call]')).toEqual([]);
  });
});

describe('Pause, Resume and Stop (issue 2147)', () => {
  const control = vi.fn<(card: string, what: string) => Promise<unknown>>();
  const buttons = (): string[] => all('[data-pm-control]').map((b) => b.dataset.pmControl!);
  beforeEach(() => {
    control.mockReset();
    control.mockImplementation(async () => ({ ok: true }));
    (window as unknown as { switchboard: { pm: object } }).switchboard.pm = { setAtOnce, control };
  });

  it('a job that runs can be paused or stopped; a finished one has no buttons', async () => {
    await show(job());
    expect(buttons()).toEqual(['pause', 'stop']);
    expect($('[data-pm-paused]')).toBeNull();
    await click($('[data-pm-control="pause"]'));
    expect(control.mock.calls).toEqual([[PM, 'pause']]);
    await show(job({ state: 'finished', finishedAt: AT }));
    expect(buttons()).toEqual([]);
  });

  it('the buttons stand beside a merge the start command decides about, and a paused job still says so', async () => {
    const start = { command: '/start-ticket {item}' };
    for (const over of [{}, { state: 'paused' as const, paused: { why: 'user' as const, at: AT } }]) {
      await show(job({ start, ...over }));
      expect(buttons()).toEqual([over.state ? 'resume' : 'pause', 'stop']);
      expect($('[data-pm-fact="merge"] dd').textContent).toBe('the start command decides');
    }
  });

  it('each pause says why, and what ends it', async () => {
    await show(job({ state: 'paused', paused: { why: 'user', at: AT } }));
    expect(buttons()).toEqual(['resume', 'stop']);
    expect($('[data-pm-paused="user"]').textContent).toContain('until you press Resume');
    await show(job({ state: 'paused', paused: { why: 'week', at: AT, percent: 93, resetsAt: '2026-12-24T10:00:00.000Z' } }));
    expect($('[data-pm-paused="week"]').textContent).toMatch(/93% of your weekly limit with claude-code is used\. The work goes on by itself when the limit resets/);
    await show(job({ state: 'paused', paused: { why: 'stop', at: AT } }));
    // stopped already: there is no second Stop
    expect(buttons()).toEqual(['resume']);
    expect($('[data-pm-paused="stop"]').textContent).toContain('asked to wrap up');
    await click($('[data-pm-control="resume"]'));
    expect(control).toHaveBeenLastCalledWith(PM, 'resume');
  });

  it('Stop says how many were asked, and what could not be done is said too', async () => {
    await show(job());
    control.mockResolvedValue({ ok: true, asked: 2 });
    await click($('[data-pm-control="stop"]'));
    expect($('[data-pm-said]').textContent).toContain('2 worker sessions were asked');
    control.mockResolvedValue({ ok: false, reason: 'not-running', message: 'x' });
    await click($('[data-pm-control="pause"]'));
    expect($('[data-pm-said]').textContent).toContain('The PM is not running');
    control.mockRejectedValue(new Error('gone'));
    await click($('[data-pm-control="pause"]'));
    expect($('[data-pm-said]').textContent).toContain('did not answer');
  });
});

describe('under the items (issue 2147)', () => {
  const ended = (id: string, over: Partial<JobItem>): JobItem => item(id, 'Done', { ending: { kind: 'done', at: AT }, ...over });

  it('what was not closed, and why; a session closed since is not listed any more', async () => {
    await show(
      job({
        items: [
          ended('A', { after: { step: 'over', rule: 'close-remove', left: [{ cardId: 'w2', name: 'w2', what: 'session', why: 'pinned' }] } }),
          ended('B', { after: { step: 'over', rule: 'close-remove', left: [{ cardId: 'gone', name: 'gone', what: 'session', why: 'draft' }] } }),
          ended('C', { after: { step: 'over', rule: 'close-remove', left: [{ cardId: 'x', name: 'x', what: 'worktree', why: 'dirty', folder: 'C:\\wt\\c' }] } }),
          ended('D', { after: { step: 'finish', rule: 'close-remove', left: [] } }),
        ],
      })
    );
    expect(all('[data-pm-left-item]').map((l) => `${l.dataset.pmLeftItem} ${l.dataset.why}`)).toEqual(['A pinned', 'C dirty', 'D finish']);
    expect($('[data-pm-left-item="C"]').textContent).toBe('C: the worktree c was kept, because it had uncommitted changes.');
    // every reason a worktree can be kept for has its words (issue 2166 added two)
    for (const why of WORKTREE_STAYED) expect(i18next.exists(`pmBoard.left.kept.${why}`), why).toBe(true);
    await click($('[data-pm-left-item="A"] button'));
    expect(opened).toEqual(['w2']);
    await show(job());
    expect($('[data-pm-left]')).toBeNull();
  });

  it('says that the start command’s own worktrees stay, once a session of the job was closed', async () => {
    const start = { command: '/start-ticket {item}', ownBranch: true as const };
    const after = { step: 'over' as const, rule: 'close-keep' as const, left: [] };
    await show(job({ start, items: [ended('A', { after, sessions: [work('o')] }), ended('B', { after, sessions: [work('p')] }), item('C', 'QA')] }));
    expect(all('[data-pm-left] li')).toHaveLength(1);
    const said = 'The start command may have made its own worktrees for A, B, so Switchboard removes none of those.';
    expect($('[data-pm-left-own]').textContent).toContain(said);
    expect($('[data-pm-left-own]').textContent).toContain('If there is one that you no longer need, remove it from the project.');
    // issue 2194: by the sessions, not by the command the job has now
    const sessions = [{ cardId: 'w', name: 'w', at: AT, purpose: 'work' as const, ownTree: true as const }];
    const over = { ...after, rule: 'close-remove' as const };
    const built = [{ cardId: 'v', name: 'v', at: AT, purpose: 'work' as const, folder: '/wt/c', built: true as const }];
    const mixed = [ended('A', { after: over, sessions }), ended('B', { after: over, sessions }), ended('C', { after: over, sessions: built })];
    for (const now of [{}, { start: { command: '/start-ticket {item}' } }, { start }]) {
      await show(job({ ...now, items: mixed }));
      expect($('[data-pm-left-own]').textContent, JSON.stringify(now)).toContain(said);
    }
    // the setting keeps everything of B, so there is nothing to say about it
    const kept = ended('B', { after: { ...after, rule: 'keep' as const }, sessions });
    await show(job({ items: [ended('A', { after: over, sessions }), kept] }));
    expect($('[data-pm-left-own]').textContent).toContain('own worktrees for A, so');
    await show(job({ items: [kept] }));
    expect($('[data-pm-left]')).toBeNull();
    await show(job({ items: Array.from({ length: 12 }, (_, i) => ended(`T-${i}`, { after: over, sessions })) }));
    expect($('[data-pm-left-own]').textContent).toContain('T-8, T-9 and 2 more, so');
    await show(job({ start }));
    expect($('[data-pm-left]')).toBeNull();
    await show(job({ items: [ended('A', { after })] }));
    expect($('[data-pm-left]')).toBeNull();
  });

  it('an item whose finish command did not go through is Done and stuck, with the reason', async () => {
    await show(job({ items: [ended('A', { needsYou: { reason: 'the deploy failed', at: AT }, after: { step: 'stuck', rule: 'keep', left: [] } })] }));
    expect(rowOf('A').dataset.call).toBe('stuck');
    expect(rowOf('A').dataset.needsYou).toBeUndefined();
    expect(rowOf('A').querySelector('[data-pm-chip]')!.textContent).toBe('Stuck');
    expect(rowOf('A').textContent).toContain('the deploy failed');
  });

  it('Finished jobs: newest first, closed, and one opens to its items and what it went by', async () => {
    const past = [
      job({
        id: 'old',
        no: 4,
        text: 'The first job',
        instruction: 'wait for me',
        state: 'finished',
        finishedAt: AT,
        items: [ended('O-1', { after: { step: 'over', rule: 'close-remove', left: [{ cardId: 'w2', name: 'w2', what: 'session', why: 'pinned' }] } })],
      }),
      job({ id: 'empty', text: 'The second job', state: 'finished', finishedAt: AT, items: [] }),
    ];
    await put({ cardId: PM, job: job({ items: [item('N-1', 'Working')] }), past });
    await act(async () => root.render(<PmBoard cardId={PM} title="Export work" />));
    expect(all('[data-pm-past-job]').map((j) => j.dataset.pmPastJob)).toEqual(['empty', 'old']);
    expect($('[data-pm-past-job="empty"]').textContent).toContain('Stopped before it had any items');
    expect(rowIds()).toEqual(['N-1']);
    const old = $('[data-pm-past-job="old"] button');
    expect(old.getAttribute('aria-expanded')).toBe('false');
    expect(old.textContent).toContain('Job 4');
    expect(old.textContent).toContain('1 done of 1');
    // folded, it still says that there is something in it to look at
    expect(all('[data-pm-past-left]').map((e) => e.closest<HTMLElement>('[data-pm-past-job]')!.dataset.pmPastJob)).toEqual(['old']);
    await click(old);
    expect(rowIds()).toEqual(['N-1', 'O-1']);
    expect(old.getAttribute('aria-expanded')).toBe('true');
    expect($('[data-pm-past-job="old"] [data-pm-instruction]').textContent).toContain('wait for me');
    expect($('[data-pm-past-job="old"] [data-pm-fact="template"]').textContent).toContain('Code');
    expect($('[data-pm-past-job="old"] [data-pm-left-item="O-1"]')).not.toBeNull();
    // they all stand under their job's name: no label on each
    expect($('[data-pm-past-job="old"] [data-pm-item-job]')).toBeNull();
    await click(old);
    expect(rowIds()).toEqual(['N-1']);
  });

  it('with nothing on the board, Finished jobs is still there, and the board says that no job runs', async () => {
    await put({ cardId: PM, past: [job({ id: 'old', state: 'finished', finishedAt: AT, items: [ended('O-1', {})] })] });
    await act(async () => root.render(<PmBoard cardId={PM} title="Export work" />));
    expect($('[data-pm-empty="no-job"]').textContent).toContain('No job is running');
    expect($('[data-pm-past-job="old"]')).not.toBeNull();
  });
});

describe('what a job goes by (issue 2194)', () => {
  it('the head says the start command of the job, as it is now', async () => {
    await show(job());
    expect($('[data-pm-fact="command"]')).toBeNull();
    await show(job({ start: { command: '/start {item}' } }));
    expect($('[data-pm-fact="command"] dd').textContent).toBe('/start {item}');
  });
});

describe('several jobs on one board (issue 2254)', () => {
  const control = vi.fn(async () => ({ ok: true }));
  const two = async (over: Partial<Job> = {}, other: Partial<Job> = {}): Promise<void> => {
    await put({
      cardId: PM,
      job: job({ no: 1, items: [item('A-1', 'Working'), item('A-2', 'QA')], ...over }),
      also: [job({ id: 'k', no: 2, text: 'The import tickets', instruction: 'wait for me before merging', items: [item('B-1', 'Working')], ...other })],
      past: [],
    });
    await act(async () => root.render(<PmBoard cardId={PM} title="Export work" />));
  };
  const strip = (): string[] => all('[data-pm-job]').map((b) => b.dataset.pmJob!);
  const pick = (id: string): HTMLButtonElement => $<HTMLButtonElement>(`[data-pm-job="${id}"] [data-pm-job-pick]`);
  beforeEach(() => {
    control.mockClear();
    (window as unknown as { switchboard: { pm: object } }).switchboard.pm = { setAtOnce, control };
  });

  it('one board: the items of both together, each labelled with its job, in both layouts', async () => {
    await two();
    expect(all('[data-pm-list]')).toHaveLength(1);
    expect(rowIds()).toEqual(['A-1', 'A-2', 'B-1']);
    for (const layout of ['list', 'columns']) {
      await click($(`[data-board-layout="${layout}"]`));
      expect(strip(), layout).toEqual(['j', 'k']);
      expect(all('[data-pm-row]').map((r) => `${r.dataset.pmRow} ${r.querySelector('[data-pm-item-job]')!.textContent}`).sort()).toEqual([
        'A-1 Job 1',
        'A-2 Job 1',
        'B-1 Job 2',
      ]);
      expect(rowOf('B-1').querySelector<HTMLElement>('[data-pm-item-job]')!.title).toBe('The import tickets');
    }
    expect(all('[data-pm-columns]')).toHaveLength(1);
    expect(all('[data-pm-column="Working"] [data-pm-row]').map((r) => r.dataset.pmRow)).toEqual(['A-1', 'B-1']);
  });

  it('the strip says each in its own words, with who asked, what is left, and what is the user\u2019s move', async () => {
    const needs = item('B-2', 'PR', { needsYou: { reason: 'Merge it', at: AT } });
    const over = item('B-3', 'Done', { ending: { kind: 'done', at: AT } });
    await two({}, { by: 'operator', items: [item('B-1', 'Working'), needs, over] });
    const said = (id: string): string[] => [...$(`[data-pm-job="${id}"] .pmb-jobs-line`).children].map((c) => c.textContent);
    expect(said('j')).toEqual(['Job 1', 'Close the export tickets', 'asked by you', '2 of 2 left']);
    expect(said('k')).toEqual(['Job 2', 'The import tickets', 'asked by the Operator', '2 of 3 left', '1 waiting for you']);
    await two({ items: [] }, { state: 'finished', report: 'wrap-up', items: [over] });
    expect(all('[data-pm-job-state]').map((s) => s.dataset.pmJobState)).toEqual(['splitting', 'wrap-up']);
  });

  it('a click on a job leaves only its items; the way back is on the bar, on the job itself, and on another job', async () => {
    await two();
    expect($('[data-pm-filter]')).toBeNull();
    expect($('[data-pm-fact="template"]')).toBeNull();
    await click(pick('k'));
    expect(rowIds()).toEqual(['B-1']);
    expect(pick('k').getAttribute('aria-pressed')).toBe('true');
    expect($('[data-pm-filter="k"]').textContent).toContain('Showing only Job 2.');
    // what the one job goes by has a place now
    expect($('[data-pm-fact="template"]')).not.toBeNull();
    await click($('[data-board-layout="columns"]'));
    expect(rowIds()).toEqual(['B-1']);
    await click(pick('j'));
    expect(rowIds().sort()).toEqual(['A-1', 'A-2']);
    // the button takes itself away: the focus goes to that job in the strip, not to the page
    $('[data-pm-filter-all]').focus();
    await click($('[data-pm-filter-all]'));
    expect(rowIds()).toHaveLength(3);
    expect($('[data-pm-filter]')).toBeNull();
    expect(document.activeElement).toBe(pick('j'));
    await click(pick('j'));
    await click(pick('j'));
    expect(rowIds()).toHaveLength(3);
  });

  it('the line that says which job is shown is there before it has words, so that they are read out', async () => {
    await two();
    const line = $('.pmb-jobs').nextElementSibling!.querySelector('[role="status"]')!;
    expect(line.textContent).toBe('');
    await click(pick('k'));
    expect($('[data-pm-filter="k"] [role="status"]')).toBe(line);
    expect(line.textContent).toBe('Showing only Job 2.');
    await click($('[data-pm-filter-all]'));
    expect($('.pmb-jobs').nextElementSibling!.querySelector('[role="status"]')).toBe(line);
    expect(line.textContent).toBe('');
  });

  it('Finished jobs go by the time shown on them, not by when they left the board', async () => {
    const at = (id: string, finishedAt: string): Job => job({ id, state: 'finished', finishedAt, items: [] });
    await put({ cardId: PM, past: [at('late', '2026-12-22T12:00:00.000Z'), at('held', '2026-12-22T09:00:00.000Z'), at('mid', '2026-12-22T11:00:00.000Z')] });
    await act(async () => root.render(<PmBoard cardId={PM} title="Export work" />));
    expect(all('[data-pm-past-job]').map((j) => j.dataset.pmPastJob)).toEqual(['late', 'mid', 'held']);
  });

  it('an item that is the user\u2019s move is never out of sight without a word, and the filter ends with its job', async () => {
    await two({ items: [item('A-1', 'Working', { sessions: [work('w2')] }), item('A-2', 'QA')] });
    await click(pick('k'));
    expect($('[data-pm-filter-move]')).toBeNull();
    // it begins to need him while it is hidden: a session that asks, and the PM's own word
    await act(async () => sessionStore.setSessions(SESSIONS.map((s) => (s.id === 'w2' ? { ...s, status: 'needs-permission' as const } : s))));
    expect($('[data-pm-filter-move="needs"]').textContent).toBe('1 item of another job needs you.');
    expect($('[data-pm-job="j"] [data-pm-job-move="needs"]').textContent).toBe('1 needs you');
    expect($('[data-pm-filter-move="waiting"]')).toBeNull();
    // a second one, which the PM marks: in words of its own
    const marked = item('A-2', 'QA', { needsYou: { reason: 'Sign in', at: AT } });
    await put({ cardId: PM, job: job({ no: 1, items: [item('A-1', 'Working', { sessions: [work('w2')] }), marked] }), also: [job({ id: 'k', no: 2, items: [item('B-1', 'Working')] })], past: [] });
    expect($('[data-pm-filter-move="needs"]').textContent).toBe('1 item of another job needs you.');
    expect($('[data-pm-filter-move="waiting"]').textContent).toBe('1 item of another job is waiting for you.');
    // the job is reported and leaves the board: nothing is filtered by something that is not there
    await put({ cardId: PM, job: job({ no: 1, items: [item('A-1', 'Working')] }), past: [job({ id: 'k', no: 2, state: 'finished', items: [] })] });
    expect($('[data-pm-filter]')).toBeNull();
    expect(rowIds()).toEqual(['A-1']);
    // and it does not come back by itself when there are two again
    await two();
    expect($('[data-pm-filter]')).toBeNull();
  });

  it('one job alone is no button, and what it goes by is there at once', async () => {
    await show(job({ no: 3 }));
    expect(strip()).toEqual(['j']);
    expect($('[data-pm-job-pick]')).toBeNull();
    expect($('[data-pm-fact="template"]')).not.toBeNull();
    expect(rowOf('T-2').querySelector('[data-pm-item-job]')!.textContent).toBe('Job 3');
  });

  it('what was said about one job only is on that job', async () => {
    await two();
    expect(all('[data-pm-instruction]').map((p) => [p.closest<HTMLElement>('[data-pm-job]')!.dataset.pmJob, p.textContent])).toEqual([
      ['k', 'For this job only: wait for me before merging'],
    ]);
  });

  it('Pause and the number at once are there once, for the project', async () => {
    await two();
    expect(all('[data-pm-control]').map((b) => b.dataset.pmControl)).toEqual(['pause', 'stop']);
    expect(all('[data-pm-at-once]')).toHaveLength(1);
    await click($('[data-pm-control="pause"]'));
    expect(control.mock.calls).toEqual([[PM, 'pause']]);
    const paused = { state: 'paused' as const, paused: { why: 'user' as const, at: AT } };
    await two(paused, paused);
    expect(all('[data-pm-paused]')).toHaveLength(1);
    expect(all('[data-pm-control]').map((b) => b.dataset.pmControl)).toEqual(['resume', 'stop']);
  });

  it('the project’s own number wins over what an old job was started with, and Settings’ over none', async () => {
    const shown = (): string => $<HTMLInputElement>('[data-pm-at-once]').value;
    await show(job({ atOnce: 2 }));
    expect(shown()).toBe('2');
    await two({ atOnce: 2 }, { atOnce: 2 });
    expect(shown()).toBe('5');
    await put({ cardId: PM, job: job({ no: 1, atOnce: 2 }), past: [], atOnce: 7 });
    expect(shown()).toBe('7');
  });

  it('a job from 0.8.167 has no number to show', async () => {
    await show(job());
    expect(strip()).toEqual(['j']);
    expect(all('[data-pm-job-no], [data-pm-item-job]')).toEqual([]);
    expect($('[data-pm-job="j"]').textContent).toContain('Close the export tickets');
  });
});
