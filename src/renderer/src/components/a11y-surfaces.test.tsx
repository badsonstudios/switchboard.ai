// @vitest-environment jsdom
// The a11y contract of the four surfaces #197 swept, as an executable claim.
//
// The defect was one shape repeated: a `div` with an `onClick`, no role, no
// accessible name and no way in from the keyboard. #174 fixed it in the feed
// and set the rule the sweep follows — a REAL button on the thing being
// operated, the container kept as a role-less mouse convenience, honest roles
// only where they are true. What rots is the next edit to any of these files
// quietly turning a control back into a div, so the assertions below go through
// the real components and read the contract off the DOM.
//
// The events panel's two NOTICES (#314) are here for the same reason under a
// different defect: not a control that lost its role, but a message that arrives
// with nobody told about it. Same file because it is the same question — what
// does this DOM actually promise a screen reader.
//
// The tab strip is the one surface not here: it lives inside SessionGrid, whose
// tree is a live dockview, so its semantics are covered by `tabstrip-keys` (the
// decisions) and by e2e (the roles and the walk, in a real window).
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import en from '../../../shared/i18n/locales/en.json';
import { SessionsRail } from './SessionsRail';
import { EventsPanel } from './EventsPanel';
import { uiDelete } from '../lib/ui-state';
import { RailProject, RailSession, EventDto } from '../model/types';
import { V2 } from './events-panel-test-props';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

/** mount a tree and hand back the host element */
async function mount(tree: React.ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(tree);
  });
  return host;
}

const noop = (): void => {};

const sessions: RailSession[] = [
  { id: 'c1', title: 'switchboard', status: 'working' },
  { id: 'c2', title: 'brainharbor', status: 'needs-permission' },
  { id: 'c3', title: 'loose one', status: 'idle', taskLabel: 'refactor the parser' },
];
/** a project with a PM session and one the PM started */
const project: RailProject = {
  id: 'p1',
  name: 'Work',
  color: 'var(--status-working)',
  commonDir: '/work/.git',
  primaryPath: '/work',
  hiddenWorktrees: [],
  worktrees: null,
  pm: 'pm',
};
const inProject: RailSession[] = [
  { id: 'pm', title: 'boss', status: 'idle' },
  { id: 'w1', title: 'worker', status: 'idle' },
];

/** the rail with the shared fixture, overridable where a test needs it to be */
function rail(
  over: {
    sessions?: RailSession[];
    withProject?: boolean;
    selectedId?: string | null;
  } = {}
): React.JSX.Element {
  return (
    <SessionsRail
      sessions={over.sessions ?? (over.withProject ? [...inProject, ...sessions] : sessions)}
      projects={over.withProject ? [project] : []}
      projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop }}
      starters={new Map(over.withProject ? [['w1', 'pm']] : [])}
      needing={new Set<string>()}
      selectedId={'selectedId' in over ? (over.selectedId ?? null) : 'c1'}
      palette={['var(--status-working)', 'var(--status-crashed)']}
      onRename={noop}
      onFocus={noop}
      onDiff={noop}
      onClose={noop}
      pinned={new Set()}
      onTogglePin={noop}
        plainOrder={[]}
        onReorder={noop}
    />
  );
}

async function mountRail(selectedId: string | null = 'c1'): Promise<HTMLElement> {
  return mount(rail({ selectedId }));
}

const events: EventDto[] = [
  { id: 1, sessionId: 'live-1', kind: 'needs-permission', at: '2026-08-04T10:00:00.000Z' },
  { id: 2, sessionId: 'live-3', kind: 'done', at: '2026-08-04T10:01:00.000Z' },
];

async function mountEvents(): Promise<HTMLElement> {
  return mount(
    <EventsPanel
      {...V2}
      sessions={[
        { ...sessions[0], liveId: 'live-1' },
        { ...sessions[2], liveId: 'live-3' },
      ]}
      events={events}
      queueEvents={events}
      visited={new Set<number>()}
      onFocus={noop}
      onVisit={noop}
      queueBinding="Ctrl+Space"
    />
  );
}

/** every element the DOM says can be focused, in document order */
function focusables(host: HTMLElement): HTMLElement[] {
  return Array.from(
    host.querySelectorAll<HTMLElement>('button, [href], input, [tabindex]:not([tabindex="-1"])')
  );
}

/** the accessible name, to the depth these components actually use */
function name(el: HTMLElement): string {
  return (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
}

beforeAll(async () => {
  await initI18nForTests();
});

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  // the rail persists what is folded through ui-state, and the module-level
  // cache outlives a test — one collapse would silently reorder every row the
  // tests after it look at
  uiDelete(['railCollapsed', 'railWidth']);
  (window as unknown as { switchboard: unknown }).switchboard = {
    events: { ack: () => Promise.resolve(), dismiss: () => Promise.resolve() },
  };
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
});

describe('sessions rail rows (issue 197)', () => {
  it('gives every row a real button carrying its name AND its state', async () => {
    const host = await mountRail();
    const rows = Array.from(host.querySelectorAll<HTMLElement>('[data-rail-open]'));
    expect(rows).toHaveLength(sessions.length);
    for (const r of rows) expect(r.tagName).toBe('BUTTON');

    // the state used to live only in a decorative glyph, where no screen
    // reader would ever have read it
    expect(name(rows[0])).toBe('switchboard — working');
    expect(name(rows[1])).toBe('brainharbor — Wants permission to run');
  });

  it("keeps the row's own second line inside its accessible name", async () => {
    // aria-label REPLACES the contents, so a task label that is not folded in
    // here is readable to the eye and to nobody else
    const host = await mountRail();
    const rows = Array.from(host.querySelectorAll<HTMLElement>('[data-rail-open]'));
    expect(name(rows[2])).toBe('loose one — refactor the parser, calm');
  });

  it('marks the row the grid is showing with aria-current, and only that one', async () => {
    const host = await mountRail('c2');
    const current = host.querySelectorAll('[data-rail-open][aria-current="true"]');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('data-rail-open')).toBe('c2');
  });

  it('leaves nothing but the row button and its ✕ in the tab order of a row', async () => {
    // the status glyph and the accent bar are decoration; if either ever grows
    // a tabindex it is a stop that announces nothing
    const host = await mountRail();
    const row = host.querySelector<HTMLElement>('.rail-row')!;
    const stops = focusables(row);
    expect(stops.map((s) => s.className)).toEqual(['rail-row-open', 'rail-x']);
    expect(name(stops[1])).toBe(en.rail.closeSession);
  });

  // #1293: the status glyph became the AI's icon in a status ring. It is no
  // longer pure decoration — it says one fact the row button's name does not,
  // which AI the session is on — so it is an IMAGE with a name, and the
  // pieces inside it (the ring, the icon) are what stay hidden.
  it('names the AI badge as an image, and hides the ring and the icon inside it', async () => {
    const host = await mountRail();
    const row = host.querySelectorAll<HTMLElement>('.rail-row')[2];
    const badge = row.querySelector<HTMLElement>('.ai-badge');
    expect(badge).not.toBeNull();
    expect(badge!.getAttribute('role')).toBe('img');
    // "<AI>, <status>": both facts, in words
    expect(badge!.getAttribute('aria-label')).toMatch(/, /);
    for (const inner of badge!.querySelectorAll('*')) {
      expect(inner.getAttribute('aria-hidden')).toBe('true');
    }
    // and it stays OUT of the row button, whose name is the session's own
    expect(row.querySelector('.rail-row-open .ai-badge')).toBeNull();
  });

  it('makes a project’s arrow a disclosure that says which body it opens', async () => {
    const host = await mount(rail({ withProject: true }));
    const toggle = host.querySelector<HTMLElement>('[data-project-toggle]')!;
    expect(toggle.tagName).toBe('BUTTON');
    expect(name(toggle)).toContain('Work');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    // the reference must resolve — a dangling aria-controls is worse than none
    const body = (): HTMLElement | null => host.querySelector(`[id="${toggle.getAttribute('aria-controls')!}"]`);
    expect(body()).not.toBeNull();

    // ...and folded too, with nothing inside it a tab stop
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(body()!.hidden).toBe(true);
    expect(focusables(body()!)).toHaveLength(0);
  });

  it('opens a walkable menu on contextmenu and puts focus in it', async () => {
    // contextmenu is what Shift+F10 and the ContextMenu key fire, so this IS
    // the keyboard path to the rail's diff / rename / close / policy commands
    const host = await mountRail();
    const row = host.querySelector<HTMLElement>('.rail-row')!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });

    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu).not.toBeNull();
    expect(menu.getAttribute('aria-label')).toBe('Actions for switchboard');

    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
    expect(items.length).toBeGreaterThan(3);
    for (const i of items) expect(i.tagName).toBe('BUTTON'); // Enter/Space for free
    expect(document.activeElement).toBe(items[0]);
  });

  it('walks the menu with the arrows and wraps at both ends', async () => {
    const host = await mountRail();
    const row = host.querySelector<HTMLElement>('.rail-row')!;
    await act(async () => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'));
    const key = async (k: string): Promise<void> => {
      await act(async () => {
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      });
    };

    await key('ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    await key('End');
    expect(document.activeElement).toBe(items[items.length - 1]);
    await key('ArrowDown'); // a closed ring, not a dead key
    expect(document.activeElement).toBe(items[0]);
    await key('ArrowUp');
    expect(document.activeElement).toBe(items[items.length - 1]);
    await key('Home');
    expect(document.activeElement).toBe(items[0]);
  });

  it('hands focus back to the row when Escape closes the menu', async () => {
    const host = await mountRail();
    const opener = host.querySelector<HTMLElement>('[data-rail-open]')!;
    opener.focus();
    await act(async () => {
      opener.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[role="menu"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});

describe('the live region of the list (issue 253)', () => {
  it('carries a live region from the first frame, empty until something moves', async () => {
    // one that is INSERTED already holding its text is announced by almost
    // nothing (#222) — so the region has to pre-date the words
    const host = await mountRail();
    const live = host.querySelector<HTMLElement>('[role="status"]');
    expect(live).not.toBeNull();
    expect(live!.textContent).toBe('');
  });

});

describe('events panel rows (issue 197)', () => {
  it('is a real list of real buttons', async () => {
    const host = await mountEvents();
    const list = host.querySelector<HTMLElement>('[role="list"]')!;
    // labelled BY the panel's own heading, not by a second copy of the word
    const labelledBy = list.getAttribute('aria-labelledby')!;
    expect(host.querySelector(`[id="${labelledBy}"]`)?.textContent).toBe(en.events.eyebrow);
    expect(list.querySelectorAll('[role="listitem"]')).toHaveLength(events.length);

    const opens = Array.from(host.querySelectorAll<HTMLElement>('[data-event-open]'));
    expect(opens).toHaveLength(events.length);
    for (const o of opens) expect(o.tagName).toBe('BUTTON');
  });

  it("names each row with the whole event, not just the session's title", async () => {
    const host = await mountEvents();
    const first = host.querySelector<HTMLElement>('[data-event-open]')!;
    expect(name(first)).toContain('switchboard');
    expect(name(first)).toContain(en.status['needs-permission']);
  });

  it('keeps Dismiss reachable — a sibling of the open button, not inside it', async () => {
    // nested inside, it would have been unreachable by keyboard AND invisible
    // to a screen reader, since a button takes presentational children
    const host = await mountEvents();
    const row = host.querySelector<HTMLElement>('[role="listitem"]')!;
    const open = row.querySelector<HTMLElement>('[data-event-open]')!;
    const dismiss = row.querySelector<HTMLElement>('.event-dismiss')!;

    expect(dismiss.tagName).toBe('BUTTON');
    expect(open.contains(dismiss)).toBe(false);
    expect(focusables(row).map((f) => f.className)).toEqual(['event-open', 'event-dismiss']);
  });

  it('opens the session from the keyboard, and counts that as a visit', async () => {
    // the row's click already did both; the point is that the BUTTON does too,
    // so Enter is not a lesser gesture than a click
    const focused: string[] = [];
    const visited: number[] = [];
    await mount(
      <EventsPanel
        {...V2}
        sessions={[{ ...sessions[0], liveId: 'live-1' }]}
        events={[events[0]]}
        queueEvents={[events[0]]}
        visited={new Set<number>()}
        onFocus={(id) => focused.push(id)}
        onVisit={(id) => visited.push(id)}
        queueBinding="Ctrl+Space"
      />
    );
    const open = document.querySelector<HTMLElement>('[data-event-open]')!;
    await act(async () => open.click()); // what Enter on a button does

    expect(focused).toEqual(['c1']);
    expect(visited).toEqual([1]);
  });
});

describe('events panel notices (issue 314)', () => {
  // Neither notice is reached by navigating anywhere: both are pushed into a
  // panel already on screen, long after mount — the update one when a dialog
  // closes or a handshake resolves, the reconnect one when a monitor comes
  // back. Without a live region a screen-reader user is simply never told.
  // #260 gave the update notice the pair and left the older reconnect offer
  // alone; #314 closes that gap, so this block reads the contract off BOTH and
  // keeps them one idiom rather than two.
  const live = (host: HTMLElement): HTMLElement[] =>
    Array.from(host.querySelectorAll<HTMLElement>('[role="status"]'));

  it('announces the reconnect offer, on the message rather than the buttons', async () => {
    const host = await mount(
      <EventsPanel
        {...V2}
        sessions={[]}
        events={[]}
        queueEvents={[]}
        visited={new Set<number>()}
        onFocus={noop}
        onVisit={noop}
        queueBinding="Ctrl+Space"
        reconnectOffer
        onRestoreLayout={noop}
        onDismissOffer={noop}
      />
    );
    const regions = live(host);
    expect(regions).toHaveLength(1);
    const [region] = regions;
    expect(region.getAttribute('aria-live')).toBe('polite');
    // the OFFER, not the controls: a region wrapping the buttons would read
    // "Restore Not now" every time the box changed
    expect(region.textContent).toBe(en.events.reconnectOffer);
    expect(region.querySelector('button')).toBeNull();
  });

  for (const kind of ['installed', 'available'] as const) {
    it(`gives the ${kind} update notice the same pair`, async () => {
      const host = await mount(
        <EventsPanel
          {...V2}
          sessions={[]}
          events={[]}
          queueEvents={[]}
          visited={new Set<number>()}
          onFocus={noop}
          onVisit={noop}
          queueBinding="Ctrl+Space"
          updateNotice={{ kind, version: '0.2.0' }}
          onUpdateNow={noop}
          onDismissUpdateNotice={noop}
        />
      );
      const regions = live(host);
      expect(regions).toHaveLength(1);
      expect(regions[0].getAttribute('aria-live')).toBe('polite');
      expect(regions[0].textContent).toContain('0.2.0');
      expect(regions[0].querySelector('button')).toBeNull();
    });
  }

  it('says nothing when there is nothing to say', async () => {
    // a live region that is always mounted and always empty is noise waiting
    // to happen; these are conditional, and that is the point
    const host = await mountEvents();
    expect(live(host)).toHaveLength(0);
  });
});

