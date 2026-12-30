// @vitest-environment jsdom
// The Plain sessions section folds at a click on its heading (issue 2374), and
// folded it says what a folded project would: what in it calls the user, in the
// same words and by the same counting. In the real store, as `App` reads it.
//
// That a fold is there after a restart, that the number keys do not move and how
// it looks is e2e/plain-fold.spec.ts's.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import { pathKey } from '../../../shared/projects';
import { initI18nForTests } from '../i18n/test-i18n';
import { LIST_LOOKS, resetListLookForTests } from '../lib/list-look';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { PLAIN_KEY, projectFoldKey, treeFoldKey } from '../lib/rail-collapse';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { receiveSiblingMessage, resetInboxCacheForTests } from '../lib/sibling-inbox';
import { uiDelete, uiGet, uiSet } from '../lib/ui-state';
import type { EventDto, RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { SessionsRail } from './SessionsRail';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
const AT = '2026-12-29T10:00:00.000Z';
const SHOP: RailProject = {
  id: 'shop',
  name: 'Shop',
  color: GROUP_PALETTE[0],
  commonDir: '/shop/.git',
  primaryPath: '/shop',
  hiddenWorktrees: [],
  worktrees: [],
  pms: ['pm'],
};
const s = (id: string, status = 'idle'): RailSession => ({
  id,
  title: `Card ${id}`,
  status: status as RailSession['status'],
  liveId: `live-${id}`,
  ...(id === 'pm' ? { folder: '/shop', repoKey: pathKey('/shop/.git') } : { folder: `/notes/${id}` }),
});
let n = 0;
const event = (cardId: string, kind: EventDto['kind']): EventDto =>
  ({ id: ++n, sessionId: `live-${cardId}`, sessionTitle: cardId, kind, at: AT, detail: '' }) as EventDto;
const asks = (cardId: string): PermissionRequestDto => ({ requestId: `q${++n}`, sessionId: `live-${cardId}`, cardId, tool: 'Bash', input: { command: 'ls' } });

let host: HTMLDivElement;
let root: Root;
const opened: string[] = [];
const $ = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const click = (el: Element | null): Promise<void> => act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
/** click number `detail` of a row of quick ones, as a mouse sends it */
const nth = (el: Element | null, detail: number): Promise<void> => act(async () => void el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail })));

interface Given {
  projects?: RailProject[];
  ids?: string[];
  statuses?: Record<string, string>;
  events?: EventDto[];
  held?: PermissionRequestDto[];
  urgency?: Map<string, number | null>;
}
/** three plain sessions, and `kid` under `a`, which started it */
const IDS = ['pm', 'a', 'kid', 'b', 'c'];
async function lay(g: Given = {}): Promise<void> {
  const projects = g.projects ?? [SHOP];
  const ids = g.ids ?? IDS;
  await act(async () => {
    sessionStore.setProjects(projects);
    sessionStore.setShowing('shop');
    sessionStore.setStarters(new Map([['kid', 'a']]));
    sessionStore.setSessions(ids.map((x) => s(x, g.statuses?.[x])));
    for (const x of ids) sessionStore.mapLiveToCard(`live-${x}`, x);
    sessionStore.setEvents(g.events ?? []);
    if (g.held) sessionStore.addPendingPermissions(g.held);
  });
  const st = sessionStore;
  await act(async () =>
    root.render(
      <SessionsRail
        sessions={st.getState().sessions}
        calls={st.getCalls()}
        finished={st.getFinishedCards()}
        pinned={st.getPins()}
        palette={[]}
        selectedId={null}
        plainOrder={[]}
        starters={st.getStarters()}
        reviews={st.getReviews()}
        work={st.getPmWork()}
        staying={st.getStaying()}
        pms={st.getPmCards()}
        urgency={g.urgency}
        projects={projects}
        projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop }}
        onFocus={noop}
        onClose={noop}
        onDiff={noop}
        onRename={noop}
        onTogglePin={noop}
        onReorder={noop}
      />
    )
  );
}
const heading = (): HTMLElement => $('[data-plain-heading]')!;
const toggle = (): HTMLButtonElement => $<HTMLButtonElement>('button[data-plain-toggle]')!;
const isOpen = (): boolean => toggle().getAttribute('aria-expanded') === 'true';
const said = (): string | undefined => $('[data-plain-summary]')?.textContent;
/** the plain sessions with a row in sight */
const rows = (): string[] =>
  [...host.querySelectorAll<HTMLElement>('[data-rail-body] [data-rail-open]')].filter((e) => !e.closest('[hidden]')).map((e) => e.dataset.railOpen!);
const folds = (): string[] => uiGet<string[]>('railCollapsed', []);
async function runListItem(id: string): Promise<void> {
  await click($('[data-rail-list-menu]'));
  await click(document.querySelector(`[data-testid="rail-list-menu"] [data-group-menu-item="${id}"]`));
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth']);
  resetListLookForTests();
  opened.length = 0;
  setSessionOpener((cardId) => opened.push(cardId));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  resetSessionOpenerForTest();
  resetPmRecordsForTest();
  resetInboxCacheForTests();
  resetListLookForTests();
  sessionStore.dropPendingPermissionsForLive('live-b');
  sessionStore.setEvents([]);
  sessionStore.setStarters(new Map());
  sessionStore.setSessions([]);
  sessionStore.setProjects([]);
});

describe('the Plain sessions section folds (issue 2374)', () => {
  it.each(LIST_LOOKS)('%s: a click anywhere on its heading leaves that line, with how many there are, and another opens it', async (look) => {
    resetListLookForTests(look);
    await lay();
    expect(rows()).toEqual(['a', 'kid', 'b', 'c']);
    // with everything in sight the rows say it all
    expect(said()).toBeUndefined();
    await click(heading());
    expect(rows()).toEqual([]);
    expect(isOpen()).toBe(false);
    // the one under another is that one's, folded and open
    expect($('[data-plain-count]')!.textContent).toBe('Plain sessions · 3');
    // nothing calls: no words, and nothing for the keyboard to stop at
    expect(said()).toBe('');
    expect($('[data-calls-peek]')).toBeNull();
    expect(folds()).toEqual([PLAIN_KEY]);
    // the projects are as they were
    expect($('[data-project-toggle="shop"]')!.getAttribute('aria-expanded')).toBe('true');
    await click($('[data-plain-count]'));
    expect(rows()).toEqual(['a', 'kid', 'b', 'c']);
    expect(folds()).toEqual([]);
  });

  it('is a heading with a button that says whether it is open and what it opens', async () => {
    await lay({ statuses: { b: 'needs-input' } });
    expect(toggle().closest('[role="heading"]')!.getAttribute('aria-level')).toBe('2');
    expect(toggle().tabIndex).toBe(0);
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    const body = document.getElementById(toggle().getAttribute('aria-controls')!)!;
    expect(body.querySelector('[data-rail-open="b"]')).not.toBeNull();
    // Enter on a button is a click
    await act(async () => toggle().click());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(body.hidden).toBe(true);
    expect(document.getElementById(toggle().getAttribute('aria-describedby')!)!.textContent).toBe('1 needs you');
    // no button inside another
    expect(host.querySelector('button button')).toBeNull();
  });

  it('is folded when the list is drawn anew, as it was left', async () => {
    await lay();
    await click(toggle());
    await act(async () => root.unmount());
    root = createRoot(host);
    await lay();
    expect(isOpen()).toBe(false);
    expect(rows()).toEqual([]);
  });

  it('a session started while it is folded makes the count go up, and the section stays as the user left it', async () => {
    await lay();
    await click(toggle());
    await lay({ ids: [...IDS, 'new'] });
    expect($('[data-plain-count]')!.textContent).toBe('Plain sessions · 4');
    expect(isOpen()).toBe(false);
    // ...as a folded project does
    await click($('[data-project-toggle="shop"]'));
    await lay({ ids: [...IDS, 'new', 'new2'] });
    expect($('[data-project-toggle="shop"]')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('"Collapse everything" folds it and "Expand everything" opens it; "Collapse all projects" leaves it', async () => {
    await lay();
    await runListItem('fold-projects');
    expect(isOpen()).toBe(true);
    await runListItem('fold-everything');
    expect(isOpen()).toBe(false);
    expect(folds().sort()).toEqual([PLAIN_KEY, projectFoldKey('shop'), treeFoldKey('a')].sort());
    await runListItem('unfold-everything');
    expect(isOpen()).toBe(true);
    expect(folds()).toEqual([]);
    // the one thing that is folded, or open: there is something to do
    await click(toggle());
    await click($('[data-rail-list-menu]'));
    expect(document.querySelector('[data-group-menu-item="unfold-everything"]')!.getAttribute('aria-disabled')).toBe('false');
  });

  it('without projects there is no heading, and nothing is hidden whatever was saved', async () => {
    uiSet('railCollapsed', [PLAIN_KEY]);
    await lay({ projects: [], ids: ['a', 'kid', 'b'] });
    expect(heading()).toBeNull();
    expect(rows()).toEqual(['a', 'kid', 'b']);
    // nor is there anything here for the menu to open
    await click($('[data-rail-list-menu]'));
    expect(document.querySelector('[data-group-menu-item="unfold-everything"]')!.getAttribute('aria-disabled')).toBe('true');
  });
});

describe('folded, it says what in it calls the user (issue 2374)', () => {
  const CALLING: Given = {
    statuses: { a: 'needs-permission', kid: 'needs-input', b: 'idle', c: 'crashed' },
    events: [event('b', 'dispatch-result'), event('c', 'crashed')],
  };

  it.each(LIST_LOOKS)('%s: in the words of a folded project, "needs you" apart from "waiting for you"', async (look) => {
    resetListLookForTests(look);
    await lay({ ...CALLING, statuses: { ...CALLING.statuses, pm: 'needs-input' } });
    await click(toggle());
    // the project's PM is the project's
    expect(said()).toBe('2 need you · 1 crashed · 1 waiting for you');
    expect($('[data-project-summary]')!.textContent).toBe('1 needs you');
    expect($('[data-plain-summary] [data-call-count="crashed"]')!.title).toBe('Card c: its session crashed\nClick to go to the first one.');
    // the most urgent one's mark, in the looks that draw one
    expect($('[data-plain-heading] [data-need-mark]')?.dataset.needMark).toBe(look === 'boxed' ? undefined : 'approval');
    // answered
    await lay({ statuses: { b: 'working' } });
    expect(said()).toBe('');
  });

  it('a click on the words goes to that session, as everywhere, and opens the section', async () => {
    await lay(CALLING);
    await click(toggle());
    await click($('[data-plain-summary] [data-call-count="crashed"]'));
    expect(opened).toEqual(['c']);
    expect(isOpen()).toBe(true);
    expect(rows()).toEqual(['a', 'kid', 'b', 'c']);
    // on a project it leaves the fold alone
    await lay({ statuses: { pm: 'needs-input' } });
    await click($('[data-project-toggle="shop"]'));
    await click($('[data-project-summary] [data-call-count="needs"]'));
    expect(opened).toEqual(['c', 'pm']);
    expect($('[data-project-toggle="shop"]')!.getAttribute('aria-expanded')).toBe('false');
  });

  it.each(['[data-plain-heading]', '[data-plain-toggle]'])('a double click on the words does not fold it again, and one on %s is two clicks', async (under) => {
    await lay(CALLING);
    await click(toggle());
    await nth($('[data-plain-summary] [data-call-count="crashed"]'), 1);
    // the words are gone, so the second click lands on what is under them
    await nth($(under), 2);
    expect(isOpen()).toBe(true);
    expect(opened).toEqual(['c']);
    // the next click is a click
    await nth($(under), 1);
    expect(isOpen()).toBe(false);
    await nth($(under), 2);
    expect(isOpen()).toBe(true);
  });

  it('the keyboard has a button for it, and is not lost when that button goes', async () => {
    await lay(CALLING);
    await click(toggle());
    const peek = $<HTMLButtonElement>('[data-plain-heading] [data-calls-peek="waiting"]')!;
    expect(peek.closest('button')!.parentElement!.closest('button')).toBeNull();
    expect(peek.getAttribute('aria-label')).toBe(
      'Plain sessions · 3: 1 waiting for you. Card b: a review it asked for has come back. Click to go to the first one.'
    );
    peek.focus();
    await click(peek);
    expect(opened).toEqual(['b']);
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(toggle());
  });

  it("wears the marks of the rows out of sight: an approval's clock, messages that wait, the beat after a jump", async () => {
    await lay({ statuses: { b: 'needs-permission' }, held: [asks('b')], urgency: new Map([['c', null]]) });
    await act(async () => {
      for (const id of ['d1', 'd2']) {
        receiveSiblingMessage({ deliveryId: id, cardId: 'kid', from: { id: 'live-c', name: 'C' }, text: 'look', at: AT });
      }
    });
    // open, the rows say it
    expect(heading().dataset.needsApproval).toBeUndefined();
    expect(heading().dataset.flash).toBeUndefined();
    await click(toggle());
    expect(heading().dataset.needsApproval).toBe('true');
    expect(heading().title).toMatch(/^Waiting for your approval\./);
    expect(heading().dataset.flash).toBe('true');
    expect($('[data-plain-heading] [data-rail-waiting]')!.textContent).toBe('2');
  });

  it('counts the work of a PM an older version left among them, as its row does', async () => {
    await lay();
    await act(async () =>
      setPmRecord({
        cardId: 'c',
        record: {
          cardId: 'c',
          past: [],
          job: {
            id: 'j', text: 'Cards', folder: '/notes/c', atOnce: 5, overrides: {}, state: 'running', startedAt: AT,
            template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Done'] },
            items: [{ id: '1', title: 'Item 1', stage: 'Working', history: [{ stage: 'Working', at: AT }], sessions: [], needsYou: { reason: 'Merge it', at: AT } }],
          },
        },
      })
    );
    await lay();
    await click(toggle());
    expect(said()).toBe('1 waiting for you');
  });

  it('says that these are the sessions on screen, which their rows can not', async () => {
    await lay();
    await click(toggle());
    expect($('[data-plain-heading] [data-showing-mark]')).toBeNull();
    await act(async () => sessionStore.setShowing(sessionStore.workspaceOf('a')!));
    expect($('[data-plain-heading] [data-showing-mark]')).not.toBeNull();
  });
});
