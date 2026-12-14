// @vitest-environment jsdom
// The session footer's "Fast mode" badge (issue 1793).
//
// Rendered through the REAL panel contribution, the way the card reaches it,
// so a prop that stops being threaded from the panel context is red here.
//
//   • `on`                              → the badge, with the credits tooltip
//   • `cooldown` (on, paused)           → the badge, the tooltip says paused
//   • `off`, nothing said, unknown word → nothing
//   • beside "Billing an API key"       → both, in the same wrapping row
//   • the API-key badge's switch        → hides only that one
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionPanels } from '../extensibility/panels';
import type { PanelContext } from '../extensibility/contributions';
import { resetApiKeyBadgeForTests, setApiKeyBadgeShown } from '../lib/api-key-billing';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const feedPanel = sessionPanels.find((p) => p.id === 'feed')!;

let host: HTMLDivElement;
let root: Root;

function installBridge(): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      blocks: () => Promise.resolve([]),
      onBlock: () => () => {},
      onReset: () => () => {},
    },
    sessions: {
      slashCommands: () => Promise.resolve([]),
    },
    workspace: { getUi: () => Promise.resolve({}), setUi: () => {} },
  };
}

async function mount(over: Partial<PanelContext>): Promise<void> {
  const ctx: PanelContext = {
    sessionId: 'live-1',
    cardId: 'card-1',
    title: 'acme-web',
    visible: true,
    dockEpoch: 0,
    theme: 'nordic',
    colorScheme: 'dark',
    changed: 0,
    controlsLock: null,
    transport: 'stream',
    setView: () => {},
    ...over,
  };
  await act(async () => {
    root.render(feedPanel.render(ctx));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

const badge = (): HTMLElement | null => host.querySelector('[data-testid="fast-mode-badge"]');
const apiKeyBadge = (): HTMLElement | null => host.querySelector('[data-testid="api-key-badge"]');

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  installBridge();
  resetApiKeyBadgeForTests();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetApiKeyBadgeForTests();
});

describe('the fast mode badge (issue 1793)', () => {
  it('shows nothing when fast mode is off', async () => {
    await mount({ fastModeState: 'off' });
    expect(host.querySelector('[data-testid="composer-options"]')).not.toBeNull();
    expect(badge()).toBeNull();
  });

  it('shows nothing when the CLI has said nothing (an older CLI, another AI)', async () => {
    await mount({});
    expect(badge()).toBeNull();
  });

  it('shows nothing for a word it does not know', async () => {
    await mount({ fastModeState: 'turbo' });
    expect(badge()).toBeNull();
  });

  it('says "Fast mode" when it is on, and that it draws from usage credits', async () => {
    await mount({ fastModeState: 'on' });
    expect(badge()!.textContent).toBe('Fast mode');
    expect(badge()!.dataset.fastModeState).toBe('on');
    const tip = badge()!.title;
    expect(tip).toContain('fast mode is on for this session');
    expect(tip).toContain('draws from your usage credits');
    expect(tip).not.toContain('paused');
  });

  it('is quiet: the row`s muted ink, not a warning colour', async () => {
    await mount({ fastModeState: 'on' });
    expect(badge()!.style.color).toBe('var(--muted)');
  });

  it('still shows while fast mode cools down, and says it is paused', async () => {
    await mount({ fastModeState: 'cooldown' });
    expect(badge()!.textContent).toBe('Fast mode');
    expect(badge()!.dataset.fastModeState).toBe('cooldown');
    expect(badge()!.title).toContain('paused for the moment after a rate limit');
  });

  it('sits beside "Billing an API key" in the same row, and that badge`s switch hides only that one', async () => {
    await mount({ fastModeState: 'on', apiKeySource: 'ANTHROPIC_API_KEY' });
    const row = host.querySelector('[data-testid="composer-options"]')!;
    expect(row.contains(badge())).toBe(true);
    expect(row.contains(apiKeyBadge())).toBe(true);
    // the API-key badge first, then this one: adjacent siblings
    expect(apiKeyBadge()!.nextElementSibling).toBe(badge());
    // the row wraps (#903), so two badges cannot push anything out of it
    expect((row as HTMLElement).style.flexWrap).toBe('wrap');
    await act(async () => setApiKeyBadgeShown(false));
    expect(apiKeyBadge()).toBeNull();
    expect(badge()).not.toBeNull();
  });
});
