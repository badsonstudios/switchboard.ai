// The worker's whole computation, with the REAL line diff and the REAL parser:
// the model tests hand-write hunks, so this is where the two are proven to fit.
import { describe, it, expect } from 'vitest';
import { computeFile, computeMap } from './compute';
import { LEFT_OUT, leftOut, randomPairs } from '../line-diff.samples';
import { countLevel, type MapNode } from './model';

const NL = String.fromCharCode(10);
const src = (...lines: string[]): string => lines.join(NL) + NL;

const BEFORE = src(
  "import { a } from './a';", // 1
  '', // 2
  'export function keep(): number {', // 3
  '  return 1;', // 4
  '}', // 5
  '', // 6
  'export function edit(x: number): number {', // 7
  '  const y = x * 2;', // 8
  '  return y;', // 9
  '}', // 10
  '', // 11
  'export const drop = () => a;' // 12
);
const AFTER = src(
  "import { a, b } from './a';", // 1  <- outside every function
  '', // 2
  'export function keep(): number {', // 3
  '  return 1;', // 4
  '}', // 5
  '', // 6
  'export function edit(x: number): number {', // 7
  '  const y = x * 3;', // 8  <- changed
  '  return y;', // 9
  '}', // 10
  '', // 11
  'export const add = () => b;' // 12 <- drop replaced by add
);

const labels = (n: MapNode): string[] => n.children.map((c) => `${c.level}:${c.label}:${c.kind}@${c.line}`);

describe('computeFile (issue 1116)', () => {
  it('a modified TS file: the hunks land on the right functions', () => {
    const facts = computeFile({ path: 'src/x.ts', kind: 'modified', original: BEFORE, modified: AFTER });
    expect(facts.noFunctions).toBeUndefined();
    expect(facts.hunks.length).toBeGreaterThanOrEqual(3);
    const map = computeMap([{ path: 'src/x.ts', kind: 'modified', original: BEFORE, modified: AFTER }]).map;
    const file = map.children[0].children[0];
    expect(file).toMatchObject({ label: 'x.ts', kind: 'modified', line: 1 });
    // keep is untouched and absent; the import is the "other" box
    expect(labels(file)).toEqual([
      'function:edit:modified@8',
      'function:add:added@12',
      'function:drop:removed@12',
      'other::modified@1',
    ]);
  });

  it('a new file: every function is added', () => {
    const map = computeMap([{ path: 'n.ts', kind: 'added', original: '', modified: AFTER }]).map;
    const file = map.children[0].children[0];
    expect(file.kind).toBe('added');
    expect(file.children.map((c) => `${c.label}:${c.kind}`)).toEqual(['keep:added', 'edit:added', 'add:added']);
  });

  it('a deleted file: every function is removed', () => {
    const map = computeMap([{ path: 'n.ts', kind: 'removed', original: BEFORE, modified: '' }]).map;
    expect(map.children[0].children[0].children.map((c) => `${c.label}:${c.kind}`)).toEqual([
      'keep:removed',
      'edit:removed',
      'drop:removed',
    ]);
  });

  it('a Markdown file stops at the file level, and says why', () => {
    const f = computeFile({ path: 'docs/a.md', kind: 'modified', original: src('# A', 'one'), modified: src('# A', 'two') });
    expect(f.noFunctions).toBe('not-script');
    expect(f.hunks).toHaveLength(1);
  });

  it('a file the app would not load is on the map, without functions', () => {
    const f = computeFile({ path: 'big.ts', kind: 'modified', original: '', modified: '', unread: true });
    expect(f).toMatchObject({ noFunctions: 'unread', hunks: [] });
  });

  it('a script the parser cannot read falls back to the file level instead of failing the map', () => {
    const f = computeFile({ path: 'x.ts', kind: 'modified', original: BEFORE, modified: '}}}} ((( <<<' });
    expect(f.noFunctions).toBe('unparsed');
    expect(f.hunks.length).toBeGreaterThan(0);
  });

  it('an empty new file adds no lines', () => {
    const map = computeMap([{ path: '.gitkeep', kind: 'added', original: '', modified: '' }]).map;
    expect(map.children[0].children[0]).toMatchObject({ kind: 'added', adds: 0, dels: 0 });
  });

  it('past the deadline the rest are drawn at the file level, and the map still comes back', () => {
    let clock = 0;
    const files = ['a.ts', 'b.ts', 'c.ts'].map((path) => ({
      path,
      kind: 'modified' as const,
      original: BEFORE,
      modified: AFTER,
    }));
    // each read of the clock moves it 10 ms; a 15 ms deadline reaches the first file only
    const { map, stats } = computeMap(files, 15, () => (clock += 10));
    const fileBoxes = map.children[0].children;
    expect(fileBoxes.map((f) => f.noFunctions ?? 'outlined')).toEqual(['outlined', 'late', 'late']);
    expect(stats.lateFiles).toBe(2);
  });

  it('computeMap counts what it did', () => {
    const { map, stats } = computeMap([
      { path: 'src/x.ts', kind: 'modified', original: BEFORE, modified: AFTER },
      { path: 'docs/a.md', kind: 'added', original: '', modified: src('# A') },
    ]);
    expect(countLevel(map, 'group')).toBe(2);
    expect(countLevel(map, 'file')).toBe(2);
    expect(stats.outlinedFiles).toBe(1);
    expect(stats.parseMs).toBeGreaterThanOrEqual(0);
  });
});

describe('no change is left off the map (issue 2123)', () => {
  const facts = (o: string[], m: string[], path = 'src/x.ts') =>
    computeFile({ path, kind: 'modified', original: o.join(NL), modified: m.join(NL) });

  it.each(LEFT_OUT)('beside blank lines, where Monaco leaves a line out: %s', (_name, o, m) => {
    expect(leftOut(o, m, facts(o, m).hunks)).toEqual([]);
  });

  it('a line of spaces removed: the box says one line removed, as git does', () => {
    const [o, m] = [['# A', '    ', ''], ['# A', '']];
    const { map } = computeMap([{ path: 'a.md', kind: 'modified', original: o.join(NL), modified: m.join(NL) }]);
    const file = map.children[0].children[0];
    // Monaco's own answer was one added and one removed
    expect(file).toMatchObject({ adds: 0, dels: 1 });
  });

  it('whatever the two texts are', () => {
    for (const [o, m] of randomPairs(3000)) {
      const { hunks } = facts(o, m, 'a.md');
      expect({ o, m, left: leftOut(o, m, hunks) }).toEqual({ o, m, left: [] });
      expect(hunks.length > 0).toBe(o.join(NL) !== m.join(NL));
    }
  });
});
