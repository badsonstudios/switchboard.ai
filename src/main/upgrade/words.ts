// What the upgrade puts in a session's message box (issue 2260). It is not sent:
// the user reads it there, sends it, changes it or throws it away. So it is
// written for both of them, the user first.
import { jobName } from '../pm/prompts';
import { UPGRADE_RELEASE } from '../../shared/upgrade';
import type { KeptNews, StartedBy } from '../../shared/started-sessions';
import type { Job, JobPause } from '../../shared/pm';
import type { MovedJob } from './boards';

const quoted = (s: string, max = 100): string => {
  const line = s.replace(/\s+/g, ' ').trim();
  return `"${line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line}"`;
};
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

const capital = (s: string): string => s[0].toUpperCase() + s.slice(1);

export interface Inherited {
  project: string;
  /** the names of the sessions that were PMs here too */
  from: ReadonlyMap<string, string>;
  jobs: readonly MovedJob[];
  past: number;
  /** ...the names of the ones that were in the middle of a turn */
  cutOff: readonly string[];
  /** jobs nobody goes on with before the PM does (`waitsForThePm`) */
  waiting: readonly Job[];
  /** jobs that are paused because another one was */
  stopped: readonly Job[];
  /** what holds all the work up now, if anything does */
  paused?: JobPause;
  /** reports for those sessions, which come to this one now */
  reports: number;
}

/** What a project's PM is told it inherited from the other PMs of its project. */
export function inheritedWords(i: Inherited): string {
  const names = [...i.from.values()].map((n) => quoted(n)).join(', ');
  const lines = [
    `Written by the update to Switchboard ${UPGRADE_RELEASE}, and not sent. A project has one PM now, and this session is the one ` +
      `of ${quoted(i.project)}. ${i.from.size === 1 ? 'Another session was' : 'Other sessions were'} PM here too: ${names}. ` +
      `${i.from.size === 1 ? 'It is a plain session' : 'They are plain sessions'} now, with the whole conversation. What came from ` +
      `${i.from.size === 1 ? 'it' : 'them'} to your board:`,
    '',
  ];
  for (const m of i.jobs) {
    const open = m.job.items.filter((x) => !x.ending);
    const how =
      m.job.items.length === 0
        ? 'no items yet'
        : `${count(m.job.items.length, 'item')}, ${open.length === 0 ? 'all of them ended' : `${open.length} not ended`}`;
    lines.push(
      `- ${capital(jobName(m.job))}, from ${quoted(i.from.get(m.from) ?? '')}: ${how}` +
        `${m.job.state === 'paused' ? ', paused' : ''}.`
    );
    for (const item of open) {
      const on = item.sessions.at(-1);
      if (on) lines.push(`  - ${item.id}, ${quoted(item.title, 60)}, is with the worker session ${quoted(on.name, 60)}.`);
    }
    for (const r of m.renamed) {
      lines.push(`  - Its item "${r.was}" is "${r.now}" here, because this board had a "${r.was}" already. The project's commands still get "${r.was}".`);
    }
  }
  if (i.past > 0) lines.push(`- ${count(i.past, 'finished job')}, in the list of finished jobs.`);
  if (i.reports > 0) lines.push(`- ${count(i.reports, 'report')} that had not been given to ${i.from.size === 1 ? 'it' : 'them'}. You get ${i.reports === 1 ? 'it' : 'them'} by yourself.`);
  if (i.cutOff.length > 0) {
    const one = i.cutOff.length === 1;
    lines.push(
      '',
      `${i.cutOff.map((n) => quoted(n)).join(', ')} ${one ? 'was' : 'were'} in the middle of a turn when Switchboard closed. ` +
        `Nobody goes on with ${one ? 'it' : 'those'}: how far it had come is at the end of ${one ? 'its' : 'their'} conversation.`
    );
  }
  if (i.paused) {
    const own = i.stopped.filter((j) => !i.jobs.some((m) => m.job.id === j.id));
    const names = i.stopped.map((j) => `${jobName(j)}${own.includes(j) ? ', your own' : ''}`);
    const one = names.length === 1;
    lines.push(
      '',
      'All the work of this project is paused, because a project has one Pause and work that came to your board was paused.' +
        `${names.length > 0 ? ` ${one ? 'This one was' : 'These were'} running, and ${one ? 'is' : 'are'} paused too now: ${names.join('; ')}.` : ''} ` +
        (i.paused.why === 'week'
          ? 'It goes on by itself when the weekly limit has reset, or when the user presses Resume the work.'
          : 'It goes on when the user presses Resume the work.')
    );
  }
  if (i.waiting.length > 0) {
    lines.push(
      '',
      `Nobody is at work on ${i.waiting.length === 1 ? 'this one. It waits' : 'these. They wait'} until this message is sent, or this session reads its board:`,
      ...i.waiting.map((j) => `- ${capital(jobName(j))}${j.items.length === 0 ? ', which has no items yet' : ''}`)
    );
  }
  lines.push('', 'Read the board with read_job, and carry on from there.');
  return lines.join('\n');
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
