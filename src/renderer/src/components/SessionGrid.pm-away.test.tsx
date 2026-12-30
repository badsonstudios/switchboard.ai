// @vitest-environment jsdom
// The board is the project's (issue 2255): a PM's card has it whether or not
// its session runs. One test per way a card can be without one, and that
// looking at the board starts nothing. The stub of the dock is
// `SessionGrid.suspended-header.test.tsx`'s; see there for why.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionStore } from '../store/session-store';
import { registerBuiltinContributions } from '../bootstrap';
import { rendererRegistry } from '../extensibility/registry-instance';
import type { IDockviewPanelProps } from 'dockview-react';
import type { PmRecord } from '../../../shared/pm';
import { resetPmRecordsForTest, setPmRecord } from '../lib/pm-records';
import { SessionGrid, type CardParams } from './SessionGrid';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let components: Record<string, React.ComponentType<IDockviewPanelProps<CardParams>>> = {};

vi.mock('dockview-react', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>();
  return {
    ...real,
    DockviewReact: (props: {
      components: Record<string, React.ComponentType<IDockviewPanelProps<CardParams>>>;
    }): null => {
      components = props.components;
      return null;
    },
  };
});

vi.mock('./TerminalPane', () => ({
  TerminalPane: (): React.JSX.Element => <div data-testid="terminal-pane" />,
}));
vi.mock('./FeedView', () => ({
  FeedView: (): React.JSX.Element => <div data-testid="feed-view" />,
}));

const off = (): void => {};
const disposable = { dispose: off };

/** how many times the card asked main to start a session */
let created: number;
/** what main says instead of starting it */
let refusal: unknown;
/** the listener for a session that ended */
let exited: ((e: { sessionId: string; code: number }) => void) | undefined;

function installBridge(): void {
  created = 0;
  refusal = undefined;
  (window as unknown as { switchboard: unknown }).switchboard = {
    pm: { setAtOnce: () => Promise.resolve(true), control: () => Promise.resolve({ ok: true }) },
    sessions: {
      create: () => {
        created += 1;
        return Promise.resolve(refusal ?? {
          id: 'live-1',
          identity: { accentColor: 'var(--accent-teal)' },
          autonomy: 'ask',
          status: 'idle',
          transport: 'pty',
        });
      },
      setTransport: () => Promise.resolve({ ok: true }),
      dropLive: () => Promise.resolve(),
      setAutonomy: () => Promise.resolve(),
      setTaskLabel: () => Promise.resolve(),
      decidePermission: () => Promise.resolve(),
      allowAllSession: () => Promise.resolve(),
      closeCard: () => Promise.resolve(),
      pendingPermissions: () => Promise.resolve([]),
      onExited: (cb: typeof exited) => ((exited = cb), off),
      onUsage: () => off,
      // which model the footer shows (#746) — push plus pull-on-mount
      currentModel: () => Promise.resolve(null),
      onModel: () => off,
      onStatus: () => off,
      onTaskLabel: () => off,
      onPermissionRequest: () => off,
      onPermissionResolved: () => off,
    },
    transcripts: { binding: () => Promise.resolve(null) },
    git: { status: () => Promise.resolve(null) },
  };
}

function panelProps(cardId: string): IDockviewPanelProps<CardParams> {
  return {
    api: {
      id: `session-${cardId}`,
      title: 'acme',
      isVisible: true,
      location: { type: 'grid' },
      onDidVisibilityChange: () => disposable,
      onDidLocationChange: () => disposable,
      onDidGroupChange: () => disposable,
      onDidActiveChange: () => disposable,
    },
    containerApi: { getPanel: () => undefined, removePanel: off },
    params: { cardId, folder: 'C:\\Projects\\acme', title: 'acme' },
  } as unknown as IDockviewPanelProps<CardParams>;
}

const AT = '2026-12-22T10:00:00.000Z';
/** a new card per test: how one ended is remembered by its id */
let card = 'c0';
let n = 0;
const pm = (): PmRecord => ({
  cardId: card,
  past: [],
  job: {
    id: 'j',
    no: 1,
    text: 'The export tickets',
    folder: '/r',
    template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'Done'] },
    atOnce: 5,
    overrides: {},
    state: 'running',
    startedAt: AT,
    items: [{ id: 'T-1', title: 'One', stage: 'Queued', history: [{ stage: 'Queued', at: AT }], sessions: [] }],
  },
});
const tabs = (): (string | undefined)[] => [...host.querySelectorAll<HTMLElement>('[data-vtab]')].map((b) => b.dataset.vtab);
const board = (): HTMLElement | null => host.querySelector('[data-pm-board] [data-pm-row="T-1"]');
const away = (): string | undefined => host.querySelector<HTMLElement>('[data-pm-away]')?.dataset.pmAway;
const overlay = (): HTMLElement | null => host.querySelector('[data-testid="card-overlay"]');
const ownTabs = ['feed', 'pm-board'];

let root: Root | null = null;
let host: HTMLElement;

async function mountCard(): Promise<void> {
  await act(async () => {
    root!.render(React.createElement(components.sessionCard, panelProps(card)));
  });
}

const click = (sel: string): Promise<void> => act(async () => host.querySelector<HTMLElement>(sel)!.click());

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
  installBridge();
  registerBuiltinContributions(rendererRegistry);
  const gridHost = document.createElement('div');
  document.body.appendChild(gridHost);
  const gridRoot = createRoot(gridHost);
  await act(async () => {
    gridRoot.render(<SessionGrid colorScheme="dark" seedPanels={0} onCardsChanged={() => {}} />);
  });
  await act(async () => gridRoot.unmount());
  gridHost.remove();
  expect(typeof components.sessionCard).toBe('function');
});

beforeEach(() => {
  card = `c${++n}`;
  installBridge();
  sessionStore.setSessions([
    { id: card, title: 'acme', accent: 'var(--accent-teal)', status: 'idle' },
  ]);
  sessionStore.initPresentation(new Map());
  sessionStore.forgetCardLiveIds(card);
  setPmRecord({ cardId: card, record: pm() });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root!.unmount());
  host.remove();
  root = null;
  resetPmRecordsForTest();
});

describe('the board without a running PM', () => {
  it('a PM that never started: its message box and the board, and what is typed is still there after a look', async () => {
    refusal = { notStarted: { reason: 'pm-idle' } };
    await mountCard();
    expect(tabs()).toEqual(ownTabs);
    expect(host.querySelector('[data-pm-first]')).not.toBeNull();
    const asked = created;
    const box = host.querySelector('textarea');
    await click('[data-vtab="pm-board"]');
    expect(board()).not.toBeNull();
    expect(away()).toBe('not-started');
    // not taken away: a first message can be on its way out of it
    expect(host.querySelector('textarea')).toBe(box);
    expect(box!.closest('[hidden]')).not.toBeNull();
    await click('[data-pm-away-go]');
    expect(board()).toBeNull();
    expect(box!.closest('[hidden]')).toBeNull();
    expect(created).toBe(asked);
  });

  it('a suspended one: the board, and Open this PM again on it starts the PM and stays on the board', async () => {
    sessionStore.setPresentation(card, { suspended: true, view: 'pm-board' });
    await mountCard();
    expect(tabs()).toEqual(ownTabs);
    expect(board()).not.toBeNull();
    expect(away()).toBe('not-running');
    expect(created).toBe(0);
    await click('[data-pm-away-go]');
    expect(created).toBe(1);
    expect(board()).not.toBeNull();
    expect(away()).toBeUndefined();
    expect(tabs().length).toBeGreaterThan(2);
  });

  it('one whose session ended: the board is not covered by what the card says of it', async () => {
    await mountCard();
    await act(async () => exited!({ sessionId: 'live-1', code: 0 }));
    expect(overlay()).not.toBeNull();
    await click('[data-vtab="pm-board"]');
    expect(board()).not.toBeNull();
    expect(overlay()).toBeNull();
    expect(away()).toBe('not-running');
    // the menu's Show the board can have left this behind, and one press must still be enough
    await act(async () => sessionStore.setPresentation(card, { suspended: true }));
    await click('[data-pm-away-go]');
    expect(created).toBe(2);
    expect(away()).toBeUndefined();
  });

  it('one that could not start: why, and the board beside it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    refusal = { notStarted: { reason: 'folder-missing', folder: 'C:/gone' } };
    await mountCard();
    expect(overlay()).not.toBeNull();
    await click('[data-vtab="pm-board"]');
    expect(board()).not.toBeNull();
    expect(overlay()!.closest('[hidden]')).not.toBeNull();
  });

  it('a session that is no PM has no such tabs', async () => {
    resetPmRecordsForTest();
    sessionStore.setPresentation(card, { suspended: true, view: 'pm-board' });
    await mountCard();
    expect(tabs()).toEqual([]);
    expect(overlay()).not.toBeNull();
  });
});
