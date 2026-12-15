// A sent message's mentions, as chips (issue 1705) — the parsing half.
//
// When a draft mentions another session, the send carries a brief on that
// session ahead of the prose, and the mention itself is rewritten from
// `@TradingApp` to `"TradingApp" (session)` (`shared/mention-prompt.ts`: the
// CLI would read `@TradingApp` as a file). The Feed already folds the brief
// (#830). This finds the rewritten mentions in the prose, so the message can
// draw each one as a chip that goes to the session.
//
// ── WHAT MAY BECOME A CHIP: THE FORGERY RULE ───────────────────────────────
//
// Only a mention of a session that has a VERIFIED brief on the same message.
// The briefs are the ranges main put on the block (`FeedBlockDto.context`),
// and main puts one there only for a marker this app minted
// (`main/feed/context-refs.ts`). So a message with no verified brief has no
// chips at all, whatever it says: `"TradingApp" (session)` typed by hand, or
// pasted in from somewhere else, stays the plain text it is. The renderer
// decides nothing about trust here; it only reads main's answer.
//
// A message that does have a brief on TradingApp turns every
// `"TradingApp" (session)` in its prose into a chip for TradingApp. That is
// the same session the app verified, so a typed copy of the label points
// where the real one does and hides nothing.
//
// The name on a chip is untrusted text. It is returned as a string, and the
// chip renders it as text.
import { CONTEXT_REF_LENGTH, type ContextSection } from '../../../shared/injected-context';
import { sameSessionName } from './session-link';

/** One verified brief on a sent message: who it is about. */
export interface MentionBrief {
  /** the section's ref — unique per section, a stable React key */
  ref: string;
  /** the session's name as the brief's marker carries it */
  name: string;
  /** the live session id the brief was written about, when its marker says */
  liveId?: string;
}

/** A piece of the prose: the user's words, or one rewritten mention. */
export type MentionPart =
  | { kind: 'text'; text: string; at: number }
  | {
      kind: 'mention';
      /** exactly what was sent, `"TradingApp" (session)` */
      sent: string;
      /** the name as the user typed it after the `@` (the brief's name when they typed the id) */
      name: string;
      /** the brief this mention's chip is for */
      brief: MentionBrief;
      at: number;
    };

/**
 * The opening marker's session id, read off the START of a verified range.
 *
 * Anchored at the range's first character and nowhere else: main has already
 * said this range is a minted section (so it begins with the opening marker),
 * and this only reads the id out of it. `shared/injected-context.ts` writes
 * the line; the shape here must match `contextOpenMarker`.
 */
const OPEN_LINE = new RegExp(
  `^\\[Context [0-9a-f]{${CONTEXT_REF_LENGTH}} from another switchboard session, ` +
    `"[^"]*" \\(session id ([^)\\r\\n]*)\\)\\.`
);

/** The verified briefs on a sent message, in order. */
export function mentionBriefs(full: string, sections: readonly ContextSection[] | undefined): MentionBrief[] {
  if (sections === undefined || sections.length === 0) return [];
  return sections.map((s) => {
    const id = OPEN_LINE.exec(full.slice(s.start, s.end))?.[1]?.trim();
    return { ref: s.ref, name: s.name, ...(id ? { liveId: id } : {}) };
  });
}

/**
 * A rewritten mention in the prose: `mentionLabel`'s shape. One line, bounded,
 * and no quote inside the name — a name with a quote in it is not one this
 * can match safely, and it stays text.
 */
const SENT_MENTION = /"([^"\r\n]{1,200})" \(session\)/g;

/**
 * Split the prose into the user's words and the mentions that get a chip.
 * NULL when nothing in it becomes a chip, which is every message without a
 * verified brief — the caller then draws the prose exactly as before.
 */
export function mentionParts(prose: string, briefs: readonly MentionBrief[]): MentionPart[] | null {
  if (briefs.length === 0 || prose === '') return null;
  const parts: MentionPart[] = [];
  let at = 0;
  for (const m of prose.matchAll(SENT_MENTION)) {
    const typed = m[1];
    const start = m.index;
    if (typed === undefined || start === undefined) continue;
    // By name, or by the session's ID: `@<id>` is how a mention names one of
    // two sessions that share a title, and its brief carries that id. The id
    // is read off the verified range, so matching it is as safe as the name.
    const byId = briefs.find((b) => b.liveId !== undefined && b.liveId === typed);
    const brief = byId ?? briefs.find((b) => sameSessionName(b.name, typed));
    if (brief === undefined) continue;
    if (start > at) parts.push({ kind: 'text', text: prose.slice(at, start), at });
    // an id is no name to show: the chip says the session's name instead
    parts.push({ kind: 'mention', sent: m[0], name: byId ? brief.name : typed, brief, at: start });
    at = start + m[0].length;
  }
  if (parts.length === 0) return null;
  if (at < prose.length) parts.push({ kind: 'text', text: prose.slice(at), at });
  return parts;
}

/**
 * The prose as the chips read it: each chipped mention as the session's bare
 * name. For places that can only hold text — the one-line header of a folded
 * prompt, which is itself a button and cannot hold a chip.
 */
export function mentionsAsNames(prose: string, briefs: readonly MentionBrief[]): string {
  const parts = mentionParts(prose, briefs);
  if (parts === null) return prose;
  return parts.map((p) => (p.kind === 'text' ? p.text : p.name)).join('');
}
