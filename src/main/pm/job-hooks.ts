// The two moments a project's own commands run in a job (issue 2147): when an
// item is Done, and when the whole job has finished. Issue 2145 plugs the
// commands in; until then nothing is, and both moments pass at once.
//
// WHAT IS PROMISED TO WHOEVER PLUGS IN
//
//  * `finishItem` runs once, after the item is recorded as Done and BEFORE any
//    of its sessions is closed or its worktree removed. It may take as long as
//    it needs. Not ok (or a throw): the item needs the user, with `needsYou` as
//    the reason, and nothing is closed until the PM session clears that. It is
//    NOT run again then: whoever put it right has done what it should have.
//  * It does not run for Failed or Cancelled: there is no finished work.
//  * `wrapUpJob` runs once each time a job finishes, after the last item's
//    finish command and BEFORE the PM session is asked for its final report.
//    Not ok: the report is asked for all the same, and told what went wrong.
//  * `undefined` back means "there is no command for this one", and must be
//    decided without waiting.
//  * An app that is quit while one runs does not run it again. The item needs
//    the user; the report is asked for once the PM session is back.
import type { ItemSession, Job, JobItem } from '../../shared/pm';

export type HookResult = { ok: true } | { ok: false; needsYou: string };

export interface PmHooks {
  /** `worker`: the session that did the work; its card is still open */
  finishItem?(ctx: { pmCard: string; job: Job; item: JobItem; worker?: ItemSession }): Promise<HookResult> | undefined;
  wrapUpJob?(ctx: { pmCard: string; job: Job }): Promise<HookResult> | undefined;
}
