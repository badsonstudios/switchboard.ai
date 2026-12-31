// @vitest-environment jsdom
// The ENDED card's header (#606, §5.8 + §5.11) — the last card state that drew
// none, and the same defect #216 closed for the suspended one.
//
// WHICH CARD, precisely: one whose session NEVER STARTED. A session that ran and
// then died keeps its record (`onExited` sets `ended` and leaves `live` alone,
// deliberately), so it renders through the live arm with the header it always
// had. The arm this file is about is `live === null && ended`, and it drew its
// overlay and nothing else — so §5.8's "double-click a session header toggles
// maximize" had no target on it while `Ctrl+Shift+M` and the palette command
// worked the whole time. That asymmetry is invisible in a screenshot — a header
// that is missing and a header that is dead look identical — which is why it
// survived #216 and needed its own ticket.
//
// What this pins, in order of what a user would notice:
//   • the header EXISTS on that card, with the card's identity on it;
//   • double-clicking it maximizes — and again puts the layout back;
//   • it says so in one word, from the ramp's own vocabulary;
//   • it carries none of the controls that act on a running session, because
//     Try again and Close are the overlay's two buttons below it;
//   • and nothing here re-arms the spawn the card was refused.
//
// Since #687 it also pins the OTHER half of that state: the card telling the
// store it exists, so the rest of the app can see a session main has no record
// of. See the last describe.
//
// The route to the state is the one a user reaches (#347/#355): `sessions:create`
// answers `null` for a start it refused, and the spawn effect paints
// `never-started`.
//
// The dockview wall is climbed exactly as `SessionGrid.suspended-header.test.tsx`
// does; see its header for why the stub is the honest way in.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { followHistoryRepairs, resetHistoryRepairsForTests } from '../lib/history-repairs';
import en from '../../../shared/i18n/locales/en.json';
import { sessionStore } from '../store/session-store';
import { DEFAULT_LAYOUT } from '../lib/layout-mode';
import { registerSettingsOpener } from '../lib/settings-port';
import { registerBuiltinContributions } from '../bootstrap';
import { rendererRegistry } from '../extensibility/registry-instance';
import type { IDockviewPanelProps } from 'dockview-react';
import {
  SessionGrid,
  endedCopy,
  endedPill,
  headerPillFor,
  samePickFolder,
  switchRefusalKey,
  afterSwitchAnswer,
  dispatchFactsFor,
  type CardParams,
  forgetClosedCard,
} from './SessionGrid';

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

/** the bridge, with a `sessions:create` that REFUSES — #347's `null` answer */
function installBridge(): void {
  created = 0;
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      create: () => {
        created += 1;
        return Promise.resolve(null);
      },
      setTransport: () => Promise.resolve({ ok: true }),
      dropLive: () => Promise.resolve(),
      setAutonomy: () => Promise.resolve(),
      setTaskLabel: () => Promise.resolve(),
      decidePermission: () => Promise.resolve(),
      allowAllSession: () => Promise.resolve(),
      closeCard: () => Promise.resolve(),
      pendingPermissions: () => Promise.resolve([]),
      onExited: () => off,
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
    // truthy and inert, exactly as the suspended-header spec does it: the STORE
    // write is the assertion, not a real panel move
    containerApi: { getPanel: () => undefined, removePanel: off },
    params: { cardId, folder: 'C:\\Projects\\acme', title: 'acme' },
  } as unknown as IDockviewPanelProps<CardParams>;
}

let root: Root | null = null;
let host: HTMLElement;
let warn: ReturnType<typeof vi.spyOn>;

const header = (): HTMLElement | null => host.querySelector('[data-testid="card-header"]');

async function mountCard(): Promise<void> {
  await act(async () => {
    root!.render(React.createElement(components.sessionCard, panelProps('c1')));
  });
  // the refusal lands in a promise chain, so the ended paint is a tick later
  await act(async () => {
    await Promise.resolve();
  });
}

async function dblclick(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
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
  // the card logs "session did not start — see the app log" on the way in; that
  // line is deliberate (#347) and is not what this file is about
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  sessionStore.setSessions([
    { id: 'c1', title: 'acme', accent: 'var(--accent-teal)', status: 'idle' },
    // a second card, so a maximize has something to be a maximize OVER
    { id: 'c2', title: 'other', status: 'idle' },
  ]);
  sessionStore.initPresentation(new Map());
  sessionStore.forgetCardLiveIds('c1');
  sessionStore.setLayout(DEFAULT_LAYOUT);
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
  warn.mockRestore();
  sessionStore.setLayout(DEFAULT_LAYOUT);
});

describe('an ended card still has a header (#606)', () => {
  it('...and says under it what it has to tell the user (issue 2334)', async () => {
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard;
    bridge.sessions.historyRepairs = () =>
      Promise.resolve([{ id: 'adopted:c1:x', kind: 'adopted', cardId: 'c1', cardTitle: 'acme', nativeSessionId: 'x' }]);
    bridge.sessions.onHistoryRepair = () => off;
    await act(async () => void followHistoryRepairs());
    try {
      await mountCard();
      expect(host.querySelector('[data-card-notice="history"]')?.textContent).toContain('“acme”');
      expect(host.querySelector('[data-testid="card-overlay"]')).not.toBeNull();
    } finally {
      resetHistoryRepairsForTests();
    }
  });

  it('renders one, over the overlay that says the session never started', async () => {
    await mountCard();
    expect(host.querySelector('[data-testid="card-overlay"]')?.textContent).toContain(
      en.grid.sessionNotStarted
    );
    expect(header()).not.toBeNull();
    // one refusal, not a retry loop: the header must not re-arm the spawn
    expect(created).toBe(1);
  });

  it('carries the card identity — the accent, and no project-type badge (§5.11, #1433)', async () => {
    await mountCard();
    // the owner had the "TS" / boxed "·" box removed outright (#1433)
    expect(host.querySelector('[data-testid="identity-badge"]')).toBeNull();
    expect(header()!.style.borderInlineStart).toContain('var(--accent-teal)');
    // the same wash as the open tab above it (#905)
    expect(header()!.getAttribute('style')).toContain(
      'color-mix(in srgb, var(--accent-teal) var(--identity-wash), var(--panel2))'
    );
  });

  it('names the session in the header again, bold (#1405, reversing #905)', async () => {
    await mountCard();
    const name = header()!.querySelector<HTMLElement>('[data-testid="card-session-name"]');
    expect(name?.textContent).toBe('acme');
    expect(name!.style.fontWeight).toBe('700');
    // ...and the card's live region still says whose session did not start
    expect(host.querySelector('[data-testid="card-announcer"]')?.textContent).toContain('acme');
  });

  it('falls back to the neutral accent before the card list has landed', async () => {
    sessionStore.setSessions([]);
    await mountCard();
    expect(header()).not.toBeNull();
    expect(header()!.style.borderInlineStart).toContain('var(--faint)');
  });

  it('offers no control that would act on a session that is not running', async () => {
    await mountCard();
    // Try again and Close are the OVERLAY's; the header's own buttons
    // (collapse, pop out, ⋯) are the ones that must not be there
    expect(header()!.querySelectorAll('button')).toHaveLength(0);
  });

  it('says "not started" in the pill, on the ramp position that means nothing is happening', async () => {
    await mountCard();
    const pill = host.querySelector('.status-pill');
    expect(pill?.textContent).toBe(en.status.notStarted);
    // `idle` is the ramp position, not the word: inventing a seventh hue here
    // would paint a status the contrast tests never measure (#221)
    expect(pill?.getAttribute('data-status')).toBe('idle');
  });
});

// The gesture the header exists for, at the level this component owns it: the
// double-click reaches `toggleMaximizeCard` and the STORE records it. Whether
// the workspace then rearranges is `lib/layout-mode`'s call.
//
// IT USED TO DECLINE, and this comment used to say so as a known limit:
// `heldMaximize` honours a maximize only for a card the session list holds, and
// a card whose start was refused was never registered as one — so the gesture
// was recorded and swept up by nobody (`Ctrl+Shift+M` had the identical limit,
// which is why it was never a header bug). #686 reported it, #687 closed it:
// the store gives such a card a row, so it is in rail order, so it is in
// `layoutCards()`. The sweep half of that is pinned in `SessionGrid.test.tsx`
// under "a card whose start was refused (#687)", control included.
//
// This file's cards are seeded INTO the session list by its own `beforeEach`,
// so what these two tests assert is unchanged and still exactly what this
// component owns: the double-click reaches the store.
describe('the maximize gesture (§5.8), which is why the header is here', () => {
  it('double-clicking the header maximizes this card', async () => {
    await mountCard();
    await dblclick(header()!);
    expect(sessionStore.getLayout().maximized).toBe('c1');
  });

  it('double-clicking again puts the prior layout back', async () => {
    await mountCard();
    await dblclick(header()!);
    await dblclick(header()!);
    expect(sessionStore.getLayout().maximized).toBeNull();
  });

  // #1724: a dialog drawn inside the header is exempt by its ROLE. Each one
  // here carries no `data-no-maximize`, which is the whole point: the next
  // dialog's author does not have to remember the marker.
  function plantInHeader(role: string | null): HTMLElement {
    const box = document.createElement('div');
    if (role) box.setAttribute('role', role);
    const row = document.createElement('div');
    const text = document.createElement('span');
    text.textContent = 'a plain row';
    row.appendChild(text);
    box.appendChild(row);
    header()!.appendChild(box);
    expect(box.closest('[data-no-maximize]')).toBeNull();
    return text;
  }

  it('a double-click on plain text inside a dialog in the header does not maximize (#1724)', async () => {
    await mountCard();
    await dblclick(plantInHeader('dialog'));
    expect(sessionStore.getLayout().maximized).toBeNull();
  });

  it('nor inside an alert dialog in the header (#1724)', async () => {
    await mountCard();
    await dblclick(plantInHeader('alertdialog'));
    expect(sessionStore.getLayout().maximized).toBeNull();
  });

  it('control: the same plain text OUTSIDE any dialog still maximizes (#1724)', async () => {
    await mountCard();
    await dblclick(plantInHeader(null));
    expect(sessionStore.getLayout().maximized).toBe('c1');
  });
});

// `endedPill` is a TOTAL function over `CardEnded`, and only one of its answers
// renders today: a session that ran and then died keeps its record, so it draws
// the LIVE header and takes its pill from `status`. The `exited` answers below
// are the ones that would be used the moment anyone routes that header through
// here - which is the obvious next step, and the reason the function is total
// rather than a one-armed `if`. Pinned for the same reason `endedCopy` is
// pinned: which words go with which ending, and that every key really exists.
// A card opened FROM the history picker explains ITSELF when the conversation
// cannot be opened (P2-E20-01, §5.33). This is pinned here, beside the other
// which-words-go-with-which-ending cases, because it is the half the #836 review
// found missing: main deliberately REFUSES that start rather than quietly
// opening a fresh session, and the refusal is only defensible if the user is
// told. Before this, the card showed the generic hint — which explains a folder
// that moved, and sends the reader looking in the wrong place.
describe('endedCopy — the picked-conversation refusal (P2-E20-01)', () => {
  it('gives a refused pick its own sentence, not the folder-moved hint', () => {
    expect(endedCopy({ kind: 'never-started', pickRefused: true }).detail).toBe(
      'sessionHistory.openFailed'
    );
  });

  it('leaves every OTHER never-started card exactly as it was', () => {
    // The flag is additive: a card that was never started for the ordinary
    // reasons still gets the ordinary words.
    expect(endedCopy({ kind: 'never-started' }).detail).toBe('grid.notStartedHint');
    expect(endedCopy({ kind: 'never-started', pickRefused: true }).heading).toBe(
      'grid.sessionNotStarted'
    );
  });

  it('names a key that really exists in en.json', () => {
    // The same guarantee the `endedPill` block below makes: a detail key that
    // does not resolve renders as the key itself, which looks like a bug in the
    // feature rather than in the wiring.
    const text = 'sessionHistory.openFailed'
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en);
    expect(typeof text).toBe('string');
  });
});

// #1318: a DISPATCHED card whose chosen AI was removed between the dialog and
// the spawn. Main refuses the start with a NAMED answer, and the card must say
// which AI is gone and offer Settings → AIs — not the generic folder-moved hint.
describe('a dispatched card whose AI is gone (#1318)', () => {
  const answerAiMissing = (): void => {
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } })
      .switchboard.sessions;
    bridge.create = () => {
      created += 1;
      return Promise.resolve({ notStarted: { reason: 'ai-missing', aiName: 'Local Llama' } });
    };
  };

  it('endedCopy names the AI, keeps Try again, and adds the Settings → AIs button', () => {
    expect(endedCopy({ kind: 'never-started', aiMissing: 'Local Llama' })).toEqual({
      heading: 'grid.sessionNotStarted',
      detail: 'grid.notStartedAiMissing',
      detailVars: { ai: 'Local Llama' },
      action: 'grid.tryAgain',
      aiSettings: 'grid.openAiSettings',
    });
    // every other never-started card is untouched: no Settings button
    expect(endedCopy({ kind: 'never-started' }).aiSettings).toBeUndefined();
    expect(endedCopy({ kind: 'never-started', pickRefused: true }).aiSettings).toBeUndefined();
  });

  // Issue 2344: a session a PM started, which goes on another AI only when the user says so
  it.each([
    // the chip alone frees nobody: Claude takes the mode when it starts
    ['pm-stricter', { reason: 'pm-stricter', aiName: 'My Own' }, 'set the PM to full-auto. A PM on Claude takes a new mode only when it starts', false, true],
    ['its PM gone', { reason: 'pm-stricter', aiName: 'My Own', pmGone: true }, 'that PM is gone', false, false],
    ['ai-missing', { reason: 'ai-missing', aiName: 'My Own', started: true }, 'is no longer set up here', true, true],
  ] as const)('a session a PM started, %s: the card says why and offers another AI', async (_why, notStarted, words, settings, again) => {
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions;
    bridge.create = () => {
      created += 1;
      return Promise.resolve({ notStarted });
    };
    sessionStore.setSessions([{ id: 'c1', title: 'acme', status: 'idle', providerId: 'custom:my-own' }]);
    await mountCard();
    const overlay = host.querySelector('[data-testid="card-overlay"]')!;
    expect(overlay.textContent).toContain(`A PM started this session on My Own`);
    expect(overlay.textContent).toContain(words);
    expect(overlay.querySelector('[data-testid="card-other-ai"]')?.textContent).toBe(en.grid.otherAi);
    expect(overlay.querySelector('[data-testid="card-open-ai-settings"]') !== null).toBe(settings);
    expect([...overlay.querySelectorAll('button')].some((b) => b.textContent === en.grid.tryAgain)).toBe(again);
    expect(created).toBe(1);
  });

  it('a PM whose AI is not set up any more: which one, that nothing is lost, and the way to another (issue 2345)', async () => {
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions;
    bridge.create = () => Promise.resolve({ notStarted: { reason: 'ai-missing', aiName: 'My Own', pm: true } });
    sessionStore.setSessions([{ id: 'c1', title: 'acme', status: 'idle', providerId: 'custom:my-own' }]);
    await mountCard();
    const overlay = host.querySelector('[data-testid="card-overlay"]')!;
    expect(overlay.textContent).toContain('This PM runs on My Own, which is not set up here any more');
    expect(overlay.textContent).toContain('Its board, its jobs and its worker sessions are kept');
    expect(overlay.querySelectorAll('[data-testid="card-other-ai"]')).toHaveLength(1);
    expect(overlay.querySelector('[data-testid="card-open-ai-settings"]')).not.toBeNull();
  });

  it('with a PM in no project it does not say to close that PM, which would remove it', async () => {
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions;
    bridge.create = () => Promise.resolve({ notStarted: { reason: 'pm-stricter', aiName: 'My Own' } });
    sessionStore.setSessions([{ id: 'c1', title: 'acme', status: 'idle', providerId: 'custom:my-own' }]);
    await mountCard();
    const text = (): string => host.querySelector('[data-testid="card-overlay"]')!.textContent;
    expect(text()).toContain('close it for now and open it again');
    // known a moment later: the words follow
    await act(async () => {
      sessionStore.setProjects([]);
      sessionStore.setStarters(new Map([['c1', 'pm']]));
    });
    expect(text()).toContain('so quit Switchboard and open it again after that');
    expect(text()).not.toContain('close it for now');
    await act(async () => sessionStore.setStarters(new Map()));
  });

  it('the card says which AI is gone, not the folder-moved hint', async () => {
    answerAiMissing();
    await mountCard();
    const overlay = host.querySelector('[data-testid="card-overlay"]')!;
    expect(overlay.textContent).toContain(en.grid.sessionNotStarted);
    expect(overlay.textContent).toContain('Local Llama');
    expect(overlay.textContent).toContain('no longer set up');
    expect(overlay.textContent).not.toContain(en.grid.notStartedHint);
    // one start, not a retry loop
    expect(created).toBe(1);
  });

  it('its Settings → AIs button opens Settings on the AIs section', async () => {
    answerAiMissing();
    const opened: Array<string | null> = [];
    const unregister = registerSettingsOpener((section) => opened.push(section ?? null));
    try {
      await mountCard();
      const button = host.querySelector<HTMLButtonElement>('[data-testid="card-open-ai-settings"]');
      expect(button?.textContent).toBe(en.grid.openAiSettings);
      await act(async () => button!.click());
      expect(opened).toEqual(['ais']);
      // ...and it did not re-arm the spawn: Try again is still the user's call
      expect(created).toBe(1);
    } finally {
      unregister();
    }
  });

  it('an ordinary refusal (bare null) shows no Settings button', async () => {
    await mountCard();
    expect(host.querySelector('[data-testid="card-open-ai-settings"]')).toBeNull();
  });

  it('the new keys exist and do not name Claude', () => {
    expect(en.grid.notStartedAiMissing).toContain('{ai}');
    expect(en.grid.notStartedAiMissing).not.toMatch(/claude/i);
    expect(en.grid.openAiSettings.length).toBeGreaterThan(0);
  });
});

// #1378: a DISPATCHED card whose briefing EXPIRED before it started. Main
// refuses with a named answer; the card must say so plainly, name the AI, offer
// to dispatch again from the source session — and never offer a Try again that
// could only fail, nor start anything on its own after a relaunch.
describe('a dispatched card whose briefing expired (#1378)', () => {
  const EXPIRED = {
    notStarted: {
      reason: 'briefing-expired',
      aiName: 'Codex',
      fromName: 'Payments API',
      fromId: 'live-author',
      templateId: 'builtin:code-reviewer',
    },
  };
  let paramWrites: Array<Record<string, unknown>>;

  const answerExpired = (): void => {
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } })
      .switchboard.sessions;
    bridge.create = () => {
      created += 1;
      return Promise.resolve(EXPIRED);
    };
  };

  async function mountWith(params: Partial<CardParams> = {}): Promise<void> {
    paramWrites = [];
    const base = panelProps('c1');
    const props = {
      ...base,
      api: { ...base.api, updateParameters: (p: Record<string, unknown>) => void paramWrites.push(p) },
      params: { ...base.params, dispatchId: 'd-1', ...params },
    } as unknown as IDockviewPanelProps<CardParams>;
    await act(async () => {
      root!.render(React.createElement(components.sessionCard, props));
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  const overlay = (): Element => host.querySelector('[data-testid="card-overlay"]')!;
  const buttons = (): string[] =>
    [...overlay().querySelectorAll('button')].map((b) => b.textContent ?? '');

  it('endedCopy: plain words, the AI and the source named, Dispatch again, and NO Try again', () => {
    expect(endedCopy({ kind: 'never-started', briefingExpired: { ai: 'Codex', from: 'Payments API' } })).toEqual({
      heading: 'grid.sessionNotStarted',
      detail: 'grid.notStartedBriefingExpired',
      detailVars: { ai: 'Codex', from: 'Payments API' },
      redispatch: 'grid.dispatchAgain',
    });
    // without a source name it still says where to go, in words
    expect(endedCopy({ kind: 'never-started', briefingExpired: { ai: 'Codex' } }).detail).toBe(
      'grid.notStartedBriefingExpiredNoSource'
    );
    // every other never-started card keeps its Try again and gains nothing
    expect(endedCopy({ kind: 'never-started' }).action).toBe('grid.tryAgain');
    expect(endedCopy({ kind: 'never-started' }).redispatch).toBeUndefined();
  });

  it('the card says the briefing expired and names the AI and the source — no Try again', async () => {
    answerExpired();
    await mountWith();
    const text = overlay().textContent ?? '';
    expect(text).toContain(en.grid.sessionNotStarted);
    expect(text).toContain('Codex');
    expect(text).toContain('Payments API');
    expect(text).toContain('expired');
    expect(text).not.toContain(en.grid.notStartedHint);
    expect(buttons()).not.toContain(en.grid.tryAgain);
    expect(buttons()).toContain(en.grid.close);
    expect(created).toBe(1);
  });

  it('remembers the expiry in its own params, so a relaunch cannot fall through to an ordinary start', async () => {
    answerExpired();
    await mountWith();
    expect(paramWrites).toEqual([
      {
        dispatchExpired: {
          ai: 'Codex',
          from: 'Payments API',
          fromId: 'live-author',
          templateId: 'builtin:code-reviewer',
        },
      },
    ]);
  });

  it('a card that already knows its briefing expired does NOT ask main to start (the relaunch)', async () => {
    // main would now answer with the fail-open ordinary start — so it is not asked
    await mountWith({ dispatchExpired: { ai: 'Codex', from: 'Payments API' } });
    expect(created).toBe(0);
    expect(overlay().textContent).toContain('Codex');
    expect(buttons()).not.toContain(en.grid.tryAgain);
  });

  it('Dispatch again is offered when the source session is still running, found by lineage', async () => {
    sessionStore.setSessions([
      { id: 'c1', title: 'acme', status: 'idle' },
      { id: 'c2', title: 'Payments API', status: 'idle', liveId: 'live-now' },
    ]);
    sessionStore.setDispatchParent('c1', 'c2');
    try {
      answerExpired();
      await mountWith();
      const again = host.querySelector<HTMLButtonElement>('[data-testid="card-dispatch-again"]');
      expect(again?.textContent).toBe(en.grid.dispatchAgain);
      expect(again?.title).toContain('Payments API');
    } finally {
      sessionStore.forgetDispatchLineage('c1');
    }
  });

  it('...and not when the source session is a PM, which dispatches nothing (issue 2259)', async () => {
    sessionStore.setSessions([
      { id: 'c1', title: 'acme', status: 'idle' },
      { id: 'c2', title: 'Payments API', status: 'idle', liveId: 'live-now' },
    ]);
    sessionStore.setDispatchParent('c1', 'c2');
    sessionStore.setPmCards(new Set(['c2']));
    try {
      answerExpired();
      await mountWith();
      expect(overlay().textContent).toContain('Payments API');
      expect(host.querySelector('[data-testid="card-dispatch-again"]')).toBeNull();
    } finally {
      sessionStore.setPmCards(new Set());
      sessionStore.forgetDispatchLineage('c1');
    }
  });

  it('...and not when the source session is gone — the sentence still says where to go', async () => {
    answerExpired();
    await mountWith();
    expect(host.querySelector('[data-testid="card-dispatch-again"]')).toBeNull();
    expect(overlay().textContent).toContain('Payments API');
  });

  // #1400: the card that never tried to start before a quit. Main never held its
  // dispatch id after the relaunch, so the card has to TELL it what it was
  // dispatched as — and the same refusal then follows.
  it('#1400: a card sends what it was dispatched as with its start, and the refusal follows', async () => {
    let sent: Record<string, unknown> | undefined;
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } })
      .switchboard.sessions;
    bridge.create = (opts: Record<string, unknown>) => {
      created += 1;
      sent = opts;
      return Promise.resolve(EXPIRED);
    };
    const facts = { aiName: 'Codex', fromName: 'Payments API', fromId: 'live-author', templateId: 'builtin:code-reviewer' };
    await mountWith({ dispatchedAs: facts });
    expect(sent?.dispatchId).toBe('d-1');
    expect(sent?.dispatchedAs).toEqual(facts);
    // ...and nothing a briefing could be in
    expect(JSON.stringify(sent?.dispatchedAs)).not.toMatch(/brief|context|prompt/i);
    expect(overlay().textContent).toContain('Codex');
    expect(buttons()).not.toContain(en.grid.tryAgain);
    expect(paramWrites[0]).toHaveProperty('dispatchExpired');
  });

  it('#1400: a card dispatched before the change sends no facts (main keeps its old fail-open)', async () => {
    let sent: Record<string, unknown> | undefined;
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } })
      .switchboard.sessions;
    bridge.create = (opts: Record<string, unknown>) => {
      created += 1;
      sent = opts;
      return Promise.resolve(null);
    };
    await mountWith();
    expect(sent && 'dispatchedAs' in sent).toBe(false);
  });

  it('#1400: dispatchFactsFor takes the values main resolved, falls back to the dialog author, and is undefined when empty', () => {
    const base = { ok: true as const, dispatchId: 'd', folder: '/f', templateName: 'Code Reviewer' };
    expect(
      dispatchFactsFor(
        { ...base, aiName: 'Codex', templateId: 'builtin:code-reviewer', fromId: 'live-a', fromName: 'App' },
        { fromId: 'other', fromName: 'Other' }
      )
    ).toEqual({ aiName: 'Codex', templateId: 'builtin:code-reviewer', fromId: 'live-a', fromName: 'App' });
    expect(dispatchFactsFor(base, { fromId: 'live-b', fromName: 'Billing' })).toEqual({
      fromId: 'live-b',
      fromName: 'Billing',
    });
    expect(dispatchFactsFor(base, {})).toBeUndefined();
  });

  it('the new keys exist, do not name Claude, and say how long a briefing is kept', () => {
    for (const k of [en.grid.notStartedBriefingExpired, en.grid.notStartedBriefingExpiredNoSource]) {
      expect(k).toContain('{ai}');
      expect(k).toMatch(/15 minutes/);
      expect(k).not.toMatch(/claude|TTL|dispatchId/i);
    }
    expect(en.grid.notStartedBriefingExpired).toContain('{from}');
    expect(en.grid.dispatchAgain.length).toBeGreaterThan(0);
  });
});

describe('endedPill', () => {
  it('calls a crash a crash, on the ramp position the alarm lives at', () => {
    expect(endedPill({ kind: 'exited', code: 137, crashed: true })).toEqual({
      status: 'crashed',
      labelKey: 'status.crashed',
    });
  });

  it('calls a clean close ended — not "waiting", which is a finished TURN (#1351)', () => {
    expect(endedPill({ kind: 'exited', code: 0, crashed: false })).toEqual({
      status: 'idle',
      labelKey: 'status.ended',
    });
  });

  it('does not call a session that never ran "idle", "done" or "crashed"', () => {
    const pill = endedPill({ kind: 'never-started' });
    expect(pill.labelKey).toBe('status.notStarted');
    expect(pill.status).toBe('idle');
  });

  it('names only keys that exist in en.json', () => {
    for (const ended of [
      { kind: 'never-started' },
      { kind: 'exited', code: 0, crashed: false },
      { kind: 'exited', code: -1, crashed: true },
    ] as const) {
      const key = endedPill(ended).labelKey.split('.');
      const text = key.reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        en
      );
      expect(typeof text).toBe('string');
      expect((text as string).length).toBeGreaterThan(0);
    }
  });
});

// The LIVE header's pill (#1362): its status, unless its process has exited.
// The same rule `sessions:cards` follows (`cardStatusOf`), so the header and
// the tab, the row and the pill cannot name one dead card two ways.
describe('headerPillFor — a live card whose process has gone (#1362)', () => {
  it('says the status while the process runs, a finished turn included', () => {
    expect(headerPillFor(null, 'done')).toEqual({ status: 'done', labelKey: 'status.done' });
    expect(headerPillFor(null, 'working')).toEqual({ status: 'working', labelKey: 'status.working' });
  });

  it('a clean exit is ended, on the neutral position', () => {
    expect(headerPillFor({ kind: 'exited', code: 0, crashed: false }, 'done')).toEqual({
      status: 'idle',
      labelKey: 'status.ended',
    });
  });

  it('a crash the state machine called a crash stays crashed', () => {
    expect(headerPillFor({ kind: 'exited', code: 3, crashed: true }, 'crashed')).toEqual({
      status: 'crashed',
      labelKey: 'status.crashed',
    });
  });

  it('a nonzero exit AFTER a finished turn is ended, not "waiting" — the state machine calls it a wind-down', () => {
    // It read the leftover `done` ("waiting") until #1362, because the pill
    // followed the exit's own `crashed` flag rather than the state.
    expect(headerPillFor({ kind: 'exited', code: 1, crashed: true }, 'done')).toEqual({
      status: 'idle',
      labelKey: 'status.ended',
    });
  });
});

// ── the card tells the store it exists (#687) ───────────────────────────────
//
// The half `setEnded` cannot do. That is component state: it draws this card's
// overlay and reaches nothing else, so until this landed the card was on screen
// and in no session list — no rail row, and therefore no maximize, no
// Ctrl+1..9, no collapsed-strip entry and no pin.
//
// The seed here is deliberately WITHOUT `c1`, which is the honest state: main
// refused the create, so `sessions:cards` — built from `persist.list()` — has
// nothing to report about it. The rest of this file seeds it in, because there
// the card's identity is what is under test.
describe('a refused card puts itself in the rail (#687)', () => {
  beforeEach(() => {
    sessionStore.setSessions([{ id: 'c2', title: 'other', status: 'idle' }]);
    sessionStore.clearCardNotStarted('c1');
  });
  afterEach(() => sessionStore.clearCardNotStarted('c1'));

  it('gets a row, in rail order, saying it never started', async () => {
    await mountCard();
    const row = sessionStore.getRailOrder().flat.find((s) => s.id === 'c1');
    expect(row).toBeDefined();
    expect(row!.status).toBe('not-started');
    // the panel's own title and folder, so the row is not a blank placeholder
    expect(row!.title).toBe('acme');
    expect(row!.folder).toBe('C:\\Projects\\acme');
  });

  it('does not take a row from a card that STARTED', async () => {
    // the same mount, one difference: main answers. Nothing may be marked, or
    // every healthy card would carry a phantom row behind main's real one.
    const bridge = (window as unknown as { switchboard: { sessions: Record<string, unknown> } })
      .switchboard.sessions;
    bridge.create = () =>
      Promise.resolve({
        id: 'live-1',
        identity: { title: 'acme', folder: 'C:\\Projects\\acme', accentColor: 'var(--accent-teal)' },
        status: 'idle',
        autonomy: 'ask',
        transport: 'stream',
        exitCode: null,
        createdAt: '2026-08-24T00:00:00.000Z',
      });

    await mountCard();

    expect(sessionStore.getRailOrder().flat.find((s) => s.id === 'c1')).toBeUndefined();
  });
});

describe('a pick from a card\'s own history (#1090)', () => {
  it('the same folder is the same folder, however it was spelled', () => {
    expect(samePickFolder('C:\\Projects\\sb', 'C:\\Projects\\sb')).toBe(true);
    expect(samePickFolder('C:\\Projects\\sb\\', 'c:/projects/sb')).toBe(true);
    expect(samePickFolder('/home/dan/sb/', '/home/dan/sb')).toBe(true);
  });

  it('another project is not — that pick still opens a card of its own', () => {
    expect(samePickFolder('C:\\Projects\\sb', 'C:\\Projects\\sb-2')).toBe(false);
    expect(samePickFolder('/home/dan/sb', '/home/dan/other')).toBe(false);
    expect(samePickFolder('/home/dan/sb', undefined)).toBe(false);
    expect(samePickFolder('', '')).toBe(false);
  });

  // #1127 — what the card does with main's answer to a pick. The panel that
  // calls this needs a live dockview, so the decision is a function and the
  // decision is what is tested: two of these branches are the difference
  // between asking before work is thrown away and not asking.
  describe('afterSwitchAnswer', () => {
    it('ASKS when a busy session refused a pick that did not carry the yes', () => {
      expect(afterSwitchAnswer({ ok: false, reason: 'busy', busy: 'working' }, false)).toEqual({
        kind: 'ask',
        busy: 'working',
      });
      expect(afterSwitchAnswer({ ok: false, reason: 'busy', busy: 'waiting' }, false)).toEqual({
        kind: 'ask',
        busy: 'waiting',
      });
    });

    it('does NOT ask a second time — a `busy` to a request that carried the yes is a notice', () => {
      // main lifts the busy refusal for that request, so this is an older main
      // or something stranger; a loop of questions would be the worst answer
      expect(afterSwitchAnswer({ ok: false, reason: 'busy', busy: 'working' }, true)).toEqual({
        kind: 'notice',
        reason: 'busy',
      });
    });

    it('falls back to the notice when main says busy without saying with what', () => {
      expect(afterSwitchAnswer({ ok: false, reason: 'busy' }, false)).toEqual({ kind: 'notice', reason: 'busy' });
    });

    it('says why for every other refusal, with or without the yes', () => {
      for (const reason of ['held', 'unavailable', 'no-card', 'bad-request'] as const) {
        for (const stopFirst of [false, true]) {
          expect(afterSwitchAnswer({ ok: false, reason }, stopFirst)).toEqual({ kind: 'notice', reason });
        }
      }
    });

    it('re-arms the card only when main actually moved it', () => {
      expect(afterSwitchAnswer({ ok: true, changed: true }, false)).toEqual({ kind: 'rearm' });
      expect(afterSwitchAnswer({ ok: true, changed: true }, true)).toEqual({ kind: 'rearm' });
      // already in that conversation: the session is left alone
      expect(afterSwitchAnswer({ ok: true, changed: false }, false)).toEqual({ kind: 'close' });
      expect(afterSwitchAnswer({ ok: true, changed: false }, true)).toEqual({ kind: 'close' });
    });

    it('treats no answer at all — a rejected or refused call — as "could not be opened"', () => {
      expect(afterSwitchAnswer(null, false)).toEqual({ kind: 'notice', reason: 'unavailable' });
      expect(afterSwitchAnswer(undefined, true)).toEqual({ kind: 'notice', reason: 'unavailable' });
    });
  });

  it('every refusal has a sentence, and they are three different ones', () => {
    expect(switchRefusalKey('busy')).toBe('sessionHistory.switchBusy');
    // its own sentence, not the greyed-out row's hover text (#1099)
    expect(switchRefusalKey('held')).toBe('sessionHistory.switchHeld');
    for (const reason of ['unavailable', 'no-card', 'bad-request'] as const) {
      expect(switchRefusalKey(reason)).toBe('sessionHistory.openFailed');
    }
  });
});

// Issue 2190: the card's folder was renamed or moved. Main says so by name, and
// only then does the card offer to choose the new one. What the move does is
// main's (`moved-folder.test.ts`); this is what the card asks, and when.
describe('a card whose folder is gone (issue 2190)', () => {
  const OLD = 'C:\\Projects\\acme';
  const NEW = 'D:\\work\\acme';
  let look: Record<string, unknown>;
  let done: Record<string, unknown>;
  let answer: unknown;
  let calls: { picked: unknown[][]; looked: unknown[]; moved: unknown[]; told: [string, unknown][] };

  const LOOK = { ok: true, from: OLD, to: NEW, others: [], stay: [], projects: [], conversation: 'goes-on', aiName: 'Claude Code' };
  const other = (cardId: string, conversation = 'goes-on') => ({ cardId, title: `name-${cardId}`, conversation });

  beforeEach(() => {
    look = LOOK;
    done = { ok: true, moved: [{ cardId: 'c1', folder: NEW }], notes: [], sure: true };
    answer = { notStarted: { reason: 'folder-missing', folder: OLD } };
    calls = { picked: [], looked: [], moved: [], told: [] };
    Object.assign((window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions, {
      create: () => {
        created += 1;
        return Promise.resolve(answer);
      },
      pickFolder: (...a: unknown[]) => {
        calls.picked.push(a);
        return Promise.resolve(NEW);
      },
      movedFolderLook: (a: unknown) => {
        calls.looked.push(a);
        return Promise.resolve(look);
      },
      movedFolderMove: (a: unknown) => {
        calls.moved.push(a);
        return Promise.resolve(done);
      },
    });
  });

  /** The card, with panels that keep the parameters they are given, as dockview's do. */
  let at: string;
  async function mount(): Promise<void> {
    at = OLD;
    await draw();
  }
  async function draw(): Promise<void> {
    const base = panelProps('c1');
    const panel = (id: string) => ({
      api: {
        updateParameters: (p: { folder?: string }) => {
          calls.told.push([id, p]);
          if (id === 'session-c1' && p.folder) at = p.folder;
        },
      },
    });
    const props = {
      ...base,
      containerApi: { getPanel: (id: string) => panel(id), removePanel: off },
      params: { ...base.params, folder: at },
    } as unknown as IDockviewPanelProps<CardParams>;
    await act(async () => {
      root!.render(React.createElement(components.sessionCard, props));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
  const overlay = (): HTMLElement => host.querySelector('[data-testid="card-overlay"]')!;
  const asked = (): string | null => overlay().querySelector('[data-moved-folder]')?.getAttribute('data-moved-folder') ?? null;
  const press = async (label: string): Promise<void> => {
    const b = [...overlay().querySelectorAll('button')].find((x) => x.textContent === label);
    if (!b) throw new Error(`no button ${label} in: ${overlay().textContent}`);
    await act(async () => {
      b.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    await draw();
  };
  const CHOOSE = en.movedFolder.choose;

  it('names the folder, with Try again first, then the new button, then Close', async () => {
    await mount();
    expect(overlay().textContent).toContain(OLD);
    expect([...overlay().querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      en.grid.tryAgain,
      CHOOSE,
      en.grid.close,
    ]);
    expect(endedCopy({ kind: 'never-started', folderMissing: { folder: OLD } }).detail).toBe('grid.notStartedFolderMissing');
  });

  it('says that a missing drive may not be connected', async () => {
    answer = { notStarted: { reason: 'folder-missing', folder: OLD, driveMissing: true } };
    await mount();
    expect(overlay().textContent).toContain('It may not be connected');
    expect(overlay().querySelector('button')?.textContent).toBe(en.grid.tryAgain);
  });

  it('is not offered for any other failed start', async () => {
    answer = null;
    await mount();
    expect(overlay().querySelector('[data-testid="card-choose-folder"]')).toBeNull();
    expect(endedCopy({ kind: 'never-started', pickRefused: true }).chooseFolder).toBeUndefined();
    expect(endedCopy({ kind: 'exited', code: 1, crashed: true }).chooseFolder).toBeUndefined();
  });

  it('with nothing to ask, picks near the old folder, moves, and starts there', async () => {
    await mount();
    expect(created).toBe(1);
    await press(CHOOSE);
    expect(calls.picked).toEqual([[undefined, OLD]]);
    expect(calls.moved).toEqual([{ cardId: 'c1', folder: OLD, to: NEW, others: [], projects: [] }]);
    expect(calls.told).toEqual([['session-c1', { folder: NEW }]]);
    expect(created).toBe(2);
  });

  it('asks once about the other sessions, and moves them only when told to', async () => {
    look = { ...LOOK, others: [other('c2'), other('c3', 'may-start-new'), other('c4')], stay: ['name-c5'] };
    done = { ...done, moved: ['c1', 'c2', 'c3', 'c4'].map((cardId) => ({ cardId, folder: NEW })) };
    await mount();
    await press(CHOOSE);
    expect(asked()).toBe('others');
    const words = overlay().textContent;
    expect(words).toContain('3 other sessions used this folder. Move them too?');
    expect(words).toContain('name-c2, name-c3, name-c4');
    expect(words).toContain('a new one may start, in: name-c3.');
    expect(words).toContain('name-c5');
    expect(calls.moved).toEqual([]);
    await press('Move them too');
    expect(calls.moved).toEqual([{ cardId: 'c1', folder: OLD, to: NEW, others: ['c2', 'c3', 'c4'], projects: [] }]);
    expect(calls.told.map(([id]) => id)).toEqual(['session-c1', 'session-c2', 'session-c3', 'session-c4']);
  });

  it('"Only this one" moves no other card', async () => {
    look = { ...LOOK, others: [other('c2')] };
    await mount();
    await press(CHOOSE);
    expect(overlay().textContent).toContain('1 other session used this folder. Move it too?');
    await press(en.movedFolder.othersOnlyThis);
    expect(calls.moved).toEqual([{ cardId: 'c1', folder: OLD, to: NEW, others: [], projects: [] }]);
  });

  it('asks everything before it moves anything, and Cancel at any question changes nothing', async () => {
    look = {
      ...LOOK,
      otherProject: { by: 'origin', was: 'x.test/a', now: 'x.test/b' },
      others: [other('c2')],
      conversation: 'may-start-new',
      aiName: 'Gemini',
    };
    await mount();
    await press(CHOOSE);
    expect(asked()).toBe('other-project');
    // both folders are named, and what they are
    for (const words of [OLD, NEW, 'x.test/a', 'x.test/b']) expect(overlay().textContent).toContain(words);
    await press(en.movedFolder.otherConfirm);
    expect(asked()).toBe('others');
    await press('Move it too');
    expect(asked()).toBe('conversation');
    expect(overlay().textContent).toContain('Gemini');
    await press(en.movedFolder.cancel);
    expect(calls.moved).toEqual([]);
    expect(created).toBe(1);
    expect(overlay().querySelector('[data-testid="card-choose-folder"]')).not.toBeNull();
    // and all the way through, it goes with what was answered
    await press(CHOOSE);
    await press(en.movedFolder.otherConfirm);
    await press('Move it too');
    await press(en.movedFolder.conversationConfirm);
    expect(calls.moved).toEqual([{ cardId: 'c1', folder: OLD, to: NEW, others: ['c2'], projects: [] }]);
  });

  it('an AI that cannot reopen a conversation says that a new one starts', async () => {
    look = { ...LOOK, conversation: 'starts-new', aiName: 'Gemini' };
    await mount();
    await press(CHOOSE);
    expect(overlay().textContent).toContain("Gemini can't open an earlier conversation again");
  });

  it('holds the start until the user has read what they have to do', async () => {
    done = {
      ...done,
      notes: [
        { kind: 'links-broken', command: 'git worktree repair "D:/work/acme/x"', folder: NEW },
        { kind: 'project-taken', name: 'Acme', other: 'Beta' },
      ],
    };
    await mount();
    await press(CHOOSE);
    expect(asked()).toBe('done');
    expect(overlay().textContent).toContain('git worktree repair "D:/work/acme/x"');
    expect(overlay().textContent).toContain('Beta');
    expect(created).toBe(1);
    await press(en.movedFolder.start);
    expect(created).toBe(2);
  });

  it('a refusal says why and leaves the card as it was; a cancelled picker says nothing', async () => {
    look = { ok: false, reason: 'cannot-open' };
    await mount();
    await press(CHOOSE);
    expect(overlay().querySelector('[role="status"]')?.textContent).toBe(en.movedFolder.refused['cannot-open']);
    expect(calls.moved).toEqual([]);
    (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions.pickFolder = () =>
      Promise.resolve(null);
    await press(CHOOSE);
    expect(overlay().querySelector('[role="status"]')).toBeNull();
    expect(calls.looked).toHaveLength(1);
  });

  it('asks before a project nobody can vouch for goes along, and takes no for an answer', async () => {
    look = { ...LOOK, projects: [{ id: 'p', name: 'Acme', from: OLD, to: NEW }] };
    for (const [label, projects] of [
      ['Yes, move the project too', ['p']],
      ['No, leave the project', []],
    ] as const) {
      calls.moved = [];
      await mount();
      await press(CHOOSE);
      expect(asked()).toBe('projects');
      for (const words of ['Acme', OLD, NEW]) expect(overlay().textContent).toContain(words);
      await press(label);
      expect(calls.moved).toEqual([{ cardId: 'c1', folder: OLD, to: NEW, others: [], projects }]);
    }
  });

  it('waits when nothing shows that it is the right folder, and can choose again until it starts', async () => {
    done = { ...done, sure: false, moved: ['c1', 'c2'].map((cardId) => ({ cardId, folder: NEW })) };
    await mount();
    await press(CHOOSE);
    expect(asked()).toBe('done');
    expect(overlay().textContent).toContain(NEW);
    // neither this card nor the other one may start there yet
    expect(calls.told).toEqual([]);
    expect(created).toBe(1);

    // a cancelled picker, and a refusal, leave it so
    const { sessions } = (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard;
    const pick = sessions.pickFolder;
    sessions.pickFolder = () => Promise.resolve(null);
    await press(en.movedFolder.chooseAgain);
    expect(asked()).toBe('done');
    sessions.pickFolder = pick;
    look = { ok: false, reason: 'no-folder' };
    await press(en.movedFolder.chooseAgain);
    expect(asked()).toBe('done');
    expect(overlay().querySelector('[role="status"]')?.textContent).toBe(en.movedFolder.refused['no-folder']);

    // the next pick takes the place of the first
    look = LOOK;
    const RIGHT = 'E:\\right\\acme';
    done = { ok: true, sure: true, notes: [], moved: [{ cardId: 'c1', folder: RIGHT }] };
    calls.looked = [];
    await press(en.movedFolder.chooseAgain);
    expect(calls.looked).toEqual([{ cardId: 'c1', folder: OLD, to: NEW, again: true }]);
    expect(calls.moved.at(-1)).toMatchObject({ folder: OLD, again: true });
    expect(calls.told).toEqual([['session-c1', { folder: RIGHT }]]);
    expect(created).toBe(2);
  });

  it('puts the keyboard back on the button when nothing came of it', async () => {
    look = { ...LOOK, others: [other('c2')] };
    await mount();
    const button = (): HTMLElement => overlay().querySelector('[data-testid="card-choose-folder"]')!;
    button().focus();
    await press(CHOOSE);
    await press(en.movedFolder.cancel);
    expect(document.activeElement).toBe(button());
    (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions.pickFolder = () =>
      Promise.resolve(null);
    await press(CHOOSE);
    expect(document.activeElement).toBe(button());
    // but not away from something else the user went to meanwhile
    const elsewhere = document.body.appendChild(document.createElement('input'));
    (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions.pickFolder = () => {
      elsewhere.focus();
      return Promise.resolve(null);
    };
    await press(CHOOSE);
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it('says why it waits when no note does, and names both remotes when they differ', async () => {
    done = { ...done, sure: false };
    await mount();
    await press(CHOOSE);
    expect(overlay().textContent).toContain(en.movedFolder.unsure);
    done = { ...done, notes: [{ kind: 'other-remote', was: 'x.test/me/shopA', now: 'x.test/me/shopB' }] };
    await press(en.movedFolder.chooseAgain);
    expect(asked()).toBe('done');
    for (const words of ['x.test/me/shopA', 'x.test/me/shopB']) expect(overlay().textContent).toContain(words);
    expect(overlay().textContent).not.toContain(en.movedFolder.unsure);
    expect(created).toBe(1);
  });

  it('one that went along with another card says where it is', async () => {
    look = { ok: false, reason: 'moved-along', folder: NEW };
    await mount();
    await press(CHOOSE);
    const said = overlay().querySelector('[role="status"]')?.textContent;
    expect(said).toContain(NEW);
    expect(said).toContain('Try again');
  });

  describe('on a drive that did not answer', () => {
    const SILENT = { notStarted: { reason: 'folder-missing', folder: OLD, noAnswer: true } };
    let say: ((a: unknown) => void)[];
    beforeEach(() => {
      say = [];
      answer = SILENT;
      (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions.driveAnswers = () =>
        new Promise((resolve) => say.push(resolve));
    });
    const answers = async (a: unknown): Promise<void> => {
      await act(async () => {
        say.at(-1)!(a);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await draw();
    };

    it('starts by itself when it answers, and says that it is looking', async () => {
      await mount();
      expect(overlay().textContent).toContain(en.grid.notStartedLooking);
      expect(created).toBe(1);
      await answers('answers');
      expect(created).toBe(2);
    });

    it('does not go on for ever, until the user presses Try again', async () => {
      await mount();
      for (const n of [2, 3, 4]) {
        await answers('answers');
        expect(created).toBe(n);
      }
      expect(say).toHaveLength(3);
      expect(overlay().textContent).not.toContain(en.grid.notStartedLooking);
      await press(en.grid.tryAgain);
      expect(say).toHaveLength(4);
    });

    it('says that the drive is not there when that is what came of it', async () => {
      await mount();
      await answers('drive-gone');
      expect(overlay().textContent).toContain('It may not be connected');
      expect(created).toBe(1);
      expect(say).toHaveLength(1);
    });

    it('does not start under a user who is choosing a folder', async () => {
      look = { ...LOOK, others: [other('c2')] };
      await mount();
      await press(CHOOSE);
      expect(asked()).toBe('others');
      await answers('answers');
      expect(created).toBe(1);
      expect(asked()).toBe('others');
    });
  });

  it('says that a share does not answer', async () => {
    answer = { notStarted: { reason: 'folder-missing', folder: OLD, noAnswer: true } };
    (window as unknown as { switchboard: { sessions: Record<string, unknown> } }).switchboard.sessions.driveAnswers = () =>
      Promise.resolve('no-answer');
    await mount();
    expect(overlay().textContent).toContain('does not answer');
    expect(overlay().querySelector('[data-testid="card-choose-folder"]')).not.toBeNull();
  });

  it('says what git said, what to run and what stays; a copy is named as one', async () => {
    done = {
      ...done,
      notes: [
        { kind: 'git-unread', folder: NEW, name: 'Acme', reason: 'detected dubious ownership', command: 'git config --global --add safe.directory X' },
        { kind: 'copy', folder: NEW, original: 'D:\\original' },
        { kind: 'sessions-stay', titles: ['left behind'] },
      ],
    };
    await mount();
    await press(CHOOSE);
    for (const words of ['detected dubious ownership', 'safe.directory X', 'Acme', 'D:\\original', 'left behind']) {
      expect(overlay().textContent).toContain(words);
    }
  });

  it('every reason, note and question has its words', async () => {
    const { MOVED_FOLDER_REFUSALS } = await import('../../../shared/moved-folder');
    expect(Object.keys(en.movedFolder.refused).sort()).toEqual([...MOVED_FOLDER_REFUSALS].sort());
  });
});
