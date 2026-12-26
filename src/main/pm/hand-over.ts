// Hand to the PM… (issue 2259, DESIGN 5.40 part F): a plain session's
// conversation, as the message its user sends to the project's PM.
//
// THE DOCUMENT IS THE ONE DISPATCH HANDS A DOC WRITER (`renderPackage`): the
// goal, what the user asked for along the way, the files touched. What stands
// above it is in the user's voice, because the user is who sends it: without
// that a PM reads a summary of another session, not new work, and no job starts.
//
// Pure, like the package: same conversation in, same text out.
import { neutraliseAtMentions } from '../../shared/at-mentions';
import { JOB_TEXT_MAX, type HandOver } from '../../shared/pm';
import { mentionLabel } from '../../shared/mention-prompt';
import { cleanSenderName, stripUnsafeControls } from '../../shared/sibling-message';
import {
  TRUNCATION_MARKER_LEN,
  capText,
  estimateTokens,
  renderPackage,
  type ContextPackage,
  type PackageSection,
} from '../sessions/context-package';
import type { QueryResult, SessionSummary } from '../sessions/queries';

/** The longest briefing: the box of a PM that has not started sends `JOB_TEXT_MAX`, and the user may add to it. */
export const HAND_OVER_MAX = JOB_TEXT_MAX - 4_000;

// the goal is the first thing typed there, and that can be as little as "do it."
function lead(pkg: ContextPackage): string {
  return [
    `This is new work from me. I began it in ${mentionLabel(cleanSenderName(pkg.session.name))}, and you take it over from here.`,
    '',
    'Start a job for it. The words of the job are what stands under "Goal", or one line of your own when that does not ' +
      'say what the work is. The rest is background for you and for the worker sessions. First look at what is done ' +
      'already: the folder named below may hold changes that are not committed yet.',
  ].join('\n');
}

function written(pkg: ContextPackage): string {
  const tokens = pkg.sections.reduce((n, s) => n + s.tokens, 0);
  // the same two passes a context block gets on its way to a message box
  return neutraliseAtMentions(stripUnsafeControls(`${lead(pkg)}\n\n${renderPackage({ ...pkg, tokens })}`)).text.trimEnd();
}

/**
 * The message, never longer than `HAND_OVER_MAX`. The package has a limit for
 * each part and none for the whole. What a PM needs least goes first: the last
 * turns word for word, then the end of the list of files.
 */
export function handOverText(pkg: ContextPackage): string {
  let now = pkg;
  let text = written(now);
  if (text.length <= HAND_OVER_MAX) return text;
  now = { ...pkg, sections: pkg.sections.filter((s) => s.id !== 'activity') };
  text = written(now);
  const files = pkg.sections.find((s) => s.id === 'files')?.text.trim() ?? '';
  for (let keep = files.length; text.length > HAND_OVER_MAX && keep > 0; ) {
    keep = Math.max(0, keep - (text.length - HAND_OVER_MAX) - TRUNCATION_MARKER_LEN);
    const shorter = keep > 0 ? capText(files, keep).text : '…and more than fits here';
    now = {
      ...now,
      sections: now.sections.map(
        (s): PackageSection => (s.id === 'files' ? { ...s, text: shorter, tokens: estimateTokens(shorter), truncated: true } : s)
      ),
    };
    text = written(now);
  }
  return text.length <= HAND_OVER_MAX ? text : capText(text, HAND_OVER_MAX - TRUNCATION_MARKER_LEN).text;
}

export interface HandOverDeps {
  queries: {
    resolve(ref: string): QueryResult<SessionSummary>;
    sessionContext(ref: string): QueryResult<ContextPackage>;
  };
  /** the one AI whose conversations can be read */
  readable(providerId: string): boolean;
  aiName(providerId: string): string | undefined;
}

/** `pm:handOver`: the message for the PM, or why there is none. */
export function handOver(deps: HandOverDeps, ref: string): HandOver {
  const session = deps.queries.resolve(ref);
  if (!session.ok) return { ok: false, reason: 'gone' };
  const { id, providerId } = session.value;
  if (!deps.readable(providerId)) return { ok: false, reason: 'other-ai', ai: deps.aiName(providerId) ?? providerId };
  const built = deps.queries.sessionContext(id);
  if (!built.ok) return { ok: false, reason: 'gone' };
  if (built.value.coverage === 'unreadable') return { ok: false, reason: 'unreadable' };
  // the user has asked for nothing there, so there is nothing to take over
  if (built.value.sections.every((s) => s.text.trim() === '')) return { ok: false, reason: 'empty' };
  return { ok: true, text: handOverText(built.value) };
}
