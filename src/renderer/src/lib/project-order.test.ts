import { describe, it, expect } from 'vitest';
import { dropProject, movedProjects, moveLanded, pendingMoveOf, ProjectMove, stepProject } from './project-order';

const IDS = ['a', 'b', 'c', 'd'];

/** what main does with the answer (`WorkspaceStore.moveProject`), so each case
 *  can be stated as the list the user ends up looking at */
function apply(ids: readonly string[], move: ProjectMove | null): string[] {
  if (!move) return [...ids];
  const next = ids.filter((x) => x !== move.id);
  next.splice(move.beforeId === null ? next.length : next.indexOf(move.beforeId), 0, move.id);
  return next;
}

describe('stepProject — Move up / Move down (#1144, #1714)', () => {
  it('moves one place up', () => {
    expect(apply(IDS, stepProject(IDS, 'c', 'up'))).toEqual(['a', 'c', 'b', 'd']);
    expect(apply(IDS, stepProject(IDS, 'b', 'up'))).toEqual(['b', 'a', 'c', 'd']);
  });

  it('moves one place down, including into last place', () => {
    expect(apply(IDS, stepProject(IDS, 'b', 'down'))).toEqual(['a', 'c', 'b', 'd']);
    expect(stepProject(IDS, 'c', 'down')).toEqual({ id: 'c', beforeId: null });
    expect(apply(IDS, stepProject(IDS, 'c', 'down'))).toEqual(['a', 'b', 'd', 'c']);
  });

  // the owner's example, by menu: the bottom project, up twice, is second
  it('takes the bottom project to second in two steps', () => {
    const once = apply(IDS, stepProject(IDS, 'd', 'up'));
    expect(apply(once, stepProject(once, 'd', 'up'))).toEqual(['a', 'd', 'b', 'c']);
  });

  it('has nothing to do at either end, or for a project that is not there', () => {
    expect(stepProject(IDS, 'a', 'up')).toBeNull();
    expect(stepProject(IDS, 'd', 'down')).toBeNull();
    expect(stepProject(IDS, 'zzz', 'up')).toBeNull();
    expect(stepProject(['only'], 'only', 'up')).toBeNull();
    expect(stepProject(['only'], 'only', 'down')).toBeNull();
  });
});

describe('dropProject — a drag onto another project (#1144, #1714)', () => {
  // the owner's example, by drag: drop the bottom project on the top half of the
  // second one
  it('drops the bottom project above the second, making it second', () => {
    expect(apply(IDS, dropProject(IDS, 'd', 'b', false))).toEqual(['a', 'd', 'b', 'c']);
  });

  it('lands above or below the target, from either direction', () => {
    expect(apply(IDS, dropProject(IDS, 'a', 'c', false))).toEqual(['b', 'a', 'c', 'd']);
    expect(apply(IDS, dropProject(IDS, 'a', 'c', true))).toEqual(['b', 'c', 'a', 'd']);
    expect(apply(IDS, dropProject(IDS, 'd', 'a', false))).toEqual(['d', 'a', 'b', 'c']);
    expect(apply(IDS, dropProject(IDS, 'a', 'd', true))).toEqual(['b', 'c', 'd', 'a']);
    expect(dropProject(IDS, 'a', 'd', true)).toEqual({ id: 'a', beforeId: null });
  });

  // every (project, target, half) lands exactly where the half says
  it('always lands adjacent to the target, on the side that was asked for', () => {
    for (const id of IDS) {
      for (const target of IDS) {
        for (const after of [false, true]) {
          const out = apply(IDS, dropProject(IDS, id, target, after));
          if (id === target) {
            expect(out).toEqual(IDS);
            continue;
          }
          expect(out.indexOf(id) - out.indexOf(target)).toBe(after ? 1 : -1);
          // nobody else changed places relative to each other
          expect(out.filter((x) => x !== id)).toEqual(IDS.filter((x) => x !== id));
        }
      }
    }
  });

  // no drop line is drawn for these, because nothing would move
  it('has nothing to do when dropped where it already sits', () => {
    expect(dropProject(IDS, 'b', 'b', false)).toBeNull();
    expect(dropProject(IDS, 'b', 'a', true)).toBeNull(); // below the one above it
    expect(dropProject(IDS, 'b', 'c', false)).toBeNull(); // above the one below it
    expect(dropProject(IDS, 'zzz', 'a', false)).toBeNull();
    expect(dropProject(IDS, 'a', 'zzz', false)).toBeNull();
  });
});

// issue 1731: the order a keyboard move waits for before it is announced
describe('movedProjects — the list once a move has landed', () => {
  // against this file's `apply`, its model of `WorkspaceStore.moveProject`
  it('agrees with the move as main makes it, for every step and every drop', () => {
    for (const id of IDS) {
      for (const direction of ['up', 'down'] as const) {
        const move = stepProject(IDS, id, direction);
        if (move) expect(movedProjects(IDS, move)).toEqual(apply(IDS, move));
      }
      for (const target of IDS) {
        for (const after of [false, true]) {
          const move = dropProject(IDS, id, target, after);
          if (move) expect(movedProjects(IDS, move)).toEqual(apply(IDS, move));
        }
      }
    }
  });

  it('puts a move with no "before" last', () => {
    expect(movedProjects(IDS, { id: 'a', beforeId: null })).toEqual(['b', 'c', 'd', 'a']);
  });

  it('has no answer for an id that is not in the list', () => {
    expect(movedProjects(IDS, { id: 'zzz', beforeId: 'a' })).toBeNull();
    expect(movedProjects(IDS, { id: 'a', beforeId: 'zzz' })).toBeNull();
  });

  it('leaves the list it was given alone', () => {
    const ids = [...IDS];
    movedProjects(ids, { id: 'd', beforeId: 'a' });
    expect(ids).toEqual(IDS);
  });
});

describe('moveLanded: is the order that arrived the one that was asked for (issue 1731)', () => {
  const ask = pendingMoveOf(IDS, { id: 'c', beforeId: 'b' });
  it('yes, when it is, also with a project added or removed meanwhile', () => {
    expect(moveLanded(ask, ['a', 'c', 'b', 'd'])).toBe(true);
    expect(moveLanded(ask, ['new', 'a', 'c', 'b', 'd'])).toBe(true);
    expect(moveLanded(ask, ['a', 'c', 'b'])).toBe(true);
  });
  it('no, when it was refused, went elsewhere, or the project is gone', () => {
    expect(moveLanded(ask, IDS)).toBe(false);
    expect(moveLanded(ask, ['c', 'a', 'b', 'd'])).toBe(false);
    expect(moveLanded(ask, ['a', 'b', 'd'])).toBe(false);
    expect(moveLanded(pendingMoveOf(IDS, { id: 'zzz', beforeId: null }), IDS)).toBe(false);
  });
});
