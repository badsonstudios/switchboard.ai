// A session's WORKERS: the subagents it started, as its engine reports them
// (#1776).
//
// An orchestrator session hands tickets to subagents, each working in a
// worktree of its own. Those subagents live inside the orchestrator's CLI
// process, so the project card used to show the worktrees and nothing in
// them. The CLI does announce each one on the stream, unprompted. MEASURED on
// CLI 2.1.337 (`spike/findings/1776-worker-worktree.md`):
//
//   system:task_started       {task_id, tool_use_id, description, prompt,
//                              is_backgrounded, task_type: "local_agent"}
//   system:task_progress      {task_id, description, last_tool_name}
//   system:task_updated       {task_id, patch: {status}}
//   system:task_notification  {task_id, status, summary}
//
// WHERE A WORKER WORKS is not on the stream as a field. Its transcript's `cwd`
// is the PARENT's folder when the worker was told where to go in its prompt
// (how `.claude/skills/orchestrate` dispatches), and the stream never carries
// `worktreePath`. What does say it: the prompt names the folder or the branch,
// and with the Agent tool's `isolation: "worktree"` the CLI makes the worktree
// at `<repo>/.claude/worktrees/agent-<task_id>`. `placeWorker` reads those.
//
// READ-ONLY. Nothing here stops a worker or sends to one: the CLI keeps that
// for itself, and a row is not a session. Crosses main -> renderer on
// `sessions:workers`.
import { pathKey } from './projects';

/**
 * What a worker is doing, in the five words the row shows.
 *
 * `stopped` only when the engine SAID it ended without finishing (`killed`,
 * `stopped`). `unknown` when it was listed as running and then was not, with
 * no end frame: we lost track of it, and saying "stopped" would be a guess.
 */
export type WorkerState = 'working' | 'done' | 'failed' | 'stopped' | 'unknown';

/** One worker, as main hands it to the window. */
export interface SessionWorker {
  /** the engine's task id (Claude: also the subagent's `agentId` in the feed) */
  id: string;
  /** what the worker is for, in the words of the call that started it */
  description: string;
  state: WorkerState;
  /** epoch ms: when main first heard of it */
  startedAt: number;
  /** epoch ms: when it ended. Absent while it is working or unknown */
  endedAt?: number;
  /** the latest thing it did (or its closing summary), in the engine's words */
  activity?: string;
  /** the worktree folder it works in, when one could be told. Absent: unplaced */
  worktree?: string;
}

/** `sessions:workers`: a card's workers changed. Empty = it has none. */
export interface SessionWorkersChange {
  cardId: string;
  workers: SessionWorker[];
}

/** The longest description and activity line kept. A row, not a log. */
export const WORKER_DESCRIPTION_MAX = 120;
export const WORKER_ACTIVITY_MAX = 160;
/** How much of a worker's prompt is read to place it. Folders are named early. */
export const WORKER_PROMPT_MAX = 20_000;
/** How much of one of the worker's own tool calls is read to place it. */
export const WORKER_TOUCH_MAX = 2_000;
/** The most workers kept for one session; the oldest finished ones go first. */
export const WORKERS_PER_SESSION_MAX = 40;

/** A worktree a worker could be working in (`git worktree list`). */
export interface PlaceCandidate {
  path: string;
  branch?: string | null;
  /**
   * Never a placement: the repo's main folder, and (marked by the caller) the
   * worktree the starting session itself is in. A worker there is working
   * where its orchestrator is.
   */
  primary?: boolean;
}

/** Characters that continue a folder or branch name: a match must not end inside one. */
const NAME_CHAR = /[a-z0-9._-]/;

/** Backslashes (single, or doubled by JSON) to one forward slash; lower-cased. */
function normalise(text: string): string {
  return text.replace(/\\+/g, '/').replace(/\/{2,}/g, '/').toLowerCase();
}

/**
 * The first place `needle` stands in `hay` as a whole name: not preceded and
 * not followed by a character that would make it part of a longer one
 * (`wt-1` inside `wt-10`, `feature/a` inside `feature/ab`). `before` says what
 * may NOT stand in front; a path may follow any character, a bare name may not
 * follow a name character.
 */
function findWhole(hay: string, needle: string, before: RegExp | null): number {
  if (needle === '') return -1;
  let from = 0;
  for (;;) {
    const at = hay.indexOf(needle, from);
    if (at < 0) return -1;
    const prev = at > 0 ? hay[at - 1] : '';
    const next = hay[at + needle.length] ?? '';
    const okBefore = before === null || prev === '' || !before.test(prev);
    // a full stop ending the sentence is punctuation, not more of the name
    const after = hay[at + needle.length + 1] ?? '';
    const sentenceEnd = next === '.' && !/[a-z0-9]/.test(after);
    const okAfter = next === '' || sentenceEnd || !NAME_CHAR.test(next);
    if (okBefore && okAfter) return at;
    from = at + 1;
  }
}

function leaf(p: string): string {
  return pathKey(p).split('/').pop() ?? '';
}

/**
 * Which worktree a worker works in, from text that names it: the prompt it was
 * given, or one of its own tool calls. Returns the candidate's own `path`, or
 * undefined when nothing in the text says.
 *
 * In order, the first rule with a match wins:
 *  1. a worktree folder named `agent-<taskId>`: the CLI's own isolation
 *     worktree, exact, needs no text at all;
 *  2. a worktree's full path written in the text (either slash, or Git Bash's
 *     `/c/...` spelling);
 *  3. a worktree's branch name written in the text;
 *  4. a worktree's folder name written in the text (`orch-2`).
 *
 * Within a rule the EARLIEST mention wins: a dispatch prompt says where to
 * work first and mentions other places (a handoff folder, the main checkout)
 * later. Two paths starting at the same place are one inside the other, and
 * the longer one is the worktree meant. A candidate marked `primary` is never
 * an answer: a worker there is working where its orchestrator is.
 *
 * `sure` is true for rules 1 and 2. A bare NAME found in prose (3 and 4) is a
 * guess: it has to look like a name and not a word (`main`, `docs` and `test`
 * are branches too, and "rebase onto main" is not a placement), and the
 * caller may replace it when a later text gives a full path.
 */
export function locateWorker(
  text: string,
  taskId: string,
  candidates: readonly PlaceCandidate[]
): { path: string; sure: boolean } | undefined {
  const pool = candidates.filter((c) => !c.primary && typeof c.path === 'string' && c.path !== '');
  if (pool.length === 0) return undefined;

  const own = `agent-${taskId.toLowerCase()}`;
  const isolated = taskId !== '' ? pool.find((c) => leaf(c.path) === own) : undefined;
  if (isolated) return { path: isolated.path, sure: true };

  const hay = normalise(text);
  if (hay.trim() === '') return undefined;

  const best = (needlesOf: (c: PlaceCandidate) => string[], before: RegExp | null): string | undefined => {
    let hit: { at: number; len: number; path: string } | undefined;
    for (const c of pool) {
      for (const needle of needlesOf(c)) {
        const at = findWhole(hay, needle, before);
        if (at < 0) continue;
        if (!hit || at < hit.at || (at === hit.at && needle.length > hit.len)) {
          hit = { at, len: needle.length, path: c.path };
        }
      }
    }
    return hit?.path;
  };

  const byPath = best((c) => {
    const key = pathKey(c.path);
    // Git Bash writes `C:/x` as `/c/x`
    const drive = /^([a-z]):\/(.*)$/.exec(key);
    return drive ? [key, `/${drive[1]}/${drive[2]}`] : [key];
  }, null);
  if (byPath) return { path: byPath, sure: true };

  // A slash MAY stand in front of a bare name: the same folder is often
  // written by a path git does not list it under (Windows' short `RUNNER~1`
  // spelling of a long folder name, a junction, a mapped drive, `../orch-2`),
  // and a path that ENDS in the worktree's folder name is that worktree far
  // more often than not. Found on the Windows CI runner, whose temp folder is
  // handed out in the short spelling.
  const nameBefore = /[a-z0-9._-]/;
  const byBranch = best((c) => (c.branch && nameLike(c.branch) ? [c.branch.toLowerCase()] : []), nameBefore);
  if (byBranch) return { path: byBranch, sure: false };

  const byFolder = best((c) => {
    const name = leaf(c.path);
    return nameLike(name) ? [name] : [];
  }, nameBefore);
  return byFolder ? { path: byFolder, sure: false } : undefined;
}

/** `locateWorker`, for a caller that only wants the folder. */
export function placeWorker(
  text: string,
  taskId: string,
  candidates: readonly PlaceCandidate[]
): string | undefined {
  return locateWorker(text, taskId, candidates)?.path;
}

/**
 * Does this branch or folder name read as a NAME when it stands alone in a
 * sentence? It has to carry a digit or a separator (`orch-2`,
 * `feature/1657-pin`, `fix_login`): a plain word is too likely to be prose.
 */
function nameLike(name: string): boolean {
  return name.length >= 4 && /[0-9/_-]/.test(name);
}

/** How many of a session's workers are in each state, for its one-line count. */
export interface WorkerCounts {
  total: number;
  working: number;
  done: number;
  failed: number;
  stopped: number;
  unknown: number;
}

export function countWorkers(workers: readonly SessionWorker[]): WorkerCounts {
  const out: WorkerCounts = { total: workers.length, working: 0, done: 0, failed: 0, stopped: 0, unknown: 0 };
  for (const w of workers) out[w.state] += 1;
  return out;
}
