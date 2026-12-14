import { describe, it, expect } from 'vitest';
import type { LineHunk } from '../comment-only';
import {
  buildReviewMap,
  countLevel,
  fileNode,
  folderOf,
  functionNodes,
  kindFromStatus,
  type FileFacts,
  type MapNode,
} from './model';

const hunk = (originalStart: number, originalEnd: number, modifiedStart: number, modifiedEnd: number): LineHunk => ({
  originalStart,
  originalEnd,
  modifiedStart,
  modifiedEnd,
});

const brief = (nodes: MapNode[]): string[] => nodes.map((n) => `${n.level}:${n.label}:${n.kind}@${n.line}`);

describe('functionNodes (issue 1116)', () => {
  // before: a 1-5, b 7-9, gone 11-13     after: a 1-6, b 8-10, fresh 12-14
  const before = [
    { name: 'a', start: 1, end: 5 },
    { name: 'b', start: 7, end: 9 },
    { name: 'gone', start: 11, end: 13 },
  ];
  const after = [
    { name: 'a', start: 1, end: 6 },
    { name: 'b', start: 8, end: 10 },
    { name: 'fresh', start: 12, end: 14 },
  ];

  it('modified, added and removed, each opening where its change is', () => {
    const f: FileFacts = {
      path: 'src/x.ts',
      kind: 'modified',
      // one line inserted in a; gone replaced by fresh
      hunks: [hunk(3, 3, 3, 4), hunk(11, 14, 12, 15)],
      before,
      after,
    };
    expect(brief(functionNodes(f))).toEqual([
      'function:a:modified@3',
      'function:fresh:added@12',
      'function:gone:removed@12',
    ]);
  });

  it('a deletion INSIDE a function marks it modified, though nothing of it is on the new side', () => {
    const f: FileFacts = { path: 'x.ts', kind: 'modified', hunks: [hunk(8, 9, 9, 9)], before, after: [...after] };
    const nodes = functionNodes({ ...f, after: after.filter((a) => a.name !== 'fresh'), before: before.slice(0, 2) });
    expect(brief(nodes)).toEqual(['function:b:modified@9']);
    expect(nodes[0]).toMatchObject({ adds: 0, dels: 1 });
  });

  it('an untouched function is not on the map at all', () => {
    const f: FileFacts = { path: 'x.ts', kind: 'modified', hunks: [hunk(3, 3, 3, 4)], before: before.slice(0, 2), after: after.slice(0, 2) };
    expect(functionNodes(f).map((n) => n.label)).toEqual(['a']);
  });

  it('a change outside every function gets ONE "other" box, so every hunk is reachable', () => {
    const f: FileFacts = {
      path: 'x.ts',
      kind: 'modified',
      // an import edit at line 0..? no: line 20 and line 30, both past every function
      hunks: [hunk(3, 3, 3, 4), hunk(20, 21, 21, 22), hunk(30, 30, 31, 33)],
      before: before.slice(0, 2),
      after: after.slice(0, 2),
    };
    const nodes = functionNodes(f);
    expect(brief(nodes)).toEqual(['function:a:modified@3', 'other::modified@21']);
    expect(nodes[1]).toMatchObject({ hunks: 2, adds: 3, dels: 1 });
  });

  it('a new file: every function added, at its own first line', () => {
    const f: FileFacts = { path: 'n.ts', kind: 'added', hunks: [hunk(1, 1, 1, 15)], before: null, after };
    expect(brief(functionNodes(f))).toEqual([
      'function:a:added@1',
      'function:b:added@8',
      'function:fresh:added@12',
    ]);
  });

  it('a deleted file: every function removed', () => {
    const f: FileFacts = { path: 'd.ts', kind: 'removed', hunks: [hunk(1, 14, 1, 1)], before, after: null };
    expect(functionNodes(f).map((n) => `${n.label}:${n.kind}`)).toEqual(['a:removed', 'b:removed', 'gone:removed']);
  });
});

describe('fileNode', () => {
  it('a file with no function level says why, and has no children', () => {
    const n = fileNode({ path: 'docs/a.md', kind: 'modified', hunks: [hunk(4, 5, 4, 6)], before: null, after: null, noFunctions: 'not-script' });
    expect(n).toMatchObject({ label: 'a.md', line: 4, adds: 2, dels: 1, noFunctions: 'not-script', children: [] });
  });
});

describe('buildReviewMap — grouped by location', () => {
  const md = (path: string, kind: FileFacts['kind'] = 'modified'): FileFacts => ({
    path,
    kind,
    hunks: [hunk(1, 2, 1, 2)],
    before: null,
    after: null,
    noFunctions: 'not-script',
  });

  it('one group per folder, root first, then by path; files by name inside', () => {
    const map = buildReviewMap([md('src/lib/z.ts'), md('README.md'), md('docs/b.md'), md('src/lib/a.ts'), md('docs/a.md')]);
    expect(map.level).toBe('change');
    expect(map.children.map((g) => g.label)).toEqual(['', 'docs', 'src/lib']);
    expect(map.children[2].children.map((f) => f.label)).toEqual(['a.ts', 'z.ts']);
    expect(countLevel(map, 'file')).toBe(5);
    expect(countLevel(map, 'group')).toBe(3);
    // the totals roll up
    expect(map).toMatchObject({ adds: 5, dels: 5 });
  });

  it('a group says added only when every file in it was added', () => {
    const map = buildReviewMap([md('a/x.md', 'added'), md('a/y.md', 'added'), md('b/x.md', 'added'), md('b/y.md', 'removed')]);
    expect(map.children.map((g) => `${g.label}:${g.kind}`)).toEqual(['a:added', 'b:modified']);
  });

  it('ids are stable, so a redraw keeps what the reader folded', () => {
    const one = buildReviewMap([md('a/x.md')]);
    const two = buildReviewMap([md('a/x.md')]);
    expect(one.children[0].id).toBe(two.children[0].id);
    expect(one.children[0].children[0].id).toBe('file:a/x.md');
  });
});

describe('helpers', () => {
  it('folderOf', () => {
    expect(folderOf('a.ts')).toBe('');
    expect(folderOf('src/a/b.ts')).toBe('src/a');
  });

  it('kindFromStatus reads git porcelain XY', () => {
    expect(kindFromStatus({ xy: '??', untracked: true })).toBe('added');
    expect(kindFromStatus({ xy: 'A.' })).toBe('added');
    expect(kindFromStatus({ xy: '.D' })).toBe('removed');
    expect(kindFromStatus({ xy: 'D.' })).toBe('removed');
    expect(kindFromStatus({ xy: '.M' })).toBe('modified');
    expect(kindFromStatus({ xy: 'R.' })).toBe('modified');
    expect(kindFromStatus({ xy: 'UU' })).toBe('modified');
    expect(kindFromStatus({})).toBe('modified');
    // a conflict is modified whatever its letters (found in review): DU is still
    // on disk, AA still has a HEAD side
    expect(kindFromStatus({ xy: 'DU', conflicted: true })).toBe('modified');
    expect(kindFromStatus({ xy: 'AA', conflicted: true })).toBe('modified');
  });
});
