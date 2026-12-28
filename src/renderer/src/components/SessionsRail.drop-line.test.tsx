// @vitest-environment jsdom
// Issue 2188: the line shown while a row is dragged is where the row lands.
//
// A table and not a handful of cases: in every list below, every row is dragged
// over both halves of every other row. Each time the line is read off the
// screen, the row is let go, the order it wrote is drawn, and the row has to
// stand where the line was, among rows of its own level. No line means that
// letting go changes no order, and that is held against the screen too: let go
// beside a row that hangs off the same starter, it has to land there. What an
// order MAY become is `lib/rail-order`'s,
// and tested there.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { SessionsRail } from './SessionsRail';
import { RailProject, RailSession } from '../model/types';
import { initI18nForTests } from '../i18n/test-i18n';
import { GROUP_PALETTE } from '../../../shared/group-palette';
import { pathKey } from '../../../shared/projects';
import { uiDelete, uiSet } from '../lib/ui-state';
import { treeFoldKey } from '../lib/rail-collapse';
import type { RowPlace } from '../lib/list-order';
import { LIST_LOOK_KEY, LIST_LOOKS, resetListLookForTests } from '../lib/list-look';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const noop = (): void => {};
let host: HTMLDivElement;
let root: Root;

const wt = (path: string, branch: string, primary = false) => ({ path, primary, branch, head: 'a', detached: false });
const P: RailProject = {
  id: 'p',
  name: 'P',
  color: GROUP_PALETTE[0],
  commonDir: '/p/.git',
  primaryPath: '/p',
  hiddenWorktrees: [],
  worktrees: [wt('/p', 'main', true), wt('/wt/1', 'feature/1')],
};
const at = (id: string, folder: string): RailSession => ({ id, title: id, status: 'idle', folder, autoKey: folder, repoKey: pathKey(P.commonDir) });
/** an older version had it in a group (issue 2257): a plain session like any other */
const inGroup = (id: string): RailSession => ({ id, title: id, status: 'idle', groupId: 'g' });
const loose = (id: string): RailSession => ({ id, title: id, status: 'idle' });

interface List {
  sessions: RailSession[];
  starters?: Record<string, string>;
  reviews?: Record<string, string>;
  dispatched?: Record<string, string>;
  pms?: string[];
  pinned?: string[];
  folded?: string[];
  /** the project's own PMs, and the user's sessions that are listed in it (issue 2354) */
  project?: { pms: string[]; own: string[] };
}

/** loose sessions boss (which started a and b), x and y: the ticket's own list */
const TICKET: List = {
  sessions: ['boss', 'a', 'b', 'x', 'y'].map(loose),
  starters: { a: 'boss', b: 'boss' },
};
const LISTS: Record<string, List> = {
  'the list of the ticket': TICKET,
  'the same with boss folded': { ...TICKET, folded: ['boss'] },
  'trees one after the other, three levels deep': {
    sessions: ['x', 'boss', 'a', 'a1', 'a2', 'b', 'two', 'c', 'c1'].map(loose),
    starters: { a: 'boss', b: 'boss', a1: 'a', a2: 'a', c: 'two', c1: 'c' },
  },
  'sessions that were in a group once, and others': {
    sessions: [...['g1', 'g1a', 'g1b', 'g2'].map(inGroup), ...['x', 'xa', 'y'].map(loose)],
    starters: { g1a: 'g1', g1b: 'g1', xa: 'x' },
  },
  'a PM session with workers and a reviewer, once in a group and never in one': {
    sessions: [...['gpm', 'g1', 'g2'].map(inGroup), ...['pm', 'w1', 'w2', 'r1', 'x', 'xa', 'y'].map(loose), loose('gw')],
    starters: { w1: 'pm', w2: 'pm', r1: 'pm', gw: 'gpm', xa: 'x' },
    reviews: { r1: 'w1' },
    pms: ['pm', 'gpm'],
  },
  'a project with a PM session, and sessions outside it': {
    sessions: [
      ...['pm', 'boss', 'here', 'there', 'm'].map((id) => at(id, '/p')),
      ...['w1', 'r1', 'k', 'ka', 'n'].map((id) => at(id, '/wt/1')),
      ...['x', 'xa', 'y'].map(loose),
    ],
    starters: { w1: 'pm', r1: 'pm', here: 'boss', there: 'boss', ka: 'k', xa: 'x' },
    reviews: { r1: 'w1' },
    pms: ['pm'],
  },
  'a project with three PMs and sessions of its own, and sessions outside it': {
    sessions: [
      ...['m1', 'm2', 'm3', 'boss', 'here', 'there', 'mine'].map((id) => at(id, '/p')),
      ...['w1', 'r1', 'w2'].map((id) => at(id, '/wt/1')),
      ...['x', 'xa', 'y'].map(loose),
    ],
    starters: { w1: 'm1', r1: 'm1', w2: 'm2', here: 'boss', there: 'boss', xa: 'x' },
    reviews: { r1: 'w1' },
    pms: ['m1', 'm2', 'm3'],
    project: { pms: ['m1', 'm2', 'm3'], own: ['boss', 'here', 'there', 'mine'] },
  },
  'pinned trees above ones that are not': {
    sessions: ['x', 'boss', 'a', 'b', 'p2', 'y'].map(loose),
    starters: { a: 'boss', b: 'boss' },
    pinned: ['boss', 'p2'],
  },
  'a pinned session whose starter is not': {
    sessions: ['x', 'boss', 'a', 'b', 'c', 'y'].map(loose),
    starters: { a: 'boss', b: 'boss', c: 'boss' },
    pinned: ['b'],
  },
  // nothing comes after boss's tree, so a row let go past it lands at the very end
  'a tree at the end of the list': {
    sessions: ['x', 'y', 'boss', 'kid'].map(loose),
    starters: { kid: 'boss' },
  },
  'sessions sent to another by hand': {
    sessions: ['x', 'author', 'k1', 'k2', 'y'].map(loose),
    dispatched: { k1: 'author', k2: 'author' },
  },
};

let written: { place: RowPlace; ids: string[] } | null;
let mounts = 0;
/** the list, and as the app draws it after such a move: a place's rows are ordered by themselves */
async function draw(list: List, after: typeof written = null): Promise<void> {
  const order = after?.place.of === 'own' ? after.ids : [];
  const pms = after?.place.of === 'pms' ? after.ids : list.project?.pms;
  const by = (o: Record<string, string> = {}): Map<string, string> => new Map(Object.entries(o));
  await act(async () => {
    root.render(
      <SessionsRail
        key={mounts}
        sessions={list.sessions}
        needing={new Set()}
        palette={['var(--status-working)']}
        selectedId={null}
        pinned={new Set(list.pinned ?? [])}
        plainOrder={order}
        starters={by(list.starters)}
        reviews={by(list.reviews)}
        lineage={by(list.dispatched)}
        pms={new Set(list.pms ?? [])}
        inProject={new Map((list.project?.own ?? []).map((id) => [id, P.id]))}
        onReorder={(place, ids) => void (written = { place, ids })}
        onRename={noop}
        onFocus={noop}
        onDiff={noop}
        onClose={noop}
        onTogglePin={noop}
        projects={list.sessions.some((s) => s.repoKey) ? [{ ...P, ...(pms ? { pms } : {}) }] : []}
        projectActions={{ open: noop, rename: noop, recolor: noop, remove: noop }}
      />
    );
  });
}

const rowEls = (within: ParentNode = host): HTMLElement[] => [...within.querySelectorAll<HTMLElement>('.rail-row')];
const idOf = (row: HTMLElement): string => row.querySelector<HTMLElement>('[data-rail-title]')!.dataset.railTitle!;
const row = (id: string): HTMLElement => rowEls().find((r) => idOf(r) === id)!;
const depth = (id: string): number => Number(row(id).dataset.railDepth ?? 0);
const lines = (): HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-drop-line]')];

const fire = (type: string, el: HTMLElement, clientY = 0): Promise<Event> =>
  act(async () => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, {
      dataTransfer: { types: ['application/x-switchboard-card'], setData: noop, getData: () => '', effectAllowed: '', dropEffect: '' },
      clientY,
    });
    el.dispatchEvent(e);
    return e;
  });
/** every row is 40 high at 100 for the hit test, so the half is what the test says */
const over = (id: string, half: 'upper' | 'lower'): Promise<Event> => {
  const el = row(id);
  el.getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140 }) as DOMRect;
  return fire('dragover', el, half === 'upper' ? 110 : 130);
};

/** the rows that move with this one: it and all that is drawn under it */
const withIt = (id: string): Set<string> => {
  const block = row(id).parentElement!.closest<HTMLElement>(`[data-tree-block="${id}"]`);
  return new Set(block ? rowEls(block).map(idOf) : [id]);
};
const without = (gone: Set<string>): string[] => rowEls().map(idOf).filter((id) => !gone.has(id));

/** the rows on screen that hang off the same one, from the top: itself too */
function siblings(id: string): string[] {
  // a project's PMs, its own sessions, and the plain ones are three lists
  const list = (x: string): Element | null => row(x).closest('[data-project-own], [data-project-card]');
  const ids = rowEls().map(idOf).filter((x) => list(x) === list(id));
  const starter = (x: string): string | undefined => ids.slice(0, ids.indexOf(x)).reverse().find((up) => depth(up) < depth(x));
  return ids.filter((x) => depth(x) === depth(id) && starter(x) === starter(id));
}
/** what those become when `id` is let go on that half of one of them: worked out
 *  from the screen alone. Null where the list has a say of its own: a PM of no project
 *  is always first, a PM's workers have an order, and pinned rows are above the rest */
function wanted(list: List, id: string, on: string, half: 'upper' | 'lower'): string[] | null {
  const now = siblings(id);
  const own = (x: string): boolean => (list.pinned ?? []).includes(x);
  const inPm = (x: string): boolean => {
    for (let at: string | undefined = x; at; at = list.starters?.[at]) if (list.pms?.includes(at)) return true;
    return false;
  };
  // a project's PMs are in an order of the user's own (issue 2354)
  const placed = (x: string): boolean => inPm(x) && !list.project?.pms.includes(x);
  if (!now.includes(on) || placed(id) || placed(on) || own(id) !== own(on)) return null;
  const rest = now.filter((x) => x !== id);
  rest.splice(rest.indexOf(on) + (half === 'lower' ? 1 : 0), 0, id);
  return rest.join() === now.join() ? null : rest;
}

/** the place the line on screen shows: how many of the other rows are above it, and beside a row of which level */
function shown(gone: Set<string>): { above: number; depth: number } | null {
  const [line] = lines();
  if (!line) return null;
  expect(lines()).toHaveLength(1);
  // the line belongs to a row, or to a row with all that is under it
  const inside = [...(line.parentElement!.matches('.rail-row') ? [line.parentElement!] : rowEls(line.parentElement!))].map(idOf);
  const others = without(gone);
  const beside = line.dataset.dropLine === 'before' ? others.indexOf(inside[0]) : others.indexOf(inside[inside.length - 1]) + 1;
  expect(inside.some((id) => gone.has(id)), 'the line is on the row that moves').toBe(false);
  return { above: beside, depth: depth(inside[0]) };
}

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  uiDelete(['railCollapsed', 'railWidth', LIST_LOOK_KEY]);
  resetListLookForTests();
  written = null;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  resetListLookForTests();
});

describe('the line is where the row lands (issue 2188)', () => {
  describe.each(LIST_LOOKS)('%s', (look) => {
    beforeEach(() => resetListLookForTests(look));

    it('the two cases of the ticket', async () => {
      const seen: string[] = [];
      for (const [dragged, on, half] of [['a', 'x', 'lower'], ['b', 'boss', 'upper']] as const) {
        mounts++;
        await draw(TICKET);
        await fire('dragstart', row(dragged));
        await over(on, half);
        const [line] = lines();
        seen.push(`${line?.dataset.dropLine} ${line ? idOf(line.closest<HTMLElement>('.rail-row')!) : ''}`);
        await fire('dragend', row(dragged));
      }
      expect(seen).toEqual(['after b', 'before a']);
    });

    it.each(Object.keys(LISTS))('%s: every row over both halves of every other', async (name) => {
      const list = LISTS[name];
      if (list.folded) uiSet('railCollapsed', list.folded.map(treeFoldKey));
      mounts++;
      await draw(list);
      const ids = rowEls().map(idOf);
      const wrong: string[] = [];
      let moved = 0;
      for (const dragged of ids) {
        for (const on of ids) {
          for (const half of ['upper', 'lower'] as const) {
            written = null;
            const gone = withIt(dragged);
            const should = dragged === on ? null : wanted(list, dragged, on, half);
            await fire('dragstart', row(dragged));
            await over(on, half);
            const line = shown(gone);
            await fire('drop', row(on), half === 'upper' ? 110 : 130);
            await fire('dragend', row(dragged));
            const what = `${dragged} on the ${half} half of ${on}`;
            if (lines().length > 0) wrong.push(`${what}: the line stayed`);
            if (!written) {
              if (line) wrong.push(`${what}: a line, and nothing moved`);
              if (should) wrong.push(`${what}: nothing moved, and it should be ${should.join(' ')}`);
              continue;
            }
            if (!line) {
              wrong.push(`${what}: it moved, and there was no line`);
              continue;
            }
            const before = rowEls().map(idOf);
            await draw(list, written);
            const now = rowEls().map(idOf);
            if (now.join() === before.join()) wrong.push(`${what}: written, and nothing moved`);
            const landed = { above: now.indexOf(dragged), depth: depth(dragged) };
            if (line.above !== landed.above || line.depth !== landed.depth)
              wrong.push(`${what}: the line had ${line.above} rows above it at level ${line.depth}, it landed under ${landed.above} at level ${landed.depth}`);
            if (should && siblings(dragged).join() !== should.join())
              wrong.push(`${what}: it is ${siblings(dragged).join(' ')}, and should be ${should.join(' ')}`);
            moved++;
            await draw(list);
          }
        }
      }
      expect(wrong).toEqual([]);
      // or this has shown nothing
      expect(moved).toBeGreaterThan(3);
    }, 60_000);

    it('a line goes when the pointer goes on to a place that takes no drop, or leaves the list', async () => {
      const list = LISTS['a project with a PM session, and sessions outside it'];
      mounts++;
      await draw(list);
      await fire('dragstart', row('here'));
      await over('there', 'lower');
      expect(lines()).toHaveLength(1);
      // a PM's worker session, which stands where the PM has it
      expect((await over('w1', 'lower')).defaultPrevented).toBe(false);
      expect(lines()).toHaveLength(0);
      await over('there', 'lower');
      expect(lines()).toHaveLength(1);
      await act(async () => {
        row('there').dispatchEvent(new MouseEvent('dragleave', { bubbles: true, relatedTarget: document.body }));
      });
      expect(lines()).toHaveLength(0);
    });
  });
});
