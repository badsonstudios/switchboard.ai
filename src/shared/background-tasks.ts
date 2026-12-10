// A session's BACKGROUND work, as its engine lists it (#1752).
//
// Claude's `system:background_tasks_changed` re-sends the whole list of live
// background tasks whenever it changes: a `Bash` run in the background, a
// `Monitor`, a backgrounded subagent. Measured in
// `spike/findings/1752-background-tasks.md`. A pending `ScheduleWakeup` is NOT
// in it (nothing is sent while one is pending), so it is not here either.
//
// What the window needs from each entry: what to call it (the CLI's own
// `description`, which the model wrote when it started the work) and how long
// it has been running. Crosses main -> renderer on `sessions:background`.

/** One background task, as main hands it to the window. */
export interface BackgroundTask {
  /** the engine's task id */
  id: string;
  /** the engine's task type (`local_bash`, `local_agent`, ...), for the log and the specs */
  kind: string;
  /** what the task is, in the engine's words: what the tooltip and the note say */
  description: string;
  /**
   * When it started, epoch ms: the engine's `start_time` when it sent one,
   * else when main first saw the task listed.
   */
  startedAt: number;
}

/** `sessions:background`: a card's background list changed. Empty = nothing is running. */
export interface BackgroundTasksChange {
  cardId: string;
  tasks: BackgroundTask[];
}

/** The longest description kept. A note line, not a log. */
export const BACKGROUND_DESCRIPTION_MAX = 200;
