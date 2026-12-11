// #1776: Claude's subagent frames as `worker` events. The frames are the ones
// the probe captured on CLI 2.1.337 (`spike/findings/1776-worker-worktree.md`),
// cut down to the fields that matter.
import { describe, expect, it } from 'vitest';
import { workerFrames } from './claude-workers';
import { claudeEvents } from './claude-events';

const STARTED = {
  type: 'system',
  subtype: 'task_started',
  task_id: 'af0b9edcf707209da',
  run_id: '0mxj3i1un-f8cdba81',
  tool_use_id: 'toolu_01CeXiN3arfbJaKMfeukz2Z8',
  description: 'Alpha worker',
  subagent_type: 'general-purpose',
  is_backgrounded: true,
  spawn_depth: 1,
  task_type: 'local_agent',
  prompt: 'Work ONLY in the folder C:\\Temp\\wt-alpha (a git worktree on branch feature/alpha).\nCreate alpha.txt.',
};

describe('workerFrames (#1776)', () => {
  it('a started subagent is a worker, with the prompt kept as written', () => {
    expect(workerFrames()(STARTED)).toEqual([
      {
        type: 'worker',
        op: 'start',
        id: 'af0b9edcf707209da',
        toolUseId: 'toolu_01CeXiN3arfbJaKMfeukz2Z8',
        description: 'Alpha worker',
        prompt: STARTED.prompt,
        background: true,
      },
    ]);
  });

  it('a foreground subagent is a worker too, and says it is not in the background', () => {
    const [ev] = workerFrames()({ ...STARTED, is_backgrounded: false });
    expect(ev).toMatchObject({ op: 'start', background: false });
  });

  it('a background COMMAND starts a task and is not a worker', () => {
    expect(workerFrames()({ ...STARTED, task_type: 'local_bash' })).toEqual([]);
  });

  it('a start with no task id is skipped and said', () => {
    const said: string[] = [];
    expect(workerFrames((why) => said.push(why))({ ...STARTED, task_id: undefined })).toEqual([]);
    expect(said).toHaveLength(1);
  });

  it('progress carries the line the CLI wrote', () => {
    const t = workerFrames();
    t(STARTED);
    expect(
      t({
        type: 'system',
        subtype: 'task_progress',
        task_id: 'af0b9edcf707209da',
        description: 'Running Create alpha.txt in worktree and commit it',
        last_tool_name: 'Bash',
      })
    ).toEqual([
      { type: 'worker', op: 'progress', id: 'af0b9edcf707209da', activity: 'Running Create alpha.txt in worktree and commit it' },
    ]);
  });

  it.each([
    ['completed', 'done'],
    ['failed', 'failed'],
    ['killed', 'stopped'],
    ['stopped', 'stopped'],
  ])('an end status of %s reads %s, on both frames that say it', (status, state) => {
    const t = workerFrames();
    t({ ...STARTED, task_id: 'a1' });
    expect(t({ type: 'system', subtype: 'task_updated', task_id: 'a1', patch: { status, end_time: 5 } })).toEqual([
      { type: 'worker', op: 'end', id: 'a1', state },
    ]);
    expect(t({ type: 'system', subtype: 'task_notification', task_id: 'a1', status, summary: ' done ' })).toEqual([
      { type: 'worker', op: 'end', id: 'a1', state, summary: 'done' },
    ]);
  });

  it("says nothing about a task that did not start as a worker: a background command's end is not ours", () => {
    const t = workerFrames();
    t({ ...STARTED, task_id: 'bash1', task_type: 'local_bash' });
    expect(t({ type: 'system', subtype: 'task_progress', task_id: 'bash1', description: 'x' })).toEqual([]);
    expect(t({ type: 'system', subtype: 'task_updated', task_id: 'bash1', patch: { status: 'completed' } })).toEqual([]);
    expect(t({ type: 'system', subtype: 'task_notification', task_id: 'bash1', status: 'completed' })).toEqual([]);
  });

  it('a status that is not an end (paused, or one we have no name for) ends nothing', () => {
    const t = workerFrames();
    t({ ...STARTED, task_id: 'a1' });
    expect(t({ type: 'system', subtype: 'task_updated', task_id: 'a1', patch: { status: 'paused' } })).toEqual([]);
    expect(t({ type: 'system', subtype: 'task_updated', task_id: 'a1', patch: { review_warning: 'x' } })).toEqual([]);
    expect(t({ type: 'system', subtype: 'task_notification', task_id: 'a1', status: 'mystery' })).toEqual([]);
  });

  it("a worker's own tool call goes out as text, named by the call that started the worker", () => {
    const events = workerFrames()({
      type: 'assistant',
      parent_tool_use_id: 'toolu_01CeXiN3arfbJaKMfeukz2Z8',
      message: {
        content: [
          { type: 'text', text: 'on it' },
          { type: 'tool_use', id: 'x', name: 'Bash', input: { command: 'cd "C:/Temp/wt-alpha" && git status' } },
        ],
      },
    });
    expect(events).toEqual([
      {
        type: 'worker',
        op: 'touch',
        toolUseId: 'toolu_01CeXiN3arfbJaKMfeukz2Z8',
        text: '{"command":"cd \\"C:/Temp/wt-alpha\\" && git status"}',
      },
    ]);
  });

  it("the session's own tool calls, and every other frame, mean nothing here", () => {
    const t = workerFrames();
    expect(
      t({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', input: { a: 1 } }] } })
    ).toEqual([]);
    expect(t({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })).toEqual([]);
    expect(t({ type: 'result', subtype: 'success' })).toEqual([]);
    expect(t({ type: 'system' })).toEqual([]);
  });

  it('the Claude translator sends them along with what the frame already meant', () => {
    const translate = claudeEvents.createTranslator({});
    expect(translate(STARTED).filter((e) => e.type === 'worker')).toHaveLength(1);
  });
});
