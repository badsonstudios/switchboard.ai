// @vitest-environment jsdom
// The close question for the last session in a worktree (issue 1728): the box
// starts as last left, says what removing would mean, is disabled with the
// reason when removing would lose work, and the session can always be closed.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { CloseSessionDialog, type CloseWorktreeFacts } from './CloseSessionDialog';
import type { RemoveCheck } from '../../../shared/projects';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

type Result = { remove: { keepBranch: boolean } | null; remember: boolean | null };

async function render(opts: {
  facts: CloseWorktreeFacts | Promise<CloseWorktreeFacts>;
  initialRemove?: boolean;
  branch?: string | null;
  lost?: string;
}): Promise<{ sent: Result[]; cancelled: () => number }> {
  const sent: Result[] = [];
  let cancels = 0;
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <CloseSessionDialog
        title="Queue fix"
        offer={{ projectId: 'p1', folder: '/wt/queue-fix', branch: opts.branch === undefined ? 'fix/queue' : opts.branch }}
        load={() => Promise.resolve(opts.facts)}
        initialRemove={opts.initialRemove ?? false}
        lost={opts.lost}
        onConfirm={(r) => sent.push(r)}
        onCancel={() => cancels++}
      />
    );
  });
  // let the dialog's load resolve
  await act(async () => {
    await Promise.resolve();
  });
  return { sent, cancelled: () => cancels };
}

const q = <T extends Element>(sel: string): T | null => document.querySelector<T>(sel);
const click = async (el: Element | null): Promise<void> => {
  await act(async () => {
    (el as HTMLElement).click();
  });
};
const box = (): HTMLInputElement => q<HTMLInputElement>('[data-close-remove-worktree]')!;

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

const check = (over: Partial<RemoveCheck> = {}): RemoveCheck => ({
  path: '/wt/queue-fix',
  branch: 'fix/queue',
  dirty: [],
  unmerged: 2,
  mergedPr: false,
  links: [],
  base: 'main',
  ...over,
});
const ready = { kind: 'ready' as const };

describe('CloseSessionDialog', () => {
  it('names the session, the worktree and its branch; off by default; Close leaves the worktree', async () => {
    const { sent } = await render({ facts: { check: check(), dry: ready } });
    const dlg = q('[data-testid="close-session-dialog"]');
    expect(dlg?.getAttribute('aria-label')).toBe('Close "Queue fix"?');
    expect(dlg?.textContent).toContain('Also remove the worktree queue-fix (branch fix/queue)');
    expect(box().checked).toBe(false);
    expect(box().disabled).toBe(false);
    // the facts: commits not on main, and the branch is kept
    expect(q('[data-close-remove-unmerged]')?.textContent).toContain('2 commits');
    expect(q('[data-close-remove-branch]')?.getAttribute('data-close-remove-branch')).toBe('kept');
    expect(q('[data-close-session-confirm]')?.textContent).toBe('Close');
    await click(q('[data-close-session-confirm]'));
    expect(sent).toEqual([{ remove: null, remember: false }]);
  });

  it('ticked: Close and remove, with the branch kept or deleted as the Remove dialog would', async () => {
    const { sent } = await render({ facts: { check: check({ unmerged: 0 }), dry: ready } });
    expect(q('[data-close-remove-branch]')?.getAttribute('data-close-remove-branch')).toBe('deleted');
    await click(box());
    expect(box().checked).toBe(true);
    expect(q('[data-close-session-confirm]')?.textContent).toBe('Close and remove');
    await click(q('[data-close-session-confirm]'));
    expect(sent).toEqual([{ remove: { keepBranch: false }, remember: true }]);
  });

  it('a merged pull request with commits git does not see on main keeps the branch (there is no box to keep it here)', async () => {
    const { sent } = await render({ facts: { check: check({ unmerged: 2, mergedPr: true }), dry: ready } });
    expect(q('[data-close-remove-branch]')?.getAttribute('data-close-remove-branch')).toBe('kept');
    await click(box());
    await click(q('[data-close-session-confirm]'));
    expect(sent).toEqual([{ remove: { keepBranch: true }, remember: true }]);
  });

  it('starts ticked when that was the last choice', async () => {
    const { sent } = await render({ facts: { check: check(), dry: ready }, initialRemove: true });
    expect(box().checked).toBe(true);
    await click(q('[data-close-session-confirm]'));
    expect(sent).toEqual([{ remove: { keepBranch: true }, remember: true }]);
  });

  it('uncommitted changes: the box is disabled with the reason, and the session still closes', async () => {
    const { sent } = await render({
      facts: { check: check({ dirty: ['a.ts', 'b.ts'] }), dry: { kind: 'refused', code: 'dirty', files: ['a.ts', 'b.ts'] } },
      initialRemove: true,
    });
    expect(box().disabled).toBe(true);
    expect(box().checked).toBe(false);
    expect(q('[data-close-remove-reason]')?.textContent).toContain('a.ts, b.ts');
    expect(q('[data-close-session-confirm]')?.textContent).toBe('Close');
    await click(q('[data-close-session-confirm]'));
    // a box that could not be ticked says nothing about next time
    expect(sent).toEqual([{ remove: null, remember: null }]);
  });

  it('a failed check, or a dry run main refused, disables the box with the reason', async () => {
    await render({ facts: { check: null, dry: null } });
    expect(box().disabled).toBe(true);
    expect(q('[data-close-remove-reason]')?.textContent).toContain('couldn');
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    await render({ facts: { check: check(), dry: { kind: 'refused', code: 'other-checkout' } } });
    expect(box().disabled).toBe(true);
    expect(q('[data-close-remove-reason]')).not.toBeNull();
  });

  it('a remembered tick waits for the check before Close can be pressed', async () => {
    const { sent } = await render({ facts: new Promise<CloseWorktreeFacts>(() => {}), initialRemove: true });
    expect(q('[data-close-remove-checking]')).not.toBeNull();
    expect(q('[data-close-session-confirm]')?.getAttribute('aria-disabled')).toBe('true');
    // it still holds the focus, so Escape and Enter reach the dialog
    expect(document.activeElement).toBe(q('[data-close-session-confirm]'));
    await click(q('[data-close-session-confirm]'));
    expect(sent).toEqual([]);
  });

  it('a detached worktree is offered without a branch name', async () => {
    await render({ facts: { check: check({ branch: null }), dry: ready }, branch: null });
    expect(q('[data-testid="close-session-dialog"]')?.textContent).toContain('Also remove the worktree queue-fix');
    expect(q('[data-close-remove-branch]')).toBeNull();
  });

  it('says what goes with the card besides, when something does (issue 2377)', async () => {
    await render({ facts: { check: check(), dry: ready }, lost: 'A message is lost.' });
    expect(q('[data-close-unread]')?.textContent).toBe('A message is lost.');
    document.body.innerHTML = '';
    await render({ facts: { check: check(), dry: ready } });
    expect(q('[data-close-unread]')).toBeNull();
  });

  it('Cancel does nothing but cancel', async () => {
    const { sent, cancelled } = await render({ facts: { check: check(), dry: ready } });
    await click(box());
    await click(q('[data-close-session-cancel]'));
    expect(cancelled()).toBe(1);
    expect(sent).toEqual([]);
  });
});
