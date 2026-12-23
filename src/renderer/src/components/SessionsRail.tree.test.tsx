// @vitest-environment jsdom
// The Sessions list drawn as a tree (issue 2183): the fold on any row with
// sessions under it, what a folded row says for the ones it hides, how a
// screen reader hears the levels, and where a worktree's notes go.
//
// Who is under whom is `lib/session-tree`'s and where each stands is
// `lib/groups`', both tested there. This file owns what only a mounted list
// can answer.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { FOLD_ROOM, namesItem } from './PmRow';
import { RailProject, RailSession } from '../model/types';
import { NO_ORDER } from '../lib/rail-order';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey, type WorktreeJob, type WorktreeWarning } from '../../../shared/projects';
import { resetJobsForTests, setJobs } from '../lib/worktree-jobs';
import { uiDelete, uiGet } from '../lib/ui-state';
import { treeFoldKey } from '../lib/rail-collapse';
import { resetPmRecordsForTest } from '../lib/pm-records';
import { sessionStore } from '../store/session-store';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
let host: HTMLDivElement;
let root: Root;
let reorders: Array<[string, string[]]> = [];

const wt = (path: string, branch: string, primary = false) => ({ path, primary, branch, head: 'a', detached: false });
const P: RailProject = {
  id: 'p',
  name: 'P',
  color: GROUP_PALETTE[0],
  commonDir: '/p/.git',
  primaryPath: '/p',
  hiddenWorktrees: [],
  worktrees: [wt('/p', 'main', true), wt('/wt/1', 'feature/1'), wt('/wt/2', 'feature/2'), wt('/wt/3', 'feature/3')],
};
const at = (id: string, folder: string, status = 'idle'): RailSession => ({
  id,
  title: `Card ${id}`,
  status: status as RailSession['status'],
  folder,
  autoKey: folder,
  repoKey: pathKey(P.commonDir),
});
/** a session in no project */
const loose = (id: string, status = 'idle'): RailSession => ({ id, title: `Card ${id}`, status: status as RailSession['status'] });

// a PM session, two workers with a review each, and a helper the first worker started
const PM = [
  at('pm', '/p'),
  at('w1', '/wt/1'),
  at('w2', '/wt/2'),
  at('r2', '/wt/2'),
  at('r1', '/wt/1'),
  at('kid', '/wt/3'),
];
const PM_STARTERS = { w1: 'pm', w2: 'pm', r1: 'pm', r2: 'pm', kid: 'w1' };
const REVIEWS = { r1: 'w1', r2: 'w2' };

interface Given {
  sessions: RailSession[];
  starters?: Record<string, string>;
  reviews?: Record<string, string>;
  pms?: string[];
  needing?: string[];
  pinned?: string[];
  project?: boolean;
}
async function mount(g: Given): Promise<void> {
  const by = (o: Record<string, string> = {}): Map<string, string> => new Map(Object.entries(o));
  await act(async () => {
    sessionStore.setSessions(g.sessions);
    root.render(
      <SessionsRail
        sessions={g.sessions}
        groups={[]}
        needing={new Set(g.needing ?? [])}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set(g.pinned ?? [])}
        manualOrder={NO_ORDER}
        starters={by(g.starters)}
        reviews={by(g.reviews)}
        pms={new Set(g.pms ?? [])}
        onReorder={(bucket, ids) => void reorders.push([bucket, ids])}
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
        projects={g.project === false ? [] : [P]}
        projectActions={{ open: noop, newSessionIn: noop, rename: noop, recolor: noop, setHidden: noop, remove: noop, dismissJob: noop }}
      />
    );
  });
}
const pm = (over: Partial<Given> = {}): Promise<void> =>
  mount({ sessions: PM, starters: PM_STARTERS, reviews: REVIEWS, pms: ['pm'], ...over });

const $ = <T extends HTMLElement = HTMLElement>(sel: string, within: ParentNode = host): T | null => within.querySelector<T>(sel);
const row = (id: string): HTMLElement => $(`[data-rail-title="${id}"]`)!.closest<HTMLElement>('.rail-row')!;
/** the rows on screen, each with its depth */
const rows = (): string[] =>
  [...host.querySelectorAll<HTMLElement>('.rail-row')].map(
    (r) => `${r.dataset.railDepth ?? 0} ${$('[data-rail-title]', r)!.dataset.railTitle}`
  );
const fold = (id: string): HTMLElement | null => $('[data-row-fold]', row(id));
const click = (el: HTMLElement | null): Promise<void> => act(async () => el!.click());
const said = (id: string): string => $(`[data-rail-open="${id}"]`)!.getAttribute('aria-label')!;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  reorders = [];
  uiDelete(['railCollapsed', 'railWidth']);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  resetPmRecordsForTest();
  sessionStore.setSessions([]);
  document.body.innerHTML = '';
});

describe('the rows', () => {
  it('under a PM session: each review under its worker session, and what a worker session started under it', async () => {
    await pm();
    expect(rows()).toEqual(['0 pm', '1 w1', '2 r1', '2 kid', '1 w2', '2 r2']);
    // the PM session's own block holds two rows of its own, not five
    expect($('[data-pm-workers]')!.querySelectorAll(':scope > [data-tree-block]')).toHaveLength(2);
    // every one of them is still the PM session's, one line each
    expect(row('kid').dataset.underPm).toBe('pm');
    // the arrow is where there is something under a row, and nowhere else
    expect(['pm', 'w1', 'w2'].every((id) => fold(id))).toBe(true);
    expect(['r1', 'r2', 'kid'].some((id) => fold(id))).toBe(false);
  });

  it('under a plain session: a row in the same worktree, a box under its box in another', async () => {
    await mount({ sessions: [at('boss', '/p'), at('here', '/p'), at('w', '/wt/1'), at('deep', '/wt/2')], starters: { here: 'boss', w: 'boss', deep: 'w' } });
    const box = (path: string): HTMLElement => $(`[data-project-worktree="${path}"]`)!;
    expect(box('/wt/1').dataset.worktreeUnder).toBe('/p');
    expect(box('/wt/2').dataset.worktreeUnder).toBe('/wt/1');
    expect(box('/wt/2').dataset.worktreeUnderDepth).toBe('2');
    const steps = (path: string): string => box(path).style.getPropertyValue('--tree-depth');
    expect([steps('/p'), steps('/wt/1'), steps('/wt/2')]).toEqual(['', '1', '2']);
    expect(rows().slice(0, 2)).toEqual(['0 boss', '1 here']);
    // it is no dispatched session: no ↳
    expect($('[data-rail-lineage]')).toBeNull();
  });

  it('a line goes on down past a deeper box when another of its own level follows', async () => {
    await mount({
      sessions: [at('boss', '/p'), at('a', '/wt/1'), at('deep', '/wt/2'), at('b', '/wt/3')],
      starters: { a: 'boss', deep: 'a', b: 'boss' },
    });
    const boxes = [...host.querySelectorAll<HTMLElement>('[data-project-worktree]')];
    expect(boxes.map((b) => b.dataset.projectWorktree)).toEqual(['/p', '/wt/1', '/wt/2', '/wt/3']);
    expect(boxes.map((b) => b.querySelectorAll(':scope > [data-worktree-guide]').length)).toEqual([0, 0, 1, 0]);
    expect(boxes.map((b) => b.dataset.worktreeUnderEnd)).toEqual([undefined, undefined, 'true', 'true']);
  });
});

describe('a screen reader', () => {
  it('hears the levels as groups inside groups, each named by the session it is under', async () => {
    await pm();
    const groups = (id: string): string[] => {
      const out: string[] = [];
      for (let el = row(id).parentElement; el && el !== host; el = el.parentElement) {
        if (el.getAttribute('role') === 'group' && el.dataset.railChildren) out.push(el.getAttribute('aria-label')!);
      }
      return out;
    };
    expect(groups('r1')).toEqual(['Under Card w1', 'Under Card pm']);
    expect(groups('w1')).toEqual(['Under Card pm']);
    expect(groups('pm')).toEqual([]);
  });

  it('the arrow says what it folds, whether it is open, and points at a list that exists', async () => {
    await pm();
    const f = fold('w1')!;
    expect(f.getAttribute('aria-label')).toBe('Sessions under Card w1');
    expect(fold('pm')!.getAttribute('aria-label')).toBe('Worker sessions of Card pm');
    expect(f.getAttribute('aria-expanded')).toBe('true');
    await click(f);
    expect(fold('w1')!.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(fold('w1')!.getAttribute('aria-controls')!)).not.toBeNull();
  });
});

describe('folding a row', () => {
  it('puts away all that is under it, is kept, and one fold leaves another alone', async () => {
    await pm();
    await click(fold('w1'));
    expect(rows()).toEqual(['0 pm', '1 w1', '1 w2', '2 r2']);
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([treeFoldKey('w1')]);
    // a new window: still folded
    await act(async () => root.unmount());
    root = createRoot(host);
    await pm();
    expect(rows()).toEqual(['0 pm', '1 w1', '1 w2', '2 r2']);
    await click(fold('pm'));
    expect(rows()).toEqual(['0 pm']);
    await click(fold('pm'));
    expect(rows()).toEqual(['0 pm', '1 w1', '1 w2', '2 r2']);
  });

  it('says how many under it need you, at any depth, and only while it is folded', async () => {
    const asks = PM.map((s) => (s.id === 'r1' || s.id === 'kid' ? { ...s, status: 'needs-input' as const } : s));
    await pm({ sessions: asks, needing: ['r1', 'kid'] });
    expect($('[data-tree-needs]')).toBeNull();
    await click(fold('w1'));
    expect($('[data-tree-needs]', row('w1'))!.textContent).toBe('2 sessions under it need you');
    expect(said('w1')).toContain('2 sessions under it need you');
    // folded away in turn, the PM session's row says it
    await click(fold('pm'));
    expect($('[data-tree-needs]')).toBeNull();
    expect($('[data-pm-hidden-needs]')?.dataset.pmHiddenNeeds ?? '').toBe('');
  });

  it('a plain starter’s row says it too', async () => {
    await mount({
      project: false,
      sessions: [loose('boss'), loose('w'), loose('deep', 'needs-permission')],
      starters: { w: 'boss', deep: 'w' },
      needing: ['deep'],
    });
    expect(rows()).toEqual(['0 boss', '1 w', '2 deep']);
    await click(fold('boss'));
    expect(rows()).toEqual(['0 boss']);
    expect($('[data-tree-needs]', row('boss'))!.textContent).toBe('1 session under it needs you');
  });

  it('Collapse everything and Expand everything take these rows along', async () => {
    await mount({ project: false, sessions: [loose('boss'), loose('w')], starters: { w: 'boss' } });
    const menu = async (id: string): Promise<void> => {
      await click($('[data-rail-list-menu]'));
      await click(document.querySelector<HTMLElement>(`[data-group-menu-item="${id}"]`));
    };
    await menu('fold-everything');
    expect(uiGet<string[]>('railCollapsed', [])).toContain(treeFoldKey('boss'));
    await menu('unfold-everything');
    expect(uiGet<string[]>('railCollapsed', [])).toEqual([]);
    expect(rows()).toEqual(['0 boss', '1 w']);
  });
});

describe('the rest of the list', () => {
  it('a pinned starter keeps its sessions with it, in the pinned block', async () => {
    await mount({ project: false, sessions: [loose('x'), loose('boss'), loose('w')], starters: { w: 'boss' }, pinned: ['boss'] });
    expect(rows()).toEqual(['0 boss', '1 w', '0 x']);
    const block = $('[data-pinned-block]')!;
    expect([...block.querySelectorAll<HTMLElement>('[data-rail-title]')].map((e) => e.dataset.railTitle)).toEqual(['boss', 'w']);
  });

  it('a row is dragged among its siblings, and no line is offered outside its starter', async () => {
    await mount({ project: false, sessions: [loose('boss'), loose('a'), loose('b'), loose('x')], starters: { a: 'boss', b: 'boss' } });
    const fire = async (type: string, el: HTMLElement): Promise<Event> => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(e, { dataTransfer: { types: [], setData: noop, getData: () => '', effectAllowed: '', dropEffect: '' }, clientY: -1 });
      await act(async () => void el.dispatchEvent(e));
      return e;
    };
    await fire('dragstart', row('b'));
    expect((await fire('dragover', row('x'))).defaultPrevented).toBe(false);
    expect($('[data-drop-line]')).toBeNull();
    expect((await fire('dragover', row('a'))).defaultPrevented).toBe(true);
    expect($('[data-drop-line]', row('a'))).not.toBeNull();
    await fire('drop', row('a'));
    expect(reorders).toEqual([['ungrouped', ['boss', 'b', 'a', 'x']]]);
  });

  it('closing a starter moves its rows up one level, and closing the last one puts them at the top', async () => {
    const list = [loose('boss'), loose('w'), loose('rev')];
    const starters = { w: 'boss', rev: 'w' };
    await mount({ project: false, sessions: list, starters });
    expect(rows()).toEqual(['0 boss', '1 w', '2 rev']);
    await mount({ project: false, sessions: list.filter((s) => s.id !== 'w'), starters });
    expect(rows()).toEqual(['0 boss', '1 rev']);
    await mount({ project: false, sessions: [list[2]], starters });
    expect(rows()).toEqual(['0 rev']);
    expect($('[data-row-fold]')).toBeNull();
  });
});

describe('what was skipped when a worktree was made (issue 2175), in a tree', () => {
  const ENV: WorktreeWarning = { code: 'copy-missing', entry: '.env' };
  const OLD: WorktreeWarning = { code: 'fetch-failed', entry: 'origin/main' };
  const made = (n: number, warning: WorktreeWarning): WorktreeJob => ({
    id: `j${n}`,
    projectId: 'p',
    branch: `feature/${n}`,
    path: `/wt/${n}`,
    title: `t${n}`,
    phase: 'noted',
    warnings: [warning],
  });
  /** every notes button on screen: the row it is on, and what it says */
  const notes = (): string[] =>
    [...host.querySelectorAll<HTMLElement>('[data-worktree-notes]')].map((b) => {
      const on = b.closest('.rail-row')?.querySelector<HTMLElement>('[data-rail-title]')?.dataset.railTitle ?? 'box';
      return `${on}: ${b.title.split('\n').filter((l) => l.startsWith('In ')).join(', ') || 'its own'}`;
    });
  afterEach(() => act(async () => resetJobsForTests()));

  it('a worktree’s note goes to the row its session is folded into, one button per row', async () => {
    await pm();
    await act(async () => setJobs([made(1, ENV), made(3, OLD)]));
    expect(notes()).toEqual(['w1: its own', 'kid: its own']);
    // folded: the worker session's row has its own note and the hidden one's
    await click(fold('w1'));
    expect(notes()).toEqual(['w1: In feature/3']);
    expect($('[data-worktree-notes]', row('w1'))!.title).toContain('.env');
    await click(fold('pm'));
    expect(notes()).toEqual(['pm: In feature/1, In feature/3']);
  });
});

describe('the item number in front of a worker session’s name', () => {
  it('is left out when the name begins with it, and only then', () => {
    const hash = (n: number): string => `#${n}`;
    for (const [title, id] of [['2166 review', '2166'], ['#2166: links', '2166'], ['2166', hash(2166)], ['t-1 fix', 'T-1']]) {
      expect(namesItem(title, id), title).toBe(true);
    }
    for (const [title, id] of [['21660 other', '2166'], ['review 2166', '2166'], ['size-chart', hash(201)], ['x', ''], ['T-12', 'T-1']]) {
      expect(namesItem(title, id), title).toBe(false);
    }
  });
});

describe('the room the arrow takes', () => {
  it('is kept by a row under another that has no arrow, so its name starts further in', async () => {
    await pm();
    const start = (id: string): number => Number.parseFloat(row(id).style.paddingInlineStart);
    expect(start('r1') - start('w1')).toBe(FOLD_ROOM);
    await mount({ project: false, sessions: [loose('boss'), loose('w'), loose('x')], starters: { w: 'boss' } });
    expect(start('w') - start('boss')).toBe(FOLD_ROOM);
    // a row that is in no tree is where it always was
    expect(start('x')).toBe(start('boss'));
  });
});
