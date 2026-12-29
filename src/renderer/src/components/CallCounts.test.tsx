// @vitest-environment jsdom
// A count in the Sessions list that calls the user says what it counts, and
// goes there (issue 2298): on hover, with a click, and with the keyboard. One
// project with two PMs, in the real store, as `App` reads it. That the numbers
// agree is SessionsRail.one-count.test.tsx's.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { FOLDER_GONE, type ItemSession, type Job, type JobItem } from '../../../shared/pm';
import { pathKey } from '../../../shared/projects';
import { initI18nForTests } from '../i18n/test-i18n';
import { LIST_LOOKS, resetListLookForTests, type ListLook } from '../lib/list-look';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { uiDelete } from '../lib/ui-state';
import type { EventDto, RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { PmBoard } from './PmBoard';
import { SessionsRail } from './SessionsRail';
import { SessionsStrip } from './SessionsStrip';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
const AT = '2026-12-27T10:00:00.000Z';
const SHOP: RailProject = {
  id: 'shop',
  name: 'Shop',
  color: GROUP_PALETTE[0],
  commonDir: '/shop/.git',
  primaryPath: '/shop',
  hiddenWorktrees: [],
  worktrees: [],
  pms: ['pm', 'pm2'],
};
const s = (id: string, status = 'idle'): RailSession => ({
  id,
  title: `Card ${id}`,
  status: status as RailSession['status'],
  liveId: `live-${id}`,
  folder: '/shop',
  repoKey: pathKey('/shop/.git'),
});
const on = (cardId: string): ItemSession => ({ cardId, name: cardId, at: AT, purpose: 'work' });
const item = (id: string, over: Partial<JobItem> = {}): JobItem => ({ id, title: `Item ${id}`, stage: 'Working', history: [{ stage: 'Working', at: AT }], sessions: [], ...over });
const marked = (id: string, reason: string, over: Partial<JobItem> = {}): JobItem => item(id, { needsYou: { reason, at: AT }, ...over });
const job = (id: string, items: JobItem[]): Job => ({
  id,
  text: 'Cards',
  folder: '/shop',
  atOnce: 5,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items,
  template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Done'] },
});

let host: HTMLDivElement;
let root: Root;
const opened: string[] = [];
const $ = <T extends HTMLElement = HTMLElement>(sel: string, at: ParentNode = host): T | null => at.querySelector<T>(sel);
const click = (el: HTMLElement | null): Promise<void> => act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
const row = (id: string): HTMLElement => $(`nav [data-rail-open="${id}"]`)!.closest<HTMLElement>('.rail-row')!;

async function lay(first: JobItem[], second: JobItem[] = [], statuses: Record<string, string> = {}, events: EventDto[] = []): Promise<void> {
  await act(async () => {
    sessionStore.setProjects([SHOP]);
    sessionStore.setShowing('shop');
    sessionStore.setStarters(new Map([['w', 'pm']]));
    const ids = ['pm', 'pm2', 'w', 'mine'];
    sessionStore.setSessions(ids.map((x) => s(x, statuses[x])));
    for (const x of ids) sessionStore.mapLiveToCard(`live-${x}`, x);
    setPmRecord({ cardId: 'pm', record: { cardId: 'pm', past: [], job: job('j', first) } });
    setPmRecord({ cardId: 'pm2', record: { cardId: 'pm2', past: [], ...(second.length ? { job: job('k', second) } : {}) } });
    sessionStore.setEvents(events);
  });
  await draw();
}
async function draw(board?: string): Promise<void> {
  const st = sessionStore;
  const shared = {
    calls: st.getCalls(), finished: st.getFinishedCards(), pinned: st.getPins(), palette: [], projects: [SHOP],
    onFocus: vi.fn(), onClose: noop, onDiff: noop, onRename: noop, onTogglePin: noop, onReorder: noop, pms: st.getPmCards(),
  };
  await act(async () =>
    root.render(
      <>
        <SessionsRail
          {...shared}
          sessions={st.getState().sessions}
          selectedId={null}
          plainOrder={[]}
          starters={st.getStarters()}
          reviews={st.getReviews()}
          work={st.getPmWork()}
          staying={st.getStaying()}
          projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop }}
        />
        <SessionsStrip {...shared} shown folded={new Set()} urgency={new Map()} order={st.getRailOrder()} onNewSession={noop} onOpenAll={noop} onPlace={noop} />
        {board && <PmBoard cardId={board} title={board} />}
      </>
    )
  );
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth', 'railTreeFolded']);
  resetListLookForTests();
  opened.length = 0;
  setSessionOpener((cardId) => opened.push(cardId));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetSessionOpenerForTest();
  resetPmRecordsForTest();
  resetListLookForTests();
  sessionStore.setEvents([]);
  sessionStore.setStarters(new Map());
  sessionStore.setSessions([]);
  sessionStore.setProjects([]);
});

const HOLD = 'On hold at your request. Tell me when to start it.';
const headCount = (call: string): HTMLElement | null => $(`[data-project-summary] [data-call-count="${call}"]`);

describe('what a count says and does', () => {
  it.each(LIST_LOOKS.filter((l) => l !== 'boxed'))("%s: a folded PM's row counts the item it marked, names it with the reason on hover, and goes to it", async (look: ListLook) => {
    resetListLookForTests(look);
    await lay([item('1', { sessions: [on('w')] }), marked('2', HOLD)]);
    await click($('[data-row-fold]', row('pm')));
    await draw();
    const count = $('[data-pm-word="waiting"]', row('pm'))!;
    expect(count.textContent).toBe('1 waiting for you');
    expect(count.title).toBe(`2 Item 2: ${HOLD}\nClick for the first one on its board.`);
    await click(count);
    expect(opened).toEqual(['pm']);
    expect(sessionStore.getPresentation('pm').view).toBe('pm-board');
  });

  it.each(LIST_LOOKS)("%s: the project's heading counts what is stuck and what waits by what they are, over all its PMs", async (look) => {
    resetListLookForTests(look);
    const gone = `${FOLDER_GONE}C:/shop-t-2.`;
    await lay([marked('2', gone)], [marked('7', 'Merge it'), marked('8', 'Sign in to the store')]);
    expect($('[data-project-summary]')!.textContent).toBe('1 stuck \u00b7 2 waiting for you');
    expect(headCount('stuck')!.title).toContain(`2 Item 2: ${gone}`);
    expect(headCount('waiting')!.title.split('\n').slice(0, 2)).toEqual(['7 Item 7: Merge it', '8 Item 8: Sign in to the store']);
    await click(headCount('waiting'));
    // the PM whose item it is, and the project's fold did not move
    expect(opened).toEqual(['pm2']);
    expect($('[data-project-toggle="shop"]')!.getAttribute('aria-expanded')).toBe('true');
  });

  it('the board brings that item in sight and puts the keyboard on it, once, also when another job is picked there', async () => {
    const seen: string[] = [];
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      seen.push(this.dataset.pmRow!);
    };
    try {
      await lay([item('1'), marked('2', HOLD)]);
      await click(headCount('waiting'));
      expect(seen).toEqual([]);
      // its board opens after the click: it was behind another tab, or not drawn
      await draw('pm');
      expect(seen).toEqual(['2']);
      expect($('[data-pm-row="2"]')!.dataset.revealed).toBe('true');
      expect(document.activeElement).toBe($('[data-pm-open="2"]'));
      await draw('pm');
      expect(seen).toEqual(['2']);
      // the board shows one job alone, and the item is another's: all of them again
      const record = (jobs: Job[]) => ({ cardId: 'pm', record: { cardId: 'pm', past: [], job: jobs[0], also: jobs.slice(1) } });
      await act(async () => setPmRecord(record([job('j', [marked('2', HOLD)]), job('m', [item('5')])])));
      await click($('[data-pm-job="m"] [data-pm-job-pick]'));
      expect($('[data-pm-row="2"]')).toBeNull();
      await click(headCount('waiting'));
      expect($('[data-pm-filter]')).toBeNull();
      expect(seen).toEqual(['2', '2']);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('says of an approval, a question, a crash and a returned review what they are, and goes to the session when no item stands for it', async () => {
    const event = (cardId: string, kind: EventDto['kind'], id: number): EventDto => ({ id, sessionId: `live-${cardId}`, sessionTitle: cardId, kind, at: AT, detail: '' }) as EventDto;
    await lay([item('1', { sessions: [on('w')] })], [], { w: 'needs-permission', mine: 'needs-input', pm2: 'crashed' }, [event('pm2', 'crashed', 1), event('pm', 'dispatch-result', 2)]);
    expect($('[data-project-summary]')!.textContent).toBe('2 need you \u00b7 1 crashed \u00b7 1 waiting for you');
    expect(headCount('needs')!.title).toBe('1 Item 1: asks for your approval\nCard mine: asks you a question\nClick for the first one on its board.');
    expect(headCount('crashed')!.title).toBe('Card pm2: its session crashed\nClick to go to the first one.');
    expect(headCount('waiting')!.title).toContain('Card pm: a review it asked for has come back');
    await click(headCount('crashed'));
    expect(opened).toEqual(['pm2']);
  });

  it('is there for the keyboard: a button beside each heading that says the same and goes the same way', async () => {
    await lay([marked('2', HOLD)]);
    const peek = $('[data-calls-peek="waiting"]')!;
    expect(peek.tagName).toBe('BUTTON');
    expect(peek.tabIndex).toBe(0);
    // never inside another button: the list would be invalid, and the focus lost
    expect(peek.parentElement!.closest('button')).toBeNull();
    expect(peek.getAttribute('aria-label')).toBe(`Shop: 1 waiting for you. 2 Item 2: ${HOLD} Click for the first one on its board.`);
    expect(peek.textContent).toContain(HOLD);
    await click(peek);
    expect(opened).toEqual(['pm']);
  });

  it('the foot and the line across the top say it for the whole list, and nothing when nothing calls', async () => {
    await lay([marked('2', HOLD)], [marked('7', `${FOLDER_GONE}C:/x.`)]);
    for (const at of ['nav [data-other-calls]', '[data-strip-line] [data-other-calls]']) {
      expect($(at)!.textContent, at).toBe('1 stuck \u00b7 1 waiting for you');
    }
    await click($('nav [data-other-calls] [data-call-count="waiting"]'));
    expect(opened).toEqual(['pm']);
    await lay([item('1')]);
    expect($('[data-other-calls]')).toBeNull();
    expect($('[data-call-count], [data-calls-peek]')).toBeNull();
  });

  it('a long list is cut with a word about the rest, and so is a long reason', async () => {
    await lay([marked('1', 'x'.repeat(900)), ...Array.from({ length: 11 }, (_, i) => marked(String(i + 2), 'Merge it'))]);
    const lines = headCount('waiting')!.title.split('\n');
    expect(lines).toHaveLength(10);
    expect(lines[0].length).toBeLessThan(270);
    expect(lines[8]).toBe('and 4 more');
  });
});
