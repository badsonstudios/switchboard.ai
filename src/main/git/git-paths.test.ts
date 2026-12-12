// The backslash fold, per platform (issue 1780).
//
// Both platforms are asked on every machine, through the `platform` argument:
// the file names this is about cannot exist on Windows, and the fold that is
// right there is wrong everywhere else.
import { describe, expect, it } from 'vitest';
import { foldSeparators, safeGitPath, safeGitPaths, toGitPath } from './git-paths';

const BS = String.fromCharCode(92);

describe('foldSeparators / toGitPath', () => {
  it('on Windows a backslash is a separator and becomes git’s slash', () => {
    expect(foldSeparators(`src${BS}a.ts`, 'win32')).toBe('src/a.ts');
    expect(toGitPath(`.${BS}src${BS}a.ts`, 'win32')).toBe('src/a.ts');
  });

  it('⚠️ on Linux and macOS a backslash is part of the name and is kept', () => {
    // Folded, `back\slash.txt` would name `back/slash.txt`: a different file,
    // which a discard would then throw away.
    for (const platform of ['linux', 'darwin'] as const) {
      expect(foldSeparators(`back${BS}slash.txt`, platform)).toBe(`back${BS}slash.txt`);
      expect(toGitPath(`./back${BS}slash.txt`, platform)).toBe(`back${BS}slash.txt`);
    }
  });
});

describe('safeGitPath keeps its refusals off Windows', () => {
  it('passes a backslash name through whole', () => {
    expect(safeGitPath(`back${BS}slash.txt`, 'linux')).toBe(`back${BS}slash.txt`);
    expect(safeGitPath(`back${BS}slash.txt`, 'win32')).toBe('back/slash.txt');
  });

  it('still refuses `..`, an absolute path and pathspec magic', () => {
    for (const platform of ['linux', 'win32'] as const) {
      expect(safeGitPath('../up.txt', platform)).toBeUndefined();
      expect(safeGitPath('/etc/passwd', platform)).toBeUndefined();
      expect(safeGitPath('C:/abs.txt', platform)).toBeUndefined();
      expect(safeGitPath(':(exclude)src', platform)).toBeUndefined();
    }
    // on Windows the backslash spellings are the same refusals
    expect(safeGitPath(`..${BS}up.txt`, 'win32')).toBeUndefined();
    expect(safeGitPath(`${BS}abs.txt`, 'win32')).toBeUndefined();
    // elsewhere they are ordinary names in the folder, which is what git reads too
    expect(safeGitPath(`..${BS}up.txt`, 'linux')).toBe(`..${BS}up.txt`);
  });

  it('the batch form follows the running platform', () => {
    const want = process.platform === 'win32' ? ['a/b.txt'] : [`a${BS}b.txt`];
    expect(safeGitPaths([`a${BS}b.txt`])).toEqual(want);
  });
});
