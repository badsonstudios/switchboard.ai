import { describe, expect, it } from 'vitest';
import type { WorktreeInfo } from './projects';
import {
  agoOf,
  claimNames,
  emptyWorktreeLine,
  makerOf,
  worktreeAddPaths,
  type CardClaims,
} from './worktree-maker';

describe('worktreeAddPaths (issue 1884)', () => {
  it('reads the folder of a plain worktree add', () => {
    expect(worktreeAddPaths('git worktree add ../orch-2 -b feature/x origin/main')).toEqual(['../orch-2']);
  });

  it('skips the options, including the ones that take a value', () => {
    expect(worktreeAddPaths('git worktree add -b feature/1875-effort --lock --reason "held" C:/wt/orch-3 main')).toEqual([
      'C:/wt/orch-3',
    ]);
    expect(worktreeAddPaths('git worktree add --detach -f "C:/Projects/Worktrees/orch docs" origin/main')).toEqual([
      'C:/Projects/Worktrees/orch docs',
    ]);
    expect(worktreeAddPaths('git worktree add -- -odd-name')).toEqual(['-odd-name']);
  });

  it('finds it inside a longer command, and only the add', () => {
    expect(
      worktreeAddPaths('cd /c/Projects/sb && git fetch origin && git worktree add ../orch-docs --detach origin/main; ls')
    ).toEqual(['../orch-docs']);
    expect(worktreeAddPaths('git worktree list && git worktree remove ../old')).toEqual([]);
    expect(worktreeAddPaths('git worktree add ../a\ngit worktree add ../b')).toEqual(['../a', '../b']);
  });

  it('joins a relative folder onto git -C', () => {
    expect(worktreeAddPaths('git -C C:/repo worktree add ../wt-9')).toEqual(['C:/repo/../wt-9']);
    expect(worktreeAddPaths('git -C C:/repo worktree add D:/wt-9')).toEqual(['D:/wt-9']);
    expect(worktreeAddPaths('git -c core.longpaths=true worktree add wt')).toEqual(['wt']);
  });

  it('reads git.exe and a full path to git', () => {
    expect(worktreeAddPaths('"C:/Program Files/Git/cmd/git.exe" worktree add C:/wt/x')).toEqual(['C:/wt/x']);
  });

  it('makes nothing of a commit message or PR body that mentions it, on its own line too', () => {
    expect(
      worktreeAddPaths('git commit -m "Fix the pool\n\n- run git worktree add ../orch-2 first; then go"')
    ).toEqual([]);
    expect(worktreeAddPaths("gh pr create --body 'steps:\ngit worktree add ../orch-2'")).toEqual([]);
    expect(worktreeAddPaths('git commit -m "say \\"git worktree add ../x\\" here"')).toEqual([]);
  });

  it('reads it after an assignment or a subshell, and through a redirection', () => {
    expect(worktreeAddPaths('GIT_TRACE=0 git worktree add ../a')).toEqual(['../a']);
    expect(worktreeAddPaths('(cd C:/repo && git worktree add ../b 2>&1) | tail -3')).toEqual(['../b']);
    expect(worktreeAddPaths('& git worktree add ..\\orch-3')).toEqual(['..\\orch-3']);
  });

  it('makes nothing of text that only talks about it', () => {
    expect(worktreeAddPaths('echo "run git worktree add later"')).toEqual([]);
    expect(worktreeAddPaths('echo git worktree add ../x')).toEqual([]);
    expect(worktreeAddPaths('git worktree add')).toEqual([]);
    expect(worktreeAddPaths('npm test')).toEqual([]);
  });
});

const wt = (path: string, branch: string | null, primary = false): WorktreeInfo => ({
  path,
  primary,
  branch,
  head: 'abc1234def',
  detached: branch === null,
});

const ALL = [
  wt('C:/Projects/sb', 'main', true),
  wt('C:/Projects/Worktrees/sb/orch-2', 'feature/1875-effort'),
  wt('C:/Projects/Worktrees/sb/orch-docs', null),
  wt('C:/Other/orch-x', 'feature/x'),
  wt('D:/elsewhere/orch-x', 'feature/y'),
];

describe('claimNames (issue 1884)', () => {
  it('matches an absolute path, in any slash style or case', () => {
    expect(claimNames({ at: 1, path: 'c:\\projects\\worktrees\\sb\\orch-2' }, ALL[1], ALL)).toBe(true);
    expect(claimNames({ at: 1, path: '/c/Projects/Worktrees/sb/orch-2' }, ALL[1], ALL)).toBe(true);
    // doubled separators (an escaped path read back literally)
    expect(claimNames({ at: 1, path: 'C:\\\\Projects\\\\Worktrees\\\\sb\\\\orch-2' }, ALL[1], ALL)).toBe(true);
    expect(claimNames({ at: 1, path: 'C:/Projects/Worktrees/sb/orch-2' }, ALL[2], ALL)).toBe(false);
  });

  it('reads a relative path against the session folder', () => {
    const claim = { at: 1, path: '../Worktrees/sb/orch-docs', cwd: 'C:\\Projects\\sb' };
    expect(claimNames(claim, ALL[2], ALL)).toBe(true);
    expect(claimNames(claim, ALL[1], ALL)).toBe(false);
  });

  it('falls back to the folder name only when exactly one worktree has it', () => {
    // the command did a `cd` first: the path resolves to nothing
    expect(claimNames({ at: 1, path: '../orch-2', cwd: 'C:/Projects/sb' }, ALL[1], ALL)).toBe(true);
    // two worktrees are called orch-x: say nothing
    expect(claimNames({ at: 1, path: '../orch-x', cwd: 'C:/Projects/sb' }, ALL[3], ALL)).toBe(false);
    expect(claimNames({ at: 1, path: '../orch-x', cwd: 'C:/Projects/sb' }, ALL[4], ALL)).toBe(false);
  });

  it('matches a branch to the worktree on it', () => {
    expect(claimNames({ at: 1, branch: 'feature/1875-effort' }, ALL[1], ALL)).toBe(true);
    expect(claimNames({ at: 1, branch: 'feature/1875-effort' }, ALL[2], ALL)).toBe(false);
  });

  it('never says the primary checkout was made', () => {
    expect(claimNames({ at: 1, path: 'C:/Projects/sb' }, ALL[0], ALL)).toBe(false);
    expect(claimNames({ at: 1, branch: 'main' }, ALL[0], ALL)).toBe(false);
  });
});

describe('makerOf (issue 1884)', () => {
  const repo = 'c:/projects/sb/.git';
  it('takes the newest claim from a card in the same repo', () => {
    const cards: CardClaims[] = [
      { cardId: 'old', repoKey: repo, claims: [{ at: 100, path: 'C:/Projects/Worktrees/sb/orch-2' }] },
      { cardId: 'new', repoKey: repo, claims: [{ at: 200, branch: 'feature/1875-effort' }] },
      { cardId: 'other-repo', repoKey: 'c:/other/.git', claims: [{ at: 300, path: 'C:/Projects/Worktrees/sb/orch-2' }] },
      { cardId: 'no-repo', claims: [{ at: 400, path: 'C:/Projects/Worktrees/sb/orch-2' }] },
    ];
    expect(makerOf(ALL[1], ALL, cards, repo)).toEqual({ cardId: 'new', at: 200 });
    expect(makerOf(ALL[2], ALL, cards, repo)).toBeNull();
  });
});

describe('agoOf', () => {
  const now = Date.UTC(2026, 11, 13, 12, 0, 0);
  it('words minutes, hours, days, then the date', () => {
    expect(agoOf(now - 20_000, now)).toEqual({ unit: 'now' });
    expect(agoOf(now - 4 * 60_000, now)).toEqual({ unit: 'minutes', count: 4 });
    expect(agoOf(now - 3 * 3_600_000, now)).toEqual({ unit: 'hours', count: 3 });
    expect(agoOf(now - 2 * 86_400_000, now)).toEqual({ unit: 'days', count: 2 });
    expect(agoOf(now - 40 * 86_400_000, now)).toEqual({ unit: 'date', at: now - 40 * 86_400_000 });
  });
  it('reads a future time as now and refuses a time that is not one', () => {
    expect(agoOf(now + 60_000, now)).toEqual({ unit: 'now' });
    expect(agoOf(0, now)).toBeNull();
    expect(agoOf(Number.NaN, now)).toBeNull();
  });
});

describe('emptyWorktreeLine: the wording rule (issue 1884)', () => {
  const now = Date.UTC(2026, 11, 13, 12, 0, 0);
  it('names the session that made it, and when', () => {
    expect(
      emptyWorktreeLine({
        maker: { cardId: 'c1', name: ' Orchestrator ', at: now - 4 * 60_000 },
        lastTouched: now - 3 * 86_400_000,
        found: true,
        now,
      })
    ).toEqual({ kind: 'maker', cardId: 'c1', name: 'Orchestrator', when: { unit: 'minutes', count: 4 } });
  });

  it('says how long since it was worked in when nobody in the app made it', () => {
    expect(emptyWorktreeLine({ maker: null, lastTouched: now - 3 * 86_400_000, found: true, now })).toEqual({
      kind: 'idle',
      found: true,
      when: { unit: 'days', count: 3 },
    });
    expect(emptyWorktreeLine({ maker: null, lastTouched: now - 2 * 3_600_000, found: false, now })).toEqual({
      kind: 'idle',
      found: false,
      when: { unit: 'hours', count: 2 },
    });
  });

  it('a maker with no name is no maker', () => {
    expect(
      emptyWorktreeLine({ maker: { cardId: 'c1', name: '  ', at: now }, lastTouched: now - 120_000, found: false, now })
    ).toEqual({ kind: 'idle', found: false, when: { unit: 'minutes', count: 2 } });
  });

  it('keeps the old words when nothing is known', () => {
    expect(emptyWorktreeLine({ maker: null, lastTouched: null, found: true, now })).toEqual({ kind: 'empty' });
    expect(emptyWorktreeLine({ maker: null, found: false, now })).toEqual({ kind: 'empty' });
  });
});
