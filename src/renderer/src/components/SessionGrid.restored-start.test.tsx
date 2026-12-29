// @vitest-environment jsdom
// Issue 2040 — after a relaunch, restored cards start a few at a time.
//
// The queue's own rules are `lib/start-queue.test.ts`. This is the card's half:
// a restored card whose turn has not come says so plainly and does not call
// `sessions:create`; Start now, or opening the card (it becomes the active
// panel), starts it at once; the card the user is looking at never waits.
//
// The scaffolding is `SessionGrid.mode.test.tsx`'s: the card only exists inside
// the grid's registered component.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionStore } from '../store/session-store';
import { registerBuiltinContributions } from '../bootstrap';
import { rendererRegistry } from '../extensibility/registry-instance';
import type { IDockviewPanelProps } from 'dockview-react';
import { SessionGrid, keepClosed, putPmAway, startOffScreen, type CardParams } from './SessionGrid';
import { loadPresentation, persistablePresentation } from '../lib/presentation';
import { restoredStarts, START_BATCH } from '../lib/start-queue';
import { wakeCard } from '../lib/wake-cards';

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

/** the cards `sessions.create` was asked to start, in order */
let created: string[];
/** the live session a card gets, when it is not its first one */
let liveIds: Record<string, string>;
let dropped: string[];
/** the conversation of a live session, as main holds it */
let blocksOf: Record<string, unknown[]>;
let exited: Set<(e: { sessionId: string; code: number }) => void>;

function installBridge(): void {
  created = [];
  liveIds = {};
  dropped = [];
  blocksOf = {};
  exited = new Set();
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      create: (opts: { cardId: string }) => {
        created.push(opts.cardId);
        return Promise.resolve({
          id: liveIds[opts.cardId] ?? `live-${opts.cardId}`,
          identity: { accentColor: 'var(--faint)' },
          autonomy: 'ask',
          status: 'idle',
          transport: 'stream',
        });
      },
      standingGrants: () => Promise.resolve({ allowAll: false, files: [] }),
      onStandingGrants: () => off,
      setAutonomy: () => Promise.resolve(),
      setTaskLabel: () => Promise.resolve(),
      decidePermission: () => Promise.resolve(),
      allowAllSession: () => Promise.resolve(),
      closeCard: () => Promise.resolve(),
      dropLive: (cardId: string) => {
        dropped.push(cardId);
        return Promise.resolve();
      },
      pendingPermissions: () => Promise.resolve([]),
      onExited: (cb: (e: { sessionId: string; code: number }) => void) => {
        exited.add(cb);
        return () => void exited.delete(cb);
      },
      onUsage: () => off,
      currentModel: () => Promise.resolve(null),
      onModel: () => off,
      currentMode: () => Promise.resolve(null),
      onMode: () => off,
      onStatus: () => off,
      onPermissionRequest: () => off,
      onPermissionResolved: () => off,
    },
    transcripts: { binding: () => Promise.resolve(null), blocks: (id: string) => Promise.resolve(blocksOf[id] ?? []) },
    git: { status: () => Promise.resolve(null) },
  };
}

/** the card's "it became the active panel" listener, to fire by hand */
let fireActive: ((e: { isActive: boolean }) => void) | null;

function panelProps(cardId: string, isActive: boolean): IDockviewPanelProps<CardParams> {
  return {
    api: {
      id: `session-${cardId}`,
      title: 'acme',
      isVisible: true,
      isActive,
      location: { type: 'grid' },
      onDidVisibilityChange: () => disposable,
      onDidLocationChange: () => disposable,
      onDidGroupChange: () => disposable,
      onDidActiveChange: (cb: (e: { isActive: boolean }) => void) => {
        fireActive = cb;
        return disposable;
      },
      updateParameters: off,
    },
    containerApi: { getPanel: () => undefined, removePanel: off },
    params: { cardId, folder: 'C:\\Projects\\acme', title: 'acme' },
  } as unknown as IDockviewPanelProps<CardParams>;
}

let root: Root | null = null;
let host: HTMLElement;
let seq = 0;

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mountCard(cardId: string, isActive = false): Promise<void> {
  await act(async () => {
    root!.render(React.createElement(components.sessionCard, panelProps(cardId, isActive)));
  });
  await flush();
}

/**
 * A relaunch that restored `cardId` behind a full set of slots: the other
 * restored cards are starting and main has not answered them.
 */
function restoredBehindFullSlots(cardId: string): void {
  const ahead = Array.from({ length: START_BATCH }, () => `ahead-${++seq}`);
  restoredStarts.hold([...ahead, cardId]);
  for (const id of ahead) restoredStarts.request(id, () => new Promise(() => {}));
}

const waitingPanel = (): HTMLElement | null =>
  host.querySelector<HTMLElement>('[data-testid="card-waiting-to-start"]');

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
  installBridge();
  fireActive = null;
  sessionStore.setSessions([]);
  sessionStore.initPresentation(new Map());
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root!.unmount());
  host.remove();
  root = null;
});

// Resume opens a PM session whose card is on screen and says "Session ended" (issue 2172)
describe('main opens a card’s session again', () => {
  const overlay = (): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Restart');
  const wake = async (cardId: string): Promise<void> => {
    await act(async () => {
      wakeCard({ cardId, folder: 'C:\\Projects\\acme', title: 'acme', onlyResume: false });
      await Promise.resolve();
    });
    await flush();
  };
  const ends = (sessionId: string): Promise<void> => act(async () => exited.forEach((cb) => cb({ sessionId, code: 3 })));

  it('a card built again with its workspace still says it ended: coming to look is not a Restart (issue 2252)', async () => {
    const id = `card-${++seq}`;
    await mountCard(id, true);
    await ends(`live-${id}`);
    expect(overlay()).toBeDefined();
    created = [];
    // its project leaves the screen and comes back: a new component
    await act(async () => root!.unmount());
    root = createRoot(host);
    await mountCard(id, true);
    expect(overlay()).toBeDefined();
    expect(created).toEqual([]);
    // ...nor is its turn to start coming round while its project is off screen
    await startOffScreen(id, 'acme', { folder: 'C:/acme' });
    expect(created).toEqual([]);
    // Restart is still what starts it, and that is the end of it
    await act(async () => overlay()!.click());
    await flush();
    expect(created).toEqual([id]);
    await act(async () => root!.unmount());
    root = createRoot(host);
    await mountCard(id, true);
    expect(overlay()).toBeUndefined();
  });

  it('the panel over an ended session holds the messages it never sent, to copy (issue 2155)', async () => {
    const id = `card-${++seq}`;
    const wrote: string[] = [];
    vi.stubGlobal('navigator', { clipboard: { writeText: (s: string) => (wrote.push(s), Promise.resolve()) } });
    try {
      blocksOf[`live-${id}`] = [
        { seq: 1, kind: 'user', sidechain: false, text: 'stopped long ago', notSent: true },
        { seq: 2, kind: 'user', sidechain: false, text: 'this one went' },
        { seq: 3, kind: 'user', sidechain: false, text: 'line one\nline two', notSent: true },
      ];
      await mountCard(id, true);
      expect(host.querySelector('[data-testid="card-not-sent"]')).toBeNull();
      await ends(`live-${id}`);
      await flush();
      const panel = host.querySelector('[data-testid="card-overlay"] [data-testid="card-not-sent"]');
      expect(panel?.textContent).toContain('This message was not sent:');
      expect(panel?.textContent).toContain('line one\nline two');
      expect(panel?.textContent).not.toContain('this one went');
      expect(panel?.textContent).not.toContain('stopped long ago');
      await act(async () => panel!.querySelector('button')!.click());
      expect(wrote).toEqual(['line one\nline two']);
      expect(panel!.querySelector('button')!.textContent).toBe('Copied');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('its card takes the new session over, and nothing is ended or started a third time', async () => {
    const id = `card-${++seq}`;
    await mountCard(id, true);
    await ends(`live-${id}`);
    expect(overlay()).toBeDefined();
    created = [];
    liveIds[id] = `second-${id}`;
    await wake(id);
    expect(overlay()).toBeUndefined();
    expect(sessionStore.cardIdForLive(`second-${id}`)).toBe(id);
    // what main was asked for, and the card asking for the session it now has
    expect(created).toEqual([id, id]);
    expect(dropped).toEqual([]);
    // and it is that session the card listens to
    await ends(`live-${id}`);
    expect(overlay()).toBeUndefined();
    await ends(`second-${id}`);
    expect(overlay()).toBeDefined();
  });

  it('a card that has that session already, and the card of another, are left alone', async () => {
    const id = `card-${++seq}`;
    await mountCard(id, true);
    created = [];
    await wake(id);
    expect(created).toEqual([id]);
    await ends(`live-${id}`);
    await wake(`other-${id}`);
    expect(overlay()).toBeDefined();
  });
});

// "Hand to the PM…" shows the PM's card, and showing a card starts it (issue 2259)
describe('the card work is handed to is not started by being shown', () => {
  const kept = (id: string): boolean => {
    keepClosed(id);
    const { suspended, keptClosed } = sessionStore.getPresentation(id);
    // only the user's own closing is saved
    expect(keptClosed).toBe(false);
    return suspended;
  };
  const lay = (id: string, row: object): void => sessionStore.setSessions([{ id, title: 'acme', ...row }] as never);

  it('closed, or ended before its card was looked at: shown closed, and it stays that until it is opened', async () => {
    for (const status of ['suspended', 'ended', 'crashed']) {
      const id = `card-${++seq}`;
      lay(id, { status, conversation: true });
      expect(kept(id), status).toBe(true);
      await mountCard(id, true);
      expect(host.textContent, status).toContain('Resume');
      expect(created, status).toEqual([]);
      await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Resume')!.click());
      await flush();
      expect(created, status).toEqual([id]);
      expect(sessionStore.getPresentation(id), status).toMatchObject({ suspended: false, keptClosed: false });
      created = [];
      await act(async () => root!.unmount());
      root = createRoot(host);
    }
  });

  it('closed by the user: saved with its card, so nothing starts it by showing it, until Resume (issue 2256)', async () => {
    for (const status of ['idle', 'working', 'crashed', 'ended', 'suspended']) {
      const id = `card-${++seq}`;
      lay(id, { status, conversation: true });
      putPmAway(id);
      const closed = { ladder: 'hidden', suspended: true, keptClosed: true };
      expect(sessionStore.getPresentation(id), status).toMatchObject(closed);
      // the next window
      const { map } = loadPresentation({ presentation: persistablePresentation(sessionStore.getState().presentation) });
      expect(map.get(id), status).toMatchObject(closed);
      await mountCard(id, true);
      expect(created, status).toEqual([]);
      await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Resume')!.click());
      await flush();
      expect(created, status).toEqual([id]);
      expect(sessionStore.getPresentation(id), status).toMatchObject({ suspended: false, keptClosed: false });
      created = [];
      await act(async () => root!.unmount());
      root = createRoot(host);
    }
    // nobody has written to it: there was no session to close, and its card waits for the first message
    const id = `card-${++seq}`;
    lay(id, { status: 'not-started' });
    putPmAway(id);
    expect(sessionStore.getPresentation(id)).toMatchObject({ ladder: 'hidden', suspended: false, keptClosed: false });
  });

  it('ended on screen: it goes on saying why', async () => {
    const id = `card-${++seq}`;
    await mountCard(id, true);
    await act(async () => exited.forEach((cb) => cb({ sessionId: `live-${id}`, code: 3 })));
    lay(id, { status: 'crashed', conversation: true });
    expect(kept(id)).toBe(false);
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toContain('Restart');
  });

  it('waiting its turn after a relaunch: it is starting already', async () => {
    const id = `card-${++seq}`;
    restoredBehindFullSlots(id);
    await mountCard(id);
    expect(waitingPanel()).not.toBeNull();
    lay(id, { status: 'not-started', conversation: true });
    expect(kept(id)).toBe(false);
    expect(waitingPanel()).not.toBeNull();
  });

  it('its own start under way: it runs, so it is not left marked as closed', async () => {
    const id = `card-${++seq}`;
    let answer = (): void => {};
    const { sessions } = (window as unknown as { switchboard: { sessions: { create: (o: { cardId: string }) => Promise<unknown> } } }).switchboard;
    const create = sessions.create;
    sessions.create = async (o) => {
      await new Promise<void>((go) => (answer = go));
      return create(o);
    };
    await mountCard(id, true);
    act(() => {
      lay(id, { status: 'not-started', conversation: true });
      expect(kept(id)).toBe(true);
    });
    await act(async () => answer());
    await flush();
    expect(created).toEqual([id]);
    expect(sessionStore.getPresentation(id)).toMatchObject({ suspended: false, keptClosed: false });
    // the same start, for a card that is not on screen
    const off = `card-${++seq}`;
    const start = startOffScreen(off, 'acme', { folder: 'C:/acme' });
    lay(off, { status: 'not-started', conversation: true });
    expect(kept(off)).toBe(true);
    await act(async () => answer());
    await start;
    expect(sessionStore.getPresentation(off)).toMatchObject({ suspended: false, keptClosed: false });
  });

  it('at work, never asked anything, or gone: nothing to keep closed', () => {
    const id = `card-${++seq}`;
    lay(id, { status: 'working', liveId: 'live' });
    expect(kept(id)).toBe(false);
    lay(id, { status: 'not-started' });
    expect(kept(id)).toBe(false);
    expect(kept('nobody')).toBe(false);
  });
});

describe('a restored card waits its turn, and says so (issue 2040)', () => {
  it('a restored card behind a full set of starts does not start, and says it has not started yet', async () => {
    const id = `card-${++seq}`;
    restoredBehindFullSlots(id);
    await mountCard(id);
    expect(created).not.toContain(id);
    const panel = waitingPanel();
    expect(panel).not.toBeNull();
    expect(panel!.textContent).toContain('Not started yet');
    expect(panel!.textContent).toContain('a few at a time');
  });

  it('Start now starts it at once', async () => {
    const id = `card-${++seq}`;
    restoredBehindFullSlots(id);
    await mountCard(id);
    const button = [...waitingPanel()!.querySelectorAll('button')].find((b) => b.textContent === 'Start now');
    expect(button).toBeDefined();
    await act(async () => {
      button!.click();
    });
    await flush();
    expect(created).toContain(id);
    expect(waitingPanel()).toBeNull();
  });

  it('opening it (it becomes the active panel) starts it at once', async () => {
    const id = `card-${++seq}`;
    restoredBehindFullSlots(id);
    await mountCard(id);
    expect(created).not.toContain(id);
    await act(async () => {
      fireActive?.({ isActive: true });
    });
    await flush();
    expect(created).toContain(id);
    expect(waitingPanel()).toBeNull();
  });

  it('the card the user is looking at never waits', async () => {
    const id = `card-${++seq}`;
    restoredBehindFullSlots(id);
    await mountCard(id, true);
    expect(created).toContain(id);
    expect(waitingPanel()).toBeNull();
  });

  it('a card that was not in the restored layout starts as it always has', async () => {
    const id = `card-${++seq}`;
    restoredBehindFullSlots(`someone-else-${seq}`);
    await mountCard(id);
    expect(created).toContain(id);
    expect(waitingPanel()).toBeNull();
  });
});
