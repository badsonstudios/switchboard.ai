// @vitest-environment jsdom
// One set of sessions, counted everywhere (issue 2256, review): the list's rows,
// the total at its foot, the list across the top, the badge on the app's icon,
// the number keys and Needs you. Over every state the session of an ENDED item
// can be in, which is the one kind of session that can be open and have no row.
//
// Everything here is read off the real store, as `App` reads it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18next from 'i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import { FOLDER_GONE, type ItemSession, type JobItem } from '../../../shared/pm';
import { CALLS, type Call, type SessionCall } from '../../../shared/pm-board';
import { pathKey } from '../../../shared/projects';
import { initI18nForTests } from '../i18n/test-i18n';
import { LIST_LOOKS, resetListLookForTests } from '../lib/list-look';
import { needsYouLines } from '../lib/needs-you';
import { pmRecordFor, resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { badgeOf } from '../lib/app-badge';
import { uiDelete } from '../lib/ui-state';
import type { EventDto, RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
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
  pm: 'pm',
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
const item = (id: string, sessions: ItemSession[], over: Partial<JobItem> = {}): JobItem => ({
  id,
  title: `Item ${id}`,
  stage: 'Working',
  history: [{ stage: 'Working', at: AT }],
  sessions,
  ...over,
});
/** `run` is at work on item 1; `end` was on item 2, which is over */
const ITEMS = [item('1', [on('run')]), item('2', [on('end')], { stage: 'Done', ending: { kind: 'done', at: AT } })];

let n = 0;
const event = (cardId: string, kind: EventDto['kind'], over: object = {}): EventDto =>
  ({ id: ++n, sessionId: `live-${cardId}`, sessionTitle: cardId, kind, at: AT, detail: '', ...over }) as EventDto;
const held = (cardId: string): PermissionRequestDto => ({
  requestId: `q${++n}`,
  sessionId: `live-${cardId}`,
  cardId,
  tool: 'Bash',
  input: { command: 'ls' },
});

/** What a session can be in the middle of. `stays`: has it a row, its item being over? `call`: which count is it in? */
interface State {
  status: string;
  events?: EventDto['kind'][];
  background?: true;
  held?: true;
  pinned?: true;
  stays: boolean;
  call?: SessionCall;
}
const STATES: Record<string, State> = {
  'not running': { status: 'suspended', stays: false },
  idle: { status: 'idle', stays: false },
  ended: { status: 'ended', stays: false },
  'finished, not looked at': { status: 'done', events: ['done'], stays: false },
  'finished and looked at': { status: 'done', events: ['ready'], stays: false },
  'crashed, and dismissed': { status: 'crashed', stays: false },
  starting: { status: 'starting', stays: true },
  working: { status: 'working', stays: true },
  'a background job runs on': { status: 'done', events: ['done'], background: true, stays: true },
  'waits for an approval': { status: 'needs-permission', events: ['needs-permission'], held: true, stays: true, call: 'needs' },
  'waits for an answer': { status: 'needs-input', events: ['needs-input'], held: true, stays: true, call: 'needs' },
  // dismissed in Events, and still open: that is no answer
  'waits for an approval whose entry was dismissed': { status: 'needs-permission', held: true, stays: true, call: 'needs' },
  'waits for an answer, its entry dismissed': { status: 'needs-input', held: true, stays: true, call: 'needs' },
  crashed: { status: 'crashed', events: ['crashed'], stays: true, call: 'crashed' },
  'goes round in circles': { status: 'idle', events: ['looping'], stays: true, call: 'looping' },
  'a review came back': { status: 'idle', events: ['dispatch-result'], stays: true, call: 'waiting' },
  'a review came back to a finished turn': { status: 'done', events: ['done', 'dispatch-result'], stays: true, call: 'waiting' },
  pinned: { status: 'idle', pinned: true, stays: true },
};

let host: HTMLDivElement;
let root: Root;
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const number = (text: string | null | undefined): number => Number(/\d+/.exec(text ?? '')?.[0] ?? 0);

/** put the session with this id in that state, and the rest at rest */
async function lay(id: string, state: State): Promise<void> {
  await act(async () => {
    sessionStore.setProjects([SHOP]);
    // the number keys count what is on screen
    sessionStore.setShowing('shop');
    sessionStore.setStarters(new Map([['run', 'pm'], ['end', 'pm']]));
    sessionStore.setSessions(['pm', 'run', 'end', 'mine'].map((x) => (x === id ? s(x, state.status) : s(x))));
    for (const x of ['pm', 'run', 'end', 'mine']) sessionStore.mapLiveToCard(`live-${x}`, x);
    setPmRecord({
      cardId: 'pm',
      record: {
        cardId: 'pm',
        past: [],
        job: {
          id: 'j', text: 'Cards', folder: '/shop', atOnce: 5, overrides: {}, state: 'running', startedAt: AT, items: ITEMS,
          template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Done'] },
        },
      },
    });
    sessionStore.setBackgroundTasks(id, state.background ? [{ id: 'b', kind: 'local_bash', description: 'tests' } as never] : []);
    sessionStore.setEvents((state.events ?? []).map((k) => event(id, k, k === 'dispatch-result' ? { dispatch: { outcome: 'ready' } } : {})));
    if (state.held) sessionStore.addPendingPermissions([held(id)]);
    if (state.pinned) sessionStore.togglePin(id);
  });
  await draw();
}
async function draw(): Promise<void> {
  const st = sessionStore;
  const state = st.getState();
  const shared = {
    calls: st.getCalls(), finished: st.getFinishedCards(), pinned: st.getPins(), palette: [], projects: [SHOP],
    onFocus: noop, onClose: noop, onDiff: noop, onRename: noop, onTogglePin: noop, onReorder: noop, pms: st.getPmCards(),
  };
  await act(async () =>
    root.render(
      <>
        <SessionsRail
          {...shared}
          sessions={state.sessions}
          selectedId={null}
          plainOrder={[]}
          starters={st.getStarters()}
          reviews={st.getReviews()}
          work={st.getPmWork()}
          staying={st.getStaying()}
          projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop }}
        />
        <SessionsStrip
          {...shared}
          shown
          folded={new Set()}
          urgency={new Map()}
          order={st.getRailOrder()}
          onNewSession={noop}
          onOpenAll={noop}
          onPlace={noop}
        />
      </>
    )
  );
}
/** the words of a project's box on the strip, for each kind of call */
const IN_BOX: Record<Call, RegExp> = { needs: /(\d+) (?:approval|question)/, crashed: /(\d+) crashed/, stuck: /(\d+) stuck/, looping: /(\d+) keeps? failing/, waiting: /(\d+) waiting/ };
/** what each place says of one kind of call: all that count must say one number */
const places = (call: Call = 'needs'): Record<string, number> => {
  const calls = sessionStore.getCalls();
  const rows = [...host.querySelectorAll<HTMLElement>('nav [data-rail-open]')].map((r) => r.dataset.railOpen!);
  expect(new Set(rows).size).toBe(rows.length);
  const at = (sel: string): number => number($(sel)?.textContent);
  return {
    rows: rows.filter((id) => calls.get(id) === call).length,
    project: at(`[data-project-summary] [data-call-count="${call}"]`),
    // the project's own box under the strip's line, and what a screen reader hears of it
    box: Number(IN_BOX[call].exec($('[data-strip-project-summary]')!.textContent)?.[1] ?? 0),
    heard: Number(IN_BOX[call].exec($('[data-strip-project-open]')!.getAttribute('aria-label')!)?.[1] ?? 0),
    ...(call === 'needs'
      ? { foot: at('nav [data-rail-need]'), strip: at('[data-strip-need]') }
      : { foot: at(`nav [data-other-calls] [data-call-count="${call}"]`), strip: at(`[data-strip-line] [data-other-calls] [data-call-count="${call}"]`) }),
  };
};
/** the number on the app's icon and its words, as `App` sends them */
const badge = (): { count: number; label: string } => badgeOf(i18next.t, sessionStore.getRailOrder().listed, sessionStore.getCalls());
const SAYS: Record<Call, string> = { needs: '1 needs you', crashed: '1 crashed', stuck: '1 stuck', looping: '1 keeps failing', waiting: '1 waiting for you' };
/** the count of this call, and that every other is nothing, everywhere */
const expectCounts = (call: Call | undefined, n = 1): void => {
  for (const c of CALLS) {
    const said = places(c);
    expect(said, c).toEqual(Object.fromEntries(Object.keys(said).map((k) => [k, c === call ? n : 0])));
  }
};
/** every word on screen, in a hover or for a screen reader */
const allWords = (): string =>
  [host.textContent, ...[...host.querySelectorAll('[title], [aria-label]')].flatMap((el) => [el.getAttribute('title'), el.getAttribute('aria-label')])].join('\n');
const isListed = (id: string): boolean => $(`nav [data-rail-open="${id}"]`) !== null;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth']);
  resetListLookForTests();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const x of ['pm', 'run', 'end', 'mine']) {
    sessionStore.setBackgroundTasks(x, []);
    if (sessionStore.isPinned(x)) sessionStore.togglePin(x);
  }
  for (const r of sessionStore.getState().pendingPermissions) sessionStore.removePendingPermission(r.requestId);
  sessionStore.setEvents([]);
  resetPmRecordsForTest();
  sessionStore.setSessions([]);
  sessionStore.setProjects([]);
  sessionStore.setStarters(new Map());
  document.body.innerHTML = '';
});

describe('a session whose item has ended', () => {
  it.each(Object.entries(STATES))('%s: every place agrees on whether it is there', async (_name, state) => {
    await lay('end', state);
    expect(isListed('end')).toBe(state.stays);
    expectCounts(state.call);
    // every session that calls is on the icon, in its own word
    expect(badge()).toEqual(state.call ? { count: 1, label: SAYS[state.call] } : { count: 0, label: '' });
    // with no approval and no question open, the words are nowhere (issue 2341)
    if (state.call !== 'needs') {
      expect(allWords()).not.toMatch(/needs? you(?! on Claude)/i);
      expect($('[data-needs-you="true"]')).toBeNull();
    }
    const order = sessionStore.getRailOrder();
    expect(order.listed.some((x) => x.id === 'end')).toBe(state.stays);
    expect(sessionStore.getNumbered().some((x) => x.id === 'end')).toBe(state.stays);
    // the number at the top of the list is of its rows
    expect(number($('nav')!.textContent)).toBe(state.stays ? 4 : 3);
    // Needs you never has a line for a session the list says is not there
    const st = sessionStore.getState();
    const lines = needsYouLines(st.pendingPermissions, st.sessions, st.projects, sessionStore.getWorkspaces());
    expect(lines.map((l) => l.cardId)).toEqual(state.held ? ['end'] : []);
  });

  it('leaves when what kept it is over', async () => {
    await lay('end', STATES['a background job runs on']);
    expect(isListed('end')).toBe(true);
    await act(async () => sessionStore.setBackgroundTasks('end', []));
    await draw();
    expect(isListed('end')).toBe(false);
    await lay('end', STATES.crashed);
    expect(isListed('end')).toBe(true);
    // dismissed
    await act(async () => sessionStore.setEvents([]));
    await draw();
    expect(isListed('end')).toBe(false);
  });
});

describe('a folded project', () => {
  const calling = Object.entries(STATES).filter(([, x]) => x.call);
  const cases = LIST_LOOKS.flatMap((look) => calling.flatMap(([name, x]) => (['run', 'end'] as const).map((id) => ({ look, name, id, x }))));
  it.each(cases)('$look: $id, $name: the row says so in words, as the foot does', async ({ look, id, x }) => {
    resetListLookForTests(look);
    await lay(id, x);
    const says = (): string => $('[data-project-summary]')!.textContent;
    const open = says();
    const words = SAYS[x.call!];
    // an item whose session calls the user is not said to be worked on as well
    expect(open).toBe(id === 'run' ? words : `${words} \u00b7 1 working`);
    await act(async () => $('[data-project-toggle="shop"]')!.click());
    expect(isListed(id)).toBe(false);
    expect(says()).toBe(open);
    const said: Partial<Record<string, number>> = places(x.call);
    delete said.rows;
    expect(new Set(Object.values(said))).toEqual(new Set([1]));
  });

  it('two on one item are two, as they are at the foot; the plain ones in its folder count too', async () => {
    await lay('run', STATES.crashed);
    await act(async () => {
      sessionStore.setSessions([s('pm'), s('run', 'crashed'), s('end', 'crashed'), s('mine', 'needs-input')]);
      sessionStore.setEvents([event('run', 'crashed'), event('end', 'crashed'), event('mine', 'needs-input')]);
    });
    await draw();
    expect(places()).toEqual({ rows: 1, foot: 1, strip: 1, project: 1, box: 1, heard: 1 });
    expect(places('crashed')).toEqual({ rows: 2, foot: 2, strip: 2, project: 2, box: 2, heard: 2 });
    expect(badge()).toEqual({ count: 3, label: '1 needs you, 2 crashed' });
  });

  // no session stands for it, so no row does; every place that counts still says one number
  it.each([
    ['waiting', item('3', [], { needsYou: { reason: 'On hold at your request.', at: AT } })],
    ['stuck', item('3', [], { needsYou: { reason: `${FOLDER_GONE}C:/shop-3.`, at: AT } })],
    ['stuck', item('3', [], { stage: 'Done', ending: { kind: 'done', at: AT }, needsYou: { reason: 'The finish command stopped: red', at: AT }, after: { step: 'stuck', rule: 'keep', left: [] } })],
  ] as const)('an item that is %s, with no session on it, is counted once everywhere, and needs nobody', async (call, marked) => {
    await lay('run', STATES.idle);
    const record = pmRecordFor('pm')!;
    await act(async () => setPmRecord({ cardId: 'pm', record: { ...record, job: { ...record.job!, items: [...ITEMS, marked] } } }));
    await draw();
    for (const c of CALLS) {
      const n = c === call ? 1 : 0;
      expect(places(c), c).toEqual({ rows: 0, foot: n, strip: n, project: n, box: n, heard: n });
    }
    // no session calls, so the icon has no number
    expect(badge().count).toBe(0);
    expect(allWords()).not.toMatch(/needs? you/i);
    expect($('[data-item-line="3"] [data-rail-state]')!.textContent).toBe(call === 'stuck' ? 'stuck' : 'waiting for you');
    expect($('[data-item-line="3"]')!.title).toContain(marked.needsYou!.reason);
    expect($('[data-item-open="j/3"]')!.getAttribute('aria-label')).toContain(marked.needsYou!.reason);
  });

  it('a marked item and the finished turns that left it are one thing in the box, as in the line above it', async () => {
    await lay('run', STATES.idle);
    const record = pmRecordFor('pm')!;
    const marked = item('3', [on('run')], { needsYou: { reason: 'Merge it.', at: AT } });
    await act(async () => {
      setPmRecord({ cardId: 'pm', record: { ...record, job: { ...record.job!, items: [marked] } } });
      sessionStore.setSessions([s('pm', 'done'), s('run', 'done'), s('mine')]);
    });
    await draw();
    expect(places('waiting')).toMatchObject({ foot: 1, strip: 1, project: 1, box: 1, heard: 1 });
    // a worker that asks is counted for what it asks, and the item with it
    await act(async () => sessionStore.setSessions([s('pm', 'done'), s('run', 'needs-permission'), s('mine')]));
    await draw();
    expect($('[data-strip-project-summary]')!.textContent).toBe('1 approval \u00b7 1 waiting');
    expect(places()).toMatchObject({ foot: 1, strip: 1, project: 1, box: 1, heard: 1 });
  });
});
