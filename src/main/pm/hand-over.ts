// Hand to the PM… (issue 2259, DESIGN 5.40 part F): a plain session's
// conversation, as the message its user sends to a PM of the project.
//
// THE DOCUMENT IS THE ONE DISPATCH HANDS A DOC WRITER (`renderPackage`), with
// two differences. What stands above it is in the user's voice, because the
// user is who sends it: without that a PM reads a summary of another session,
// not new work, and no job starts. And what the user asked for LAST comes
// first: a talk turns into real work later on, and the package's "Goal" is only
// the first thing that was typed there, which may be done long ago.
//
// Both hold ONLY THE USER'S OWN WORDS (`OwnWords`): it is them the message says
// "I asked for this" about. What other sessions sent there is background, under
// a heading of its own.
//
// Pure, like the package: same conversation in, same text out.
import { neutraliseAtMentions } from '../../shared/at-mentions';
import { JOB_TEXT_MAX, type HandOver } from '../../shared/pm';
import { mentionLabel } from '../../shared/mention-prompt';
import { cleanSenderName, stripUnsafeControls } from '../../shared/sibling-message';
import {
  GOAL_CHAR_CAP,
  INSTRUCTION_CHAR_CAP,
  MAX_INSTRUCTIONS,
  TRUNCATION_MARKER_LEN,
  WITH_ANOTHER_AI,
  capText,
  earlierInstructions,
  estimateTokens,
  longMessageEnds,
  renderPackage,
  type ContextPackage,
  type PackageSection,
  type SectionId,
} from '../sessions/context-package';
import type { QueryResult, SessionSummary } from '../sessions/queries';

/** The longest briefing: the box of a PM that has not started sends `JOB_TEXT_MAX`, and the user may add to it. */
export const HAND_OVER_MAX = JOB_TEXT_MAX - 4_000;

/** How many of the newest messages say what the work is. The very last one can be "yes, do it". */
export const LAST_ASKED = 3;

const LAST = 'What I asked for last';
const FIRST = 'How it began';
const OTHERS = 'What other sessions sent there (background, not from me)';
/** how many of those, the newest */
const MAX_MESSAGES = 6;

function lead(pkg: ContextPackage, later: boolean, began: boolean): string {
  return [
    `This is new work from me. I began it in ${mentionLabel(cleanSenderName(pkg.session.name))}, and you take it over from here.`,
    '',
    (later
      ? `Start a job for it. The job is what I asked for last and what is not done yet: read "${LAST}", the newest at the ` +
        `bottom.${began ? ` "${FIRST}" is only the first thing I typed there, and it may be done long ago.` : ''}`
      : 'Start a job for it. The job is what stands under "Goal".') +
      ' Take my own words for it, or one line of yours when they do not say what the work is. The rest is background for you ' +
      'and for the worker sessions. First look at what is done already: the folder named below may hold changes that are ' +
      'not committed yet.',
  ].join('\n');
}

const section = (id: SectionId, title: string, text: string): PackageSection => ({
  id,
  title,
  text,
  tokens: estimateTokens(text),
  truncated: false,
});

const bullets = (asked: readonly string[], each: number): string[] =>
  asked.map((a) => `- ${capText(a, each).text.replace(/\n/g, '\n  ')}`);

/** What of the package is in the message. */
interface Kept {
  /** how many of the instructions between the first and the last ones, counted from the newest */
  between: number;
  /** how many of the messages of other sessions, the newest */
  messages: number;
  /** how much of the list of files */
  files: number;
  activity: boolean;
}

/**
 * What was asked for after the beginning. The first thing itself, when it is the
 * last that is known and the middle of the talk was not read: "Goal" would say
 * that nothing came after it.
 */
function askedOf(own: ContextPackage['own']): { asked: readonly string[]; began: boolean } {
  const alone = own?.fromStart && own.later.length === 0 && own.first !== undefined;
  return alone ? { asked: [own.first!], began: false } : { asked: own?.later ?? [], began: true };
}

function written(pkg: ContextPackage, keep: Kept): string {
  const { asked, began } = askedOf(pkg.own);
  const messages = pkg.own?.messages ?? [];
  const between = bullets(asked.slice(0, -LAST_ASKED), INSTRUCTION_CHAR_CAP);
  const dropped = between.length - keep.between;
  const leftOut = [...(dropped > 0 ? [earlierInstructions(dropped)] : [])];
  if (pkg.leftOut?.includes(WITH_ANOTHER_AI)) leftOut.push(WITH_ANOTHER_AI);
  if (pkg.own?.clipped) leftOut.push(longMessageEnds(pkg.own.clipped));
  const unsaid = messages.length - keep.messages;
  if (unsaid > 0) leftOut.push(`${unsaid} message${unsaid === 1 ? '' : 's'} of other sessions`);
  if (pkg.own?.fromStart) leftOut.push('anything I asked for between the beginning, where my words here are from, and that recent part');
  const sections: PackageSection[] = [];
  if (asked.length > 0) sections.push(section('instructions', LAST, bullets(asked.slice(-LAST_ASKED), GOAL_CHAR_CAP).join('\n')));
  for (const s of pkg.sections) {
    if (s.id === 'goal') {
      if (began) sections.push(section(s.id, asked.length > 0 ? FIRST : s.title, capText(pkg.own?.first ?? '', GOAL_CHAR_CAP).text));
    } else if (s.id === 'instructions') {
      if (keep.between > 0) sections.push(section(s.id, 'What I asked for in between', between.slice(-keep.between).join('\n')));
      if (keep.messages > 0) {
        const sent = messages.slice(-keep.messages).map((m) => `From ${mentionLabel(cleanSenderName(m.from))}: ${m.text}`);
        sections.push(section(s.id, OTHERS, bullets(sent, INSTRUCTION_CHAR_CAP).join('\n')));
      }
    } else if (s.id === 'files' && keep.files < s.text.length) {
      leftOut.push('part of the list of files');
      sections.push({ ...s, text: keep.files > 0 ? capText(s.text, keep.files).text : '…and more than fits here' });
    } else if (s.id === 'activity' && !keep.activity && s.text.trim() !== '') leftOut.push('the recent activity');
    else sections.push(s);
  }
  const tokens = sections.reduce((n, s) => n + estimateTokens(s.text), 0);
  const text = `${lead(pkg, asked.length > 0, began)}\n\n${renderPackage({ ...pkg, sections, tokens, leftOut })}`;
  // the same two passes a context block gets on its way to a message box, and
  // the line ends that box has: it is looked for there word for word
  return neutraliseAtMentions(stripUnsafeControls(text.replace(/\r\n?/g, '\n'))).text.trimEnd();
}

/**
 * The message, never longer than `HAND_OVER_MAX`, with everything the user
 * asked for while there is room. What a PM needs least goes first, and the text
 * says that it is gone: the last turns word for word; then what other sessions
 * sent; then the oldest instructions, down to as many as the package has; then the end of the list of
 * files, which the folder can tell it; then the rest of the older instructions.
 * What was asked for last always stays.
 */
export function handOverText(pkg: ContextPackage): string {
  const { asked } = askedOf(pkg.own);
  const olderThanLast = Math.max(0, asked.length - LAST_ASKED);
  const files = pkg.sections.find((s) => s.id === 'files')?.text.length ?? 0;
  const messages = Math.min(pkg.own?.messages.length ?? 0, MAX_MESSAGES);
  const keep: Kept = { between: olderThanLast, messages, files, activity: true };
  let text = written(pkg, keep);
  const over = (): number => text.length - HAND_OVER_MAX;
  const again = (): void => void (text = written(pkg, keep));

  /** drops the oldest ones, as many as the excess takes, and never below `floor` */
  const dropOlder = (floor: number): void => {
    const lines = bullets(asked.slice(0, olderThanLast), INSTRUCTION_CHAR_CAP);
    while (over() > 0 && keep.between > floor) {
      for (let gone = 0; gone < over() && keep.between > floor; keep.between--) gone += lines[lines.length - keep.between].length + 1;
      again();
    }
  };
  if (over() > 0) {
    keep.activity = false;
    again();
  }
  if (over() > 0) {
    keep.messages = 0;
    again();
  }
  dropOlder(Math.min(olderThanLast, MAX_INSTRUCTIONS - LAST_ASKED));
  while (over() > 0 && keep.files > 0) {
    keep.files = Math.max(0, keep.files - over() - TRUNCATION_MARKER_LEN);
    again();
  }
  dropOlder(0);
  return over() <= 0 ? text : capText(text, HAND_OVER_MAX - TRUNCATION_MARKER_LEN).text;
}

export interface HandOverDeps {
  queries: {
    resolve(ref: string): QueryResult<SessionSummary>;
    sessionContext(ref: string): QueryResult<ContextPackage>;
  };
}

/** `pm:handOver`: the message for the PM, or why there is none. */
export function handOver(deps: HandOverDeps, ref: string): HandOver {
  const session = deps.queries.resolve(ref);
  if (!session.ok) return { ok: false, reason: 'gone' };
  const built = deps.queries.sessionContext(session.value.id);
  if (!built.ok) return { ok: false, reason: 'gone' };
  // whatever AI it runs on: the question is whether there is anything to read
  if (built.value.coverage === 'unreadable') return { ok: false, reason: 'unreadable' };
  const all = built.value.coverage === 'whole' && !built.value.own?.clipped;
  // the user has asked for nothing there, so there is nothing to take over
  if (all && built.value.sections.every((s) => s.text.trim() === '')) return { ok: false, reason: 'empty' };
  // ...or something was sent there, and none of it is the user's to pass on as their own
  // (of a talk that was not read whole, only that none of it was found)
  if (!built.value.own?.typed) return { ok: false, reason: all ? 'notTyped' : 'notFound' };
  return { ok: true, text: handOverText(built.value) };
}
