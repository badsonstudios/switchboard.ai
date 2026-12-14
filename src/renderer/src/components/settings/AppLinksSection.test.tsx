// @vitest-environment jsdom
// Settings ▸ General ▸ Links to other apps (#1658).
//
// Main owns the list; this pins the wiring: the section shows what main
// answered, says so plainly when there is nothing, and Remove asks main and
// settles on main's answer. A refusal is never shown as a list.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../../i18n/test-i18n';
import { AppLinksSection } from './AppLinksSection';
import { ipcRefusal } from '../../../../shared/ipc/refusal';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
let host: HTMLElement;

function stub(files: Record<string, unknown> | undefined): void {
  (window as unknown as { switchboard: unknown }).switchboard = files ? { files } : undefined;
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}

async function render(open = true): Promise<void> {
  await act(async () => {
    root!.render(<AppLinksSection open={open} />);
  });
  await flush();
}

const kinds = (): string[] =>
  [...host.querySelectorAll('[data-app-link-kind]')].map((el) => el.getAttribute('data-app-link-kind')!);

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await initI18nForTests();
});

afterEach(async () => {
  if (root) {
    const r = root;
    root = null;
    await act(async () => r.unmount());
  }
  stub(undefined);
});

describe('the app-link kinds setting', () => {
  it("lists main's kinds under its own title, each with a Remove button", async () => {
    stub({ appLinkKinds: () => Promise.resolve(['obsidian', 'vscode']), forgetAppLinkKind: vi.fn() });
    await render();
    expect(host.textContent).toContain('Links to other apps');
    expect(kinds()).toEqual(['obsidian', 'vscode']);
    expect(host.querySelector('[data-app-link-forget="vscode"]')!.getAttribute('aria-label')).toBe(
      'Stop opening vscode links without asking'
    );
  });

  it('says plainly when nothing is allowed yet', async () => {
    stub({ appLinkKinds: () => Promise.resolve([]), forgetAppLinkKind: vi.fn() });
    await render();
    expect(kinds()).toEqual([]);
    expect(host.textContent).toContain('None yet. A link to another app asks before it opens.');
  });

  it('Remove asks main, and shows the list main answers', async () => {
    const forget = vi.fn(() => Promise.resolve(['obsidian']));
    stub({ appLinkKinds: () => Promise.resolve(['obsidian', 'vscode']), forgetAppLinkKind: forget });
    await render();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-app-link-forget="vscode"]')!.click();
    });
    await flush();
    expect(forget).toHaveBeenCalledWith('vscode');
    expect(kinds()).toEqual(['obsidian']);
  });

  it('a refusal is not a list: nothing is shown as allowed', async () => {
    stub({
      appLinkKinds: () => Promise.resolve(ipcRefusal('links:appKinds', 'capability-not-held')),
      forgetAppLinkKind: vi.fn(),
    });
    await render();
    expect(kinds()).toEqual([]);
  });

  it('asks nothing while the window is closed, and survives a window with no bridge', async () => {
    const list = vi.fn(() => Promise.resolve(['vscode']));
    stub({ appLinkKinds: list, forgetAppLinkKind: vi.fn() });
    await render(false);
    expect(list).not.toHaveBeenCalled();
    stub(undefined);
    await render(true);
    expect(kinds()).toEqual([]);
  });
});
