// @vitest-environment jsdom
// Every change in one scroll, as the user meets it (E24 Git v2 item 9).
//
// `lib/multi-file-diff.test.ts` owns the BUDGET as a rule — which files start
// open, why, and what a toggle does to the plan. This file owns what only a
// mounted panel answers:
//
//   1. ⚠️ **THE BUDGET REALLY LIMITS WHAT MOUNTS.** The whole point of the policy
//      is that N Monaco editors are not built in one frame, and a plan nobody
//      honours would be a pure function passing its tests while the panel froze.
//   2. ⚠️ **A FOLDED FILE SAYS WHY, IN WORDS**, and the three reasons are three
//      different sentences — "this one is enormous" and "the panel ran out above
//      you" are not the same fact about the user's project.
//   3. The sticky header is a real `<button>` with `aria-expanded`, and ⧉ beside
//      it reaches the single-file panel rather than being a second route.
//   4. The four empty states, from the same one decision the sidebar uses.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { AllChangesView, editorHeightPx } from './AllChangesView';
import { putGitStatus, resetGitStatusStore } from '../lib/git-status-store';
import { resetDiffPanels } from '../lib/diff-panels';
import { setDiffOpener } from '../lib/diff-open';
import type { GitFileDto, GitStatusDto } from '../lib/git-status';
import { getDiffViewToggle, setDiffViewToggle } from '../lib/diff-view-prefs';
import { setChangesFoldGenerated } from '../lib/changes-fold-pref';
import { findSurfaceFor, findSurfaceKey, type AllChangesFindSurface } from '../lib/find-surfaces';
import { findBarState, resetFindBarState } from '../lib/find-bar-state';
import { getDiffLayout, setDiffLayout } from '../lib/diff-layout';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

/**
 * ⚠️ **MONACO IS STUBBED, AND THAT IS THE POINT RATHER THAN A SHORTCUT.** This
 * file's claim is *how many editors the panel asks for*, so the editor has to be
 * countable; a real one also needs a layout engine jsdom does not have. The real
 * `MonacoDiff` is exercised end to end in `e2e/diff.spec.ts`.
 */
const mounted: string[] = [];
/** paths whose stand-in editor reports the file as not loaded (#1655) */
const skippedPaths = new Set<string>();
/** paths whose stand-in editor reports every hunk as comments (issue 1652) */
const commentOnlyPaths = new Set<string>();
/** what each stand-in editor was last told about hiding comment-only hunks */
const hideSeen = new Map<string, boolean | undefined>();
/** what each stand-in editor was last handed by the panel's find (issue 1656) */
const findSeen = new Map<string, { matches: unknown; current: unknown; nonce: number | undefined }>();
/** each stand-in editor's Ctrl+F route back to the panel */
const findKeys = new Map<string, (() => void) | undefined>();
vi.mock('./MonacoDiff', async () => {
  const { useEffect } = await import('react');
  return {
    MonacoDiff: (props: {
      source: { path: string | null };
      onSkipped?: (s: unknown) => void;
      hideCommentOnly?: boolean;
      onCommentFolds?: (s: { hidden: number; wholeFile: boolean }) => void;
      findMatches?: unknown;
      findCurrent?: unknown;
      findNonce?: number;
      onFindKey?: () => void;
    }) => {
      const path = props.source.path ?? '';
      mounted.push(path);
      hideSeen.set(path, props.hideCommentOnly);
      findSeen.set(path, { matches: props.findMatches, current: props.findCurrent, nonce: props.findNonce });
      findKeys.set(path, props.onFindKey);
      const onSkipped = props.onSkipped;
      useEffect(() => {
        if (skippedPaths.has(path)) onSkipped?.({ reason: 'binary', side: 'modified', bytes: 10 });
      }, [path, onSkipped]);
      const onFolds = props.onCommentFolds;
      const hide = !!props.hideCommentOnly;
      // like the real editor, it reports only an answer that CHANGED — so with
      // the toggle off it says nothing, and the render counts above hold
      useEffect(() => {
        if (!hide) return;
        const whole = commentOnlyPaths.has(path);
        onFolds?.({ hidden: whole ? 2 : 0, wholeFile: whole });
      }, [path, onFolds, hide]);
      return null;
    },
  };
});

let root: Root | null = null;
const FOLDER = '/proj';

const file = (over: Partial<GitFileDto> & { path: string }): GitFileDto => ({
  staged: false,
  unstaged: true,
  untracked: false,
  xy: '.M',
  ...over,
});

/** A status with per-file numbers, which is what the budget is computed from. */
function status(files: Array<[string, number]>): GitStatusDto {
  return {
    isRepo: true,
    files: files.map(([path]) => file({ path })),
    stats: Object.fromEntries(
      files.map(([path, lines]) => [path, { unstaged: { insertions: lines, deletions: 0 } }])
    ),
  };
}

async function mount(s: GitStatusDto | null): Promise<void> {
  // Through the SHARED store, which is how the panel really gets its status —
  // item 11's "one fetch, every reader" and the reason this panel is not a fourth
  // independent reader of `git:status`.
  if (s) putGitStatus(FOLDER, s);
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <AllChangesView
        folder={FOLDER}
        colorScheme="dark"
        poppedOut={false}
        onPopoutToggle={() => undefined}
        panelId="allchanges-card-1"
        layoutPref="side-by-side"
        cardId="card-1"
      />
    );
  });
}

const one = (sel: string): HTMLElement | null => document.body.querySelector<HTMLElement>(sel);
const all = (sel: string): HTMLElement[] => [...document.body.querySelectorAll<HTMLElement>(sel)];
const text = (): string => document.body.textContent ?? '';

async function click(el: Element | null | undefined): Promise<void> {
  await act(async () => {
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('the all-changes panel', () => {
  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    mounted.length = 0;
    skippedPaths.clear();
    commentOnlyPaths.clear();
    hideSeen.clear();
    setDiffViewToggle('hideCommentOnly', false);
    resetGitStatusStore();
    resetDiffPanels();
    setDiffOpener(null);
    await initI18nForTests();
  });

  afterEach(async () => {
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
    document.body.innerHTML = '';
    resetGitStatusStore();
    setDiffOpener(null);
  });

  it('Hide comment-only changes: OFF by default, one click on, and every open editor is told (issue 1652)', async () => {
    commentOnlyPaths.add('src/notes.ts');
    await mount(status([['src/notes.ts', 4], ['src/code.ts', 4]]));
    const button = one('[data-testid="all-changes-toggle-hideCommentOnly"]');
    expect(button?.textContent).toBe('Hide comment-only changes');
    expect(button?.getAttribute('aria-pressed')).toBe('false');
    expect(hideSeen.get('src/notes.ts')).toBe(false);
    // off: no tag, even on a file that IS all comments
    expect(one('[data-testid="all-changes-comments-only"]')).toBeNull();

    await click(button);
    expect(one('[data-testid="all-changes-toggle-hideCommentOnly"]')?.getAttribute('aria-pressed')).toBe('true');
    // the same workspace preference the diff panel's button writes
    expect(getDiffViewToggle('hideCommentOnly')).toBe(true);
    expect(hideSeen.get('src/notes.ts')).toBe(true);
    expect(hideSeen.get('src/code.ts')).toBe(true);
    // the file whose whole change is comments is tagged, the other is not
    const tag = one('.all-changes-file[data-path="src/notes.ts"] [data-testid="all-changes-comments-only"]');
    expect(tag?.textContent).toBe('comments only');
    expect(one('.all-changes-file[data-path="src/code.ts"] [data-testid="all-changes-comments-only"]')).toBeNull();

    await click(one('[data-testid="all-changes-toggle-hideCommentOnly"]'));
    expect(getDiffViewToggle('hideCommentOnly')).toBe(false);
    expect(one('[data-testid="all-changes-comments-only"]')).toBeNull();
  });

  it('stacks every changed file, with its letter and its numbers (the done-when)', async () => {
    await mount(status([['src/a.ts', 10], ['docs/b.md', 4]]));
    expect(all('.all-changes-file')).toHaveLength(2);
    expect(one('.all-changes-file[data-path="src/a.ts"] .all-changes-name')?.textContent).toBe('a.ts');
    expect(one('.all-changes-file[data-path="src/a.ts"] .scm-letter')?.textContent).toBe('M');
    expect(one('.all-changes-file[data-path="src/a.ts"] .all-changes-stat')?.textContent).toContain('+10');
    // both fit the budget, so both mounted an editor
    expect(mounted.sort()).toEqual(['docs/b.md', 'src/a.ts']);
  });

  it('⚠️ THE BUDGET REALLY LIMITS WHAT MOUNTS — the plan is honoured, not merely computed', async () => {
    // ⚠️ **THE FAILURE THIS GUARDS AGAINST IS NOT A WRONG PICTURE, IT IS A FROZEN
    // APP.** Every expanded file is a real Monaco diff editor; a plan nobody
    // honoured would leave `multi-file-diff.test.ts` green while the panel built
    // seventeen of them in one frame.
    await mount(status([['a.ts', 300], ['b.ts', 300], ['c.ts', 300]]));
    expect(all('.all-changes-file')).toHaveLength(3);
    // 300 fits; 600 does not, so only the first mounted.
    expect(mounted).toEqual(['a.ts']);
    expect(all('.all-changes-folded')).toHaveLength(2);
  });

  it('⚠️ A FOLDED FILE SAYS WHY, and "enormous" is not the same sentence as "ran out"', async () => {
    // 9000 is bigger than the whole budget (`huge`); 395 is not, but 10 + 395
    // overruns it, so `b.ts` is the one that reads as a budget casualty. The two
    // numbers have to straddle the budget for the test to mean anything.
    await mount(status([['huge.ts', 9000], ['a.ts', 10], ['b.ts', 395]]));
    const reason = (path: string): string =>
      one(`.all-changes-file[data-path="${path}"] .all-changes-folded`)?.textContent ?? '';
    expect(reason('huge.ts')).toContain('too large');
    expect(reason('huge.ts')).toContain('9,000');
    // `a.ts` is open — a huge file must not spend the budget it never used
    expect(mounted).toEqual(['a.ts']);
    expect(reason('b.ts')).toContain('quick to open');
  });

  it('a header is a real `<button>` with `aria-expanded`, and clicking it opens the file', async () => {
    // §5.32 rule 1, and the same lesson the sidebar row records: a clickable
    // `div` means Enter, Space, focus and the announcement are all reimplemented
    // and none of them are.
    await mount(status([['huge.ts', 9000]]));
    const head = one('.all-changes-toggle');
    expect(head?.tagName).toBe('BUTTON');
    expect(head?.getAttribute('aria-expanded')).toBe('false');
    expect(mounted).toEqual([]);
    await click(head);
    expect(one('.all-changes-toggle')?.getAttribute('aria-expanded')).toBe('true');
    expect(mounted).toEqual(['huge.ts']);
  });

  it('⚠️ AND THE FOLD SURVIVES A STATUS REFRESH, so nothing springs back open', async () => {
    // The plan is recomputed on every refresh; without the toggle set a file the
    // user had just folded away would silently reopen — the one thing a collapse
    // budget exists to avoid.
    await mount(status([['a.ts', 10]]));
    expect(mounted).toEqual(['a.ts']);
    await click(one('.all-changes-toggle'));
    expect(one('.all-changes-toggle')?.getAttribute('aria-expanded')).toBe('false');
    mounted.length = 0;
    // a fresh answer for the same tree
    await act(async () => putGitStatus(FOLDER, status([['a.ts', 12]])));
    expect(one('.all-changes-toggle')?.getAttribute('aria-expanded')).toBe('false');
    expect(mounted).toEqual([]);
  });

  it('⚠️ A PANEL THAT OPENS ENTIRELY FOLDED SAYS SO, rather than looking broken', async () => {
    await mount(status([['huge.ts', 9000]]));
    expect(one('.all-changes-all-folded')).not.toBeNull();
    // …and the fold control offers the way out rather than repeating itself
    expect(one('[data-testid="all-changes-fold"]')?.getAttribute('aria-label')).toContain('Expand');
  });

  it('“collapse all” ends with everything shut, whatever each file was', async () => {
    await mount(status([['a.ts', 10], ['b.ts', 10]]));
    expect(mounted).toHaveLength(2);
    await click(one('[data-testid="all-changes-fold"]'));
    expect(all('.all-changes-folded')).toHaveLength(2);
    // and back
    await click(one('[data-testid="all-changes-fold"]'));
    expect(all('.all-changes-folded')).toHaveLength(0);
  });

  it('⧉ beside a file reaches the SINGLE-FILE panel, rather than being a second route', async () => {
    const asked: Array<string | null | undefined> = [];
    setDiffOpener((target) => asked.push(target.path));
    await mount(status([['src/a.ts', 10]]));
    await click(one('[data-testid="all-changes-file-popout"]'));
    expect(asked).toEqual(['src/a.ts']);
  });

  it('the totals describe the stack, and HEDGE when something has no count', async () => {
    const s = status([['a.ts', 10]]);
    s.files.push(file({ path: 'logo.png' }));
    await mount(s);
    const bar = one('.all-changes-totals')?.textContent ?? '';
    expect(bar).toContain('+10');
    // ⚠️ ABSENT IS NOT ZERO: the binary has no numbers, so the bar says the count
    // is partial rather than reporting a total it cannot stand behind.
    expect(one('.all-changes-file[data-path="logo.png"] .all-changes-stat')?.textContent).toBe('');
    expect(bar).not.toContain('+0');
  });

  it('says WHAT is being compared, not just "All changes"', async () => {
    const s = status([['a.ts', 1]]);
    s.branch = 'feature/x';
    await mount(s);
    expect(one('.all-changes-scope')?.textContent).toContain('feature/x');
    expect(one('.all-changes-scope')?.textContent).toContain('working tree vs HEAD');
  });

  it('⚠️ THE FOUR EMPTY STATES, and an unreadable repo never reads as a clean one', async () => {
    await mount({ isRepo: true, files: [] });
    expect(text()).toContain('Working tree clean');
    const remount = async (s: GitStatusDto): Promise<void> => {
      if (root) {
        const r = root;
        root = null;
        await act(async () => r.unmount());
      }
      document.body.innerHTML = '';
      resetGitStatusStore();
      await mount(s);
    };
    await remount({ isRepo: false, files: [] });
    expect(text()).toContain('Not a git repository');
    await remount({ isRepo: true, files: [], unreadable: 'git exploded' });
    expect(text()).toContain('git exploded');
    expect(text()).not.toContain('Working tree clean');
  });

  it('⚠️ A FILE THE DIFF DID NOT LOAD shrinks to its one-line notice (#1655)', async () => {
    // A binary or a huge file is a sentence, not an editor — holding the 140 px
    // box open around one line of text would be a screen of nothing per file.
    skippedPaths.add('model.bin');
    const s = status([['a.ts', 10]]);
    s.files.push(file({ path: 'model.bin' }));
    await mount(s);
    const box = (p: string): string | undefined =>
      one(`.all-changes-file[data-path="${p}"] .all-changes-editor`)?.style.blockSize;
    expect(box('model.bin')).toBe('auto');
    expect(box('a.ts')).toBe(`${editorHeightPx(10)}px`);
  });

  it('nothing is drawn, and nothing throws, before a status has arrived', async () => {
    await mount(null);
    expect(all('.all-changes-file')).toHaveLength(0);
    expect(mounted).toEqual([]);
  });
});

describe('find across every file in the stack (issue 1656)', () => {
  /** what the panel asked main to read, per call */
  const reads: string[] = [];
  const SIDES: Record<string, { original: string; modified: string } | { skipped: object }> = {
    'a.ts': { original: 'const zebra = 1;\n', modified: 'const zebra = 2;\n' },
    'huge.ts': { original: 'nothing\n', modified: 'nothing\nzebra at the bottom\n' },
    'model.bin': { skipped: { reason: 'binary', side: 'modified', bytes: 10 } },
  };

  const surface = (): AllChangesFindSurface =>
    findSurfaceFor(findSurfaceKey('allchanges-card-1', 'allchanges')) as AllChangesFindSurface;

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    mounted.length = 0;
    reads.length = 0;
    findSeen.clear();
    findKeys.clear();
    resetGitStatusStore();
    resetDiffPanels();
    resetFindBarState();
    (globalThis as { switchboard?: unknown }).switchboard = {
      git: {
        fileVersions: (_folder: string, path: string) => {
          reads.push(path);
          return Promise.resolve(SIDES[path]);
        },
      },
    };
    await initI18nForTests();
  });

  afterEach(async () => {
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
    document.body.innerHTML = '';
    resetGitStatusStore();
    resetFindBarState();
    delete (globalThis as { switchboard?: unknown }).switchboard;
  });

  it('publishes ONE surface for the panel, ready once the stack is drawn', async () => {
    await mount(status([['a.ts', 10]]));
    expect(surface()?.kind).toBe('allchanges');
    expect(surface().ready()).toBe(true);
  });

  it('⚠️ searches FOLDED files too, and counts the files the matches are in', async () => {
    // huge.ts is bigger than the whole budget, so it is folded with no editor —
    // the file Monaco's own find could never have reached
    await mount(status([['a.ts', 10], ['huge.ts', 9000]]));
    expect(mounted).not.toContain('huge.ts');
    let res: Awaited<ReturnType<AllChangesFindSurface['search']>> = null;
    await act(async () => {
      res = await surface().search({ term: 'zebra' });
    });
    // a.ts: the unchanged-side `zebra` is on a changed line both sides, so one
    // removed + one added; huge.ts: one added
    expect(res!.total).toBe(3);
    expect(res!.files).toBe(2);
    expect(reads.sort()).toEqual(['a.ts', 'huge.ts']);
    // the open editor is handed ITS matches, and only its own
    expect(findSeen.get('a.ts')?.matches).toHaveLength(2);
  });

  it('⚠️ A MATCH IN A FOLDED FILE OPENS IT, and its editor is handed the match', async () => {
    await mount(status([['a.ts', 10], ['huge.ts', 9000]]));
    let res: Awaited<ReturnType<AllChangesFindSurface['search']>> = null;
    await act(async () => {
      res = await surface().search({ term: 'zebra' });
    });
    const inHuge = res!.hits.find((h) => h.path === 'huge.ts')!;
    const head = (): HTMLElement | null => one('.all-changes-file[data-path="huge.ts"] .all-changes-toggle');
    expect(head()?.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      expect(surface().reveal(inHuge)).toBe(true);
    });
    expect(head()?.getAttribute('aria-expanded')).toBe('true');
    expect(mounted).toContain('huge.ts');
    const seen = findSeen.get('huge.ts');
    expect(seen?.current).toBe(inHuge);
    expect(seen?.nonce).toBeGreaterThan(0);
    // ⚠️ a second step onto the same file must not toggle it shut again
    await act(async () => {
      surface().reveal(inHuge);
    });
    expect(head()?.getAttribute('aria-expanded')).toBe('true');
    // the step moved on, so the editor scrolls again
    expect(findSeen.get('huge.ts')?.nonce).toBeGreaterThan(seen!.nonce!);
  });

  it('a file git could not load is counted as unsearched, not as "no match"', async () => {
    await mount(status([['a.ts', 10], ['model.bin', 4]]));
    let res: Awaited<ReturnType<AllChangesFindSurface['search']>> = null;
    await act(async () => {
      res = await surface().search({ term: 'zebra' });
    });
    expect(res!.unreadable).toBe(1);
  });

  it('⚠️ with nothing readable at all, it says it could not look (null), not zero', async () => {
    delete (globalThis as { switchboard?: unknown }).switchboard;
    await mount(status([['a.ts', 10]]));
    let res: unknown = 'unset';
    await act(async () => {
      res = await surface().search({ term: 'zebra' });
    });
    expect(res).toBeNull();
  });

  it('clear drops every mark', async () => {
    await mount(status([['a.ts', 10]]));
    await act(async () => {
      await surface().search({ term: 'zebra' });
    });
    expect(findSeen.get('a.ts')?.matches).toHaveLength(2);
    await act(async () => {
      surface().clear();
    });
    expect(findSeen.get('a.ts')?.matches).toBeUndefined();
    expect(findSeen.get('a.ts')?.current).toBeNull();
  });

  it('⚠️ the agent changing a file under the open bar bumps the generation, so the bar searches again', async () => {
    await mount(status([['a.ts', 10]]));
    const before = surface().generation();
    // a refresh that changed nothing is not a change
    await act(async () => putGitStatus(FOLDER, status([['a.ts', 10]])));
    expect(surface().generation()).toBe(before);
    // a file's counts moved: the hits name lines that may have moved too
    await act(async () => putGitStatus(FOLDER, status([['a.ts', 12]])));
    expect(surface().generation()).toBe(before + 1);
  });

  it('Ctrl+F inside an editor opens THIS panel’s bar', async () => {
    await mount(status([['a.ts', 10]]));
    await act(async () => {
      findKeys.get('a.ts')?.();
    });
    expect(findBarState().openOn).toBe('allchanges-card-1');
  });
});

describe('lockfiles and generated files start folded (issue 1827)', () => {
  /** what the panel asked main, per call */
  const asked: Array<readonly string[]> = [];

  /** Put a `generatedPaths` bridge where the panel looks for it. */
  function bridge(answer: (paths: readonly string[]) => Promise<unknown>): void {
    (globalThis as { switchboard?: unknown }).switchboard = {
      git: {
        generatedPaths: (_folder: string, paths: readonly string[]) => {
          asked.push(paths);
          return answer(paths);
        },
      },
    };
  }

  /** let the bridge's promise settle and React draw what it said */
  async function settle(): Promise<void> {
    await act(async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
  }

  /** each path the panel mounted an editor for, once (the stub counts renders) */
  const opened = (): string[] => [...new Set(mounted)].sort();

  const reason = (path: string): string | null =>
    one(`.all-changes-file[data-path="${path}"] .all-changes-folded`)?.textContent ?? null;

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    mounted.length = 0;
    asked.length = 0;
    setChangesFoldGenerated(true);
    resetGitStatusStore();
    resetDiffPanels();
    await initI18nForTests();
  });

  afterEach(async () => {
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
    document.body.innerHTML = '';
    resetGitStatusStore();
    delete (globalThis as { switchboard?: unknown }).switchboard;
    setChangesFoldGenerated(true);
  });

  it('a lockfile starts folded with its own reason, and spends none of the allowance', async () => {
    // Ten ordinary files is exactly the editor cap. If the lockfile took one of
    // the ten slots, the last source file would be folded "enough files open".
    const sources = Array.from({ length: 10 }, (_, i): [string, number] => [`src/f${i}.ts`, 5]);
    await mount(status([['package-lock.json', 30], ...sources]));
    expect(reason('package-lock.json')).toBe('Lockfile, folded — click to read it');
    expect(mounted).not.toContain('package-lock.json');
    expect(opened()).toEqual(sources.map(([p]) => p).sort());
    // the heading, letter and numbers are still there
    expect(one('.all-changes-file[data-path="package-lock.json"] .scm-letter')?.textContent).toBe('M');
    expect(one('.all-changes-file[data-path="package-lock.json"] .all-changes-stat')?.textContent).toContain('+30');
  });

  it('a lockfile bigger than the whole budget says "lockfile", not "too large"', async () => {
    await mount(status([['yarn.lock', 4000], ['src/a.ts', 10]]));
    expect(reason('yarn.lock')).toContain('Lockfile');
    expect(mounted).toEqual(['src/a.ts']);
  });

  it('a file .gitattributes marks generated folds with ITS reason, and never mounts an editor first', async () => {
    bridge(() => Promise.resolve(['gen/api.ts']));
    await mount(status([['gen/api.ts', 20], ['src/a.ts', 10]]));
    await settle();
    // one ask, for every changed path at once
    expect(asked).toEqual([['gen/api.ts', 'src/a.ts']]);
    expect(reason('gen/api.ts')).toBe('Marked generated in .gitattributes, folded — click to read it');
    // ⚠️ NOT EVEN BRIEFLY: the stack waits for the first answer, so a generated
    // file is never mounted and then folded
    expect(mounted).toEqual(['src/a.ts']);
  });

  it('a status refresh that changed nothing asks nothing', async () => {
    bridge(() => Promise.resolve([]));
    await mount(status([['src/a.ts', 10]]));
    await settle();
    await act(async () => putGitStatus(FOLDER, status([['src/a.ts', 12]])));
    await settle();
    expect(asked).toHaveLength(1);
  });

  it('⚠️ FAIL-OPEN: git could not say, and the filename list still applies', async () => {
    for (const failing of [() => Promise.reject(new Error('git died')), () => Promise.resolve(null)]) {
      bridge(failing);
      await mount(status([['Cargo.lock', 10], ['gen/api.ts', 10], ['src/a.ts', 10]]));
      await settle();
      expect(reason('Cargo.lock')).toContain('Lockfile');
      // nothing else changes: the would-be generated file is an ordinary one
      expect(reason('gen/api.ts')).toBeNull();
      expect(opened()).toEqual(['gen/api.ts', 'src/a.ts']);
      const r = root!;
      root = null;
      await act(async () => r.unmount());
      mounted.length = 0;
    }
  });

  it('the setting OFF folds by size alone, and asks git nothing', async () => {
    bridge(() => Promise.resolve(['gen/api.ts']));
    setChangesFoldGenerated(false);
    await mount(status([['package-lock.json', 10], ['gen/api.ts', 10]]));
    await settle();
    expect(asked).toEqual([]);
    expect(opened()).toEqual(['gen/api.ts', 'package-lock.json']);
  });

  it('one click opens a lockfile, and it STAYS open across a refresh (your folding sticks)', async () => {
    await mount(status([['package-lock.json', 10], ['src/a.ts', 10]]));
    await click(one('.all-changes-file[data-path="package-lock.json"] .all-changes-folded'));
    expect(mounted).toContain('package-lock.json');
    await act(async () => putGitStatus(FOLDER, status([['package-lock.json', 12], ['src/a.ts', 10]])));
    expect(
      one('.all-changes-file[data-path="package-lock.json"] .all-changes-toggle')?.getAttribute('aria-expanded')
    ).toBe('true');
    // turning the setting off under it does not close it either
    await act(async () => setChangesFoldGenerated(false));
    expect(
      one('.all-changes-file[data-path="package-lock.json"] .all-changes-toggle')?.getAttribute('aria-expanded')
    ).toBe('true');
  });

  it('⊞ / ⊟ work on lockfiles like any other file', async () => {
    await mount(status([['package-lock.json', 10], ['src/a.ts', 10]]));
    // one open, one folded: the button offers to fold everything
    await click(one('[data-testid="all-changes-fold"]'));
    expect(all('.all-changes-folded')).toHaveLength(2);
    await click(one('[data-testid="all-changes-fold"]'));
    expect(all('.all-changes-folded')).toHaveLength(0);
    expect(mounted).toContain('package-lock.json');
  });
});

describe('how tall a file editor is', () => {
  it('scales with the change and is clamped at both ends', () => {
    // Small changes must not leave a screen of blank; a large one gets its own
    // inner scroll rather than a page of column.
    expect(editorHeightPx(1)).toBe(140);
    expect(editorHeightPx(9000)).toBe(460);
    // The band between the clamps is narrow by design — above ~18 changed lines
    // a file is already getting the maximum box and its own inner scroll.
    expect(editorHeightPx(12)).toBeGreaterThan(140);
    expect(editorHeightPx(12)).toBeLessThan(460);
  });

  it('⚠️ AN UNKNOWN SIZE GETS THE MINIMUM, not the maximum', () => {
    // There is nothing to scale by, and guessing large would spend the most space
    // on the least information.
    expect(editorHeightPx(null)).toBe(140);
  });
});

// --- the toolbar folds into "…" in a narrow panel (issue 1958) --------------
//
// jsdom has no layout, so every box is 0×0 — which the rule reads as "not a
// measurement" and folds nothing (every other test in this file is that case).
// Here the boxes are STUBBED, by class, so the decision can be driven: the
// rule itself is `diff-toolbar-fit.test.ts`'s, and what this owns is that the
// panel measures the right parts, folds the right groups in the right order,
// and that a folded control is still reachable from "…" and still works. The
// real layout, at CI's window size and in a popout, is `e2e/allchanges-toolbar.spec.ts`'s.
describe('the toolbar folds into "…" in a narrow panel (issue 1958)', () => {
  let pane = 0;
  const widthOf = (el: Element): number => {
    if (el.classList.contains('all-changes-toolbar')) return pane;
    if (el.classList.contains('all-changes-title')) return 57;
    if (el.classList.contains('all-changes-totals')) return 90;
    if (el.classList.contains('diff-group')) {
      // the layout pair and the comment-only toggle, told apart by what they hold
      return el.querySelector('[data-testid="all-changes-layout-inline"]') ? 130 : 150;
    }
    if (el.matches('[data-testid="all-changes-more"]')) return 26;
    if (el.matches('[data-testid="all-changes-fold"], [data-testid="all-changes-popout"]')) return 22;
    return 0;
  };
  const restore: Array<() => void> = [];

  beforeEach(async () => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    document.body.innerHTML = '';
    pane = 0;
    setDiffViewToggle('hideCommentOnly', false);
    setDiffLayout('side-by-side');
    resetGitStatusStore();
    resetDiffPanels();
    await initI18nForTests();
    const rect = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        const width = widthOf(this);
        return { width, height: 20, top: 0, left: 0, right: width, bottom: 20, x: 0, y: 0 } as DOMRect;
      });
    restore.push(() => rect.mockRestore());
    for (const prop of ['clientWidth', 'scrollWidth'] as const) {
      Object.defineProperty(HTMLElement.prototype, prop, {
        configurable: true,
        get(this: HTMLElement) {
          return widthOf(this);
        },
      });
      restore.push(() => {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
      });
    }
  });

  afterEach(async () => {
    while (restore.length) restore.pop()!();
    if (root) {
      const r = root;
      root = null;
      await act(async () => r.unmount());
    }
    document.body.innerHTML = '';
    resetGitStatusStore();
    setDiffViewToggle('hideCommentOnly', false);
    setDiffLayout('side-by-side');
  });

  /** Mount at a panel width: the layout effect measures on every render. */
  const at = async (width: number): Promise<void> => {
    pane = width;
    await mount(status([['src/a.ts', 4], ['src/b.ts', 2]]));
  };
  const more = (): HTMLElement | null => one('[data-testid="all-changes-more"]');
  const menuItem = (id: string): HTMLElement | null =>
    one(`[data-testid="all-changes-menu"] [data-group-menu-item="${id}"]`);
  const menuIds = (): string[] =>
    all('[data-testid="all-changes-menu"] [data-group-menu-item]').map(
      (el) => el.getAttribute('data-group-menu-item') ?? ''
    );
  const tight = (): string | null => one('.all-changes-toolbar')?.getAttribute('data-tight') ?? null;

  // title 57 + totals 90 + ⊟ 22 + pop-out 22 + the scope's floor 60 = 251 that
  // never folds; the toggle 150, the layout pair 130, "…" 26, slack 8 — so
  // everything on the row needs 539, the toggle folded 415, both folded 285.

  it('a wide panel folds nothing: every control on the row, no "…"', async () => {
    await at(600);
    expect(one('[data-testid="all-changes-toggle-hideCommentOnly"]')).not.toBeNull();
    expect(one('[data-testid="all-changes-layout-inline"]')).not.toBeNull();
    expect(more()).toBeNull();
    expect(tight()).toBeNull();
  });

  it('⚠️ A HIDDEN TAB (0×0) IS NOT A MEASUREMENT, and folds nothing', async () => {
    await at(0);
    expect(one('[data-testid="all-changes-toggle-hideCommentOnly"]')).not.toBeNull();
    expect(more()).toBeNull();
  });

  it('the comment-only toggle folds FIRST, and still works from "…"', async () => {
    await at(450);
    expect(one('[data-testid="all-changes-toggle-hideCommentOnly"]')).toBeNull();
    // the layout pair is still on the row
    expect(one('[data-testid="all-changes-layout-inline"]')).not.toBeNull();
    await click(more());
    expect(more()?.getAttribute('aria-expanded')).toBe('true');
    expect(menuIds()).toEqual(['hideCommentOnly']);
    // a checkbox with the preference's state, not a plain command
    expect(menuItem('hideCommentOnly')?.getAttribute('role')).toBe('menuitemcheckbox');
    expect(menuItem('hideCommentOnly')?.getAttribute('aria-checked')).toBe('false');
    await click(menuItem('hideCommentOnly'));
    expect(getDiffViewToggle('hideCommentOnly')).toBe(true);
    // focus goes back to "…", not to <body>
    expect(document.activeElement).toBe(more());
  });

  it('the layout pair folds SECOND, and a choice from the menu sets the layout', async () => {
    await at(300);
    expect(one('[data-testid="all-changes-toggle-hideCommentOnly"]')).toBeNull();
    expect(one('[data-testid="all-changes-layout-inline"]')).toBeNull();
    // never folded: the title, the totals, ⊟ and pop-out
    expect(one('.all-changes-title')?.textContent).toBe('All changes');
    expect(one('.all-changes-totals')).not.toBeNull();
    expect(one('[data-testid="all-changes-fold"]')).not.toBeNull();
    expect(one('[data-testid="all-changes-popout"]')).not.toBeNull();
    expect(tight()).toBeNull();
    await click(more());
    expect(menuIds()).toEqual(['hideCommentOnly', 'layout-side-by-side', 'layout-inline']);
    expect(menuItem('layout-side-by-side')?.getAttribute('aria-checked')).toBe('true');
    await click(menuItem('layout-inline'));
    expect(getDiffLayout()).toBe('inline');
  });

  it('⚠️ EVEN EVERYTHING FOLDED DOES NOT FIT: the words give way (tight), never a button', async () => {
    await at(250);
    expect(more()).not.toBeNull();
    expect(tight()).toBe('true');
    // the buttons are all still there
    expect(one('[data-testid="all-changes-fold"]')).not.toBeNull();
    expect(one('[data-testid="all-changes-popout"]')).not.toBeNull();
  });

  it('widening the panel unfolds again, in the reverse order, and drops tight', async () => {
    await at(250);
    expect(tight()).toBe('true');
    // any re-render measures (the layout effect runs on every render); a
    // preference change is one, and it changes no width this test stubs
    const rerenderAt = async (width: number, hide: boolean): Promise<void> => {
      pane = width;
      await act(async () => {
        setDiffViewToggle('hideCommentOnly', hide);
      });
    };
    await rerenderAt(300, true);
    expect(tight()).toBeNull();
    expect(one('[data-testid="all-changes-layout-inline"]')).toBeNull();
    await rerenderAt(450, false);
    // the layout pair comes back first, the toggle still in "…"
    expect(one('[data-testid="all-changes-layout-inline"]')).not.toBeNull();
    expect(one('[data-testid="all-changes-toggle-hideCommentOnly"]')).toBeNull();
    await rerenderAt(600, true);
    expect(one('[data-testid="all-changes-toggle-hideCommentOnly"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(more()).toBeNull();
  });
});
