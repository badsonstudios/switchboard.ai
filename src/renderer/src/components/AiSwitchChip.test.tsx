// @vitest-environment jsdom
// The AI switch chip and its menu (#1294, screen 2). The decisions are pinned
// in `lib/ai-switch-view.test.ts`; this pins the behaviour only a mounted menu
// has: a pick asks main, a busy session is a QUESTION with Cancel focused, a
// missing AI opens Manage AIs instead of switching, and the keyboard walks it.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { AiSwitchChip } from './AiSwitchChip';
import { initI18nForTests } from '../i18n/test-i18n';
import { registerSettingsOpener } from '../lib/settings-port';
import { sessionStore } from '../store/session-store';
import { STOP_ARM_MS } from './SessionHistoryDialog';
import type { SwitchAiNext } from '../lib/ai-switch-view';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let host: HTMLDivElement;
let root: Root;
let switched: Array<[string, boolean]>;
let answers: SwitchAiNext[];
let openedSettings: unknown[];
/** every `app:raiseMain` the renderer asked for (#1745) */
let raised: unknown[];
let unregister: () => void;

const ITEMS = [
  {
    kind: 'catalog',
    entry: { id: 'claude-code', name: 'Claude Code', icon: 'claude-code.svg' },
    providerId: 'claude-code',
    registered: true,
    detection: { installed: true, login: 'logged-in', account: 'dan@example.com', plan: 'max', probedAt: 0 },
  },
  { kind: 'provider', entry: { id: 'fake-acp', name: 'Fake ACP' }, providerId: 'fake-acp', registered: true },
  {
    kind: 'catalog',
    entry: { id: 'gemini', name: 'Gemini CLI', icon: 'gemini.svg' },
    registered: false,
    detection: { installed: false, login: 'unknown', probedAt: 0 },
  },
];

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  switched = [];
  answers = [];
  openedSettings = [];
  raised = [];
  (window as unknown as { switchboard: unknown }).switchboard = {
    ais: { list: () => Promise.resolve(ITEMS), onChanged: () => () => {} },
    raiseMain: (trace?: unknown) => {
      raised.push(trace);
      return Promise.resolve(true);
    },
  };
  unregister = registerSettingsOpener((s) => openedSettings.push(s));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  unregister();
  vi.useRealTimers();
});

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function mount(cardId?: string): Promise<void> {
  act(() =>
    root.render(
      <AiSwitchChip
        cardId={cardId}
        providerId="claude-code"
        aiName="Claude Code"
        onSwitch={(id, stopFirst) => {
          switched.push([id, stopFirst]);
          return Promise.resolve(answers.shift() ?? { kind: 'rearm' });
        }}
      />
    )
  );
  await settle();
}

const chip = (): HTMLButtonElement => host.querySelector('[data-testid="composer-ai"]')!;
const menu = (): HTMLElement | null => document.querySelector('[data-testid="ai-switch-menu"]');
const row = (key: string): HTMLButtonElement => document.querySelector(`[data-ai-row="${key}"]`)!;
async function open(): Promise<void> {
  act(() => chip().click());
  await settle();
}

describe('AiSwitchChip (#1294)', () => {
  it('the chip names the AI the card is on, with its icon', async () => {
    await mount();
    expect(chip().textContent).toBe('Claude Code');
    const icon = chip().querySelector<HTMLElement>('[data-ai-icon="mask"]');
    expect(icon?.getAttribute('data-ai-icon-src')).toBe('ai-icons/claude-code.svg');
    // in Claude's own colour (#1326), as on its tab
    expect(icon?.style.backgroundColor).toBe('var(--ai-claude-code-ink, var(--text))');
  });

  it('the menu: every AI, the current one ticked, the missing one dimmed with "set it up…", the sentence, Manage AIs', async () => {
    await mount();
    await open();
    const text = menu()!.textContent ?? '';
    expect(row('claude-code').getAttribute('aria-checked')).toBe('true');
    expect(row('claude-code').textContent).toContain('Logged in as dan@example.com · max');
    expect(row('fake-acp').getAttribute('aria-checked')).toBe('false');
    expect(row('catalog:gemini').dataset.missing).toBe('yes');
    expect(row('catalog:gemini').textContent).toContain('Not installed — set it up…');
    expect(text).toContain('Switching hands this card to another AI with a summary of this conversation. Coming back resumes where that AI left off.');
    expect(text).toContain('Manage AIs…');
  });

  it('a pick switches THIS card, and closes', async () => {
    await mount();
    await open();
    act(() => row('fake-acp').click());
    await settle();
    expect(switched).toEqual([['fake-acp', false]]);
    expect(menu()).toBeNull();
  });

  it('picking the AI it is already on switches nothing', async () => {
    await mount();
    await open();
    act(() => row('claude-code').click());
    await settle();
    expect(switched).toEqual([]);
    expect(menu()).toBeNull();
  });

  it('a busy session is a QUESTION: Cancel has the focus and changes nothing; the yes is armed late and resends with stopFirst', async () => {
    vi.useFakeTimers();
    answers = [{ kind: 'ask', busy: 'working' }];
    await mount();
    await open();
    act(() => row('fake-acp').click());
    await settle();
    const ask = document.querySelector('[data-ai-switch-confirm]')!;
    expect(ask.textContent).toContain('Switching stops the current turn. Switch anyway?');
    const cancel = document.querySelector<HTMLButtonElement>('[data-ai-switch-confirm-cancel]')!;
    const ok = document.querySelector<HTMLButtonElement>('[data-ai-switch-confirm-ok]')!;
    expect(document.activeElement).toBe(cancel);
    expect(ok.disabled).toBe(true);

    // Cancel: back to the list, nothing sent but the first ask
    act(() => cancel.click());
    expect(document.querySelector('[data-ai-switch-confirm]')).toBeNull();
    expect(switched).toEqual([['fake-acp', false]]);

    // ask again, and say yes once it is armed
    answers = [{ kind: 'ask', busy: 'working' }];
    act(() => row('fake-acp').click());
    await settle();
    act(() => {
      vi.advanceTimersByTime(STOP_ARM_MS);
    });
    const ok2 = document.querySelector<HTMLButtonElement>('[data-ai-switch-confirm-ok]')!;
    expect(ok2.disabled).toBe(false);
    act(() => ok2.click());
    await settle();
    expect(switched).toEqual([
      ['fake-acp', false],
      ['fake-acp', false],
      ['fake-acp', true],
    ]);
  });

  it('a refusal keeps the menu open and says why', async () => {
    answers = [{ kind: 'notice', key: 'aiSwitch.refusedUnavailable' }];
    await mount();
    await open();
    act(() => row('fake-acp').click());
    await settle();
    expect(menu()).not.toBeNull();
    expect(document.querySelector('[data-ai-switch-notice]')?.textContent).toBe(
      'Fake ACP is not available in this run, so the card stays where it is.'
    );
  });

  describe('on a PM’s card (issue 2345)', () => {
    const more = [
      { kind: 'provider', entry: { id: 'codex', name: 'Codex' }, providerId: 'codex', registered: true, detection: { installed: true, login: 'logged-out', probedAt: 0 } },
      { kind: 'provider', entry: { id: 'old', name: 'Old AI' }, providerId: 'old', registered: true, noReopen: true },
    ];
    beforeEach(() => {
      const ais = { list: () => Promise.resolve([...ITEMS, ...more]), onChanged: () => () => {} };
      Object.assign((window as unknown as { switchboard: object }).switchboard, { ais });
      sessionStore.setProjects([{ id: 'p', name: 'shop', color: 'red', commonDir: '/r/.git', primaryPath: '/r', hiddenWorktrees: [], pms: ['pm'], worktrees: null }] as never);
    });
    afterEach(() => sessionStore.setProjects([]));

    it('the ones that cannot be a PM are greyed with the whole reason, and are not switched to', async () => {
      await mount('pm');
      await open();
      expect(row('codex').textContent).toContain('Sign in to Codex first.');
      expect(row('old').textContent).toContain('Old AI cannot pick up a conversation after a restart, so it cannot be a PM.');
      act(() => row('old').click());
      expect(menu()).not.toBeNull();
      // signing in is done in Settings
      act(() => row('codex').click());
      await settle();
      expect(openedSettings).toHaveLength(1);
      expect(switched).toEqual([]);
    });

    it('says what a switch keeps, and what a PM does without on the ones that can be picked', async () => {
      await mount('pm');
      await open();
      const text = menu()!.textContent;
      expect(text).toContain('It stays the PM, with its board, its jobs and its worker sessions');
      expect(text).toContain('Switchboard cannot limit what Fake ACP does without asking, in any mode.');
      expect(text).toContain('A PM on Fake ACP cannot be opened in the Claude app on your phone');
      expect(text).toContain('Fake ACP does not say how much of its week is used');
      expect(text).not.toContain('Switchboard cannot limit what Codex does');
      act(() => row('fake-acp').click());
      await settle();
      expect(switched).toEqual([['fake-acp', false]]);
    });

    it('no other card is held to that', async () => {
      await mount('w');
      await open();
      expect(row('codex').dataset.noPm).toBeUndefined();
      expect(menu()!.querySelector('[data-pm-ai-note]')).toBeNull();
    });
  });

  it('a missing AI, and Manage AIs…, open Settings instead of switching', async () => {
    await mount();
    await open();
    act(() => row('catalog:gemini').click());
    await settle();
    expect(switched).toEqual([]);
    expect(openedSettings).toHaveLength(1);
    await open();
    act(() => document.querySelector<HTMLButtonElement>('[data-ai-manage]')!.click());
    expect(openedSettings).toHaveLength(2);
    // in the main window, Settings is already in front: nothing to raise
    expect(raised).toEqual([]);
  });

  // #1745: Settings is drawn in the MAIN window. Chosen in a popped-out
  // window, that window has to come forward, or the click seems to do
  // nothing. A popout is a second document running the main window's
  // JavaScript; a second jsdom document stands in for it.
  it('Manage AIs… in a popped-out window brings the main window forward', async () => {
    act(() => root.unmount());
    const popout = document.implementation.createHTMLDocument('popout');
    host = popout.createElement('div');
    popout.body.appendChild(host);
    root = createRoot(host);
    await mount();
    await open();
    const manage = popout.querySelector<HTMLButtonElement>('[data-ai-manage]');
    expect(manage).not.toBeNull();
    act(() => manage!.click());
    expect(openedSettings).toHaveLength(1);
    expect(raised).toEqual([{ via: 'manage-ais' }]);
  });

  it('the keyboard: it opens on the current AI, the arrows walk and wrap, Escape closes to the chip', async () => {
    await mount();
    await open();
    expect(document.activeElement).toBe(row('claude-code'));
    const key = (k: string): void =>
      act(() => {
        (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
      });
    key('ArrowDown');
    expect(document.activeElement).toBe(row('fake-acp'));
    key('ArrowUp');
    key('ArrowUp');
    expect(document.activeElement).toBe(document.querySelector('[data-ai-manage]'));
    key('Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });

  it('with no AI list (an older preload) it still names its AI and says the list is not available', async () => {
    (window as unknown as { switchboard: unknown }).switchboard = {};
    await mount();
    await open();
    expect(row('claude-code').getAttribute('aria-checked')).toBe('true');
    expect(menu()!.textContent).toContain('The list of AIs is not available. This card stays on Claude Code.');
  });
});
