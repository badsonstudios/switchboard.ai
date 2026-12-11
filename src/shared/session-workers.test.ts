// #1776: which worktree a worker works in, read from text that names it.
import { describe, expect, it } from 'vitest';
import { countWorkers, locateWorker, placeWorker, type PlaceCandidate, type SessionWorker } from './session-workers';

const WT: PlaceCandidate[] = [
  { path: 'C:\\Projects\\repo', branch: 'main', primary: true },
  { path: 'C:\\Projects\\Worktrees\\repo\\orch-1', branch: 'feature/1655-big-file-notice' },
  { path: 'C:\\Projects\\Worktrees\\repo\\orch-10', branch: 'feature/1652-hide-comment-changes' },
  { path: 'C:\\Projects\\Worktrees\\repo\\orch-2', branch: 'feature/1657-pin' },
];

describe('placeWorker (#1776)', () => {
  it('finds a worktree path written in the prompt, with either slash', () => {
    expect(placeWorker('Work ONLY in the folder C:\\Projects\\Worktrees\\repo\\orch-2 please', 't1', WT)).toBe(WT[3].path);
    expect(placeWorker('cd "C:/Projects/Worktrees/repo/orch-2" && git status', 't1', WT)).toBe(WT[3].path);
  });

  it('reads a path JSON has doubled the backslashes of, and Git Bash spelling', () => {
    expect(placeWorker(JSON.stringify({ file_path: 'C:\\Projects\\Worktrees\\repo\\orch-1\\src\\a.ts' }), 't1', WT)).toBe(
      WT[1].path
    );
    expect(placeWorker('cd /c/Projects/Worktrees/repo/orch-1 && npm test', 't1', WT)).toBe(WT[1].path);
  });

  it('does not take orch-1 for orch-10, whichever is asked for', () => {
    expect(placeWorker('Work in C:\\Projects\\Worktrees\\repo\\orch-10', 't1', WT)).toBe(WT[2].path);
    expect(placeWorker('Work in C:\\Projects\\Worktrees\\repo\\orch-1.', 't1', WT)).toBe(WT[1].path);
    expect(placeWorker('your folder is orch-10', 't1', WT)).toBe(WT[2].path);
  });

  it('never answers the primary checkout: a worker there is where its orchestrator is', () => {
    expect(placeWorker('Work in C:\\Projects\\repo and nowhere else', 't1', WT)).toBeUndefined();
    expect(placeWorker('you are on main', 't1', WT)).toBeUndefined();
  });

  it('falls back to a branch name, then to a folder name', () => {
    expect(placeWorker('Check out feature/1657-pin and fix the ticket', 't1', WT)).toBe(WT[3].path);
    expect(placeWorker('Your pool slot is orch-2.', 't1', WT)).toBe(WT[3].path);
    // a branch that is only the START of what is written is not that branch
    expect(placeWorker('see feature/1657-pinning for context', 't1', WT)).toBeUndefined();
  });

  it('takes the EARLIEST mention when the prompt names more than one', () => {
    const prompt =
      'Worktree: C:\\Projects\\Worktrees\\repo\\orch-2\nDo not touch C:\\Projects\\Worktrees\\repo\\orch-1, another worker has it.';
    expect(placeWorker(prompt, 't1', WT)).toBe(WT[3].path);
  });

  it('a path beats a branch named earlier in the text', () => {
    const prompt = 'Not feature/1655-big-file-notice. Work in C:\\Projects\\Worktrees\\repo\\orch-2';
    expect(placeWorker(prompt, 't1', WT)).toBe(WT[3].path);
  });

  it("knows the CLI's own isolation worktree by the task id in its name, with no text at all", () => {
    const isolated: PlaceCandidate[] = [
      ...WT,
      { path: 'C:\\Projects\\repo\\.claude\\worktrees\\agent-a580ce788565b1cd9', branch: 'worktree-agent-a580ce788565b1cd9' },
    ];
    expect(placeWorker('Create the file in your working folder', 'a580ce788565b1cd9', isolated)).toBe(isolated[4].path);
    // and it wins over a path another worker's prompt would have matched
    expect(placeWorker('see C:\\Projects\\Worktrees\\repo\\orch-1', 'a580ce788565b1cd9', isolated)).toBe(isolated[4].path);
  });

  it('a path or the isolation folder is sure; a bare name is a guess the caller may correct', () => {
    expect(locateWorker('in C:\\Projects\\Worktrees\\repo\\orch-2', 't1', WT)?.sure).toBe(true);
    expect(locateWorker('your pool slot is orch-2', 't1', WT)).toEqual({ path: WT[3].path, sure: false });
    expect(locateWorker('check out feature/1657-pin', 't1', WT)?.sure).toBe(false);
  });

  it('does not read an ordinary word as a branch or a folder: "run the test" is not a placement', () => {
    const plain: PlaceCandidate[] = [
      { path: 'C:\\r', branch: 'main', primary: true },
      { path: 'C:\\wt\\docs', branch: 'docs' },
      { path: 'C:\\wt\\test', branch: 'release' },
    ];
    expect(placeWorker('update the docs, run the test, then cut the release', 't1', plain)).toBeUndefined();
    // the full path still places it
    expect(placeWorker('work in C:\\wt\\docs', 't1', plain)).toBe(plain[1].path);
  });

  it("places by the folder's name when the path is spelled another way (Windows short names, ../)", () => {
    const long: PlaceCandidate[] = [
      { path: 'C:\\r', branch: 'main', primary: true },
      { path: 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\e2e\\orch-wt-alpha', branch: 'feat/alpha' },
      { path: 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\e2e\\orch-wt-beta', branch: 'feat/beta' },
    ];
    const short = 'Work ONLY in the folder C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\e2e\\orch-wt-beta. Do the ticket.';
    expect(locateWorker(short, 't1', long)).toEqual({ path: long[2].path, sure: false });
    expect(placeWorker('cd ../orch-wt-alpha && git status', 't1', long)).toBe(long[1].path);
  });

  it('never answers a candidate the caller marked as where the orchestrator is', () => {
    const own: PlaceCandidate[] = [
      { path: 'C:\\r', branch: 'main', primary: true },
      { path: 'C:\\wt\\orch-home', branch: 'feature/home', primary: true },
      { path: 'C:\\wt\\orch-2', branch: 'feature/1657-pin' },
    ];
    const prompt = 'Write your handoff to C:\\wt\\orch-home\\.claude\\work_files\\1657.md. Your branch is feature/1657-pin.';
    expect(placeWorker(prompt, 't1', own)).toBe(own[2].path);
  });

  it('answers nothing for no text, no worktrees, or a prompt that names none', () => {
    expect(placeWorker('', 't1', WT)).toBeUndefined();
    expect(placeWorker('Work in C:\\Projects\\Worktrees\\repo\\orch-2', 't1', [])).toBeUndefined();
    expect(placeWorker('Research how Orca nests worktrees', 't1', WT)).toBeUndefined();
  });
});

describe('countWorkers (#1776)', () => {
  it('counts each state', () => {
    const w = (state: SessionWorker['state']): SessionWorker => ({ id: state, description: '', state, startedAt: 0 });
    expect(countWorkers([w('working'), w('working'), w('done'), w('stopped')])).toEqual({
      total: 4,
      working: 2,
      done: 1,
      failed: 0,
      stopped: 1,
      unknown: 0,
    });
  });
});
