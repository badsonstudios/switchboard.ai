import { describe, it, expect } from 'vitest';
import { isScriptPath, outlineOf } from './outline';

const NL = String.fromCharCode(10);
const src = (...lines: string[]): string => lines.join(NL);

describe('outlineOf (issue 1116)', () => {
  it('finds top-level functions, function-valued consts and class methods, with their lines', () => {
    const text = src(
      "import x from 'y';", // 1
      '/** doc */', // 2
      'export function alpha(a: number): number {', // 3
      '  return a + 1;', // 4
      '}', // 5
      'const beta = (s: string) => s.trim();', // 6
      'export default class Gamma {', // 7
      '  private n = 0;', // 8
      '  constructor() {}', // 9
      '  run(): void {', // 10
      '    this.n++;', // 11
      '  }', // 12
      '  handler = () => this.n;', // 13
      '}', // 14
      'export const DATA = { a: 1 };' // 15
    );
    expect(outlineOf('a.ts', text)).toEqual([
      // the doc comment above it is part of the function
      { name: 'alpha', start: 2, end: 5 },
      { name: 'beta', start: 6, end: 6 },
      { name: 'Gamma.constructor', start: 9, end: 9 },
      { name: 'Gamma.run', start: 10, end: 12 },
      { name: 'Gamma.handler', start: 13, end: 13 },
    ]);
  });

  it('counts a wrapped function as the function (memo, as, satisfies)', () => {
    const text = src(
      'export const Card = memo(function Card(p: P) { return null; });',
      'export const h = ((x: number) => x) as Fn;',
      'export const k = useCallback(() => 1, []);'
    );
    expect(outlineOf('a.tsx', text)?.map((i) => i.name)).toEqual(['Card', 'h', 'k']);
  });

  it('keeps nested functions inside the function they are in', () => {
    const text = src('export function Outer() {', '  function inner() {}', '  const h = () => inner();', '  return h;', '}');
    expect(outlineOf('a.ts', text)).toEqual([{ name: 'Outer', start: 1, end: 5 }]);
  });

  it('parses TSX, and a .ts generic arrow that JSX would misread', () => {
    expect(outlineOf('a.tsx', 'export const C = () => <div>{1}</div>;')?.map((i) => i.name)).toEqual(['C']);
    expect(outlineOf('a.ts', 'export const id = <T,>(x: T): T => x;')?.map((i) => i.name)).toEqual(['id']);
  });

  it('a test file: its top-level describe / test blocks are the units (found on the fixture)', () => {
    const text = src(
      "describe('the parser', () => {", // 1
      "  it('inner is part of the block', () => {});", // 2
      '});', // 3
      "test.describe('a spec', () => {});", // 4
      'test(`plain template`, () => {});', // 5
      "describe.skip('off', () => {});", // 6
      "expect.extend({});", // 7  not a block
      'describe(name, () => {});' // 8  no literal title: not nameable
    );
    expect(outlineOf('a.test.ts', text)).toEqual([
      { name: "describe 'the parser'", start: 1, end: 3 },
      { name: "test.describe 'a spec'", start: 4, end: 4 },
      { name: "test 'plain template'", start: 5, end: 5 },
      { name: "describe.skip 'off'", start: 6, end: 6 },
    ]);
  });

  it('numbers a repeated name so both sides can still be matched', () => {
    const text = src('export default function () {}', 'function f() {}', 'function f() {}');
    expect(outlineOf('a.js', text)?.map((i) => i.name)).toEqual(['default', 'f', 'f#2']);
  });

  it('a file with an error the parser recovers from still outlines', () => {
    // `const` with no initializer is an error Babel records and steps over
    const items = outlineOf('a.ts', src('function ok() {}', 'const x;', 'function also() {}'));
    expect(items?.map((i) => i.name)).toEqual(['ok', 'also']);
  });

  it('says null, not an empty outline, when the text is not code at all', () => {
    expect(outlineOf('a.ts', '}}}} ((( <<< not code')).toBeNull();
  });

  it('isScriptPath: TS and JS in every module flavour, nothing else', () => {
    for (const p of ['a.ts', 'b.tsx', 'c.js', 'd.jsx', 'e.mjs', 'f.cjs', 'g.mts', 'x/y.d.ts']) {
      expect(isScriptPath(p), p).toBe(true);
    }
    for (const p of ['a.md', 'b.json', 'c.css', 'Makefile', 'd.ts.snap']) {
      expect(isScriptPath(p), p).toBe(false);
    }
  });
});
