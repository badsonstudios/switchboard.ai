import { describe, expect, it, vi } from 'vitest';
import { START_BUILDING_WORDS } from '../../shared/start-building';
import { worktreeMakes } from './claude-worktree-made';
import { claudeEvents } from './claude-events';

const call = (id: string, name: string, input: Record<string, unknown>, parent: string | null = null) => ({
  type: 'assistant',
  parent_tool_use_id: parent,
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
});
const result = (id: string, content: unknown, isError = false) => ({
  type: 'user',
  parent_tool_use_id: null,
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
});

describe('worktreeMakes (issue 1884)', () => {
  it('a git worktree add that succeeded names its folder, once its result is in', () => {
    const t = worktreeMakes();
    expect(t(call('t1', 'Bash', { command: 'git worktree add ../orch-2 -b feature/x origin/main' }))).toEqual([]);
    expect(t(result('t1', "Preparing worktree (new branch 'feature/x')"))).toEqual([
      { type: 'worktree-made', path: '../orch-2' },
    ]);
    // the result is spent: a repeat says nothing
    expect(t(result('t1', 'again'))).toEqual([]);
  });

  it('a command that failed claims nothing, and says why to the log', () => {
    const skipped = vi.fn();
    const t = worktreeMakes(skipped);
    t(call('t1', 'PowerShell', { command: 'git worktree add C:/wt/orch-2' }));
    expect(t(result('t1', "fatal: 'C:/wt/orch-2' already exists", true))).toEqual([]);
    expect(skipped).toHaveBeenCalledTimes(1);
  });

  it('a git refusal hidden behind a pipe claims nothing either', () => {
    const t = worktreeMakes();
    t(call('t1', 'Bash', { command: 'git worktree add ../wt-x -b x 2>&1 | tail -3' }));
    expect(t(result('t1', "Preparing worktree\nfatal: '../wt-x' already exists"))).toEqual([]);
    t(call('t2', 'Bash', { command: 'git worktree add ../wt-y; git worktree list' }));
    expect(t(result('t2', [{ type: 'text', text: 'fatal: invalid reference: nope' }]))).toEqual([]);
  });

  it('a command sent to the background is not read', () => {
    const t = worktreeMakes();
    t(call('t1', 'Bash', { command: 'git worktree add ../wt-bg', run_in_background: true }));
    expect(t(result('t1', 'Command running in background with ID: x'))).toEqual([]);
  });

  it("a subagent's command counts: it runs inside the session", () => {
    const t = worktreeMakes();
    t(call('t9', 'Bash', { command: 'git worktree add ../wt-9' }, 'agent-call-1'));
    expect(t(result('t9', 'ok'))).toEqual([{ type: 'worktree-made', path: '../wt-9' }]);
  });

  it('other commands and other tools are not read', () => {
    const t = worktreeMakes();
    t(call('a', 'Bash', { command: 'git worktree list' }));
    t(call('b', 'Read', { file_path: 'C:/x' }));
    expect(t(result('a', 'x'))).toEqual([]);
    expect(t(result('b', 'x'))).toEqual([]);
  });

  it('start_session with a branch made the worktree only when switchboard is building it', () => {
    const t = worktreeMakes();
    t(call('s1', 'mcp__switchboard__start_session', { branch: 'feature/1875-effort', prompt: 'go' }));
    expect(t(result('s1', [{ type: 'text', text: `${START_BUILDING_WORDS} feature/1875-effort at C:/wt/x.` }]))).toEqual([
      { type: 'worktree-made', branch: 'feature/1875-effort' },
    ]);
    // a start in a worktree that already exists made nothing
    t(call('s2', 'mcp__switchboard__start_session', { branch: 'feature/old', prompt: 'go' }));
    expect(t(result('s2', 'Started "x" [id 3] in C:/wt/old, and it has its task.'))).toEqual([]);
    // no branch: a start in a folder, nothing made
    t(call('s3', 'mcp__switchboard__start_session', { folder: 'C:/wt/old', prompt: 'go' }));
    expect(t(result('s3', `${START_BUILDING_WORDS} y`))).toEqual([]);
  });

  it('is wired into the Claude translator', () => {
    const t = claudeEvents.createTranslator({});
    t(call('t1', 'Bash', { command: 'git worktree add ../orch-docs --detach origin/main' }));
    expect(t(result('t1', 'HEAD is now at 702da43')).filter((e) => e.type === 'worktree-made')).toEqual([
      { type: 'worktree-made', path: '../orch-docs' },
    ]);
  });
});
