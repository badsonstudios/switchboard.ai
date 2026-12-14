// @vitest-environment jsdom
// The session footer's "Billing an API key" badge (issue 1920).
//
// Rendered through the REAL panel contribution, the way the card reaches it,
// so a prop that stops being threaded from the panel context is red here.
//
//   • `none` (the subscription)        → nothing
//   • nothing said                     → nothing
//   • a source the CLI sends today     → the badge, with that source's tooltip
//   • a word we do not know            → the badge, generic wording + the word
//   • Settings ▸ Sessions switched off → nothing, whatever the source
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

const badge = (): HTMLElement | null => host.querySelector('[data-testid="api-key-badge"]');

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

describe('the API key billing badge (issue 1920)', () => {
  it('shows nothing on the subscription', async () => {
    await mount({ apiKeySource: 'none' });
    expect(host.querySelector('[data-testid="composer-options"]')).not.toBeNull();
    expect(badge()).toBeNull();
  });

  it('shows nothing when the CLI has said nothing', async () => {
    await mount({});
    expect(badge()).toBeNull();
  });

  it('says "Billing an API key" for the environment variable, and how to undo it', async () => {
    await mount({ apiKeySource: 'ANTHROPIC_API_KEY' });
    expect(badge()!.textContent).toBe('Billing an API key');
    expect(badge()!.dataset.apiKeySource).toBe('ANTHROPIC_API_KEY');
    const tip = badge()!.title;
    expect(tip).toContain('ANTHROPIC_API_KEY environment variable');
    expect(tip).toContain('remove ANTHROPIC_API_KEY');
    expect(tip).toContain('restart this session');
  });

  it('names each source the CLI sends today', async () => {
    await mount({ apiKeySource: 'apiKeyHelper' });
    expect(badge()!.title).toContain('apiKeyHelper command');
    await mount({ apiKeySource: '/login managed key' });
    expect(badge()!.title).toContain('Anthropic Console account');
  });

  it('a word it does not know still shows the badge, generic, with the CLI`s word in it', async () => {
    await mount({ apiKeySource: 'temporary' });
    expect(badge()!.textContent).toBe('Billing an API key');
    expect(badge()!.title).toContain('“temporary”');
    expect(badge()!.title).toContain('remove the API key Claude Code is using');
  });

  it('is gone the moment Settings hides it, and back when it is shown again', async () => {
    await mount({ apiKeySource: 'ANTHROPIC_API_KEY' });
    expect(badge()).not.toBeNull();
    await act(async () => setApiKeyBadgeShown(false));
    expect(badge()).toBeNull();
    await act(async () => setApiKeyBadgeShown(true));
    expect(badge()).not.toBeNull();
  });
});
