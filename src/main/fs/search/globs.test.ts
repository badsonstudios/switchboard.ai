// The include and exclude boxes (issue 2094). `file-search.test.ts` runs the exclude
// half through the real ripgrep; this is the reading of what was typed.
import { describe, expect, it } from 'vitest';
import { literalGlob, readGlobs } from './globs';

const B = String.fromCharCode(92);
const matches = (globs: string, path: string, windows = false): boolean => {
  const read = readGlobs(globs, windows);
  if (!read) throw new Error(`not read: ${globs}`);
  return read.matches(path);
};

describe('readGlobs', () => {
  it.each([
    // a name, at any depth, and a folder's name is everything in it
    ['*.ts', 'a.ts', true],
    ['*.ts', 'src/deep/a.ts', true],
    ['*.ts', 'a.tsx', false],
    ['src', 'src/deep/a.ts', true],
    ['deep', 'src/deep/a.ts', true],
    ['src', 'mysrc/a.ts', false],
    ['package.json', 'pkg/package.json', true],
    // a path starts at the folder searched
    ['src/main', 'src/main/fs/a.ts', true],
    ['src/main', 'other/src/main/a.ts', false],
    ['./src/', 'src/a.ts', true],
    ['/a.ts', 'a.ts', true],
    ['/a.ts', 'src/a.ts', false],
    ['src/*.ts', 'src/a.ts', true],
    ['src/*.ts', 'src/deep/a.ts', false],
    // two stars are folders
    ['src/**', 'src/deep/a.ts', true],
    ['src/**/a.ts', 'src/a.ts', true],
    ['src/**/a.ts', 'src/x/y/a.ts', true],
    ['src/**/a.ts', 'src/x/ya.ts', false],
    ['**/test/*.ts', 'test/a.ts', true],
    ['**/test/*.ts', 'src/test/a.ts', true],
    ['a**b', 'axxb', true],
    ['a**b', 'ax/xb', false],
    // choices, sets, and one character
    ['*.{ts,tsx}', 'a.tsx', true],
    ['*.{ts,tsx}', 'a.js', false],
    ['{src,e2e}/**/*.{ts,{js,jsx}}', 'e2e/x/a.jsx', true],
    ['a, b ,*.md', 'x/b', true],
    ['a[0-9].ts', 'a7.ts', true],
    ['a[!0-9].ts', 'a7.ts', false],
    ['a?.ts', 'ab.ts', true],
    ['a?.ts', 'a.ts', false],
    // case does not matter, and `!` and `#` are ordinary characters
    ['*.MD', 'read.md', true],
    ['!a.ts', 'a.ts', false],
    ['!a.ts', '!a.ts', true],
    ['#a', '#a', true],
  ])('%s on %s is %s', (globs, path, want) => {
    expect(matches(globs, path)).toBe(want);
  });

  it('a backslash is a slash on Windows and takes away a meaning elsewhere', () => {
    expect(matches(`src${B}main`, 'src/main/a.ts', true)).toBe(true);
    expect(matches(`a${B}*b`, 'a*b')).toBe(true);
    expect(matches(`a${B}*b`, 'axb')).toBe(false);
  });

  it.each(['{a', 'a}', '[a', `a${B}`, '{a,b}'.repeat(10)])('says no to %s', (globs) => {
    expect(readGlobs(globs, false)).toBeNull();
  });

  it.each(['', '  ', ',', ' , ,', './', '/'])('%j is no pattern at all', (globs) => {
    expect(readGlobs(globs, false)).toMatchObject({ empty: true, patterns: [] });
  });

  it('gives ripgrep patterns with no braces, none of which can start with an option or a !', () => {
    expect(readGlobs('--pre=x, !y, #z, {a,b}/c', false)?.patterns).toEqual([
      '**/--pre=x',
      '**/!y',
      '**/#z',
      '/a/c',
      '/b/c',
    ]);
  });

  it('a pattern made to be slow is not', () => {
    // as a regular expression this one does not finish
    expect(matches('*a'.repeat(300), `${'a'.repeat(4000)}b`)).toBe(false);
  });

  it('is refused when it adds up to more than anybody means', () => {
    // one long pattern, and many short ones, are what people write
    expect(readGlobs('**/*'.repeat(200), false)).not.toBeNull();
    expect(readGlobs('*.{a,b,c,d}{a,b,c,d}{a,b,c,d}', false)).not.toBeNull();
    expect(readGlobs(`${'**/*'.repeat(200)}${'{a,b}'.repeat(6)}`, false)).toBeNull();
  });

  it('a real name as a pattern matches that name only', () => {
    const glob = literalGlob('work [1]/{x}');
    expect(readGlobs(glob, false)?.matches('work [1]/{x}/a.ts')).toBe(true);
    expect(readGlobs(glob, false)?.matches('work 1/{x}/a.ts')).toBe(false);
  });
});
