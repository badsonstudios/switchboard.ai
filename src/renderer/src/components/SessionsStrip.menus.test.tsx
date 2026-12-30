// @vitest-environment jsdom
// The sessions strip's right-click menus (#1143).
//
// Three menus, one per thing you can right-click: a session (its pill, or its
// row in an open list), a project, and an empty part of the strip. There is no
// menu icon anywhere, so these ARE the way to rename, pin and close from the
// strip — which is why this file checks what each item does and
// to WHICH session or project, and not only that the items are listed.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import type React from 'react';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import { SessionsStrip } from './SessionsStrip';
import { stripBox, stripOrder, type StripBox } from './test-strip-order';
import { RailSession } from '../model/types';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { sessionStore } from '../store/session-store';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
const noop = (): void => {};

const BACK = 'p-back';
const DOCS = 'p-docs';
const MON = 'p-mon';
/** the first of each is its PM */
const BOXES: StripBox[] = [
  stripBox(BACK, 'Backend', 'var(--status-working)', ['api', 'worker']),
  stripBox(DOCS, 'Docs', 'var(--status-done)', ['manual']),
  stripBox(MON, 'PropaneMon', 'var(--status-idle)', ['mon-a', 'mon-b']),
];

const s = (id: string, over: Partial<RailSession> = {}): RailSession => ({
  id,
  title: id,
  status: 'idle',
  ...over,
});

/** those in the three projects, and two plain ones */
const SESSIONS: RailSession[] = [
  s('api'),
  s('worker'),
  s('manual'),
  s('mon-a'),
  s('mon-b'),
  s('scratch', { folder: 'C:/proj/scratch' }),
  s('notes', { folder: 'C:/proj/notes' }),
];

type StripProps = React.ComponentProps<typeof SessionsStrip>;

async function mount(
  over: Partial<StripProps> = {},
  sessions: RailSession[] = SESSIONS,
  pinnedIds: string[] = [],
  foldedIds: string[] = []
): Promise<HTMLElement> {
  let host = document.body.querySelector<HTMLElement>('[data-test-host]');
  if (!root || !host) {
    host = document.createElement('div');
    host.dataset.testHost = '';
    document.body.appendChild(host);
    root = createRoot(host);
  }
  const pinned = new Set(pinnedIds);
  await act(async () => {
    root!.render(
      <SessionsStrip
        shown
        folded={new Set(foldedIds)}
        urgency={new Map()}
        projects={BOXES.map((b) => b.project)}
        order={stripOrder(sessions, BOXES, pinned)}
        calls={new Map()}
        pinned={pinned}
        onNewSession={noop}
        onFocus={noop}
        onClose={noop}
        onDiff={noop}
        onRename={noop}
        onTogglePin={noop}
        onOpenAll={noop}
        onPlace={noop}
        onReorder={noop}
        {...over}
      />
    );
  });
  return host;
}

const by = (host: HTMLElement, sel: string, attr: string, want: string): HTMLElement =>
  Array.from(host.querySelectorAll<HTMLElement>(sel)).find((el) => el.getAttribute(attr) === want)!;
const pill = (host: HTMLElement, id: string): HTMLElement =>
  by(host, '[data-strip-pill]', 'data-strip-pill', id);
const project = (host: HTMLElement, key: string): HTMLElement =>
  by(host, '[data-strip-project]', 'data-strip-project', key);
const menu = (host: HTMLElement): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-testid="strip-menu"]');
const items = (host: HTMLElement): HTMLElement[] =>
  Array.from(menu(host)?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
const item = (host: HTMLElement, id: string): HTMLElement =>
  by(host, '[data-group-menu-item]', 'data-group-menu-item', id);
const labels = (host: HTMLElement): string[] => items(host).map((el) => el.textContent ?? '');

async function rightClick(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })
    );
  });
}
async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    el.click();
  });
}
async function type(field: HTMLInputElement, text: string): Promise<void> {
  // through the prototype setter: assigning `.value` skips React's value tracker
  const valueProp = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  await act(async () => {
    valueProp.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function press(el: Element, key: string): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

describe('right-click on a session', () => {
  it('lists the session’s actions, and nothing about order', async () => {
    const host = await mount();
    await rightClick(pill(host, 'scratch'));
    // (the tick on the choice in force is decoration; `aria-checked` says it)
    expect(labels(host).map((l) => l.replace('✓', ''))).toEqual([
      i18next.t('rail.menuDiff'),
      i18next.t('editor.openFolder'),
      i18next.t('rail.menuRename'),
      i18next.t('rail.menuPin'),
      i18next.t('rail.menuCopyId'),
      i18next.t('rail.menuCopyResume'),
      i18next.t('rail.menuClose'),
    ]);
    // order is by dragging: no "Move up" / "Move down" here
    expect(menu(host)!.textContent).not.toContain('Move up');
    expect(menu(host)!.getAttribute('aria-label')).toBe(
      i18next.t('rail.menuLabel', { title: 'scratch' })
    );
  });

  it('Close session closes THAT session, and no other', async () => {
    const closed: string[] = [];
    const host = await mount({ onClose: (id) => closed.push(id) });
    await rightClick(pill(host, 'notes'));
    await click(item(host, 'close'));
    expect(closed).toEqual(['notes']);
    expect(menu(host)).toBeNull();
  });

  it('the menu follows the session it was opened on, not the one opened before', async () => {
    const closed: string[] = [];
    const host = await mount({ onClose: (id) => closed.push(id) });
    await rightClick(pill(host, 'scratch'));
    await rightClick(pill(host, 'notes'));
    expect(host.querySelectorAll('[data-testid="strip-menu"]')).toHaveLength(1);
    await click(item(host, 'close'));
    expect(closed).toEqual(['notes']);
  });

  it('opens changes, and pins — and offers Unpin for one already pinned', async () => {
    const said: string[] = [];
    const host = await mount(
      {
        onDiff: (x) => said.push(`diff:${x.id}`),
        onTogglePin: (id) => said.push(`pin:${id}`),
      },
      SESSIONS,
      ['notes']
    );
    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'diff'));
    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'pin'));
    expect(said).toEqual(['diff:scratch', 'pin:scratch']);

    await rightClick(pill(host, 'notes'));
    expect(item(host, 'pin').textContent).toBe(i18next.t('rail.menuUnpin'));
  });

  it('Mark as seen: there for a crash, which it takes out of the counts, and not for an approval', async () => {
    const seen: number[] = [];
    (window as unknown as { switchboard: unknown }).switchboard = { events: { seen: (id: number) => seen.push(id) } };
    sessionStore.setSessions(SESSIONS);
    sessionStore.mapLiveToCard('live-scratch', 'scratch');
    sessionStore.mapLiveToCard('live-notes', 'notes');
    sessionStore.setEvents([
      { id: 5, sessionId: 'live-scratch', kind: 'crashed', at: '2026-12-30T10:00:00.000Z' },
      { id: 6, sessionId: 'live-notes', kind: 'needs-permission', at: '2026-12-30T10:00:00.000Z' },
    ]);
    try {
      const host = await mount();
      await rightClick(pill(host, 'notes'));
      expect(labels(host)).not.toContain(i18next.t('rail.menuSeen'));
      await rightClick(pill(host, 'scratch'));
      await click(items(host).find((el) => el.textContent === i18next.t('rail.menuSeen'))!);
      expect(seen).toEqual([5]);
    } finally {
      sessionStore.setEvents([]);
      sessionStore.setSessions([]);
      delete (window as unknown as { switchboard?: unknown }).switchboard;
    }
  });

  it('dims Rename for a session that never started', async () => {
    // main has no record of such a card, and declines the write: an item that is
    // offered and then silently does nothing is the thing to avoid
    const said: string[] = [];
    const host = await mount({ onRename: () => said.push('rename') }, [
      ...SESSIONS,
      s('dud', { status: 'not-started', folder: 'C:/proj/dud' }),
    ]);
    await rightClick(pill(host, 'dud'));
    expect(item(host, 'rename').getAttribute('aria-disabled')).toBe('true');
    await click(item(host, 'rename'));
    expect(said).toEqual([]);
    expect(host.querySelector('[data-strip-rename]')).toBeNull();
    // closing one is still allowed
    expect(item(host, 'close').getAttribute('aria-disabled')).toBe('false');
  });

  it('Escape closes the menu and puts the keyboard back on the pill', async () => {
    const host = await mount();
    await rightClick(pill(host, 'scratch'));
    await press(items(host)[0], 'Escape');
    expect(menu(host)).toBeNull();
    expect(document.activeElement).toBe(pill(host, 'scratch'));
  });
});

describe('renaming a session from the menu', () => {
  it('a pill is replaced by a box holding its name; Enter commits it trimmed', async () => {
    const renames: Array<[string, string]> = [];
    const host = await mount({ onRename: (id, name) => renames.push([id, name]) });
    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'rename'));

    const box = host.querySelector<HTMLElement>('[data-strip-rename="scratch"]')!;
    const field = box.querySelector<HTMLInputElement>('input')!;
    expect(field.value).toBe('scratch');
    await type(field, '  scratchpad  ');
    await press(field, 'Enter');
    expect(renames).toEqual([['scratch', 'scratchpad']]);
    expect(host.querySelector('[data-strip-rename]')).toBeNull();
    expect(pill(host, 'scratch')).toBeTruthy();
  });

  it('a blank name is not a rename, and Escape leaves the name that was there', async () => {
    const renames: Array<[string, string]> = [];
    const host = await mount({ onRename: (id, name) => renames.push([id, name]) });
    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'rename'));
    let field = host.querySelector<HTMLInputElement>('[data-strip-rename] input')!;
    await type(field, '   ');
    await press(field, 'Enter');
    expect(renames).toEqual([]);
    expect(host.querySelector('[data-strip-rename]')).toBeNull();

    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'rename'));
    field = host.querySelector<HTMLInputElement>('[data-strip-rename] input')!;
    await type(field, 'never mind');
    await press(field, 'Escape');
    expect(renames).toEqual([]);
    expect(host.querySelector('[data-strip-rename]')).toBeNull();
  });

  it('a row in an open list is renamed in place, and its list stays open', async () => {
    // the door a double-click cannot be here: the first click of one goes to
    // the session and closes the list
    const renames: Array<[string, string]> = [];
    const host = await mount({ onRename: (id, name) => renames.push([id, name]) });
    await click(project(host, BACK).querySelector<HTMLElement>('[data-strip-project-open]')!);
    const rows = Array.from(host.querySelectorAll<HTMLElement>('[data-strip-list] .rail-row'));
    await rightClick(rows[1]);
    await click(item(host, 'rename'));

    expect(host.querySelector('[data-strip-list]')).not.toBeNull();
    const field = host.querySelector<HTMLInputElement>('[data-strip-list] .rail-row input')!;
    expect(field.value).toBe('worker');
    await type(field, 'queue');
    await press(field, 'Enter');
    expect(renames).toEqual([['worker', 'queue']]);
    expect(host.querySelector('[data-strip-list]')).not.toBeNull();
    expect(host.querySelector('[data-strip-list] .rail-row input')).toBeNull();
  });

  it('Escape in a row’s rename box ends the edit and leaves the list open', async () => {
    const host = await mount();
    await click(project(host, BACK).querySelector<HTMLElement>('[data-strip-project-open]')!);
    await rightClick(host.querySelector<HTMLElement>('[data-strip-list] .rail-row')!);
    await click(item(host, 'rename'));
    const field = host.querySelector<HTMLInputElement>('[data-strip-list] .rail-row input')!;
    await press(field, 'Escape');
    expect(host.querySelector('[data-strip-list] .rail-row input')).toBeNull();
    expect(host.querySelector('[data-strip-list]')).not.toBeNull();
  });
});

describe('right-click on a project', () => {
  it('Open all brings back only what is folded away, and is dimmed when nothing is', async () => {
    // ...and it is the one thing the menu has beside + PM…: renaming, colouring and removing a
    // project are in the list on the left and in its own settings.
    // A session on screen, or behind a tab you can see, is not something to
    // "open": asking the grid to expand a tabbed card pulls it out of its stack
    const opened: string[] = [];
    const over: Partial<StripProps> = { onOpenAll: (ids) => opened.push(ids.join(',')) };
    const host = await mount(over, SESSIONS, [], ['worker']);
    await rightClick(project(host, BACK));
    expect(items(host).map((el) => el.getAttribute('data-group-menu-item'))).toEqual(['open-all']);
    expect(menu(host)!.getAttribute('aria-label')).toBe(i18next.t('projects.menuLabel', { name: 'Backend' }));
    await click(item(host, 'open-all'));
    expect(opened).toEqual(['worker']);

    await mount(over, SESSIONS, [], []);
    await rightClick(project(host, BACK));
    expect(item(host, 'open-all').getAttribute('aria-disabled')).toBe('true');
    await click(item(host, 'open-all'));
    expect(opened).toEqual(['worker']);
  });

  it('+ PM… is there when a PM can be added, for that project (issue 2352)', async () => {
    const asked: string[] = [];
    const host = await mount({ onAddPm: (id) => asked.push(id) });
    await rightClick(project(host, BACK));
    expect(items(host).map((el) => el.getAttribute('data-group-menu-item'))).toEqual(['open-all', 'add-pm']);
    await click(item(host, 'add-pm'));
    expect(asked).toEqual([BACK]);
  });

  it('Pause all and Stop all, for a project with more than one PM at work (issue 2353)', async () => {
    const said: unknown[] = [];
    const w = window as unknown as { switchboard?: unknown };
    w.switchboard = { pm: { controlProject: (...a: unknown[]) => (said.push(a), Promise.resolve({ ok: true, done: [], left: [], refused: [], asked: 0 })) } };
    const pms = ['pm-a', 'pm-b'];
    const template = { id: 'code', name: 'Code', stages: ['Queued', 'Done'] };
    for (const cardId of pms) {
      setPmRecord({
        cardId,
        record: { cardId, past: [], job: { id: cardId, text: 'x', folder: '/r', template, atOnce: 5, overrides: {}, state: 'running', startedAt: '2026-12-27T10:00:00Z', items: [] } },
      });
    }
    const setPms = (list: string[]): void =>
      sessionStore.setProjects([{ id: BACK, name: 'Backend', color: GROUP_PALETTE[0], commonDir: '/r/.git', primaryPath: '/r', hiddenWorktrees: [], worktrees: [], pms: list }]);
    const ids = (host: HTMLElement): (string | null)[] => items(host).map((el) => el.getAttribute('data-group-menu-item'));
    try {
      setPms(['pm-a']);
      const host = await mount();
      await rightClick(project(host, BACK));
      expect(ids(host)).toEqual(['open-all']);
      await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      setPms(pms);
      await rightClick(project(host, BACK));
      expect(ids(host)).toEqual(['open-all', 'all-pause', 'all-stop']);
      await click(item(host, 'all-pause'));
      expect(said).toEqual([[BACK, 'pause']]);
    } finally {
      delete w.switchboard;
      resetPmRecordsForTest();
      sessionStore.setProjects([]);
    }
  });
});

describe('right-click on an empty part of the strip', () => {
  it('offers where the sessions are listed, and a new session', async () => {
    const host = await mount();
    await rightClick(host.querySelector<HTMLElement>('[data-strip-scroller]')!);
    expect(labels(host).map((l) => l.replace('✓', ''))).toEqual([
      i18next.t('strip.menuPlaceLeft'),
      i18next.t('strip.menuPlaceTop'),
      i18next.t('strip.menuNewSession'),
    ]);
    // the placement in force is the checked one
    expect(item(host, 'place:top').getAttribute('aria-checked')).toBe('true');
    expect(item(host, 'place:left').getAttribute('aria-checked')).toBe('false');
  });

  it('moves the list to the left, opens a session', async () => {
    const said: string[] = [];
    const host = await mount({
      onPlace: (p) => said.push(`place:${p}`),
      onNewSession: () => said.push('session'),
    });
    const line = host.querySelector<HTMLElement>('[data-strip-line]')!;
    for (const id of ['place:left', 'new-session']) {
      // the line above the row counts as an empty part of the strip too
      await rightClick(line);
      await click(item(host, id));
    }
    expect(said).toEqual(['place:left', 'session']);
  });

  it('a right-click on a pill or a project is THEIR menu, never this one as well', async () => {
    const host = await mount();
    await rightClick(pill(host, 'scratch'));
    expect(host.querySelectorAll('[data-testid="strip-menu"]')).toHaveLength(1);
    expect(item(host, 'close')).toBeTruthy();
    await rightClick(project(host, BACK));
    expect(host.querySelectorAll('[data-testid="strip-menu"]')).toHaveLength(1);
    expect(item(host, 'open-all')).toBeTruthy();
  });
});

describe('a right-click is only a right-click', () => {
  it('does not also go to the session, on a pill or on a row', async () => {
    const focused: string[] = [];
    const host = await mount({ onFocus: (id) => focused.push(id) });
    await rightClick(pill(host, 'scratch'));
    await click(project(host, BACK).querySelector<HTMLElement>('[data-strip-project-open]')!);
    await rightClick(host.querySelector<HTMLElement>('[data-strip-list] .rail-row')!);
    expect(focused).toEqual([]);
    // …and the list the row is in is still open under its menu
    expect(host.querySelector('[data-strip-list]')).not.toBeNull();
  });

  it('inside a rename box it is left to the edit menu', async () => {
    // a text box owes its user Cut / Copy / Paste before it owes anyone ours
    const host = await mount();
    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'rename'));
    const field = host.querySelector<HTMLInputElement>('[data-strip-rename] input')!;
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 });
    await act(async () => {
      field.dispatchEvent(ev);
    });
    expect(ev.defaultPrevented).toBe(false);
    expect(menu(host)).toBeNull();
  });

  it('on an open list’s own heading it opens nothing, rather than the strip’s menu over the list', async () => {
    const host = await mount();
    await click(project(host, BACK).querySelector<HTMLElement>('[data-strip-project-open]')!);
    await rightClick(host.querySelector<HTMLElement>('[data-strip-list-head]')!);
    expect(menu(host)).toBeNull();
  });
});

describe('nothing outlives what it was about', () => {
  it('a menu is dropped when its session goes, and does not come back with it', async () => {
    const host = await mount();
    await rightClick(pill(host, 'scratch'));
    expect(menu(host)).not.toBeNull();
    await mount({}, SESSIONS.filter((x) => x.id !== 'scratch'));
    expect(menu(host)).toBeNull();
    // the session is back (or one with its id is): the old menu must not be
    await mount();
    expect(menu(host)).toBeNull();
  });

  it('a rename box is dropped when its pill goes, and stays dropped', async () => {
    // Kept, the box would reappear with the keyboard in it the moment the session
    // was back, in the middle of other typing.
    const renames: Array<[string, string]> = [];
    const onRename = (id: string, name: string): void => void renames.push([id, name]);
    const host = await mount({ onRename });
    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'rename'));
    expect(host.querySelector('[data-strip-rename]')).not.toBeNull();

    await mount({ onRename }, SESSIONS.filter((x) => x.id !== 'scratch'));
    expect(host.querySelector('[data-strip-rename]')).toBeNull();

    await mount({ onRename });
    expect(host.querySelector('[data-strip-rename]')).toBeNull();
    expect(pill(host, 'scratch')).toBeTruthy();
    expect(renames).toEqual([]);
  });

  it('a row’s rename box goes with its list, and is not waiting when the list reopens', async () => {
    const host = await mount();
    const opener = project(host, BACK).querySelector<HTMLElement>('[data-strip-project-open]')!;
    await click(opener);
    await rightClick(host.querySelector<HTMLElement>('[data-strip-list] .rail-row')!);
    await click(item(host, 'rename'));
    expect(host.querySelector('[data-strip-list] .rail-row input')).not.toBeNull();

    await click(host.querySelector<HTMLElement>('[data-strip-line]')!); // away: the list closes
    expect(host.querySelector('[data-strip-list]')).toBeNull();
    await click(opener);
    expect(host.querySelector('[data-strip-list] .rail-row input')).toBeNull();
  });

  it('clicking away from a rename box keeps the old name', async () => {
    const renames: Array<[string, string]> = [];
    const host = await mount({ onRename: (id, name) => renames.push([id, name]) });
    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'rename'));
    const field = host.querySelector<HTMLInputElement>('[data-strip-rename] input')!;
    await type(field, 'half a name');
    await act(async () => {
      field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(renames).toEqual([]);
    expect(host.querySelector('[data-strip-rename]')).toBeNull();
  });
});

describe('the keyboard goes back to what was acted on', () => {
  it('after a pin, which re-sorts the pills under it', async () => {
    const host = await mount();
    await rightClick(pill(host, 'notes'));
    await click(item(host, 'pin'));
    // the pin lands: the pill is now first, a different element in a new place
    await mount({}, SESSIONS, ['notes']);
    expect(document.activeElement).toBe(pill(host, 'notes'));
  });

  it('after a rename ends', async () => {
    const host = await mount();
    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'rename'));
    await press(host.querySelector<HTMLInputElement>('[data-strip-rename] input')!, 'Escape');
    expect(document.activeElement).toBe(pill(host, 'scratch'));
  });

  it('to the project, after Open all', async () => {
    const host = await mount({}, SESSIONS, [], ['worker']);
    await rightClick(project(host, BACK));
    await click(item(host, 'open-all'));
    await mount();
    expect(document.activeElement).toBe(project(host, BACK).querySelector('[data-strip-project-open]'));
  });

  it('Enter in a rename box is consumed, so it cannot also press what gets the keyboard next', async () => {
    // Found in the real app: ending the edit hands the keyboard to a button
    // while Enter is still going down, and a real browser then "clicks" a button
    // that is focused when the keypress completes. jsdom does not synthesize that
    // click, so what can be pinned here is the cause: the keydown must be
    // cancelled.
    const host = await mount();
    const enter = (): KeyboardEvent =>
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });

    await rightClick(pill(host, 'scratch'));
    await click(item(host, 'rename'));
    const pillKey = enter();
    await act(async () => {
      host.querySelector<HTMLInputElement>('[data-strip-rename] input')!.dispatchEvent(pillKey);
    });
    expect(pillKey.defaultPrevented).toBe(true);

    // the same for a row in a list, where the "click" would mean "go to this
    // session" and close the list
    await click(project(host, BACK).querySelector<HTMLElement>('[data-strip-project-open]')!);
    await rightClick(host.querySelector<HTMLElement>('[data-strip-list] .rail-row')!);
    await click(item(host, 'rename'));
    const rowKey = enter();
    await act(async () => {
      host.querySelector<HTMLInputElement>('[data-strip-list] .rail-row input')!.dispatchEvent(rowKey);
    });
    expect(rowKey.defaultPrevented).toBe(true);
  });

  it('but not when the menu was dismissed by clicking somewhere else', async () => {
    // the click chose where the keyboard goes; taking it back would be rude
    const host = await mount();
    await rightClick(pill(host, 'scratch'));
    const elsewhere = host.querySelector<HTMLElement>('[data-strip-add-session]')!;
    elsewhere.focus();
    await act(async () => {
      window.dispatchEvent(new Event('pointerdown'));
    });
    expect(menu(host)).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });
});
