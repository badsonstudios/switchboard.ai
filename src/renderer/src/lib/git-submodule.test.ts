// The renderer's half of the submodule rows (issue 1615): what the expanded row
// says, and the path arithmetic a diff depends on.
import { describe, expect, it } from 'vitest';
import { insideChangedSubmodule, inSubmodule, isExpandableSubmodule, shortSha, submodulePaneState } from './git-submodule';
import type { GitStatusDto } from './git-status';

describe('submodulePaneState', () => {
  it('is loading until an answer arrives, and "could not read" for anything malformed', () => {
    expect(submodulePaneState(undefined, 'x')).toEqual({ kind: 'loading' });
    for (const bad of [null, 42, 'files', {}, { state: 'files' }, { state: 'files', files: 'no' }, { state: 'odd' }]) {
      expect(submodulePaneState(bad, 'fallback')).toEqual({ kind: 'unreadable', reason: 'fallback' });
    }
    expect(submodulePaneState({ state: 'unreadable' }, 'fallback')).toEqual({ kind: 'unreadable', reason: 'fallback' });
    expect(submodulePaneState({ state: 'unreadable', reason: 'slow' }, 'f')).toEqual({ kind: 'unreadable', reason: 'slow' });
  });

  it('carries files, numbers and a well-formed pointer, and drops a malformed one', () => {
    const files = [{ path: 'a.ts', staged: false, unstaged: true, untracked: false }];
    expect(
      submodulePaneState({ state: 'files', files, stats: {}, pointer: { from: null, to: 'b'.repeat(40) } }, 'f')
    ).toEqual({ kind: 'files', status: { isRepo: true, files, stats: {} }, pointer: { from: null, to: 'b'.repeat(40) } });
    expect(submodulePaneState({ state: 'uninitialised', pointer: { from: 1, to: 2 } }, 'f')).toEqual({
      kind: 'uninitialised',
    });
  });
});

describe('paths', () => {
  it('joins a submodule path and a file inside it the way git prints one', () => {
    expect(inSubmodule('libs/core', 'src/a.ts')).toBe('libs/core/src/a.ts');
    expect(shortSha('0123456789abcdef')).toBe('0123456');
  });

  it('keeps a selection inside a CHANGED submodule, and only there', () => {
    const status: GitStatusDto = {
      isRepo: true,
      files: [
        { path: 'libs/core', staged: false, unstaged: true, untracked: false, submodule: { commitChanged: false, modified: true, untracked: false } },
        { path: 'libs/plain', staged: false, unstaged: true, untracked: false },
      ],
    };
    expect(insideChangedSubmodule('libs/core/a.ts', status)).toBe(true);
    // a sibling whose name merely STARTS the same is not inside it
    expect(insideChangedSubmodule('libs/core2/a.ts', status)).toBe(false);
    expect(insideChangedSubmodule('libs/plain/a.ts', status)).toBe(false);
    expect(insideChangedSubmodule('libs/core/a.ts', null)).toBe(false);
  });
});

describe('isExpandableSubmodule', () => {
  const sub = { commitChanged: false, modified: true, untracked: false };
  it('opens a submodule inside the session folder, and nothing else', () => {
    expect(isExpandableSubmodule({ path: 'libs/core', staged: false, unstaged: true, untracked: false, submodule: sub })).toBe(true);
    expect(isExpandableSubmodule({ path: 'libs/core', staged: false, unstaged: true, untracked: false })).toBe(false);
    // a session rooted in a subdirectory sees the rest of the repository as ../
    expect(isExpandableSubmodule({ path: '../libs/core', staged: false, unstaged: true, untracked: false, submodule: sub })).toBe(false);
  });
});
