// Which changed files the repository marks generated (issue 1827): the parser
// as a rule, then `GitService.generatedPaths` against a REAL git, because what
// `check-attr` prints (and whether it accepts the guard's flags) is git's
// contract, not ours.
import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from './git-service';
import { MAX_ATTR_PATHS, attrPathList, checkAttrInput, parseCheckAttr } from './git-attributes';
import { tempDir } from '../../test-temp-dirs';

/** One `check-attr -z` record, as git prints it. */
const rec = (file: string, attr: string, value: string): string => `${file}\0${attr}\0${value}\0`;

describe('parsing check-attr', () => {
  it('linguist-generated set or true, or diff unset, is generated', () => {
    const out =
      rec('gen/a.js', 'linguist-generated', 'set') +
      rec('gen/a.js', 'diff', 'unspecified') +
      rec('gen/b.js', 'linguist-generated', 'true') +
      rec('gen/b.js', 'diff', 'unspecified') +
      rec('snap/c.snap', 'linguist-generated', 'unspecified') +
      rec('snap/c.snap', 'diff', 'unset');
    expect(parseCheckAttr(out).sort()).toEqual(['gen/a.js', 'gen/b.js', 'snap/c.snap']);
  });

  it('⚠️ "false", a custom diff driver and "unspecified" are NOT generated', () => {
    const out =
      rec('keep.ts', 'linguist-generated', 'false') +
      rec('keep.ts', 'diff', 'unspecified') +
      rec('doc.md', 'linguist-generated', 'unspecified') +
      rec('doc.md', 'diff', 'markdown') +
      rec('src/a.ts', 'linguist-generated', 'unspecified') +
      rec('src/a.ts', 'diff', 'set');
    expect(parseCheckAttr(out)).toEqual([]);
  });

  it('a path with spaces or newlines is one path, and a record cut short is dropped', () => {
    const out = rec('dir with space/a\nb.js', 'linguist-generated', 'set') + 'half\0diff\0';
    expect(parseCheckAttr(out)).toEqual(['dir with space/a\nb.js']);
    expect(parseCheckAttr('')).toEqual([]);
  });
});

describe('what the renderer may ask about', () => {
  it('a list of non-empty strings', () => {
    expect(attrPathList(['a.ts', 'b/c.ts'])).toEqual(['a.ts', 'b/c.ts']);
    expect(attrPathList([])).toEqual([]);
  });

  it('⚠️ REFUSES a NUL, which would split one path into two on stdin', () => {
    expect(attrPathList(['a.ts\0b.ts'])).toBeNull();
  });

  it('refuses anything else, and a list longer than the cap', () => {
    expect(attrPathList('a.ts')).toBeNull();
    expect(attrPathList([''])).toBeNull();
    expect(attrPathList([7])).toBeNull();
    expect(attrPathList(new Array<string>(MAX_ATTR_PATHS + 1).fill('a'))).toBeNull();
  });

  it('stdin is every path NUL-terminated', () => {
    expect(checkAttrInput(['a', 'b c'])).toBe('a\0b c\0');
  });
});

describe('GitService.generatedPaths against a real git', () => {
  const svc = new GitService();
  let repo: string;

  beforeAll(() => {
    repo = path.join(tempDir('sb-attr-'), 'repo');
    fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
    fs.writeFileSync(
      path.join(repo, '.gitattributes'),
      ['gen/** linguist-generated', '*.snap -diff', 'keep/** linguist-generated=false', ''].join('\n')
    );
  });

  it('answers from .gitattributes, through the guard, in one call', { timeout: 30_000 }, async () => {
    const got = await svc.generatedPaths(repo, ['gen/api.ts', 'ui/x.snap', 'keep/y.ts', 'src/a.ts', 'odd name.ts']);
    expect(got?.sort()).toEqual(['gen/api.ts', 'ui/x.snap']);
  });

  it('a path relative to a sub-folder session, as status gives it, works too', { timeout: 30_000 }, async () => {
    const got = await svc.generatedPaths(path.join(repo, 'sub'), ['../gen/api.ts', 'local.ts']);
    expect(got).toEqual(['../gen/api.ts']);
  });

  it('⚠️ FAIL-OPEN: a folder git cannot read answers null, not a throw', { timeout: 30_000 }, async () => {
    expect(await svc.generatedPaths(tempDir('sb-attr-plain-'), ['a.ts'])).toBeNull();
    // and an empty list asks git nothing at all
    expect(await svc.generatedPaths(tempDir('sb-attr-plain2-'), [])).toEqual([]);
  });
});
