// Claude's subagent frames, as neutral `worker` events (#1776).
//
// MEASURED on CLI 2.1.337, three runs (`spike/findings/1776-worker-worktree.md`).
// The CLI sends these for every subagent, foreground or background, and
// nothing has to ask for them:
//
//   {type:"system", subtype:"task_started", task_id, tool_use_id, description,
//    subagent_type, is_backgrounded, task_type:"local_agent", prompt}
//   {type:"system", subtype:"task_progress", task_id, description,
//    last_tool_name, usage}
//   {type:"system", subtype:"task_updated", task_id, patch:{status, end_time}}
//   {type:"system", subtype:"task_notification", task_id, status, summary}
//
// End statuses read from the PATH binary: `completed`, `failed`, `killed`,
// `stopped` (and `paused`, which is not an end and is not sent on).
//
// `task_started` is also sent for a background command (`local_bash`); only a
// `local_agent` is a worker. The later frames carry no type, so the translator
// remembers which task ids it saw start as workers and says nothing about any
// other: an event about a background command's end is one every consumer of
// engine events would have to know to ignore.
//
// A WORKER'S OWN TOOL CALLS arrive as `assistant` frames whose
// `parent_tool_use_id` is the Agent call that started it. They go out as
// `touch`, text only: the one use is finding the worktree a worker is in when
// its prompt did not name it.
//
// Its own translator beside `worktreeMoves`, not a branch of
// `translateClaudeFrame`: that function answers "what does this frame mean for
// the conversation", and returns `[]` for the task subtypes on purpose.
import { clipCodeUnits } from '../../shared/clip-text';
import {
  WORKER_ACTIVITY_MAX,
  WORKER_DESCRIPTION_MAX,
  WORKER_PROMPT_MAX,
  WORKER_TOUCH_MAX,
} from '../../shared/session-workers';
import type { EngineEvent, EngineTranslator, TranslatorHooks } from '../sessions/engine-events';

/** How many worker ids one session's translator remembers. A run starts a handful. */
const KNOWN_WORKERS_MAX = 256;

const END_STATE: Readonly<Record<string, 'done' | 'failed' | 'stopped'>> = {
  completed: 'done',
  failed: 'failed',
  killed: 'stopped',
  stopped: 'stopped',
};

function text(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}

function taskId(m: Record<string, unknown>): string {
  return typeof m.task_id === 'string' ? m.task_id : '';
}

/** One Claude frame in, the `worker` events it means out (usually none). */
export function workerFrames(skipped?: TranslatorHooks['onSkipped']): EngineTranslator {
  /** task ids that started as workers; bounded, oldest out first */
  const workers = new Set<string>();
  return (m) => {
    if (m.type === 'assistant') return touchesOf(m);
    if (m.type !== 'system' || typeof m.subtype !== 'string') return [];
    switch (m.subtype) {
      case 'task_started': {
        // a background command starts a task too; it is not a worker
        if (m.task_type !== 'local_agent') return [];
        const id = taskId(m);
        if (!id) {
          skipped?.('worker start ignored: no task id', { got: typeof m.task_id });
          return [];
        }
        workers.delete(id);
        workers.add(id);
        if (workers.size > KNOWN_WORKERS_MAX) workers.delete(workers.values().next().value as string);
        return [
          {
            type: 'worker',
            op: 'start',
            id,
            ...(typeof m.tool_use_id === 'string' && m.tool_use_id ? { toolUseId: m.tool_use_id } : {}),
            description: clipCodeUnits(text(m.description) || text(m.subagent_type) || id, WORKER_DESCRIPTION_MAX),
            // NOT collapsed: a path is read out of it, and a newline is as good a boundary as a space
            prompt: typeof m.prompt === 'string' ? clipCodeUnits(m.prompt, WORKER_PROMPT_MAX) : '',
            background: m.is_backgrounded === true,
          },
        ];
      }
      case 'task_progress': {
        const id = taskId(m);
        const activity = clipCodeUnits(text(m.description), WORKER_ACTIVITY_MAX);
        return workers.has(id) && activity ? [{ type: 'worker', op: 'progress', id, activity }] : [];
      }
      case 'task_updated': {
        const id = taskId(m);
        const patch = (m.patch && typeof m.patch === 'object' ? m.patch : {}) as Record<string, unknown>;
        const state = typeof patch.status === 'string' ? END_STATE[patch.status] : undefined;
        return workers.has(id) && state ? [{ type: 'worker', op: 'end', id, state }] : [];
      }
      case 'task_notification': {
        const id = taskId(m);
        const state = typeof m.status === 'string' ? END_STATE[m.status] : undefined;
        if (!workers.has(id) || !state) return [];
        const summary = clipCodeUnits(text(m.summary), WORKER_ACTIVITY_MAX);
        return [{ type: 'worker', op: 'end', id, state, ...(summary ? { summary } : {}) }];
      }
      default:
        return [];
    }
  };
}

function touchesOf(m: Record<string, unknown>): EngineEvent[] {
  const parent = m.parent_tool_use_id;
  if (typeof parent !== 'string' || parent === '') return [];
  const message = (m.message ?? {}) as Record<string, unknown>;
  const content = Array.isArray(message.content) ? (message.content as unknown[]) : [];
  const out: EngineEvent[] = [];
  for (const c of content) {
    const b = (c ?? {}) as Record<string, unknown>;
    if (b.type !== 'tool_use' || b.input === undefined) continue;
    let said = '';
    try {
      said = JSON.stringify(b.input) ?? '';
    } catch {
      continue; // a cyclic input cannot come off a wire; nothing to read either way
    }
    if (said) out.push({ type: 'worker', op: 'touch', toolUseId: parent, text: clipCodeUnits(said, WORKER_TOUCH_MAX) });
  }
  return out;
}
