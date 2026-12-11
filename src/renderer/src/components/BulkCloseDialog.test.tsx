// @vitest-environment jsdom
// The bulk closes' question when they would leave worktrees empty (issue
// 1746): one row per worktree, every box unticked, each ticked on its own,
// greyed with the reason when removing would lose work, Cancel does nothing,
// and a long list scrolls with the buttons in view.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import { BulkCloseDialog } from './BulkCloseDialog';
import type { CloseWorktreeFacts } from './CloseSessionDialog';
import type { CloseWorktreeOffer } from '../lib/close-worktree';
import type { RemoveCheck } from '../../../shared/projects';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

const check = (over: Partial<RemoveCheck> = {}): RemoveCheck => ({
  path: '/wt/x',
  branch: 'feat/x',
  dirty: [],
  unmerged: 1,
  mergedPr: null,
  links: [],
  base: 'main',
  ...over,
});
const ready = { kind: 'ready' as const };
const offer = (name: string, branch: string | null = `feat/${name}`): CloseWorktreeOffer => ({
  projectId: 'p1',
  folder: `/wt/${name}`,
  branch,
});

async function render(
  offers: CloseWorktreeOffer[],
  facts: (o: CloseWorktreeOffer) => CloseWorktreeFacts | Promise<CloseWorktreeFacts>
): Promise<{ sent: CloseWorktreeOffer[][]; cancelled: () => number }> {
  const sent: CloseWorktreeOffer[][] = [];
  let cancels = 0;
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <BulkCloseDialog
        question="Close 3 sessions? This ends them and removes their cards."
        offers={offers}
        load={(o) => Promise.resolve(facts(o))}
        onConfirm={(r) => sent.push(r)}
        onCancel={() => cancels++}
      />
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { sent, cancelled: () => cancels };
}

const q = <T extends Element>(sel: string): T | null => document.querySelector<T>(sel);
const rowOf = (name: string): HTMLElement => q<HTMLElement>(`[data-bulk-close-worktree="${name}"]`)!;
const boxOf = (name: string): HTMLInputElement => rowOf(name).querySelector<HTMLInputElement>('[data-bulk-close-remove]')!;
const click = async (el: Element | null): Promise<void> => {
  await act(async () => {
    (el as HTMLElement).click();
  });
};
const confirmButton = (): HTMLButtonElement => q<HTMLButtonElement>('[data-bulk-close-confirm]')!;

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

describe('BulkCloseDialog (issue 1746)', () => {
  it('asks the bulk question and lists each worktree, every box unticked', async () => {
    await render([offer('a'), offer('b')], () => ({ check: check(), dry: ready }));
    expect(q('[data-bulk-close-question]')?.textContent).toBe('Close 3 sessions? This ends them and removes their cards.');
    expect(rowOf('a').textContent).toContain(
      i18next.t('worktrees.closeOffer.remove', { folder: 'a', branch: 'feat/a' })
    );
    expect(boxOf('a').checked).toBe(false);
    expect(boxOf('b').checked).toBe(false);
    expect(boxOf('a').disabled).toBe(false);
    expect(rowOf('a').querySelector('[data-bulk-close-unmerged]')?.textContent).toContain('1 commit');
    expect(rowOf('a').querySelector('[data-bulk-close-branch]')?.textContent).toBe(
      i18next.t('worktrees.closeOffer.branchKept', { branch: 'feat/x' })
    );
    expect(confirmButton().textContent).toBe(i18next.t('worktrees.closeOffer.close'));
  });

  it('nothing ticked: Close removes nothing', async () => {
    const { sent } = await render([offer('a'), offer('b')], () => ({ check: check(), dry: ready }));
    await click(confirmButton());
    expect(sent).toEqual([[]]);
  });

  it('each box is its own: ticking one removes only that one, and the button says how many', async () => {
    const { sent } = await render([offer('a'), offer('b'), offer('c')], () => ({ check: check(), dry: ready }));
    await click(boxOf('b'));
    expect(boxOf('a').checked).toBe(false);
    expect(boxOf('b').checked).toBe(true);
    expect(confirmButton().textContent).toBe(i18next.t('worktrees.bulkClose.closeAndRemove', { count: 1 }));
    await click(boxOf('c'));
    expect(confirmButton().textContent).toBe(i18next.t('worktrees.bulkClose.closeAndRemove', { count: 2 }));
    await click(confirmButton());
    expect(sent).toEqual([[offer('b'), offer('c')]]);
  });

  it('a worktree with uncommitted changes, an unreadable status, a failed check or a refused dry run is greyed with its reason and never removed', async () => {
    const { sent } = await render([offer('ok'), offer('dirty'), offer('unknown'), offer('failed'), offer('refused')], (o) => {
      if (o.folder.endsWith('dirty')) return { check: check({ dirty: ['scratch.txt'] }), dry: ready };
      if (o.folder.endsWith('unknown')) return { check: check({ dirty: null }), dry: ready };
      if (o.folder.endsWith('failed')) return { check: null, dry: null };
      if (o.folder.endsWith('refused')) return { check: check(), dry: { kind: 'refused', code: 'other-checkout' } };
      return { check: check(), dry: ready };
    });
    for (const name of ['dirty', 'unknown', 'failed', 'refused']) {
      expect(boxOf(name).disabled).toBe(true);
      expect(rowOf(name).querySelector('[data-bulk-close-reason]')).not.toBeNull();
    }
    expect(rowOf('dirty').querySelector('[data-bulk-close-reason]')?.textContent).toContain('scratch.txt');
    expect(rowOf('unknown').querySelector('[data-bulk-close-reason]')?.textContent).toBe(
      i18next.t('worktrees.closeOffer.dirtyUnknown')
    );
    expect(rowOf('failed').querySelector('[data-bulk-close-reason]')?.textContent).toBe(
      i18next.t('worktrees.closeOffer.failed')
    );
    expect(rowOf('refused').querySelector('[data-bulk-close-reason]')?.textContent).toContain(
      i18next.t('worktrees.finish.refusal.other-checkout')
    );
    expect(rowOf('dirty').getAttribute('data-bulk-close-state')).toBe('dirty');
    expect(rowOf('ok').getAttribute('data-bulk-close-state')).toBe('ready');
    // a greyed box cannot be ticked, and pressing it changes nothing
    await click(boxOf('dirty'));
    await click(boxOf('ok'));
    await click(confirmButton());
    expect(sent).toEqual([[offer('ok')]]);
  });

  it('while a worktree is still being checked its box waits, and Close still closes', async () => {
    const { sent } = await render([offer('slow')], () => new Promise<CloseWorktreeFacts>(() => {}));
    expect(rowOf('slow').querySelector('[data-bulk-close-checking]')).not.toBeNull();
    expect(boxOf('slow').disabled).toBe(true);
    await click(confirmButton());
    expect(sent).toEqual([[]]);
  });

  it('a load that throws is a failed check, not a broken dialog', async () => {
    await render([offer('x')], () => Promise.reject(new Error('ipc')));
    expect(boxOf('x').disabled).toBe(true);
    expect(rowOf('x').querySelector('[data-bulk-close-reason]')?.textContent).toBe(
      i18next.t('worktrees.closeOffer.failed')
    );
  });

  it('a detached worktree is named without a branch', async () => {
    await render([offer('d', null)], () => ({ check: check({ branch: null }), dry: ready }));
    expect(rowOf('d').textContent).toContain(i18next.t('worktrees.closeOffer.removeNoBranch', { folder: 'd' }));
  });

  it('Cancel (and Escape) does nothing at all', async () => {
    const { sent, cancelled } = await render([offer('a')], () => ({ check: check(), dry: ready }));
    await click(boxOf('a'));
    await click(q('[data-bulk-close-cancel]'));
    expect(cancelled()).toBe(1);
    await act(async () => {
      q<HTMLElement>('[data-testid="bulk-close-dialog"]')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      );
    });
    expect(cancelled()).toBe(2);
    expect(sent).toEqual([]);
  });

  it('many worktrees: the list scrolls by itself, and the buttons are outside it', async () => {
    const many = Array.from({ length: 12 }, (_, i) => offer(`w${i}`));
    await render(many, () => ({ check: check(), dry: ready }));
    const list = q<HTMLElement>('[data-bulk-close-list]')!;
    expect(list.querySelectorAll('[data-bulk-close-worktree]')).toHaveLength(12);
    expect(list.style.overflowY).toBe('auto');
    expect(list.style.maxBlockSize).not.toBe('');
    expect(list.contains(confirmButton())).toBe(false);
    expect(list.contains(q('[data-bulk-close-cancel]'))).toBe(false);
    expect(document.body.textContent).toContain(i18next.t('worktrees.bulkClose.listHeading', { count: 12 }));
  });
});
