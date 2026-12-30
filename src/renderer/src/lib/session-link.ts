// A session named in the conversation, as something you can go to (issue 1705).
//
// THE PIECE A NAME-AS-A-LINK NEEDS, AND NOTHING ELSE: find the card a name
// refers to, say whether that session has exited, and bring it forward. The
// mention chip in a sent message is the first user; a session's name inside an
// AI reply (issue 1693, `decorateFeedSessions` in `feed-paths.ts`) is the
// second, which is why this is its own module and knows nothing about
// mentions, briefs or the Feed.
//
// ── HOW A NAME IS FOUND ────────────────────────────────────────────────────
//
// By LIVE ID first, when the caller has one (a mention brief carries the id of
// the session it was written about). That is the only exact answer: names are
// the user's and two cards may share one. A live id churns when a session is
// resumed, so a miss there falls back to the NAME, and the name has to pick out
// exactly ONE open card. Two cards with that name is no answer at all: going to
// either one would be a guess, and a link that confidently opens the wrong
// session is worse than one that does nothing.
//
// THE COST OF THE NAME FALLBACK, stated: close TradingApp and open a new card
// that is also called TradingApp (titles default to the folder's name), and an
// old mention of it goes to the new one. That was judged the right side to
// err on: the user thinks in names, and a resumed session — the common way a
// live id changes — would otherwise lose every link to it.
//
// No card is "closed" (or never was): the caller draws the name as plain text.
//
// ── HOW IT IS BROUGHT FORWARD ──────────────────────────────────────────────
//
// Through the app's own `focusSession`, the same action the Sessions list
// uses, which already raises a popped-out window (#571) — registered here by
// `App` rather than imported, the shape `setStarterOpener` uses, so that a
// component deep in a block renderer reaches it without props threaded through
// the grid. Module-level, so a popped-out card (a second document in the same
// renderer) reaches the same opener.
import * as React from 'react';
import { markerName } from '../../../shared/injected-context';
import type { RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';

/** What a session name in the conversation points at, right now. */
export interface SessionLinkTarget {
  /** the CARD id: what `focusSession` is given, and what outlives a resume */
  cardId: string;
  /** the card's title as the list shows it now */
  title: string;
  /** the card's colour, when it has one */
  accent?: string;
  /**
   * The session's process is not running (ended, suspended, never started).
   * The card is still open, so it can still be brought forward; the link says
   * it has exited, the way the `@` list does.
   */
  exited: boolean;
}

/** Who to look for: a name, and the live id when the caller knows it. */
export interface SessionLinkQuery {
  name: string;
  liveId?: string;
}

type LinkableSession = Pick<RailSession, 'id' | 'title' | 'accent' | 'status' | 'liveId'>;

/** Is this card's session running? (`started-sessions.ts`'s `liveCard`, the same rule, but one that sleeps has not exited: issue 2377.) */
function isRunning(s: Pick<RailSession, 'status' | 'liveId'>): boolean {
  if (s.status === 'asleep') return true;
  return s.liveId !== undefined && s.status !== 'ended' && s.status !== 'suspended' && s.status !== 'not-started';
}

/** Has this card's session exited? The `exited` a link says, for a card already found. */
export function sessionExited(s: Pick<RailSession, 'status' | 'liveId'>): boolean {
  return !isRunning(s);
}

/**
 * Do these two names say the same thing?
 *
 * Case-insensitive, because a mention is matched that way when it is sent
 * (`@tradingapp` resolves TradingApp). And both sides go through `markerName`,
 * because a name that has been inside a prompt has been cleaned on the way —
 * whitespace flattened, quotes made apostrophes, `@`-words escaped — and the
 * card's own title has not. `markerName` is idempotent, so a name that was
 * cleaned already compares equal to the title it was cleaned from.
 */
export function sameSessionName(a: string, b: string): boolean {
  return markerName(a).toLowerCase() === markerName(b).toLowerCase();
}

/**
 * Find the card a name refers to, or null when there is no one card it can
 * honestly mean. Pure; `useSessionLink` is the live version.
 */
export function findSessionLink(
  sessions: readonly LinkableSession[],
  query: SessionLinkQuery
): SessionLinkTarget | null {
  const name = query.name.trim();
  let hit: LinkableSession | undefined;
  if (query.liveId !== undefined && query.liveId !== '') {
    hit = sessions.find((s) => s.liveId === query.liveId);
  }
  if (hit === undefined && name !== '') {
    const named = sessions.filter((s) => sameSessionName(s.title, name));
    if (named.length === 1) hit = named[0];
  }
  if (hit === undefined) return null;
  return {
    cardId: hit.id,
    title: hit.title,
    ...(hit.accent === undefined ? {} : { accent: hit.accent }),
    exited: !isRunning(hit),
  };
}

/** The same answer as last time is the same object, so React does not re-render for nothing. */
function sameTarget(a: SessionLinkTarget | null, b: SessionLinkTarget | null): boolean {
  if (a === null || b === null) return a === b;
  return a.cardId === b.cardId && a.title === b.title && a.accent === b.accent && a.exited === b.exited;
}

/**
 * `findSessionLink` against the window's session list, kept current: a chip
 * drawn for a session that is then closed stops being a link.
 */
export function useSessionLink(name: string, liveId?: string): SessionLinkTarget | null {
  const last = React.useRef<SessionLinkTarget | null>(null);
  const read = React.useCallback((): SessionLinkTarget | null => {
    const next = findSessionLink(sessionStore.getState().sessions, { name, ...(liveId === undefined ? {} : { liveId }) });
    if (!sameTarget(next, last.current)) last.current = next;
    return last.current;
  }, [name, liveId]);
  const subscribe = React.useCallback((l: () => void) => sessionStore.subscribe(l), []);
  return React.useSyncExternalStore(subscribe, read, () => null);
}

// ── bringing it forward ─────────────────────────────────────────────────────

/** How the app brings a card forward; `via` names the gesture, for the focus log. */
export type SessionOpener = (cardId: string, via: string) => void;

let opener: SessionOpener | null = null;

/** `App` registers its `focusSession` here. Returns the unregister. */
export function setSessionOpener(fn: SessionOpener): () => void {
  opener = fn;
  return () => {
    if (opener === fn) opener = null;
  };
}

/**
 * Bring this card forward. FALSE when it cannot: no opener registered (the
 * app is not mounted), or the card is no longer open — read at the moment of
 * the click, not at the moment the link was drawn.
 */
export function openSessionLink(cardId: string, via: string): boolean {
  if (opener === null) return false;
  if (!sessionStore.getState().sessions.some((s) => s.id === cardId)) return false;
  opener(cardId, via);
  return true;
}

export function resetSessionOpenerForTest(): void {
  opener = null;
}
