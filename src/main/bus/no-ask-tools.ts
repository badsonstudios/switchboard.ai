// The bus tools an AI may run without asking the user, for every AI (it was
// Claude's own list until issue 2430).
import { NO_ASK_JOB_TOOLS } from '../../shared/pm-tools';
import { OLD_REPORT_TOOL, REPORT_TOOL } from '../../shared/started-sessions';

/**
 * The bus tools a session may run without asking. The two note tools (#1544)
 * only write the caller's own note. `report_to_pm` (#1844) is a
 * started session's one report: it changes nothing on disk, switchboard itself
 * refuses it for a session nobody started, and a prompt for it is a report
 * that never arrives when the user is away (a started session begins in ask,
 * and an unanswered request is declined after five minutes). The job tools
 * (issue 2172) keep the job record, and main refuses them for a session
 * they are not meant for. Every session gets the whole list: a session
 * can become a PM session while it runs, and this is read when it starts.
 *
 * `start_session` IS NOT HERE, on purpose: it starts work the user pays for, so
 * it stays a question.
 */
export const NO_ASK_TOOLS = ['set_session_note', 'set_waiting_note', REPORT_TOOL, OLD_REPORT_TOOL, ...NO_ASK_JOB_TOOLS] as const;
