// `status --porcelain=v2 --branch`, pinned against fixture text (issue 1780).
//
// Fixture text and not a real repository, because the file names this is
// about — a quote, a backslash, a tab — cannot exist on Windows. The real-git
// half of the check is in `git-service.test.ts`, on the platforms that allow
// such a name.
import { describe, expect, it } from 'vitest';
import { parseStatusV2, unquoteGitPath } from './git-status-parse';

// Built from code points: a literal escape in this file is one more thing to
// get wrong, and these are the exact characters the test is about.
const BS = String.fromCharCode(92);
const TAB = String.fromCharCode(9);
const NEWLINE = String.fromCharCode(10);
/** git's quoted form, written the way git writes it: `"` + body + `"` */
const q = (body: string): string => `"${body}"`;

const HASH = '0123456789abcdef0123456789abcdef01234567';
const ordinary = (xy: string, path: string): string => `1 ${xy} N... 100644 100644 100644 ${HASH} ${HASH} ${path}`;
const renamed = (xy: string, to: string, from: string): string =>
  `2 ${xy} N... 100644 100644 100644 ${HASH} ${HASH} R100 ${to}${TAB}${from}`;
const unmerged = (path: string): string =>
  `u UU N... 100644 100644 100644 100644 ${HASH} ${HASH} ${HASH} ${path}`;
const lines = (...ls: string[]): string => ls.map((l) => l + NEWLINE).join('');

describe('unquoteGitPath', () => {
  it('leaves a name git did not quote exactly as it is', () => {
    expect(unquoteGitPath('src/a b.ts')).toBe('src/a b.ts');
    expect(unquoteGitPath('日本語.md')).toBe('日本語.md');
    // a name that merely ENDS in a quote was not quoted by git
    expect(unquoteGitPath('a"')).toBe('a"');
  });

  it('undoes the quote, backslash and tab escapes', () => {
    expect(unquoteGitPath(q(`say ${BS}"hi${BS}".txt`))).toBe('say "hi".txt');
    expect(unquoteGitPath(q(`back${BS}${BS}slash.txt`))).toBe(`back${BS}slash.txt`);
    expect(unquoteGitPath(q(`tab${BS}tbed.txt`))).toBe(`tab${TAB}bed.txt`);
    expect(unquoteGitPath(q(`two${BS}nlines`))).toBe(`two${NEWLINE}lines`);
  });

  it('reads octal escapes as BYTES, so an escaped UTF-8 name comes back as its characters', () => {
    // `é` is C3 A9; git with quotePath on writes `\303\251`
    expect(unquoteGitPath(q(`caf${BS}303${BS}251.txt`))).toBe('café.txt');
    expect(unquoteGitPath(q(`bell${BS}007`))).toBe(`bell${String.fromCharCode(7)}`);
  });

  it('keeps literal non-ASCII inside a quoted name (quotePath=off)', () => {
    expect(unquoteGitPath(q(`日本${BS}t語 😀.md`))).toBe(`日本${TAB}語 😀.md`);
  });

  it('returns a quoted form it cannot read untouched, never an invented name', () => {
    for (const raw of [q(`bad${BS}qescape`), q(`cut${BS}`), q(`oct${BS}39`), q('inner"quote')]) {
      expect(unquoteGitPath(raw)).toBe(raw);
    }
  });
});

describe('parseStatusV2', () => {
  it('reads the branch, ahead and behind from the headers', () => {
    const s = parseStatusV2(
      lines('# branch.oid ' + HASH, '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -3')
    );
    expect(s).toEqual({ branch: 'main', ahead: 2, behind: 3, files: [] });
  });

  it('⚠️ a name with a quote, a backslash or a tab is the name on disk, not git’s quoted form', () => {
    // These used to be listed as `"say \"hi\".txt"` and friends, and that path
    // matched no `--numstat` key: the row never got its `+/−`.
    const s = parseStatusV2(
      lines(
        ordinary('.M', q(`say ${BS}"hi${BS}".txt`)),
        ordinary('M.', q(`back${BS}${BS}slash.txt`)),
        ordinary('.M', q(`tab${BS}tbed.txt`))
      )
    );
    expect(s.files).toEqual([
      { path: 'say "hi".txt', xy: '.M', staged: false, unstaged: true, untracked: false },
      { path: `back${BS}slash.txt`, xy: 'M.', staged: true, unstaged: false, untracked: false },
      { path: `tab${TAB}bed.txt`, xy: '.M', staged: false, unstaged: true, untracked: false },
    ]);
  });

  it('keeps the spaces in a name', () => {
    expect(parseStatusV2(lines(ordinary('.M', 'a  b c.txt'))).files[0].path).toBe('a  b c.txt');
  });

  it('⚠️ a RENAME is one row under its NEW name, even when the new name holds a tab', () => {
    // The raw tab is the separator; a tab IN a name is always `\t`, so the split
    // cannot cut a name short.
    const s = parseStatusV2(lines(renamed('R.', q(`new${BS}tname.ts`), q(`old${BS}tname.ts`))));
    expect(s.files).toEqual([{ path: `new${TAB}name.ts`, xy: 'R.', staged: true, unstaged: false, untracked: false }]);
  });

  it('an unmerged entry is a conflicted row with its real name, both sides true', () => {
    const s = parseStatusV2(lines(unmerged(q(`a ${BS}"b${BS}".txt`))));
    expect(s.files).toEqual([
      { path: 'a "b".txt', xy: 'UU', staged: true, unstaged: true, untracked: false, conflicted: true },
    ]);
  });

  it('an untracked name with a backslash is unquoted too', () => {
    expect(parseStatusV2(lines(`? ${q(`x${BS}${BS}y.txt`)}`)).files).toEqual([
      { path: `x${BS}y.txt`, xy: '??', staged: false, unstaged: true, untracked: true },
    ]);
  });

  it('a line cut short is skipped, never a row with no name', () => {
    expect(parseStatusV2(lines('1 .M N... 100644', 'u UU N...', '? ')).files).toEqual([]);
  });

  it('nothing changed is an empty list', () => {
    expect(parseStatusV2('').files).toEqual([]);
  });
});

describe('the submodule field (issue 1615)', () => {
  // Shapes measured on git 2.51 in a superproject with one submodule.
  const gitlink = (xy: string, sub: string, path: string): string =>
    `1 ${xy} ${sub} 160000 160000 160000 ${HASH} ${HASH} ${path}`;

  it('reads S<c><m><u> onto the row, and leaves an ordinary file without one', () => {
    const files = parseStatusV2(
      lines(gitlink('.M', 'S.MU', 'sub'), gitlink('.M', 'SC..', 'libs/core'), gitlink('M.', 'S...', 'un'), ordinary('.M', 'a.txt'))
    ).files;
    expect(files[0]).toMatchObject({ path: 'sub', submodule: { commitChanged: false, modified: true, untracked: true } });
    expect(files[1]).toMatchObject({ path: 'libs/core', submodule: { commitChanged: true, modified: false, untracked: false } });
    // not checked out, pointer staged: still a submodule, with nothing git could look inside
    expect(files[2]).toMatchObject({ path: 'un', submodule: { commitChanged: false, modified: false, untracked: false } });
    expect(files[3]).not.toHaveProperty('submodule');
  });

  it('⚠️ a submodule IN A MERGE CONFLICT is still a submodule, with both sides’ commits (issue 2000)', () => {
    // Measured on git 2.51, two branches that each moved the pointer:
    const OURS = 'b'.repeat(40);
    const THEIRS = 'c'.repeat(40);
    const ZERO = '0'.repeat(40);
    const files = parseStatusV2(
      lines(
        `u UU S... 160000 160000 160000 160000 ${HASH} ${OURS} ${THEIRS} sub`,
        // one side removed it: git's all-zero id is no commit
        `u UD S... 160000 160000 000000 160000 ${HASH} ${OURS} ${ZERO} gone sub`,
        // the other side made it a FILE: its id is a blob, not a commit (found in review)
        `u AA S... 160000 160000 100644 160000 ${HASH} ${OURS} ${THEIRS} filed`,
        unmerged('plain.txt')
      )
    ).files;
    expect(files[0]).toEqual({
      path: 'sub',
      xy: 'UU',
      staged: true,
      unstaged: true,
      untracked: false,
      conflicted: true,
      submodule: { commitChanged: false, modified: false, untracked: false, conflict: { ours: OURS, theirs: THEIRS } },
    });
    expect(files[1]).toMatchObject({ path: 'gone sub', conflicted: true, submodule: { conflict: { ours: OURS, theirs: null } } });
    expect(files[2]).toMatchObject({ path: 'filed', submodule: { conflict: { ours: OURS, theirs: null } } });
    // an ordinary conflicted file is not a submodule
    expect(files[3]).not.toHaveProperty('submodule');
  });

  it('a field that is not exactly that shape is not a submodule', () => {
    const files = parseStatusV2(lines(gitlink('.M', 'SXYZ', 'odd'), gitlink('.M', 'N...', 'plain'))).files;
    expect(files.map((f) => f.submodule)).toEqual([undefined, undefined]);
  });
});
