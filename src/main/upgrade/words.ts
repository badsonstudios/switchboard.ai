// What the upgrade puts in a session's message box (issues 2260 and 2356). It is
// not sent: the user reads it there, sends it, changes it or throws it away. So it
// is written for both of them, the user first.
import { jobName } from '../pm/prompts';
import { UPGRADE_RELEASE } from '../../shared/upgrade';
import type { KeptNews, StartedBy } from '../../shared/started-sessions';
import type { Job } from '../../shared/pm';

const quoted = (s: string, max = 100): string => {
  const line = s.replace(/\s+/g, ' ').trim();
  return `"${line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line}"`;
};
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);

/** The text 0.9.0 put in a PM's box about the PMs it had stepped back begins and ends so (issue 2260). */
const INHERITED_FROM = 'Written by the update to Switchboard 0.9.0, and not sent. A project has one PM now, and this session is the one of ';
const INHERITED_TO = 'Read the board with read_job, and carry on from there.';
/** ...and has these lines in between, each whole. A line that is none of them is somebody's own. */
const INHERITED_LINES = [
  /^".*"\. (Another session was|Other sessions were) PM here too: ".*"\. (It is a plain session|They are plain sessions) now, with the whole conversation\. What came from (it|them) to your board:$/,
  /^- (The job|Job \d+ \(".*"\)), from ".*": (no items yet|\d+ items?, (all of them ended|\d+ not ended))(, paused)?\.$/,
  /^ {2}- .+, ".*", is with the worker session ".*"\.$/,
  /^ {2}- Its item ".*" is ".*" here, because this board had a ".*" already\. The project's commands still get ".*"\.$/,
  /^- \d+ finished jobs?, in the list of finished jobs\.$/,
  /^- \d+ reports? that had not been given to (it|them)\. You get (it|them) by yourself\.$/,
  /^".*" (was|were) in the middle of a turn when Switchboard closed\. Nobody goes on with (it: how far it had come is at the end of its|those: how far it had come is at the end of their) conversation\.$/,
  /^All the work of this project is paused, because a project has one Pause and work that came to your board was paused\. .*It goes on (by itself when the weekly limit has reset, or )?when the user presses Resume the work\.$/,
  /^Nobody is at work on (this one\. It waits|these\. They wait) until this message is sent, or this session reads its board:$/,
  /^- (The job|Job \d+ \(".*"\))(, which has no items yet)?$/,
  /^$/,
];

/**
 * A message box without the text of 0.9.0 about what this PM inherited, which is
 * not true any more. undefined = it is not in there as that version wrote it: it
 * was sent, thrown away or changed, and the box is the user's.
 */
export function withoutInherited(box: string): string | undefined {
  const from = box.indexOf(INHERITED_FROM);
  const to = box.indexOf(INHERITED_TO, from);
  if (from < 0 || to < 0) return undefined;
  const lines = box.slice(from + INHERITED_FROM.length, to).split('\n');
  if (!lines.every((l) => INHERITED_LINES.some((known) => known.test(l)))) return undefined;
  return [box.slice(0, from).trimEnd(), box.slice(to + INHERITED_TO.length).trimStart()].filter((t) => t !== '').join('\n\n');
}

const NOT_SENT = `Written by the update to Switchboard ${UPGRADE_RELEASE}, and not sent.`;
const isJobOpen = (j: Job): boolean => j.state !== 'finished';

/** A job and what is under way in it, for a list. */
function jobLines(job: Job, more = ''): string[] {
  const open = job.items.filter((x) => !x.ending);
  const how = job.items.length === 0 ? 'no items yet' : `${count(job.items.length, 'item')}, ${open.length === 0 ? 'all of them ended' : `${open.length} not ended`}`;
  return [
    `- ${capital(jobName(job))}${more}: ${how}${job.state === 'paused' ? ', paused' : ''}.`,
    ...open.flatMap((item) => {
      const on = item.sessions.at(-1);
      return on ? [`  - ${item.id}, ${quoted(item.title, 60)}, is with the worker session ${quoted(on.name, 60)}.`] : [];
    }),
  ];
}

export interface GivenBack {
  project?: string;
  /** the PMs that had its work since 0.9.0 */
  by: readonly string[];
  /** ...the ones that were in the middle of a turn on a job of this one */
  cutOff: readonly string[];
  /** its jobs that are not over */
  jobs: readonly Job[];
  /** jobs nobody goes on with before this PM does */
  waiting: readonly Job[];
  /** reports that nobody has been given yet, which come to it */
  reports: number;
}

/** What a session is told that is a PM again, when it has work: its conversation knows nothing of 0.9.0. */
export function givenBackWords(g: GivenBack): string {
  const by = g.by.map((n) => quoted(n)).join(', ');
  const lines = [
    `${NOT_SENT} The update to 0.9.0 had made this session a plain one, and given its work to ${by}. It is a PM${g.project === undefined ? '' : ` of ${quoted(g.project)}`} ` +
      'again, with a board of its own, and its work is back as it stands now:',
    '',
    ...g.jobs.flatMap((j) => jobLines(j)),
  ];
  if (g.reports > 0) lines.push(`- ${count(g.reports, 'report')} that nobody had been given yet. You get ${g.reports === 1 ? 'it' : 'them'} by yourself.`);
  lines.push('', `What your worker sessions reported in the meantime went to ${by}. It is in their own conversations too.`);
  if (g.cutOff.length > 0) {
    lines.push(
      '',
      `${g.cutOff.map((n) => quoted(n)).join(', ')} ${g.cutOff.length === 1 ? 'was' : 'were'} in the middle of a turn on this work when Switchboard closed. That turn does not go on.`
    );
  }
  if (g.jobs.some((j) => j.state === 'paused')) {
    lines.push('', 'Paused work goes on when the user presses Resume the work on your board. Work that is paused for the weekly limit also goes on by itself when that has reset.');
  }
  if (g.waiting.length > 0) {
    lines.push(
      '',
      `Nobody is at work on ${g.waiting.length === 1 ? 'this one. It waits' : 'these. They wait'} until this message is sent, or this session reads its board:`,
      ...g.waiting.map((j) => `- ${capital(jobName(j))}${j.items.length === 0 ? ', which has no items yet' : ''}`)
    );
  }
  lines.push('', 'Read the board with read_job, and carry on from there.');
  return lines.join('\n');
}

export interface LeftThere {
  project?: string;
  /** the PMs that have them */
  by: readonly string[];
  jobs: readonly Job[];
}

/** What a session is told that is a PM again on another AI: its work stays with the PM on Claude. It has no tools of a PM, so it is for the user. */
export function leftThereWords(l: LeftThere): string {
  const by = l.by.map((n) => quoted(n)).join(', ');
  return [
    `${NOT_SENT} The update to 0.9.0 had made this session a plain one, and given its work to ${by}. It is a PM${l.project === undefined ? '' : ` of ${quoted(l.project)}`} ` +
      `again. It does not run on Claude, and a PM on another AI cannot start work yet. So what is not finished stays on the board of ${by}, which goes on with it:`,
    '',
    ...l.jobs.flatMap((j) => jobLines(j)),
    '',
    'There is nothing to do here.',
  ].join('\n');
}

/** ...when the words for a session are more than its message box keeps. */
export const wordsInFile = (file: string): string => `${NOT_SENT} What it has to say here is too long for this box. All of it is in this file:\n${file}`;

export interface HandedOver {
  /** the sessions that are PMs again, and which of its jobs went back to each */
  to: readonly { name: string; jobs: readonly Job[]; past: number }[];
  /** jobs of sessions that are closed: they stay with it */
  stays: readonly Job[];
  /** ...and of PMs on another AI, which cannot go on with them */
  otherAi: readonly Job[];
  /** 0.9.0's own text about all this is still in the box as it was, so nothing of it was ever said */
  unsaid: boolean;
}

/** What the PM is told that had the work of the others since 0.9.0. undefined = there is nothing it has to know. */
export function handedOverWords(h: HandedOver): string | undefined {
  const lines: string[] = [];
  if (!h.unsaid && h.to.length > 0) {
    lines.push(
      `A project can have several PMs again, each with a board of its own. ${h.to.length === 1 ? 'This session is' : 'These sessions are'} PM again, ` +
        `and the work that came from ${h.to.length === 1 ? 'it' : 'them'} went back. It is not on your board any more, and its worker sessions do not report to you:`,
      '',
      ...h.to.flatMap((t) => [
        `- ${quoted(t.name)}: ${t.jobs.length + t.past === 0 ? 'it had no jobs' : [...t.jobs.map((j) => jobName(j)), ...(t.past > 0 ? [count(t.past, 'finished job')] : [])].join('; ')}.`,
      ])
    );
  }
  const staying = (jobs: readonly Job[], from: string): void => {
    const open = jobs.filter(isJobOpen);
    if (open.length === 0) return;
    lines.push(
      ...(lines.length > 0 ? [''] : []),
      `${open.length === 1 ? 'This job on your board is' : 'These jobs on your board are'} from ${from}, so ${open.length === 1 ? 'it stays' : 'they stay'} with you:`,
      '',
      ...open.flatMap((j) => jobLines(j))
    );
  };
  staying(h.stays, 'a session that was a PM here and is closed now');
  staying(h.otherAi, 'a PM on another AI, which cannot go on with it yet');
  if (lines.length === 0) return undefined;
  return [`${NOT_SENT} ${lines[0]}`, ...lines.slice(1), '', 'Read the board with read_job before you go on.'].join('\n');
}

export interface Owed {
  /** sessions it started whose report it was never given */
  reports: { name: string; reported?: StartedBy['reported']; text: string }[];
  /** ...that had not reported */
  unreported: { name: string }[];
  /** ...that were closed before they had */
  closed: Pick<KeptNews, 'name' | 'byUser'>[];
}

/** What a plain session is told of the sessions it had started. */
export function owedWords(o: Owed): string {
  const lines = [
    `Written by the update to Switchboard ${UPGRADE_RELEASE}, and not sent. Only a project's PM starts sessions now, so the sessions ` +
      'this one had started stand by themselves and do not report here any more.',
  ];
  if (o.unreported.length > 0) {
    lines.push(
      '',
      `${o.unreported.length === 1 ? 'This one' : 'These'} had not reported yet. What ${o.unreported.length === 1 ? 'it has' : 'they have'} to say ` +
        `is in ${o.unreported.length === 1 ? 'its' : 'their'} own conversation:`,
      ...o.unreported.map((s) => `- ${quoted(s.name)}`)
    );
  }
  if (o.closed.length > 0) {
    lines.push('', 'Closed without a report:', ...o.closed.map((s) => `- ${quoted(s.name)}${s.byUser ? ', by the user' : ''}`));
  }
  for (const r of o.reports) {
    lines.push('', `Report from ${quoted(r.name)}${r.reported ? ` (${r.reported})` : ''}, which this session had not been given:`, r.text.trim());
  }
  return lines.join('\n');
}

/** ...when that is more than a message box keeps. */
export function owedInFile(file: string, o: Owed): string {
  return (
    `Written by the update to Switchboard ${UPGRADE_RELEASE}, and not sent. The sessions this one had started do not report here any more. ` +
    `What was still to come from them (${count(o.reports.length, 'report')}, ${count(o.unreported.length + o.closed.length, 'session')} without one) ` +
    `is too long for this box. All of it is in this file:\n${file}`
  );
}
