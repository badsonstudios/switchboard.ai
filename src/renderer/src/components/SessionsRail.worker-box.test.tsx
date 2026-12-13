// @vitest-environment jsdom
// Issue 1893 — a worker's box under its orchestrator starts folded, and a
// folded box is two lines: whose it is on top, the branch and the rest below.
//
// `lib/rail-collapse` owns the key arithmetic and is tested there. This file
// owns what only a mounted list can answer: that a worker's box really is
// drawn folded the moment its worker is in it, that a click opens it and the
// opening is saved and read back, that a pool folder's NEXT worker starts
// folded again, that the card's bulk fold reaches it, and what the two lines
// say (including a worker that needs you, folded).
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import i18next from 'i18next';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailProject, RailSession } from '../model/types';
import { NO_ORDER } from '../lib/rail-order';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey } from '../../../shared/projects';
import { uiDelete, uiGet } from '../lib/ui-state';
import { workerBoxOpenKey, worktreeFoldKey } from '../lib/rail-collapse';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
let host: HTMLDivElement;
let root: Root;

const P: RailProject = {
  id: 'p',
  name: 'P',
  color: GROUP_PALETTE[0],
  commonDir: '/p/.git',
  primaryPath: '/p',
  hiddenWorktrees: [],
  worktrees: [
    { path: '/p', primary: true, branch: 'main', head: 'a', detached: false },
    { path: '/wt/orch-1', primary: false, branch: 'feature/1880-side-call-usage', head: 'b', detached: false },
    { path: '/wt/orch-2', primary: false, branch: 'feature/1881-other', head: 'c', detached: false },
    { path: '/wt/plain', primary: false, branch: 'plain', head: 'd', detached: false },
  ],
};

const inFolder = (id: string, folder: string, status = 'idle', title = id): RailSession => ({
  id,
  title,
  status: status as RailSession['status'],
  folder,
  autoKey: folder,
  repoKey: pathKey(P.commonDir),
});

const BOSS = inFolder('boss', '/p', 'working', 'Top-level orchestrator');
const W1 = inFolder('w1', '/wt/orch-1', 'working', '1880 side-call usage fully counted');

async function mount(opts: {
  sessions: RailSession[];
  starters?: Record<string, string>;
  needing?: string[];
}): Promise<void> {
  await act(async () => {
    root.render(
      <SessionsRail
        sessions={opts.sessions}
        groups={[]}
        needing={new Set<string>(opts.needing ?? [])}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set<string>()}
        manualOrder={NO_ORDER}
        starters={new Map(Object.entries(opts.starters ?? {}))}
        onReorder={noop}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onCreateGroup={noop}
        onRenameGroup={noop}
        onRecolorGroup={noop}
        onDeleteGroup={noop}
        onOpenInGroup={noop}
        onMoveToGroup={noop}
        onTogglePin={noop}
        projects={[P]}
        projectActions={{
          open: noop,
          newSessionIn: noop,
          rename: noop,
          recolor: noop,
          setHidden: noop,
          remove: noop,
        }}
      />
    );
  });
}

async function remount(opts: Parameters<typeof mount>[0]): Promise<void> {
  await act(async () => root.unmount());
  root = createRoot(host);
  await mount(opts);
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = host): T | null =>
  within.querySelector<T>(sel);
const box = (folder: string): HTMLElement =>
  Array.from(host.querySelectorAll<HTMLElement>('[data-project-worktree]')).find(
    (el) => el.getAttribute('data-project-worktree') === folder
  )!;
const rowsOf = (b: HTMLElement): HTMLElement => $('[data-worktree-rows]', b)!;
const folded = (folder: string): boolean => rowsOf(box(folder)).hidden;
const projectItem = (id: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-testid="project-menu"] [data-group-menu-item="${id}"]`);

async function click(el: HTMLElement): Promise<void> {
  await act(async () => el.click());
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});

beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth']);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

describe('a worker’s box starts folded (issue 1893)', () => {
  const run = { sessions: [BOSS, W1, inFolder('mine', '/wt/plain')], starters: { w1: 'boss' } };

  it('is folded the moment its worker is in it; the starter’s and ordinary boxes are not', async () => {
    await mount(run);
    expect(box('/wt/orch-1').getAttribute('data-worktree-under')).toBe('/p');
    expect(folded('/wt/orch-1')).toBe(true);
    expect(box('/wt/orch-1').getAttribute('data-collapsed')).toBe('true');
    expect($('[data-worktree-toggle]', box('/wt/orch-1'))!.getAttribute('aria-expanded')).toBe('false');
    expect(folded('/p')).toBe(false);
    expect(folded('/wt/plain')).toBe(false);
    // nothing was written to start it folded: the default is the key's absence
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([]);
  });

  it('opens on a click, stays open across a relaunch, and folds again on the next click', async () => {
    await mount(run);
    await click($('[data-worktree-toggle]', box('/wt/orch-1'))!);
    expect(folded('/wt/orch-1')).toBe(false);
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([workerBoxOpenKey('p', '/wt/orch-1', ['w1'])]);

    await remount(run);
    expect(folded('/wt/orch-1')).toBe(false);

    // the header strip folds it as well as the caret does
    await click($('[data-worktree-head]', box('/wt/orch-1'))!);
    expect(folded('/wt/orch-1')).toBe(true);
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([]);
  });

  it('a pool folder’s next worker starts folded, though the last one was opened', async () => {
    await mount(run);
    await click($('[data-worktree-toggle]', box('/wt/orch-1'))!);
    expect(folded('/wt/orch-1')).toBe(false);
    const next = inFolder('w2', '/wt/orch-1', 'working', '1890 next ticket');
    await mount({ sessions: [BOSS, next], starters: { w2: 'boss' } });
    expect(folded('/wt/orch-1')).toBe(true);
  });

  it('becomes an ordinary box, with an ordinary fold, once its starter is gone', async () => {
    await mount(run);
    expect(folded('/wt/orch-1')).toBe(true);
    await mount({ sessions: [W1], starters: { w1: 'boss' } });
    expect(box('/wt/orch-1').getAttribute('data-worktree-under')).toBeNull();
    expect(folded('/wt/orch-1')).toBe(false);
  });

  it('the card’s Fold all and Open all reach it, in the right direction', async () => {
    await mount(run);
    await click($('[data-project-menu]')!);
    // the worker's box is folded already, the others are open: both can act
    expect(projectItem('unfold-worktrees')!.getAttribute('aria-disabled')).not.toBe('true');
    await click(projectItem('unfold-worktrees')!);
    for (const f of ['/p', '/wt/orch-1', '/wt/plain']) expect(folded(f), f).toBe(false);
    expect(uiGet<string[]>('railCollapsed', [])).toContain(workerBoxOpenKey('p', '/wt/orch-1', ['w1']));

    await click($('[data-project-menu]')!);
    await click(projectItem('fold-worktrees')!);
    for (const f of ['/p', '/wt/orch-1', '/wt/plain']) expect(folded(f), f).toBe(true);
    const saved = uiGet<string[]>('railCollapsed', []);
    expect(saved).not.toContain(workerBoxOpenKey('p', '/wt/orch-1', ['w1']));
    expect(saved).toContain(worktreeFoldKey('p', '/wt/plain'));
  });
});

describe('a folded box is two lines: whose it is, then the rest (issue 1893)', () => {
  it('line 1 is the worker’s full name and its state; line 2 the branch and the chip', async () => {
    await mount({ sessions: [BOSS, W1], starters: { w1: 'boss' } });
    const b = box('/wt/orch-1');
    const line1 = $('[data-worktree-title-line]', b)!;
    const line2 = $('[data-worktree-detail-line]', b)!;
    expect($('[data-worktree-session-name="w1"]', line1)!.textContent).toBe('1880 side-call usage fully counted');
    expect($('[data-worktree-state="w1"]', line1)!.textContent).toBe(i18next.t('status.working'));
    // the name is not squeezed by anything else on its line
    expect($('[data-worktree-branch]', line1)).toBeNull();
    expect($('[data-worktree-found]', line1)).toBeNull();
    expect($('[data-worktree-menu]', line1)).toBeNull();
    expect($('[data-worktree-branch]', line2)!.textContent).toBe(
      `feature/1880-side-call-usage${i18next.t('projects.folderSuffix', { folder: 'orch-1' })}`
    );
    expect($('[data-worktree-found]', line2)).not.toBeNull();
    // no actions were added or lost: the box's own buttons, on line 2
    expect($('[data-worktree-new-session]', line2)).not.toBeNull();
    expect($('[data-worktree-menu]', line2)).not.toBeNull();
    // the full branch and folder are in the tooltip
    const tip = $('[data-worktree-head]', b)!.getAttribute('title')!;
    expect(tip).toContain('feature/1880-side-call-usage');
    expect(tip).toContain('/wt/orch-1');
    // not lit: nobody is waiting on it
    expect($('[data-worktree-title]', b)!.getAttribute('data-needs-you')).toBeNull();
    expect($('[data-worktree-attention]', b)).toBeNull();
  });

  it('opened, the box is the one-line header it always was', async () => {
    await mount({ sessions: [BOSS, W1], starters: { w1: 'boss' } });
    await click($('[data-worktree-toggle]', box('/wt/orch-1'))!);
    const b = box('/wt/orch-1');
    expect($('[data-worktree-detail-line]', b)).toBeNull();
    expect($('[data-worktree-session-name]', b)).toBeNull();
    expect($('[data-worktree-line] [data-worktree-branch]', b)).not.toBeNull();
  });

  it('a folded worker waiting for you says so on line 1, lit as its row would be', async () => {
    const waiting = { ...W1, status: 'done' as RailSession['status'] };
    await mount({ sessions: [BOSS, waiting], starters: { w1: 'boss' }, needing: ['w1'] });
    const b = box('/wt/orch-1');
    expect(folded('/wt/orch-1')).toBe(true);
    expect($('[data-worktree-state="w1"]', b)!.textContent).toBe(i18next.t('status.done'));
    expect($('[data-worktree-state="w1"]', b)!.style.color).toBe('var(--status-waiting-ink)');
    expect($('[data-worktree-title]', b)!.getAttribute('data-needs-you')).toBe('true');
    expect($('[data-worktree-attention]', b)!.getAttribute('data-worktree-attention')).toBe('waiting');
    expect($('[data-worktree-session-name="w1"]', b)!.style.fontWeight).toBe('700');
  });

  it('a question is lit in the question’s colour', async () => {
    const asking = { ...W1, status: 'needs-input' as RailSession['status'] };
    await mount({ sessions: [BOSS, asking], starters: { w1: 'boss' }, needing: ['w1'] });
    const b = box('/wt/orch-1');
    expect($('[data-worktree-state="w1"]', b)!.textContent).toBe(i18next.t('status.needs-input'));
    expect($('[data-worktree-attention]', b)!.getAttribute('data-worktree-attention')).toBe('needs-input');
  });

  it('several sessions: a count in place of the name, the names in the tooltip', async () => {
    const W1b = inFolder('w1b', '/wt/orch-1', 'needs-input', 'second in the same folder');
    await mount({ sessions: [BOSS, W1, W1b], starters: { w1: 'boss', w1b: 'boss' }, needing: ['w1b'] });
    const b = box('/wt/orch-1');
    expect(folded('/wt/orch-1')).toBe(true);
    const line1 = $('[data-worktree-title-line]', b)!;
    expect($('[data-worktree-count]', line1)!.textContent).toBe(i18next.t('projects.sessionCount', { count: 2 }));
    expect($('[data-worktree-need]', line1)!.textContent).toBe(i18next.t('urgency.needYou', { n: 1 }));
    expect($('[data-worktree-session-name]', b)).toBeNull();
    expect($('[data-worktree-title]', b)!.getAttribute('data-needs-you')).toBe('true');
    const tip = $('[data-worktree-head]', b)!.getAttribute('title')!;
    expect(tip).toContain('1880 side-call usage fully counted');
    expect(tip).toContain('second in the same folder');
  });

  it('an ordinary box folded by hand reads the same way; an empty one keeps its branch on top', async () => {
    await mount({ sessions: [inFolder('mine', '/wt/plain', 'idle', 'my own work')] });
    await click($('[data-worktree-toggle]', box('/wt/plain'))!);
    expect($('[data-worktree-session-name="mine"]', box('/wt/plain'))!.textContent).toBe('my own work');
    // empty: nothing to name it by, so the branch leads and the count is under it
    await click($('[data-worktree-toggle]', box('/wt/orch-2'))!);
    const empty = box('/wt/orch-2');
    expect($('[data-worktree-detail-line]', empty)).toBeNull();
    expect($('[data-worktree-line] [data-worktree-branch]', empty)).not.toBeNull();
    expect($('[data-worktree-count]', empty)!.textContent).toBe(i18next.t('projects.sessionCount', { count: 0 }));
  });

  it('the caret keeps keyboard focus through the fold', async () => {
    await mount({ sessions: [BOSS, W1], starters: { w1: 'boss' } });
    const caret = $('[data-worktree-toggle]', box('/wt/orch-1'))!;
    caret.focus();
    await click(caret);
    expect(folded('/wt/orch-1')).toBe(false);
    expect(document.activeElement).toBe(caret);
    await click(caret);
    expect(folded('/wt/orch-1')).toBe(true);
    expect(document.activeElement).toBe(caret);
  });
});
