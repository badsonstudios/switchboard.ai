// @vitest-environment jsdom
// The summary of the one automatic upgrade (issue 2260): once, until it is
// closed; every kind there is something of, and none there is nothing of; and
// again when it is asked for.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../shared/i18n/locales/en.json';
import { UPGRADE_KINDS, type UpgradeSummary } from '../../../shared/upgrade';
import { initI18nForTests } from '../i18n/test-i18n';
import { hasUpgradeSummary, loadUpgradeSummary, resetUpgradeSummaryForTests, showUpgradeSummary } from '../lib/upgrade-summary';
import { UpgradeNotice } from './UpgradeNotice';

const read = vi.fn();
let root: Root;
const q = (sel: string): HTMLElement | null => document.querySelector<HTMLElement>(sel);
const lines = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-upgrade-line]')].map((x) => x.dataset.upgradeLine!);

async function start(answer: unknown, fails = false): Promise<void> {
  window.switchboard = {
    workspace: { upgradeSummary: () => (fails ? Promise.reject(new Error('no')) : answer), upgradeRead: read },
  } as unknown as typeof window.switchboard;
  await act(async () => loadUpgradeSummary());
}
const summary = (more: Partial<UpgradeSummary> = {}): UpgradeSummary => ({
  at: '2026-12-27T08:00:00.000Z',
  backup: 'C:/data/backup-before-0.9.0-1',
  counts: { pms: 2, jobsPast: 1, groups: 3 },
  ...more,
});

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
  read.mockReset();
  resetUpgradeSummaryForTests();
  document.body.innerHTML = '<input id="typing"><div id="host"></div>';
  root = createRoot(document.getElementById('host')!);
  await act(async () => root.render(<UpgradeNotice />));
});
afterEach(async () => act(async () => root.unmount()));

describe('the summary of the upgrade', () => {
  it('says each kind there is something of, in its order, and where the backup is', async () => {
    await start(summary());
    expect(lines()).toEqual(['pms', 'jobsPast', 'groups']);
    const text = q('[data-testid="upgrade-notice"]')!.textContent;
    expect(text).toContain('2 PM sessions are PMs of their projects, as they were');
    expect(text).toContain('3 session groups are gone');
    expect(text).toContain('C:/data/backup-before-0.9.0-1');
    expect(text).toContain('HOW TO GO BACK');
  });

  it('from 0.9.0 it says that, and not what the update before it said', async () => {
    await start(summary({ from: '0.9.0', counts: { pmsBack: 2, pmsPlain: 2 } }));
    expect(q('[data-testid="upgrade-notice"]')!.textContent).toContain('A project can have several PMs again.');
    expect(lines()).toEqual(['pmsBack']);
  });

  it('has words for every kind, for one and for more, with the number in them', async () => {
    for (const n of [1, 7]) {
      await act(async () => resetUpgradeSummaryForTests());
      await start(summary({ counts: Object.fromEntries(UPGRADE_KINDS.map((k) => [k, n])), products: 'C:/data/operator/products.md' }));
      expect(lines()).toEqual([...UPGRADE_KINDS]);
      for (const li of document.querySelectorAll<HTMLElement>('[data-upgrade-line]')) {
        expect(li.textContent).not.toMatch(/upgrade\.line|[{}#]/);
        if (n === 7) expect(li.textContent).toContain('7');
      }
      expect(q('[data-upgrade-line="products"]')!.textContent).toContain('C:/data/operator/products.md');
    }
    expect(Object.keys(en.upgrade.line).sort()).toEqual([...UPGRADE_KINDS].sort());
  });

  it('takes the keyboard from nobody, and is read out', async () => {
    document.getElementById('typing')!.focus();
    await start(summary());
    expect(document.activeElement?.id).toBe('typing');
    expect(q('[data-testid="upgrade-notice"]')!.getAttribute('role')).toBe('status');
    expect(q('[role="dialog"]')).toBeNull();
  });

  it('is closed once and for all, and there again when it is asked for', async () => {
    await start(summary());
    await act(async () => q('[data-testid="upgrade-notice-read"]')!.click());
    expect(lines()).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => showUpgradeSummary());
    expect(lines()).toHaveLength(3);
    await act(async () => q('[data-testid="upgrade-notice-read"]')!.click());
    expect(lines()).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('read in an earlier run: not on screen, and there when it is asked for', async () => {
    await start(summary({ read: true }));
    expect(lines()).toEqual([]);
    expect(hasUpgradeSummary()).toBe(true);
    await act(async () => showUpgradeSummary());
    expect(lines()).toHaveLength(3);
  });

  it.each([
    ['nothing was changed', false],
    ['main does not answer', true],
  ])('%s: there is nothing on screen, and nothing to ask for', async (_what, fails) => {
    await start(undefined, fails);
    await act(async () => showUpgradeSummary());
    expect(hasUpgradeSummary()).toBe(false);
    expect(q('[data-testid="upgrade-notice"]')!.textContent).toBe('');
  });
});
