// @vitest-environment jsdom
// #1072 — the card follows the CLI when the CLI changes mode itself (the header
// badge that used to show it is gone, #1490; the composer chip shows it now).
//
// Approve a plan and Claude Code leaves plan mode, announcing it in a `status`
// message. Nothing read it: the badge is drawn from the mode the session was
// STARTED at, and went on saying "plan" over a session that had begun asking
// about each write, as an ask session does.
//
// The scaffolding is `SessionGrid.model.test.tsx`'s, for the same reason that
// test has it: the badge lives in the card header, and the card only exists
// inside the grid's registered component.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionStore } from '../store/session-store';
import { registerBuiltinContributions } from '../bootstrap';
import { rendererRegistry } from '../extensibility/registry-instance';
import type { IDockviewPanelProps } from 'dockview-react';
import { forgetClosedCard, SessionGrid, type CardParams } from './SessionGrid';
import { uiSet } from '../lib/ui-state';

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
// The stub RENDERS the prop — see the header.
vi.mock('./FeedView', () => ({
  FeedView: (p: { model?: string; autonomy?: string; liveAutonomy?: string; onSetAutonomy?: (mode: string) => void }): React.JSX.Element => {
    pickMode = p.onSetAutonomy ?? (() => {});
    return <div data-testid="feed-view" data-feed-model={p.model ?? ''} data-live-autonomy={p.liveAutonomy} data-card-autonomy={p.autonomy} />;
  },
}));
/** the composer's mode menu */
let pickMode: (mode: string) => void;

const off = (): void => {};
const disposable = { dispose: off };

/** the mode the session is STARTED at — what `live.autonomy` carries */
let startedAt: string;
/** what `sessions.currentMode` answers — the pull a mounting card makes */
let pulledMode: string | null;
/** the live push: the CLI announcing a mode change */
let pushMode: (e: { sessionId: string; mode: string }) => void;
/** main saying the mode it has stored on a card, to every card that listens */
const cardModes = new Set<(e: { cardId: string; mode: string }) => void>();
const pushCardMode = (mode: string, cardId = 'c1'): void => cardModes.forEach((l) => l({ cardId, mode }));
/** what main does while it starts the session, before the answer is in */
let whileStarting: () => void;
/** what `sessions.create` was asked for (#1434: the autonomy a NEW card starts at) */
let createdWith: { autonomy?: string } | null;
/** main's standing grants for live-1, and the push that changes them (#1434) */
let grants: { allowAll: boolean; allowAllSince?: number; files: string[] };
let pushGrants: (g: { sessionId: string; allowAll: boolean; allowAllSince?: number; files: string[] }) => void;
let revoked: unknown[][];
/** what the card wrote back into its own params (#1804: the spent stamp) */
let paramUpdates: Array<Partial<CardParams>>;
/** make `sessions.create` answer null: a start main refused (#347) */
let refuseCreate: boolean;

function installBridge(): void {
  paramUpdates = [];
  refuseCreate = false;
  startedAt = 'plan';
  pulledMode = null;
  pushMode = () => {};
  cardModes.clear();
  whileStarting = () => {};
  createdWith = null;
  grants = { allowAll: false, files: [] };
  pushGrants = () => {};
  revoked = [];
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      create: (opts: { autonomy?: string }) => {
        createdWith = opts;
        whileStarting();
        if (refuseCreate) return Promise.resolve(null);
        return Promise.resolve({
          id: 'live-1',
          identity: { accentColor: 'var(--faint)' },
          autonomy: startedAt,
          status: 'idle',
          transport: 'stream',
        });
      },
      standingGrants: () => Promise.resolve(grants),
      onStandingGrants: (cb: typeof pushGrants) => {
        pushGrants = cb;
        return off;
      },
      revokeStandingGrant: (...args: unknown[]) => {
        revoked.push(args);
        return Promise.resolve(true);
      },
      setAutonomy: () => Promise.resolve(),
      setTaskLabel: () => Promise.resolve(),
      decidePermission: () => Promise.resolve(),
      allowAllSession: () => Promise.resolve(),
      closeCard: () => Promise.resolve(),
      dropLive: () => Promise.resolve(),
      pendingPermissions: () => Promise.resolve([]),
      onExited: () => off,
      onUsage: () => off,
      currentModel: () => Promise.resolve(null),
      onModel: () => off,
      currentMode: () => Promise.resolve(pulledMode),
      onMode: (cb: (e: { sessionId: string; mode: string }) => void) => {
        pushMode = cb;
        return off;
      },
      onCardMode: (cb: (e: { cardId: string; mode: string }) => void) => {
        cardModes.add(cb);
        return () => cardModes.delete(cb);
      },
      onStatus: () => off,
      onPermissionRequest: () => off,
      onPermissionResolved: () => off,
    },
    transcripts: { binding: () => Promise.resolve(null) },
    git: { status: () => Promise.resolve(null) },
  };
}

function panelProps(cardId: string, extra: Partial<CardParams> = {}): IDockviewPanelProps<CardParams> {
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
      updateParameters: (p: Partial<CardParams>) => paramUpdates.push(p),
    },
    containerApi: { getPanel: () => undefined, removePanel: off },
    params: { cardId, folder: 'C:\\Projects\\acme', title: 'acme', ...extra },
  } as unknown as IDockviewPanelProps<CardParams>;
}

let root: Root | null = null;
let host: HTMLElement;

async function mountCard(extra: Partial<CardParams> = {}): Promise<void> {
  await act(async () => {
    root!.render(React.createElement(components.sessionCard, panelProps('c1', extra)));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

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
  sessionStore.setSessions([]);
  sessionStore.initPresentation(new Map());
  sessionStore.forgetCardLiveIds('c1');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root!.unmount());
  // the card is closed, as the dock does it: a card that is only taken off the
  // screen keeps its "session ended" for when its project comes back (issue 2252)
  forgetClosedCard('c1');
  host.remove();
  root = null;
});

// #1490 moved these off the card header: the header badge is gone, and the
// chip under the prompt box is the one place a mode is shown. The card's half
// is unchanged — read the CLI's announcement (push plus pull) and hand it to
// the composer as `liveAutonomy` — so that is what is checked here, through the
// stub. The chip drawing it ("ask now · plan at next start") is the composer's,
// and `e2e/stream-approval.spec.ts` drives it against the real app.
describe('the card hands the composer what the session SAYS it is in (#1072, #1490)', () => {
  const liveMode = (): string | undefined =>
    host.querySelector<HTMLElement>('[data-testid="feed-view"]')?.dataset.liveAutonomy;

  it('hands nothing over until the session announces a mode', async () => {
    await mountCard();
    expect(host.querySelector('[data-testid="feed-view"]')).not.toBeNull();
    expect(liveMode()).toBeUndefined();
  });

  it('hands over "ask" the moment the CLI says it has left plan mode — the report', async () => {
    await mountCard();
    await act(async () => {
      pushMode({ sessionId: 'live-1', mode: 'ask' });
    });
    expect(liveMode()).toBe('ask');
  });

  it('shows the mode of a session that had ALREADY left plan mode when the card mounted', async () => {
    // The push fires once, on the change. A card opened afterwards missed it.
    pulledMode = 'ask';
    await mountCard();
    expect(liveMode()).toBe('ask');
  });

  it('follows a move INTO a mode too', async () => {
    startedAt = 'ask';
    await mountCard();
    expect(liveMode()).toBeUndefined();
    await act(async () => {
      pushMode({ sessionId: 'live-1', mode: 'auto-edit' });
    });
    expect(liveMode()).toBe('auto-edit');
  });

  it('ignores another session`s announcement', async () => {
    await mountCard();
    await act(async () => {
      pushMode({ sessionId: 'someone-else', mode: 'ask' });
    });
    expect(liveMode()).toBeUndefined();
  });

  it('ignores a mode it has no name for, rather than drawing it', async () => {
    await mountCard();
    await act(async () => {
      pushMode({ sessionId: 'live-1', mode: 'dontAsk' });
    });
    expect(liveMode()).toBeUndefined();
  });
});

// Issue 2344: main keeps a PM's session on another AI at its PM's mode
describe('a mode that was picked and not taken', () => {
  const pick = async (mode: string, kept: unknown): Promise<string | undefined> => {
    (window.switchboard.sessions as { setAutonomy: unknown }).setAutonomy = () => Promise.resolve(kept);
    await act(async () => {
      pickMode(mode);
    });
    return host.querySelector<HTMLElement>('[data-card-notice="worker"]')?.textContent ?? undefined;
  };

  it('the card says why, until one is taken', async () => {
    await mountCard();
    expect(await pick('full-auto', 'ask')).toMatch(/^The mode stays at .*ask.*never gets more than its PM has now/);
    expect(await pick('plan', 'plan')).toBeUndefined();
    // and main's plain answer of before, or none
    expect(await pick('ask', undefined)).toBeUndefined();
  });
});

// Issue 2345: a PM got a stricter mode, and main put it on the card of its worker session
describe('a mode that main puts on a card that is open', () => {
  const shown = (): string | undefined => host.querySelector<HTMLElement>('[data-testid="feed-view"]')?.dataset.cardAutonomy;
  const say = (mode: string, cardId?: string): Promise<void> => act(async () => pushCardMode(mode, cardId));
  /** a pick whose answer has not come yet; what it gives back answers it */
  const pickSlowly = async (mode: string): Promise<(kept?: string) => Promise<void>> => {
    let answer: (kept?: string) => void = () => {};
    (window.switchboard.sessions as { setAutonomy: unknown }).setAutonomy = () => new Promise((r) => (answer = r));
    await act(async () => pickMode(mode));
    return (kept) => act(async () => answer(kept));
  };
  const notice = (): Element | null => host.querySelector('[data-card-notice="worker"]');

  it('is on its screen at once; another card’s, and one without a name, are not', async () => {
    startedAt = 'full-auto';
    await mountCard();
    await say('plan', 'c2');
    await say('dontAsk');
    expect(shown()).toBe('full-auto');
    await say('plan');
    expect(shown()).toBe('plan');
  });

  it('one stored just before the user picks another does not come back over the pick', async () => {
    startedAt = 'full-auto';
    await mountCard();
    const answer = await pickSlowly('ask');
    await say('plan'); // on its way when the pick was made
    expect(shown()).toBe('ask');
    await say('ask'); // the pick itself
    await answer('ask');
    expect(shown()).toBe('ask');
  });

  it('one stored after the pick is what the card has, in whatever order the answer comes', async () => {
    await mountCard();
    let answer = await pickSlowly('full-auto');
    await say('full-auto');
    await say('plan');
    await answer('full-auto');
    expect(shown()).toBe('plan');
    answer = await pickSlowly('full-auto');
    await say('full-auto');
    await answer('full-auto');
    await say('plan');
    expect(shown()).toBe('plan');
  });

  it('of two picks right after each other the second stays, and a pick that got no answer blocks nothing', async () => {
    await mountCard();
    const one = await pickSlowly('ask');
    const two = await pickSlowly('auto-edit');
    await say('ask');
    await one('ask');
    expect(shown()).toBe('auto-edit');
    await say('auto-edit');
    await two('auto-edit');
    expect(shown()).toBe('auto-edit');
    (window.switchboard.sessions as { setAutonomy: unknown }).setAutonomy = () => Promise.reject(new Error('gone'));
    await act(async () => pickMode('ask'));
    await say('plan');
    expect(shown()).toBe('plan');
  });

  it('one stored while the session starts is newer than the answer of the start', async () => {
    startedAt = 'full-auto';
    whileStarting = () => pushCardMode('plan');
    await mountCard();
    expect(shown()).toBe('plan');
  });

  it('takes away a "stays at" that is no longer so, and only then', async () => {
    await mountCard();
    await (await pickSlowly('full-auto'))('ask');
    expect(notice()).not.toBeNull();
    await say('ask');
    expect(notice()).not.toBeNull();
    await say('plan');
    expect(notice()).toBeNull();
  });
});

describe('a NEW card starts at ask, whatever the old title-bar chip stored (#1434)', () => {
  it('sends ask to main even with "plan" left in the ui blob by the removed chip', async () => {
    // the chip wrote `autonomy` to the ui blob; it is left there, read by nothing
    uiSet('autonomy', 'plan');
    try {
      await mountCard();
      expect(createdWith?.autonomy).toBe('ask');
    } finally {
      uiSet('autonomy', undefined);
    }
  });
});

// Settings ▸ Sessions ▸ New sessions start in (#1804). `addSessionCardTo`
// stamps the setting into a plain new card's params; the card sends it on its
// first start. Main keeps the card's own mode after that (`ipc.test.ts`).
describe('a new card starts at the mode stamped into it by the setting (#1804)', () => {
  it.each(['plan', 'auto-edit', 'ask'] as const)('sends the stamped mode: %s', async (mode) => {
    await mountCard({ startMode: mode });
    expect(createdWith?.autonomy).toBe(mode);
  });

  it('a card with no stamp (history, Fork, Duplicate, dispatch, start_session) sends ask', async () => {
    await mountCard();
    expect(createdWith?.autonomy).toBe('ask');
  });

  it('full-auto or garbage in a saved layout`s params sends ask, not what it says', async () => {
    await mountCard({ startMode: 'full-auto' });
    expect(createdWith?.autonomy).toBe('ask');
    await act(async () => root!.unmount());
    root = createRoot(host);
    await mountCard({ startMode: 'yolo' as never });
    expect(createdWith?.autonomy).toBe('ask');
  });

  it('the stamp is spent once main has started the session, so a lost record falls back to ask', async () => {
    await mountCard({ startMode: 'auto-edit' });
    expect(createdWith?.autonomy).toBe('auto-edit');
    expect(paramUpdates).toContainEqual({ startMode: undefined });
  });

  it('...but not by a start that did not happen, so Try again still starts at the chosen mode', async () => {
    refuseCreate = true;
    await mountCard({ startMode: 'plan' });
    expect(createdWith?.autonomy).toBe('plan');
    expect(paramUpdates).not.toContainEqual({ startMode: undefined });
    sessionStore.clearCardNotStarted('c1');
  });

  it('a card with no stamp writes nothing back', async () => {
    await mountCard();
    expect(paramUpdates).toEqual([]);
  });

  it('the stale `autonomy` key from the removed chip still does nothing beside a stamp', async () => {
    uiSet('autonomy', 'full-auto');
    try {
      await mountCard({ startMode: 'plan' });
      expect(createdWith?.autonomy).toBe('plan');
    } finally {
      uiSet('autonomy', undefined);
    }
  });
});

// The chip under the prompt box says all of this instead, allow-all included
// (`autonomy-tooltips.test.tsx` covers its label and tooltip).
describe('no mode badge in the card header (#1490)', () => {
  const badgeEl = (): HTMLElement | null => host.querySelector<HTMLElement>('[data-testid="card-mode-badge"]');

  it('shows none at any mode', async () => {
    startedAt = 'full-auto';
    await mountCard();
    expect(badgeEl()).toBeNull();
    // ...nor once the CLI moves it somewhere else
    await act(async () => {
      pushMode({ sessionId: 'live-1', mode: 'auto-edit' });
    });
    expect(badgeEl()).toBeNull();
  });

  it('shows none with allow-all on, where it used to say so in warning ink (#1434)', async () => {
    startedAt = 'ask';
    grants = { allowAll: true, allowAllSince: Date.UTC(2026, 9, 23, 14, 2), files: [] };
    await mountCard();
    expect(badgeEl()).toBeNull();
    expect(host.textContent).not.toContain('allow all');
  });

  it('a grant pushed while the card is up does not bring one back', async () => {
    startedAt = 'ask';
    await mountCard();
    await act(async () => {
      pushGrants({ sessionId: 'live-1', allowAll: true, allowAllSince: 1, files: [] });
    });
    expect(badgeEl()).toBeNull();
    expect(host.textContent).not.toContain('allow all');
  });
});
