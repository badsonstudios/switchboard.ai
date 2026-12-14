// Which files start folded for what they ARE (issue 1827).
import { describe, it, expect } from 'vitest';
import { LOCKFILE_NAMES, foldKind, isLockfile, parseGeneratedPaths } from './fold-classify';

describe('the lockfile list', () => {
  it('knows the lockfiles the issue names, at the root or in any folder', () => {
    for (const name of ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'poetry.lock', 'go.sum']) {
      expect(isLockfile(name)).toBe(true);
      expect(isLockfile(`packages/web/${name}`)).toBe(true);
    }
    // a Windows separator is still a separator
    expect(isLockfile('crates\\core\\Cargo.lock')).toBe(true);
  });

  it('⚠️ MATCHES THE WHOLE FILE NAME, so a file someone wrote is never folded by a lookalike', () => {
    expect(isLockfile('notes.lock')).toBe(false);
    expect(isLockfile('package.json')).toBe(false);
    expect(isLockfile('my-package-lock.json')).toBe(false);
    expect(isLockfile('package-lock.json.bak')).toBe(false);
    expect(isLockfile('package-lock.json/readme.md')).toBe(false);
    // the tools write these names in one case only
    expect(isLockfile('cargo.lock')).toBe(false);
  });

  it('every entry is a bare file name', () => {
    for (const name of LOCKFILE_NAMES) expect(name).not.toMatch(/[\\/]/);
  });
});

describe('the fold kind of one path', () => {
  const generated = new Set(['gen/api.ts', 'vendor/yarn.lock']);

  it('lockfile, generated, or an ordinary file', () => {
    expect(foldKind('package-lock.json', generated)).toBe('lockfile');
    expect(foldKind('gen/api.ts', generated)).toBe('generated');
    expect(foldKind('src/app.ts', generated)).toBeNull();
  });

  it('a lockfile the repository also marks generated still reads as a lockfile', () => {
    expect(foldKind('vendor/yarn.lock', generated)).toBe('lockfile');
  });

  it('⚠️ FAIL-OPEN: with no answer from git, the filename list works alone', () => {
    expect(foldKind('Cargo.lock', new Set())).toBe('lockfile');
    expect(foldKind('gen/api.ts', new Set())).toBeNull();
  });
});

describe("main's answer", () => {
  it('is a set of the strings it held, and anything else is nothing', () => {
    expect([...parseGeneratedPaths(['a', 'b'])]).toEqual(['a', 'b']);
    expect([...parseGeneratedPaths(['a', 7, null])]).toEqual(['a']);
    expect(parseGeneratedPaths(null).size).toBe(0);
    expect(parseGeneratedPaths({ ok: false }).size).toBe(0);
  });
});
