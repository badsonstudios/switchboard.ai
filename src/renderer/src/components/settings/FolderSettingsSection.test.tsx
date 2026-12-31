// @vitest-environment jsdom
// Settings ▸ AIs ▸ Folders with Codex or Claude settings of their own: the answers so far, and
// taking one back. An answer is given on a session's card, never here.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import type { FolderSettingsDecision } from '../../../../shared/folder-ai-settings';
import { initI18nForTests } from '../../i18n/test-i18n';
import { FolderSettingsSection } from './FolderSettingsSection';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root;
let host: HTMLElement;
const forget = vi.fn();

async function render(list: FolderSettingsDecision[] | undefined): Promise<void> {
  (window as unknown as { switchboard: unknown }).switchboard = list && {
    sessions: { folderDecisions: () => Promise.resolve(list), forgetFolderDecision: forget },
  };
  await act(async () => {
    root.render(<FolderSettingsSection open />);
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  forget.mockReset();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await initI18nForTests();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('FolderSettingsSection', () => {
  it('lists each folder with its answer', async () => {
    await render([
      { key: 'a', ai: 'Codex', folder: 'C:/a', use: true },
      { key: 'b', ai: 'Claude', folder: 'C:/b', use: false },
    ]);
    expect([...host.querySelectorAll('[data-codex-folder]')].map((r) => r.textContent)).toEqual([
      'C:/a · Codex · usedAsk again',
      'C:/b · Claude · left outAsk again',
    ]);
  });

  it('"Ask again" takes the answer back, and the keyboard stays in the window', async () => {
    forget.mockResolvedValue([]);
    await render([{ key: 'a', ai: 'Codex', folder: 'C:/a', use: true }]);
    await act(async () => {
      host.querySelector('button')!.click();
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(forget.mock.calls).toEqual([['a']]);
    expect(host.textContent).toContain('No answers yet.');
    expect(host.contains(document.activeElement)).toBe(true);
  });

  it('a yes that could not be taken back for good says so, and can be tried again', async () => {
    const back: FolderSettingsDecision = { key: 'a', ai: 'Codex', folder: 'C:/a', use: true, returns: true };
    forget.mockResolvedValue([back]);
    await render([{ key: 'a', ai: 'Codex', folder: 'C:/a', use: true }]);
    const press = () =>
      act(async () => {
        host.querySelector('button')!.click();
        for (let i = 0; i < 4; i++) await Promise.resolve();
      });
    await press();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('could not be saved');
    expect(host.textContent).toContain('your yes counts again');
    await press();
    expect(forget).toHaveBeenCalledTimes(2);
  });

  it('says so when there are none, and draws without a bridge', async () => {
    await render([]);
    expect(host.textContent).toContain('No answers yet.');
    await render(undefined);
    expect(host.textContent).toContain('No answers yet.');
  });
});
