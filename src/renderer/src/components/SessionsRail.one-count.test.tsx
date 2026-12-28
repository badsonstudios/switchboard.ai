// @vitest-environment jsdom
// One set of sessions, counted everywhere (issue 2256, review): the list's rows,
// the total at its foot, the list across the top, the badge on the app's icon,
// the number keys and Needs you. Over every state the session of an ENDED item
// can be in, which is the one kind of session that can be open and have no row.
//
// Everything here is read off the real store, as `App` reads it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import type { ItemSession, JobItem } from '../../../shared/pm';
import { pathKey } from '../../../shared/projects';
import { initI18nForTests } from '../i18n/test-i18n';
import { LIST_LOOKS, resetListLookForTests } from '../lib/list-look';
import { needsYouLines } from '../lib/needs-you';
import { pmRecordFor, resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { needCount } from '../lib/rail-view';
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

/** What a session can be in the middle of. `stays`: has it a row, its item being over? `needs`: is it one of the N? */
interface State {
  status: string;
  events?: EventDto['kind'][];
  background?: true;
  held?: true;
  pinned?: true;
  stays: boolean;
  needs?: true;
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
  'waits for an approval': { status: 'needs-permission', events: ['needs-permission'], held: true, stays: true, needs: true },
  'waits for an answer': { status: 'needs-input', events: ['needs-input'], held: true, stays: true, needs: true },
  crashed: { status: 'crashed', events: ['crashed'], stays: true, needs: true },
  'goes round in circles': { status: 'idle', events: ['looping'], stays: true, needs: true },
  'a review came back': { status: 'done', events: ['dispatch-result'], stays: true, needs: true },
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
    needing: st.getNeedingCards(), finished: st.getFinishedCards(), pinned: st.getPins(), palette: [], projects: [SHOP],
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
/** what each place says there is, and how many of them need the user */
const places = (): Record<string, number> => {
  const needing = sessionStore.getNeedingCards();
  const rows = [...host.querySelectorAll<HTMLElement>('nav [data-rail-open]')].map((r) => r.dataset.railOpen!);
  expect(new Set(rows).size).toBe(rows.length);
  return {
    rows: rows.filter((id) => needing.has(id)).length,
    foot: number($('nav [data-rail-need]')?.textContent),
    strip: number($('[data-strip-need]')?.textContent),
    // `useAttentionBadge` in App
    badge: needCount(sessionStore.getRailOrder().listed, needing),
    project: number($('[data-project-need]')?.textContent),
  };
};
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
    const total = state.needs ? 1 : 0;
    expect(places()).toEqual({ rows: total, foot: total, strip: total, badge: total, project: total });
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
  const needy = Object.entries(STATES).filter(([, x]) => x.needs);
  const cases = LIST_LOOKS.flatMap((look) => needy.flatMap(([name, x]) => (['run', 'end'] as const).map((id) => ({ look, name, id, x }))));
  it.each(cases)('$look: $id, $name: the row says so in words, as the foot does', async ({ look, id, x }) => {
    resetListLookForTests(look);
    await lay(id, x);
    const says = (): string => $('[data-project-summary]')!.textContent;
    const open = says();
    expect(open).toMatch(/^1 needs you/);
    // an item that needs the user is not said to be worked on as well
    expect(open).toBe(id === 'run' ? '1 needs you' : '1 needs you · 1 working');
    await act(async () => $('[data-project-toggle="shop"]')!.click());
    expect(isListed(id)).toBe(false);
    expect(says()).toBe(open);
    const { foot, project, badge } = places();
    expect([foot, project, badge]).toEqual([1, 1, 1]);
  });

  it('two on one item are two, as they are at the foot; the plain ones in its folder count too', async () => {
    await lay('run', STATES.crashed);
    await act(async () => {
      sessionStore.setSessions([s('pm'), s('run', 'crashed'), s('end', 'crashed'), s('mine', 'needs-input')]);
      sessionStore.setEvents([event('run', 'crashed'), event('end', 'crashed'), event('mine', 'needs-input')]);
    });
    await draw();
    expect(places()).toEqual({ rows: 3, foot: 3, strip: 3, badge: 3, project: 3 });
  });

  // the one exception, and it is meant (DESIGN 5.40 D): the four others count
  // sessions, and there is none here. The row says it, for the board it opens.
  it('an item the PM marks as needing the user, with no session that does, is on the project’s row alone', async () => {
    await lay('run', STATES.idle);
    const marked = item('3', [], { needsYou: { reason: 'Which printer?', at: AT } });
    const record = pmRecordFor('pm')!;
    await act(async () => setPmRecord({ cardId: 'pm', record: { ...record, job: { ...record.job!, items: [...ITEMS, marked] } } }));
    await draw();
    expect(places()).toEqual({ rows: 0, foot: 0, strip: 0, badge: 0, project: 1 });
  });
});
