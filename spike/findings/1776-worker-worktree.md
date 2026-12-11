# #1776: what ties an orchestrator's subagent to the worktree it works in

**Date:** 2026-12-11 · **CLI:** 2.1.337 (PATH) · **Machine:** the owner's desktop (Windows 11)

## Question

An orchestrator session hands tickets to subagents, each in its own worktree.
The project card shows the worktrees and nothing in them. To draw a worker
under its worktree we need three things from the CLI: that a worker exists,
what it is doing, and **which folder it works in**. The ticket guessed at the
third (the Agent call's `isolation`, the subagent's `cwd`, a `worktree` field
in the tool result). This measures it.

## Probe (`spike/probes/1776/probe-worker-worktree.js`)

A throwaway repo in the temp dir, driven the way the app drives the CLI
(`-p --input-format stream-json --output-format stream-json --verbose`), model
`haiku` throughout. One turn asks for two subagents. Three runs:

| Run | Setup |
|---|---|
| `pooled` | Two worktrees made beforehand; each subagent is told its folder **in its prompt**; `run_in_background: true`. This is how `.claude/skills/orchestrate` dispatches. |
| `isolated` | No worktrees beforehand; the Agent calls carry `isolation: "worktree"`; background. |
| `foreground` | The pooled setup with `run_in_background: false`. |

## What the stream carries

Every subagent is announced, in all three runs, and nothing has to ask for it
(no `initialize` option was set):

```
system:task_started       {task_id, run_id, tool_use_id, description, subagent_type,
                           is_backgrounded, spawn_depth, task_type:"local_agent", prompt}
system:task_progress      {task_id, tool_use_id, description, last_tool_name,
                           usage:{total_tokens, tool_uses, duration_ms}}
system:task_updated       {task_id, patch:{status:"completed", end_time}}
system:task_notification  {task_id, tool_use_id, status:"completed", summary,
                           summary_is_report, output_file, usage}
```

- `task_id` is the subagent's `agentId`: the same string names its transcript
  file (`subagents/agent-<id>.jsonl`) and its blocks in the feed.
- `task_started.prompt` is the **whole prompt** the subagent was given.
- `task_progress.description` is one line about what it is doing ("Running
  Create alpha.txt in worktree and commit it"): the description of its latest
  tool call.
- A **foreground** subagent gets the same four frames with
  `is_backgrounded: false`. It is never in `background_tasks_changed`.
- A **background** one is also listed in `background_tasks_changed`, which
  arrives just before its `task_started` and again, without it, just after its
  `task_notification`.
- The subagent's own tool calls arrive as `assistant` frames whose
  `parent_tool_use_id` is the Agent call's id.
- End statuses, read from the PATH binary rather than produced:
  `"completed","failed","killed","paused"` on the task and
  `"completed","failed","stopped"` on the notification.

## Where it works: not a field

| Signal | `pooled` | `isolated` |
|---|---|---|
| Subagent transcript `cwd` | **the parent's repo folder**, on every line | the worktree |
| `agent-<id>.meta.json` on disk | no worktree field | `worktreePath`, `worktreeBranch`, `spawnedWithWorktree` |
| Any frame on the stream naming the folder as a field | none | none |
| The prompt (`task_started.prompt`) | names the folder | does not |
| Worktree folder name | whatever the orchestrator chose | **`<repo>/.claude/worktrees/agent-<task_id>`**, branch `worktree-agent-<task_id>` |
| The subagent's first tool call | `cd "<folder>" && ...` | `cd "<folder>" && ...` |

So `cwd` cannot place a pooled worker: the subagent stays in the parent's
folder and `cd`s inside each command. What does say where it works:

1. **`isolation: "worktree"`:** the worktree's folder name carries the task
   id. Exact, and needs no text.
2. **Told in the prompt:** the prompt names the folder (or the branch).
3. **Either way:** its first tool call names the folder.

## What we built on it

- `claude-workers.ts` turns the four `task_*` frames (for `local_agent` only;
  a background command starts a task too) and a subagent's own tool calls into
  neutral `worker` events.
- `StreamWorkers` keeps the list per session and places each worker with
  `placeWorker`: the `agent-<task id>` folder, else a worktree path in the
  prompt, else a branch name, else a folder name; the worker's own tool calls
  are a second chance. The candidates are `git worktree list` for the
  session's folder.
- The background list is read for one thing: a background worker that drops
  off it with no end frame reads **unknown**, never stopped.

## Not measured

- **A failed or killed subagent was not produced.** The statuses are read from
  the binary. `paused` is not treated as an end.
- **Stopping one worker.** The VS Code extension's `initialize` mentions a
  per-task stop affordance; it was not probed, and nothing here stops a worker.
- **A resumed session.** Whether `task_started` is re-sent for a subagent
  still running across a `--resume` was not tried. If it is not, the worker is
  simply not listed until it says something.
- **Nested subagents** (`spawn_depth` above 1).
