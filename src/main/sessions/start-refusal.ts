// What a session is told that tried to start another one and may not (issue
// 2258): only a project's PM starts worker sessions.
//
// AN AI READS THIS, AND SO DOES THE USER, in the row of the call. So it says who
// does start them, by name, and what can be done instead. The bus puts "No
// session was started: " in front of it and nothing behind it.
import { cleanSenderName } from '../../shared/sibling-message';

export interface NotAPm {
  /** the project the session is in and what its PMs are called, which can be none; null = in no project; absent = not known */
  project?: { pms: readonly string[] } | null;
  /** it IS a PM, its project's or not, but runs on another AI for now, where it has no part in a board */
  onOtherAi?: boolean;
  /** its card has "Hand to the PM…" (issue 2259), and its conversation can be read for it */
  handOver?: boolean;
  /** it was started by another session itself */
  started: boolean;
  /** how many sessions it started before only a PM could, that are still there */
  earlier: number;
  /** how many of those have not reported yet */
  owing: number;
}

/** `"A", "B" and "C"` */
const named = (names: readonly string[]): string => {
  const q = names.map((n) => `"${n}"`);
  return q.length < 2 ? q.join('') : `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}`;
};

export function notAPmWords(c: NotAPm): string {
  if (c.onOtherAi) {
    return 'only a PM that runs on Claude starts worker sessions, and this PM is on another AI now. Tell the user: once it is back on Claude, it can start them again';
  }
  const why = c.started ? 'this session was started by another one itself' : 'this session is not a PM';
  const pms = (c.project?.pms ?? []).map(cleanSenderName).filter((n) => n !== '');
  // the user closed or changed them all: nobody to give the work to until they add one
  const none = !!c.project && pms.length === 0;
  const who =
    c.project === null
      ? 'It is in no project, so there is no PM to give the work to either.'
      : none
        ? 'This project has no PM now.'
        : pms.length === 1
          ? `This project's PM is "${pms[0]}".`
          : pms.length > 1
            ? `This project's PMs are ${named(pms)}.`
            : '';
  const handOver =
    pms.length > 0 && c.handOver
      ? ' ("Hand to the PM…" in this session\'s menu puts a briefing of this conversation in the PM\'s message box)'
      : '';
  const instead = c.started
    ? 'Do the work here, or say at the end what else needs a session of its own'
    : 'Do the work here, or tell the user what needs a session of its own. The user can ' +
      (c.project === null
        ? "start one, use Dispatch in this session's menu, or open this folder's repository as a project, which gives it a PM"
        : none
          ? "add a PM with \"+ PM…\" in the project's menu, start a session, or use Dispatch in this session's menu"
          : `give it to ${pms.length > 1 ? 'one of them' : 'the PM'}${handOver}, start a session, or use Dispatch in this session's menu`);
  const one = c.earlier === 1;
  const report = one ? '. Its report still comes to you' : '. The reports still to come reach you as before';
  const earlier =
    c.earlier === 0
      ? ''
      : (one
          ? '. The session you started before stays yours: you can still write to it and close it'
          : `. The ${c.earlier} sessions you started before stay yours: you can still write to them and close them`) +
        (c.owing > 0 ? report : '');
  return [`only a PM starts worker sessions, and ${why}.`, who, `${instead}${earlier}.`].filter(Boolean).join(' ');
}
