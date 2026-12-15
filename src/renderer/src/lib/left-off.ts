// "New since you last looked" (issue 1871): where you stopped reading a
// session, and where the line goes when you come back to it.
//
// THE RULES, which the hook (`use-left-off.tsx`) only wires up:
//
//   * You are LOOKING at a session while its view is on screen, its card is
//     the one in front (or it is popped out), and its window has the focus.
//     The #1219 rule in `seen.ts` says the same thing: visible is not seen.
//   * When you stop looking, the newest block is remembered. That is the
//     "last seen" position: a block seq, in memory only, per session.
//   * When you look again, the line goes above the first block newer than
//     it that the view draws. Nothing newer drawn, nothing drawn at all.
//   * A line you have not read yet is kept when you leave again: the next
//     return draws it at the OLDER point, not at wherever you left this time.
//
// Seqs belong to one stream: a reset (`/clear`, a rebind) starts them again
// from 1, so the hook forgets the session's entry then.

/** The fields of a feed block this needs. */
export interface LeftOffBlock {
  seq: number;
}

/**
 * Where the line is drawn, or null for no line.
 *
 * `before`: above block `seq` (and above its captions).
 * `fold`: the first new block is folded away, inside a burst fold or a
 * folded reply, and block `seq` is the row that stands for it. The line goes
 * directly above that fold's row; nothing is unfolded for it.
 */
export type LeftOffPlace = { seq: number; at: 'before' | 'fold' } | null;

/** The newest seq in a list, or null for an empty one. */
export function newestSeq(blocks: readonly LeftOffBlock[]): number | null {
  let max: number | null = null;
  for (const b of blocks) if (max === null || b.seq > max) max = b.seq;
  return max;
}

/**
 * Where the line goes.
 *
 * `visible` is what the verbosity filter left (before any folding) and
 * `rendered` is what the view actually draws, both in seq order. The first
 * NEW block is looked for in `visible`, so content the current verbosity hides
 * draws no line: from where the reader sits, nothing new arrived.
 */
export function placeLeftOff(
  leftAt: number | null,
  visible: readonly LeftOffBlock[],
  rendered: readonly LeftOffBlock[],
  upTo: number = Infinity
): LeftOffPlace {
  if (leftAt === null) return null;
  // `upTo`: the newest block when you came back. Something you watch arrive
  // AFTER that is not news, even if everything before it was hidden (review).
  const first = visible.find((b) => b.seq > leftAt && b.seq <= upTo);
  if (!first) return null;
  if (rendered.some((b) => b.seq === first.seq)) return { seq: first.seq, at: 'before' };
  // Folded away. The row standing for it is the last drawn block before it:
  // a shut burst fold's head, or the prompt whose reply is folded.
  let holder: LeftOffBlock | null = null;
  for (const b of rendered) {
    if (b.seq < first.seq) holder = b;
    else break;
  }
  if (holder) return { seq: holder.seq, at: 'fold' };
  // Nothing drawn before it (cannot happen with today's folds, which always
  // draw a head): the first block drawn after it is the honest next best.
  const after = rendered.find((b) => b.seq > first.seq);
  return after ? { seq: after.seq, at: 'before' } : null;
}

/**
 * What to remember when you stop looking: the unread line if one is still
 * up, so it is not lost, otherwise the newest block. Null when there is
 * nothing to remember (an empty conversation has no position to come back to).
 */
export function leftAtOnLeave(marker: number | null, blocks: readonly LeftOffBlock[]): number | null {
  if (marker !== null) return marker;
  return newestSeq(blocks);
}

/**
 * Is there anything newer than `leftAt`? Decides whether a return draws a
 * line at all.
 */
export function arrivedSince(leftAt: number | null, blocks: readonly LeftOffBlock[]): boolean {
  if (leftAt === null) return false;
  const newest = newestSeq(blocks);
  return newest !== null && newest > leftAt;
}

/**
 * Where the reader is put by "Where I left off": the line a quarter of the
 * way down the view, so the last thing they read is still on screen above it.
 * Clamped at the top; the browser clamps the bottom.
 */
export function leftOffScrollTop(scrollTop: number, lineOffset: number, viewHeight: number): number {
  return Math.max(0, Math.round(scrollTop + lineOffset - viewHeight * LEFT_OFF_VIEW_FRACTION));
}

/** How far down the view "Where I left off" puts the line. */
export const LEFT_OFF_VIEW_FRACTION = 0.25;

/**
 * Where the line is relative to the view: above it, in it, or below it.
 * Edges count as out: a line exactly at the top edge has been scrolled past.
 */
export function lineSide(
  line: { top: number; bottom: number },
  view: { top: number; bottom: number }
): 'above' | 'in' | 'below' {
  if (line.bottom <= view.top) return 'above';
  if (line.top >= view.bottom) return 'below';
  return 'in';
}

// ── the per-session memory ────────────────────────────────────────────────
//
// Module state, outside React, because the session view is UNMOUNTED when its
// card shows another tab (Changes, Terminal): a position held in the
// component would be lost on exactly the trip it exists for. In memory only:
// a relaunch starts with no lines, which is the fail-safe direction.

//
// WITH WHAT WAS AT THAT SEQ, because a reset can land while the view is
// unmounted (the card on its Changes tab) and nothing is listening to say the
// seqs started again (review). The block kept at the seq is compared on the
// way back: a different block there means a different stream, and no line.

/** What says "this is the same block": fields that do not change as it streams. */
export interface LeftOffIdentity {
  seq: number;
  kind?: string;
  ts?: string;
  turnId?: string;
}

/** The identity of a block, as one string. */
export function blockKey(b: LeftOffIdentity): string {
  return `${b.kind ?? ''}|${b.ts ?? ''}|${b.turnId ?? ''}`;
}

const leftAtBySession = new Map<string, { seq: number; key: string | null }>();

/**
 * The position remembered for a session, or null — and null too when the
 * block kept at that seq is not the one in `blocks` now (the stream was
 * replaced). A seq no longer in the list (evicted at the cap) is trusted.
 */
export function getLeftAt(sessionId: string, blocks: readonly LeftOffIdentity[] = []): number | null {
  const kept = leftAtBySession.get(sessionId);
  if (!kept) return null;
  if (kept.key !== null) {
    const now = blocks.find((b) => b.seq === kept.seq);
    if (now && blockKey(now) !== kept.key) return null;
  }
  return kept.seq;
}

/** Remember (a seq, and what is at it in `blocks`) or forget (null) a session's position. */
export function setLeftAt(sessionId: string, seq: number | null, blocks: readonly LeftOffIdentity[] = []): void {
  if (seq === null) {
    leftAtBySession.delete(sessionId);
    return;
  }
  const at = blocks.find((b) => b.seq === seq);
  leftAtBySession.set(sessionId, { seq, key: at ? blockKey(at) : null });
}

/** Tests only: start from nothing. */
export function resetLeftOffMemory(): void {
  leftAtBySession.clear();
}
