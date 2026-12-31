// @vitest-environment jsdom
// The finish dialogs (#1638, mockup screen D): Remove asks once and keeps an
// unmerged branch by default; the PR dialog shows an open PR instead of making
// a second, and says when gh is missing; an update stopped on conflicts lists
// the files and offers the session, abort, or "I'll do it myself".
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import i18next from 'i18next';
import { PullRequestDialog, refusalWords, RemoveWorktreeDialog, StepRefusedDialog, UpdateStoppedDialog } from './FinishWorktreeDialogs';
import type { PullRequestContext, RemoveCheck } from '../../../shared/projects';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root | null = null;

async function render(el: React.JSX.Element): Promise<void> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(el);
  });
  // let the dialog's load resolve
  await act(async () => {
    await Promise.resolve();
  });
}

const q = <T extends Element>(sel: string): T | null => document.querySelector<T>(sel);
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

it('says a locked worktree is locked, with the reason only when there is one (issue 2166)', () => {
  const t = (k: string, o?: Record<string, unknown>): string => i18next.t(k, o);
  expect(refusalWords(t, 'locked', 'on a stick')).toBe(
    'This worktree is locked in git, so nothing was removed. The reason given: on a stick. If it can go, unlock it first (git worktree unlock).'
  );
  expect(refusalWords(t, 'locked')).not.toContain('reason');
  // a removal that stopped never blames a remote (issue 2184)
  for (const code of ['stopped', 'stopped-half'] as const) {
    const said = refusalWords(t, code, 'git had deleted nothing more for 180 seconds');
    expect(said).toContain('Remove worktree… again');
    expect(said).toContain('for 180 seconds');
    expect(said).not.toContain('remote');
  }
  expect(refusalWords(t, 'links-out', 'Not back in place: a.')).toContain("couldn't be put back. Not back in place: a.");
});

const check = (over: Partial<RemoveCheck> = {}): RemoveCheck => ({
  path: '/wt/fix',
  branch: 'fix/1634',
  dirty: [],
  unmerged: 0,
  mergedPr: false,
  links: [],
  base: 'main',
  ...over,
});

describe('RemoveWorktreeDialog', () => {
  it('lists uncommitted files and unmerged commits, keeps the branch by default, and says "Remove anyway"', async () => {
    const sent: Array<{ force: boolean; keepBranch: boolean }> = [];
    await render(
      <RemoveWorktreeDialog
        branch="fix/1634"
        load={() => Promise.resolve(check({ dirty: ['a.ts', 'en.json'], unmerged: 2, links: ['node_modules'] }))}
        sessions={['Queue fix']}
        onConfirm={(o) => sent.push(o)}
        onCancel={() => {}}
      />
    );
    expect(q('[data-remove-worktree-dirty]')?.textContent).toContain('a.ts, en.json');
    expect(q('[data-remove-worktree-unmerged]')?.textContent).toContain('2 commits');
    expect(q<HTMLInputElement>('[data-remove-worktree-keep]')?.checked).toBe(true);
    expect(q('[data-remove-worktree-sessions]')?.textContent).toContain('Queue fix');
    expect(document.body.textContent).toContain('node_modules');
    const go = q('[data-remove-worktree-confirm]');
    expect(go?.textContent).toBe('Remove anyway');
    await click(go);
    expect(sent).toEqual([{ force: true, keepBranch: true }]);
  });

  it('a merged branch defaults to deleting it; a clean worktree just says "Remove"', async () => {
    const sent: Array<{ force: boolean; keepBranch: boolean }> = [];
    await render(
      <RemoveWorktreeDialog
        branch="fix/1634"
        load={() => Promise.resolve(check({ unmerged: 3, mergedPr: true }))}
        sessions={[]}
        onConfirm={(o) => sent.push(o)}
        onCancel={() => {}}
      />
    );
    expect(q<HTMLInputElement>('[data-remove-worktree-keep]')?.checked).toBe(false);
    expect(q('[data-remove-worktree-unmerged]')).toBeNull();
    const go = q('[data-remove-worktree-confirm]');
    expect(go?.textContent).toBe('Remove');
    await click(go);
    expect(sent).toEqual([{ force: false, keepBranch: false }]);
  });
});

it.each([
  [1, '1 commit in it is on no branch, tag or remote, and may be lost'],
  [3, '3 commits in it are on no branch, tag or remote, and may be lost'],
  [null, "Git couldn't say if its commits are kept anywhere else"],
  [0, null],
])('RemoveWorktreeDialog says what goes with a worktree on no branch: %s', async (loose, words) => {
  await render(
    <RemoveWorktreeDialog
      branch="wt"
      load={() => Promise.resolve(check({ branch: null, loose }))}
      sessions={[]}
      onConfirm={() => {}}
      onCancel={() => {}}
    />
  );
  const said = q('[data-remove-worktree-loose]')?.textContent ?? null;
  if (words === null) expect(said).toBeNull();
  else expect(said).toContain(words);
});

describe('RemoveWorktreeDialog on a half-removed worktree (issue 2184)', () => {
  const show = async (rest: RemoveCheck['rest']): Promise<unknown[]> => {
    const sent: unknown[] = [];
    await render(
      <RemoveWorktreeDialog
        branch="fix/1634"
        load={() => Promise.resolve(check({ rest }))}
        sessions={[]}
        onConfirm={(o) => sent.push(o)}
        onCancel={() => {}}
      />
    );
    return sent;
  };

  it('shows what is left and what of it may be the user’s, and asks once', async () => {
    const sent = await show({
      names: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
      count: 12,
      own: ['1', '2', '3', '4', '5', 'notes.txt', '7', '8'],
      ownCount: 60,
      seen: 'look-1',
    });
    const words = q('[data-remove-worktree-rest]')?.textContent ?? '';
    expect(words).toContain('still in its folder and will be deleted: a, b, c, d, e, f and 6 more.');
    expect(q('[data-remove-worktree-rest-own]')?.textContent).toContain('1, 2, 3, 4, 5, notes.txt and 54 more.');
    expect(q('[data-remove-worktree-rest-note]')?.textContent).toBe(
      'A name ending in / is a whole folder. Files Git ignores are not pointed out.'
    );
    const go = q('[data-remove-worktree-confirm]');
    expect(go?.textContent).toBe('Delete the rest');
    await click(go);
    expect(sent).toEqual([{ force: false, keepBranch: false, finish: 'look-1' }]);
  });

  it('says so when git could not tell, or nothing is left', async () => {
    await show({ names: ['a'], count: 1, own: null, ownCount: 0, seen: 'x' });
    expect(q('[data-remove-worktree-rest]')?.textContent).toContain("Couldn't tell which of it Git has too");
    expect(q('[data-remove-worktree-rest-note]')).toBeNull();
    await act(async () => root!.unmount());
    root = null;
    document.body.innerHTML = '';
    await show({ names: [], count: 0, own: [], ownCount: 0, seen: 'x' });
    expect(q('[data-remove-worktree-rest]')?.textContent).toContain('Its folder is empty.');
    expect(q('[data-remove-worktree-rest-own]')).toBeNull();
  });
});

const ctx = (over: Partial<PullRequestContext> = {}): PullRequestContext => ({
  branch: 'feat/x',
  base: 'main',
  existing: null,
  hasRemote: true,
  gh: null,
  ...over,
});

describe('PullRequestDialog', () => {
  it('sends the edited title, the body and the draft choice', async () => {
    const sent: Array<{ title: string; body: string; draft: boolean }> = [];
    await render(
      <PullRequestDialog
        load={() => Promise.resolve(ctx())}
        initialTitle="Fix it"
        initialBody={'Sessions:\n\n- A'}
        onSubmit={(r) => {
          sent.push(r);
          return Promise.resolve(null);
        }}
        onClose={() => {}}
      />
    );
    expect(q<HTMLInputElement>('[data-pr-title]')?.value).toBe('Fix it');
    await click(q('[data-pr-draft]'));
    await click(q('[data-pr-submit]'));
    expect(sent).toEqual([{ title: 'Fix it', body: 'Sessions:\n\n- A', draft: true }]);
  });

  // issue 2355
  it('its branch is not there any more: it says so and what to do, and nothing can be sent', async () => {
    const show = async (over: Partial<PullRequestContext>): Promise<void> =>
      render(
        <PullRequestDialog
          load={() => Promise.resolve(ctx({ base: 'release', blocked: 'target-gone', ...over }))}
          initialTitle="T"
          initialBody=""
          onSubmit={() => Promise.resolve(null)}
          onClose={() => {}}
        />
      );
    await show({});
    expect(q('[data-pr-blocked]')?.textContent).toContain('This work belongs on release');
    expect(q('[data-pr-blocked]')?.textContent).toContain('gh pr create --base');
    expect(q<HTMLButtonElement>('[data-pr-submit]')?.disabled).toBe(true);
    await act(async () => root!.unmount());
    document.body.innerHTML = '';
    // one that is open already can still get its new commits
    await show({ existing: { number: 4, url: 'https://github.com/o/r/pull/4', state: 'OPEN', draft: false } });
    expect(q('[data-pr-blocked]')).toBeNull();
    expect(q<HTMLButtonElement>('[data-pr-open-existing]')?.disabled).toBe(false);
  });

  it('an open PR is offered (its new commits pushed to it), never a second one', async () => {
    const sent: Array<{ title: string }> = [];
    await render(
      <PullRequestDialog
        load={() => Promise.resolve(ctx({ existing: { number: 4, url: 'https://github.com/o/r/pull/4', state: 'OPEN', draft: false } }))}
        initialTitle="T"
        initialBody=""
        onSubmit={(r) => {
          sent.push(r);
          return Promise.resolve(null);
        }}
        onClose={() => {}}
      />
    );
    expect(q('[data-pr-existing]')?.textContent).toContain('#4');
    expect(q('[data-pr-submit]')).toBeNull();
    await click(q('[data-pr-open-existing]'));
    expect(sent).toHaveLength(1);
  });

  it('says plainly when gh is not installed, with nothing to press', async () => {
    await render(
      <PullRequestDialog
        load={() => Promise.resolve(ctx({ gh: 'gh-missing' }))}
        initialTitle="T"
        initialBody=""
        onSubmit={() => Promise.resolve(null)}
        onClose={() => {}}
      />
    );
    expect(q('[data-pr-blocked]')?.textContent).toContain('cli.github.com');
    expect(q<HTMLButtonElement>('[data-pr-submit]')?.disabled).toBe(true);
  });
});

describe('UpdateStoppedDialog', () => {
  it('lists the conflicted files and offers the session, abort, or doing it yourself', async () => {
    const did: string[] = [];
    await render(
      <UpdateStoppedDialog
        branch="feat/x"
        outcome={{ kind: 'conflicts', base: 'origin/main', files: ['CHANGELOG.md', 'src/a.ts'] }}
        sessionName="Queue fix"
        onAskSession={() => did.push('ask')}
        onAbort={() => did.push('abort')}
        onClose={() => did.push('close')}
      />
    );
    expect([...document.querySelectorAll('[data-update-files] li')].map((l) => l.textContent)).toEqual([
      'CHANGELOG.md',
      'src/a.ts',
    ]);
    expect(q('[data-update-words]')?.textContent).toContain('left mid-merge');
    expect(q('[data-update-ask-session]')?.textContent).toBe('Ask Queue fix to resolve');
    await click(q('[data-update-ask-session]'));
    await click(q('[data-update-abort]'));
    await click(q('[data-update-myself]'));
    expect(did).toEqual(['ask', 'abort', 'close']);
  });

  it('a refusal for uncommitted work names the files and offers no abort', async () => {
    await render(
      <UpdateStoppedDialog
        branch="feat/x"
        outcome={{ kind: 'refused', code: 'dirty', files: ['a.txt'] }}
        sessionName={null}
        onAskSession={() => {}}
        onAbort={() => {}}
        onClose={() => {}}
      />
    );
    expect(q('[data-update-words]')?.textContent).toContain('Nothing was changed');
    expect(q('[data-update-files]')?.textContent).toBe('a.txt');
    expect(q('[data-update-more]')).toBeNull();
    expect(q('[data-update-abort]')).toBeNull();
  });

  it('a merge that would write over ignored files says which, how many more, and what to do (issue 2364)', async () => {
    await render(
      <UpdateStoppedDialog
        branch="feat/x"
        action="merge"
        outcome={{ kind: 'refused', code: 'primary-overwrites', detail: 'main', files: ['local.cfg', 'my settings.json'], more: 180 }}
        sessionName={null}
        onAskSession={() => {}}
        onAbort={() => {}}
        onClose={() => {}}
      />
    );
    expect(q('[data-update-words]')?.textContent).toMatch(/Nothing was merged.*in the main folder.*Move or rename them first/);
    expect([...document.querySelectorAll('[data-update-files] li')].map((l) => l.textContent)).toEqual(['local.cfg', 'my settings.json']);
    expect(q('[data-update-more]')?.textContent).toBe('… and 180 more');
    expect(q('[data-update-abort]')).toBeNull();
  });

  it('a merge that is done, with files under the old name of a folder: it says so and lists them (issue 2364)', async () => {
    await render(
      <UpdateStoppedDialog
        branch="feat/x"
        action="merge"
        outcome={{ kind: 'merged', base: 'main', files: ['lib/a.txt'] }}
        sessionName={null}
        onAskSession={() => {}}
        onAbort={() => {}}
        onClose={() => {}}
      />
    );
    expect(document.body.textContent).toContain('Merged feat/x into main.');
    expect(q('[data-update-words]')?.textContent).toMatch(/another name on main.*still under the old one/);
    expect(q('[data-update-files]')?.textContent).toBe('lib/a.txt');
    expect(q('[data-update-abort]')).toBeNull();
  });

  it.each([
    ['here-overwrites', /^Nothing was changed.*would write over them.*Move or rename them first/],
    ['here-hidden', /^Nothing was changed.*Git was told not to look at them/],
    ['here-same', /^Nothing was changed.*aborted later, Git would delete these files/],
  ] as const)('an update that would cost the user a file here says why (%s, issue 2399)', async (code, words) => {
    await render(
      <UpdateStoppedDialog
        branch="feat/x"
        outcome={{ kind: 'refused', code, files: ['local.cfg'] }}
        sessionName="Queue fix"
        onAskSession={() => {}}
        onAbort={() => {}}
        onClose={() => {}}
      />
    );
    expect(q('[data-update-words]')?.textContent).toMatch(words);
    expect(q('[data-update-files]')?.textContent).toBe('local.cfg');
    // nothing is stopped there: nothing to abort, nothing to resolve
    expect(q('[data-update-abort]')).toBeNull();
    expect(q('[data-update-ask-session]')).toBeNull();
    expect(q('[data-update-from]')).toBeNull();
  });

  it('the box of a pull or a new branch: its own title, the names, and it opens in the window it is in (issue 2399)', async () => {
    // a card in a window of its own: rendered by this one, in the document of the other
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const other = frame.contentDocument!;
    const host = other.createElement('div');
    other.body.appendChild(host);
    const there = createRoot(host);
    let closed = 0;
    await act(async () =>
      there.render(
        <StepRefusedDialog
          title="Couldn't pull into main"
          inTheWay={{ hidden: false, files: ['a.cfg', 'b.cfg'], more: 3, from: 'C:/repo' }}
          onClose={() => void closed++}
        />
      )
    );
    expect(document.querySelector('[data-testid="update-stopped-dialog"]')).toBeNull();
    const box = other.querySelector('[data-testid="update-stopped-dialog"]');
    expect(box?.textContent).toContain("Couldn't pull into main");
    expect([...other.querySelectorAll('[data-update-files] li')].map((l) => l.textContent)).toEqual(['a.cfg', 'b.cfg']);
    expect(other.querySelector('[data-update-more]')?.textContent).toBe('… and 3 more');
    // the session is in a subfolder: where the names start
    expect(other.querySelector('[data-update-from]')?.textContent).toContain("top folder, C:/repo");
    expect(other.querySelector('[data-update-words]')?.textContent).toContain('Move or rename them first');
    const close = [...other.querySelectorAll('button')].find((b) => b.textContent === 'Close');
    await act(async () => close!.click());
    expect(closed).toBe(1);
    await act(async () => there.unmount());
    frame.remove();
  });

  it('files that could not be put back: it says where the copies are (issue 2364)', async () => {
    await render(
      <UpdateStoppedDialog
        branch="feat/x"
        action="merge"
        outcome={{ kind: 'refused', code: 'kept-copy', detail: 'C:/r/.git/switchboard-kept/merge-1', files: ['set.json'] }}
        sessionName={null}
        onAskSession={() => {}}
        onAbort={() => {}}
        onClose={() => {}}
      />
    );
    expect(q('[data-update-words]')?.textContent).toContain('It is in C:/r/.git/switchboard-kept/merge-1');
    expect(q('[data-update-files]')?.textContent).toBe('set.json');
  });
});
