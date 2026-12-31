// The PM session tools' argument names, words and caps (issue 2143).
//
// CONSTANT-ONLY, NO IMPORTS: the bus child imports this (the cap an agent is
// told must be the cap main enforces), and that process runs under plain Node.

/** `start_session`: the item the new worker session works on (PM sessions only). */
export const START_ITEM_ARG = 'item';
/** `start_session`: to do the item's work, or to review it. */
export const START_PURPOSE_ARG = 'purpose';

/** What a worker session was started to do with its item. */
export const WORKER_PURPOSES = ['work', 'review'] as const;
export type WorkerPurpose = (typeof WORKER_PURPOSES)[number];

export function isWorkerPurpose(v: unknown): v is WorkerPurpose {
  return typeof v === 'string' && (WORKER_PURPOSES as readonly string[]).includes(v);
}

/**
 * `set_item_stage` by the name a Claude session has it under: the CLI puts the
 * server's name in front of every MCP tool, and may list a tool by name only
 * until it is used. For words that leave the app (a line pasted into a skill)
 * the short name would match nothing the session can see.
 */
export const SET_STAGE_TOOL = 'set_item_stage';
export const SET_STAGE_TOOL_FULL = `mcp__switchboard__${SET_STAGE_TOOL}`;

/** How a finish command went, said by the session that ran it, only when switchboard asks (issue 2145). */
export const COMMAND_RESULT_TOOL = 'command_result';
export const COMMAND_RESULT_TOOL_FULL = `mcp__switchboard__${COMMAND_RESULT_TOOL}`;
export const COMMAND_OUTCOMES = ['done', 'needs_user'] as const;

/** A project's PM puts a job on its board (issue 2254): there is no form, the user's message is the job. */
export const START_JOB_TOOL = 'start_job';
export const UPDATE_JOB_TOOL = 'update_job';
/** `start_job`: what the user asked for, in the words they typed */
export const JOB_WORDS_ARG = 'words';
/** ...and what they said about this one job only; '' clears it */
export const JOB_INSTRUCTION_ARG = 'instruction';
/** a job by its number on the board */
export const JOB_ARG = 'job';
export const JOB_INSTRUCTION_MAX = 500;

/**
 * The job tools a session uses without a question to the user, also in Ask mode
 * (issue 2172, the owner's decision): each keeps the job record, and what one of
 * them can set going waits for the user's own words (`updateItem`). The ones
 * that start, end, write to or close a session are not here, and keep asking.
 *
 * The question was a guard too, so main refuses each of these for a caller it is
 * not meant for: `PmSessions` and `ProjectCommands` go by the caller's own token.
 */
export const NO_ASK_JOB_TOOLS = [SET_STAGE_TOOL, START_JOB_TOOL, UPDATE_JOB_TOOL, 'add_items', 'update_item', 'read_job', COMMAND_RESULT_TOOL] as const;
/** A PM merges an item's branch into its own (issue 2413). It changes files, so it asks, as the `git merge` it replaces did. */
export const MERGE_ITEM_TOOL = 'merge_item';
/** ...where it would not by itself, because the user said so. They see it in the question. */
export const USER_ASKED_ARG = 'user_asked';
export const COMMAND_OUTCOME_ARG = 'outcome';
export const COMMAND_REASON_ARG = 'reason';

export const ITEMS_ARG = 'items';
export const ITEM_ARG = 'item';
export const ITEM_ID_ARG = 'id';
export const ITEM_TITLE_ARG = 'title';
export const ITEM_LINK_ARG = 'link';
export const ITEM_STAGE_ARG = 'stage';
export const ITEM_PR_ARG = 'pr';
export const ITEM_NEEDS_YOU_ARG = 'needs_you';
export const ITEM_ENDING_ARG = 'ending';
export const ITEM_REASON_ARG = 'reason';
/** `read_job`: also hand back the playbook and the settings that apply. */
export const JOB_PLAYBOOK_ARG = 'playbook';

/** The three ways an item ends (GLOSSARY: Done, Failed, Cancelled). */
export const ITEM_ENDINGS = ['done', 'failed', 'cancelled'] as const;
export type ItemEndingKind = (typeof ITEM_ENDINGS)[number];

export function isItemEnding(v: unknown): v is ItemEndingKind {
  return typeof v === 'string' && (ITEM_ENDINGS as readonly string[]).includes(v);
}

/** The most items one job holds. */
export const JOB_ITEMS_MAX = 200;
export const ITEM_ID_MAX = 40;
export const ITEM_TITLE_MAX = 200;
export const ITEM_LINK_MAX = 500;
/** The longest reason an ending or a "needs you" keeps. */
export const ITEM_REASON_MAX = 500;

/** `update_job`: take over what Settings and the project's rules say now */
export const JOB_FOLLOW_ARG = 'follow_settings';

/**
 * What the PM is told once a job has finished, in `end_item`'s answer or by a
 * prompt (issue 2147). A report is about ONE job: `others` are open beside it.
 * `from`: this PM's name, when the project has several (issue 2353).
 */
export function reportAsk(name: string, others: boolean, from?: string): string {
  return (
    `Every item of ${name} has ended, so that job is finished. Write its final report for the user now, as your playbook ` +
    'says: what now works, in plain English, with the most important thing in the first line; then a numbered list of what ' +
    'to try and what they should see; then what failed or was cancelled and what waits for them. ' +
    (from ? `This project has several PMs, so say in it that it is from you, "${from}". ` : '') +
    (others
      ? 'Say which job it is about, and say nothing of the others: they get their own. Then go on with those.'
      : 'Then stop and wait. Your session stays open. More work from the user is a new job (start_job).')
  );
}
