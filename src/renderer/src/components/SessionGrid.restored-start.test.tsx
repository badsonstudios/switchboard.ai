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
import { SessionGrid, keepClosed, putPmAway, startFirstUnseen, startOffScreen, type CardParams } from './SessionGrid';
import { keepPmClosed, openPmOnly, setPmKeeper } from '../lib/hand-to-pm';
import { loadDraft, clearDraft } from '../lib/composer-draft';
import { sendFirstMessage } from '../lib/pm-first';
import { loadPresentation, persistablePresentation } from '../lib/presentation';
import { receiveSiblingMessage } from '../lib/sibling-inbox';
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
let closed: string[];
/** the conversation of a live session, as main holds it */
let blocksOf: Record<string, unknown[]>;
let exited: Set<(e: { sessionId: string; code: number }) => void>;
/** what main says of the popped-out window that closed last; it can fail, or take its time */
let byExit: () => Promise<unknown>;

function installBridge(): void {
  created = [];
  liveIds = {};
  dropped = [];
  closed = [];
  moved = null;
  location = 'grid';
  blocksOf = {};
  exited = new Set();
  byExit = () => Promise.resolve(false);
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
      closeCard: (cardId: string) => {
        closed.push(cardId);
        return Promise.resolve();
      },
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
    popoutClosedByExit: () => byExit(),
  };
}

/** the card's "it became the active panel" listener, to fire by hand */
let fireActive: ((e: { isActive: boolean }) => void) | null;
/** which kind of window its card is in, and the card's own "it moved" listener */
let location: 'grid' | 'popout' = 'grid';
let moved: (() => void) | null = null;

function panelProps(cardId: string, isActive: boolean): IDockviewPanelProps<CardParams> {
  return {
    api: {
      id: `session-${cardId}`,
      title: 'acme',
      isVisible: true,
      isActive,
      get location() {
        return { type: location };
      },
      onDidVisibilityChange: () => disposable,
      onDidLocationChange: (cb: () => void) => {
        moved = cb;
        return disposable;
      },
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
  sessionStore.setProjects([]);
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
  const lay = (id: string, row: object): void => {
    sessionStore.setSessions([{ id, title: 'acme', ...row }] as never);
    sessionStore.setProjects([
      { id: 'p', name: 'Acme', color: 'red', commonDir: '/a/.git', primaryPath: '/a', hiddenWorktrees: [], pms: [id], worktrees: null },
    ] as never);
  };
  const OPEN = 'Open this PM again';
  const press = (words: string): Promise<void> =>
    act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === words)!.click());

  it('closed, or ended before its card was looked at: shown closed, and it stays that until it is opened', async () => {
    for (const status of ['suspended', 'ended', 'crashed']) {
      const id = `card-${++seq}`;
      lay(id, { status, conversation: true, owed: 2 });
      expect(kept(id), status).toBe(true);
      await mountCard(id, true);
      expect(host.textContent, status).toContain('This PM is closed');
      expect(host.textContent, status).toContain('2 messages wait for this PM');
      // that word is for paused work (issue 2380)
      expect(host.textContent, status).not.toContain('Resume');
      expect(created, status).toEqual([]);
      await press(OPEN);
      await flush();
      expect(created, status).toEqual([id]);
      expect(sessionStore.getPresentation(id), status).toMatchObject({ suspended: false, keptClosed: false });
      created = [];
      await act(async () => root!.unmount());
      root = createRoot(host);
    }
  });

  it('closed by the user: saved with its card, so nothing starts it by showing it, until it is opened again (issue 2256)', async () => {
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
      await press(OPEN);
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

  // ── issue 2316: three ways in which a PM the user closed came back ─────────
  /** its start hangs until this is called */
  const slowStart = (): (() => void) => {
    let go = (): void => {};
    const { sessions } = (window as unknown as { switchboard: { sessions: { create: (o: { cardId: string }) => Promise<unknown> } } }).switchboard;
    const create = sessions.create;
    sessions.create = async (o) => {
      await new Promise<void>((yes) => (go = yes));
      return create(o);
    };
    return () => go();
  };
  /** closed, now and in the next window, and a click on its row starts nothing */
  const staysClosed = async (id: string): Promise<void> => {
    lay(id, { status: 'suspended', conversation: true });
    const { map } = loadPresentation({ presentation: persistablePresentation(sessionStore.getState().presentation) });
    expect(map.get(id)).toMatchObject({ suspended: true, keptClosed: true });
    await act(async () => root!.unmount());
    root = createRoot(host);
    created = [];
    for (const presentation of [sessionStore.getState().presentation, map]) {
      sessionStore.initPresentation(presentation);
      openPmOnly(id);
      await mountCard(id, true);
      expect(host.textContent).toContain('This PM is closed');
      expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual(expect.arrayContaining([OPEN, 'Remove this PM']));
      expect(created).toEqual([]);
      await act(async () => root!.unmount());
      root = createRoot(host);
    }
  };

  it.each(['on screen', 'in a project that is not on screen'])('closed by the user while it was starting, %s', async (where) => {
    const id = `card-${++seq}`;
    const answer = slowStart();
    lay(id, { status: 'suspended', conversation: true });
    const start = where === 'on screen' ? await mountCard(id, true) : startOffScreen(id, 'acme', { folder: 'C:/acme' });
    act(() => putPmAway(id));
    closed = [];
    await act(async () => answer());
    await start;
    await flush();
    expect(created).toEqual([id]);
    // what came up ends again, and nothing counts as its session
    expect(closed).toEqual([id]);
    expect(sessionStore.cardIdForLive(`live-${id}`)).not.toBe(id);
    await staysClosed(id);
  });

  it('closed by the user while its first message was on its way: the words are in its box again', async () => {
    const id = `card-${++seq}`;
    (window as unknown as { switchboard: { pm?: object } }).switchboard.pm = { firstMessage: () => Promise.resolve({ ok: true, startId: 's' }) };
    const answer = slowStart();
    lay(id, { status: 'not-started' });
    expect(await sendFirstMessage(id, 'Do the tickets')).toEqual({ ok: true, startId: 's' });
    expect(loadDraft(id)).toBe('');
    const start = startFirstUnseen({ cardId: id, folder: 'C:/acme', title: 'acme', startId: 's' });
    act(() => putPmAway(id));
    closed = [];
    await act(async () => answer());
    await act(async () => start);
    expect(closed).toEqual([id]);
    expect(loadDraft(id)).toBe('Do the tickets');
    clearDraft(id);
    await staysClosed(id);
  });

  it.each([false, true])('its own window closed by the user, with its start under way: %s', async (starting) => {
    const id = `card-${++seq}`;
    const answer = starting ? slowStart() : undefined;
    lay(id, { status: 'idle', conversation: true });
    location = 'popout';
    await mountCard(id, true);
    let say = (): void => {};
    byExit = () => new Promise((yes) => (say = () => yes(false)));
    location = 'grid';
    act(() => moved!());
    expect(sessionStore.getPresentation(id).suspended).toBe(true);
    // the start lands before main has said who closed the window
    if (answer) await act(async () => answer());
    await act(async () => say());
    expect(dropped).toEqual([id]);
    await staysClosed(id);
  });

  it.each([
    ['the app was asked to exit, also when it stayed', () => Promise.resolve(true)],
    ['main has no answer', () => Promise.reject(new Error('gone'))],
    ['main refused the question', () => Promise.resolve(undefined)],
  ])('its window closed and %s: it is not marked as closed by the user', async (_why, answer) => {
    const id = `card-${++seq}`;
    lay(id, { status: 'idle', conversation: true });
    location = 'popout';
    await mountCard(id, true);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    byExit = answer;
    location = 'grid';
    await act(async () => moved!());
    await flush();
    expect(sessionStore.getPresentation(id)).toMatchObject({ suspended: true, keptClosed: false });
  });

  // main says "the user" there: no exit was asked for, and its own window stays
  it('its window closed because the page is going, as when it is loaded again: nobody closed the PM (issue 2423)', async () => {
    const id = `card-${++seq}`;
    lay(id, { status: 'idle', conversation: true });
    location = 'popout';
    await mountCard(id, true);
    let say = (): void => {};
    byExit = () => new Promise((yes) => (say = () => yes(false)));
    location = 'grid';
    await act(async () => moved!());
    expect(sessionStore.getPresentation(id).suspended).toBe(true);
    try {
      sessionStore.setTearingDown(true);
      await act(async () => say());
      await flush();
      expect(sessionStore.getPresentation(id)).toMatchObject({ suspended: true, keptClosed: false });
    } finally {
      sessionStore.setTearingDown(false);
    }
  });

  // `pmHasStarted` where a start lands (`startLanded`); the function itself is `hand-to-pm.test`'s
  it('only shown closed, then opened: closed after that, a click on its row does not start it', async () => {
    const id = `card-${++seq}`;
    lay(id, { status: 'suspended', conversation: true });
    const off = setPmKeeper(keepClosed);
    keepPmClosed(id);
    await mountCard(id, true);
    await press(OPEN);
    await flush();
    expect(created).toEqual([id]);
    act(() => sessionStore.setPresentation(id, { suspended: true }));
    act(() => openPmOnly(id));
    off();
    expect(sessionStore.getPresentation(id).suspended).toBe(true);
  });

  it('removed while it was starting: what comes up ends again, and is nobody’s (issue 2380)', async () => {
    const id = `card-${++seq}`;
    const answer = slowStart();
    lay(id, { status: 'suspended', conversation: true });
    const start = startOffScreen(id, 'acme', { folder: 'C:/acme' });
    act(() => sessionStore.dropSession(id));
    closed = [];
    await act(async () => answer());
    await start;
    expect(created).toEqual([id]);
    expect(closed).toEqual([id]);
    expect(sessionStore.cardIdForLive(`live-${id}`)).not.toBe(id);
  });

  it('closed, with a message of another session waiting: every word on its card is of opening, also while it opens', async () => {
    const id = `card-${++seq}`;
    lay(id, { status: 'suspended', conversation: true });
    keepClosed(id);
    act(() => void receiveSiblingMessage({ cardId: id, deliveryId: 'm', from: { id: 'w', name: 'Worker' }, text: 'done', at: '2026-12-29T10:00:00Z' }));
    const answer = slowStart();
    await mountCard(id, true);
    const card = host.querySelector('[data-testid="card-waiting-messages"]')!;
    expect(card.textContent).toContain('Not sent. Choose “Open this PM again”, and it waits in its prompt box until you press Enter.');
    expect(host.textContent).not.toMatch(/resum|suspend/i);
    await press(OPEN);
    expect(host.textContent).toContain('Opening acme…');
    expect(host.textContent).not.toMatch(/resum|suspend/i);
    await act(async () => answer());
    await flush();
    // ended on screen: that card has another button, and the line names that one
    await act(async () => exited.forEach((cb) => cb({ sessionId: `live-${id}`, code: 3 })));
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toContain('Restart');
    expect(host.querySelector('[data-testid="card-waiting-messages"]')!.textContent).toContain('Choose “Restart”, and it waits');
    expect(host.textContent).not.toMatch(/resum|suspend/i);
  });

  it('its window closed before anybody wrote to it: it still waits for its first message', async () => {
    const id = `card-${++seq}`;
    lay(id, { status: 'not-started' });
    location = 'popout';
    await mountCard(id, true);
    location = 'grid';
    act(() => moved!());
    expect(sessionStore.getPresentation(id).suspended).toBe(false);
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
