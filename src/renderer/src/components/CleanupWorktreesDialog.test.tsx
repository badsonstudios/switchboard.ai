// @vitest-environment jsdom
// Clean up finished worktrees (issue 1666): the finished ones ticked and
// first, the rest greyed with the reason, Remove hands over only what is
// ticked, and nothing is offered on an answer git could not give.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { CleanupWorktreesDialog, type CleanupRemoval } from './CleanupWorktreesDialog';
import type { CleanupList, CleanupWorktree } from '../../../shared/projects';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;
const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);

const wt = (name: string, over: Partial<CleanupWorktree> = {}): CleanupWorktree => ({
  path: `/wt/${name}`,
  branch: `feat/${name}`,
  dirty: [],
  unmerged: 0,
  mergedPr: false,
  links: [],
  base: 'main',
  detached: false,
  head: `sha-${name}`,
  locked: false,
  lastTouched: NOW - 3 * 3600_000,
  mergedPrNumber: null,
  ...over,
});

async function render(
  worktrees: CleanupWorktree[] | null,
  open: Record<string, number> = {}
): Promise<{ sent: CleanupRemoval[][]; cancelled: () => number }> {
  const sent: CleanupRemoval[][] = [];
  let cancels = 0;
  const list: CleanupList | null = worktrees ? { projectId: 'p1', base: 'main', worktrees } : null;
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <CleanupWorktreesDialog
        projectName="switchboard"
        load={() => Promise.resolve(list)}
        openSessions={(folder) => open[folder] ?? 0}
        onConfirm={(r) => sent.push(r)}
        onCancel={() => cancels++}
        now={() => NOW}
      />
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { sent, cancelled: () => cancels };
}

const q = <T extends Element>(sel: string): T | null => document.querySelector<T>(sel);
const rowOf = (name: string): HTMLElement => q<HTMLElement>(`[data-cleanup-worktree="${name}"]`)!;
const boxOf = (name: string): HTMLInputElement => rowOf(name).querySelector<HTMLInputElement>('[data-cleanup-tick]')!;
const whyOf = (name: string): string => rowOf(name).querySelector('[data-cleanup-why]')?.textContent ?? '';
const confirmButton = (): HTMLButtonElement => q<HTMLButtonElement>('[data-cleanup-confirm]')!;
const click = async (el: Element | null): Promise<void> => {
  await act(async () => {
    (el as HTMLElement).click();
  });
};

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
});

describe('CleanupWorktreesDialog (issue 1666)', () => {
  it('ticks the finished worktrees, lists them first, and greys the rest with the reason', async () => {
    await render(
      [
        wt('ahead', { unmerged: 3 }),
        wt('merged', { unmerged: 2, mergedPr: true, mergedPrNumber: 41 }),
        wt('dirty', { dirty: ['a.txt', 'b.txt'] }),
        wt('on-main'),
        wt('busy'),
        wt('pool-1', { branch: null, detached: true, mergedPr: null }),
        wt('unknown', { unmerged: null, mergedPr: null }),
        wt('locked', { locked: true }),
        wt('unreadable', { dirty: null }),
      ],
      { '/wt/busy': 2 }
    );
    const order = [...document.querySelectorAll('[data-cleanup-worktree]')].map((li) =>
      li.getAttribute('data-cleanup-worktree')
    );
    expect(order).toEqual(['merged', 'on-main', 'pool-1', 'ahead', 'dirty', 'busy', 'unknown', 'locked', 'unreadable']);
    for (const name of ['merged', 'on-main', 'pool-1']) {
      expect(boxOf(name).checked, name).toBe(true);
      expect(boxOf(name).disabled, name).toBe(false);
      expect(rowOf(name).getAttribute('data-cleanup-state')).toBe('finished');
    }
    for (const name of ['ahead', 'dirty', 'busy', 'unknown', 'locked', 'unreadable']) {
      expect(boxOf(name).checked, name).toBe(false);
      expect(boxOf(name).disabled, name).toBe(true);
    }
    expect(whyOf('merged')).toContain('Pull request #41 was merged');
    expect(whyOf('on-main')).toContain('Everything on it is already on main');
    expect(whyOf('ahead')).toContain('3 commits are not on main');
    expect(whyOf('dirty')).toContain('2 files are not committed');
    expect(whyOf('busy')).toContain('2 sessions are open in it');
    expect(whyOf('unknown')).toContain('git could not say whether its work is merged');
    expect(whyOf('locked')).toContain('It is locked in git');
    expect(whyOf('unreadable')).toContain('git could not read what is changed in it');
    expect(whyOf('merged')).toContain('last worked in 3h');
    expect(rowOf('pool-1').textContent).toContain('pool-1 (no branch)');
    expect(q('[data-cleanup-summary]')?.textContent).toBe('3 of 9 look finished.');
    expect(confirmButton().textContent).toBe('Remove 3 worktrees');
  });

  it('Remove hands over only what is ticked; branches go unless that box is unticked', async () => {
    const { sent } = await render([
      wt('a', { mergedPr: true, unmerged: 1 }),
      wt('b'),
      wt('pool', { branch: null, detached: true }),
    ]);
    await click(boxOf('b'));
    expect(confirmButton().textContent).toBe('Remove 2 worktrees');
    await click(confirmButton());
    expect(sent).toEqual([
      [
        // each with the commit it was seen on: main refuses one that has moved
        { folder: '/wt/a', keepBranch: false, head: 'sha-a' },
        // no branch to delete: the request never asks for one
        { folder: '/wt/pool', keepBranch: true, head: 'sha-pool' },
      ],
    ]);

    await click(q('[data-cleanup-delete-branches]'));
    await click(confirmButton());
    expect(sent[1]).toEqual([
      { folder: '/wt/a', keepBranch: true, head: 'sha-a' },
      { folder: '/wt/pool', keepBranch: true, head: 'sha-pool' },
    ]);
  });

  it('the base branch checked out in a worktree: the folder can go, the branch is never asked for', async () => {
    const { sent } = await render([wt('main-copy', { branch: 'main' })]);
    expect(boxOf('main-copy').checked).toBe(true);
    // nothing here has a branch that could be deleted, so the box is not shown
    expect(q('[data-cleanup-delete-branches]')).toBeNull();
    await click(confirmButton());
    expect(sent).toEqual([[{ folder: '/wt/main-copy', keepBranch: true, head: 'sha-main-copy' }]]);
  });

  it('with nothing ticked Remove is greyed and does nothing; Cancel removes nothing', async () => {
    const { sent, cancelled } = await render([wt('a'), wt('ahead', { unmerged: 1 })]);
    await click(boxOf('a'));
    expect(confirmButton().disabled).toBe(true);
    await click(confirmButton());
    expect(sent).toEqual([]);
    // the branches box has nothing to speak for
    expect(q('[data-cleanup-delete-branches]')).toBeNull();
    await click(q('[data-cleanup-cancel]'));
    expect(cancelled()).toBe(1);
    expect(sent).toEqual([]);
  });

  it('says so when no worktree looks finished, when there are none, and when git could not be read', async () => {
    await render([wt('ahead', { unmerged: 1 })]);
    expect(q('[data-cleanup-summary]')?.textContent).toBe("None of this project's worktrees looks finished.");
    expect(confirmButton().disabled).toBe(true);
    await act(async () => root!.unmount());
    document.body.innerHTML = '';

    await render([]);
    expect(q('[data-cleanup-none]')?.textContent).toContain('no worktrees besides its main folder');
    expect(confirmButton().disabled).toBe(true);
    await act(async () => root!.unmount());
    document.body.innerHTML = '';

    await render(null);
    expect(q('[role="alert"]')?.textContent).toContain('git could not be read');
    expect(confirmButton().disabled).toBe(true);
  });
});
