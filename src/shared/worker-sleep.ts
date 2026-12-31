// A finished worker session that sleeps (issue 2377): what is kept on its card,
// and the words every side shares. The rules are `main/sessions/worker-sleep.ts`'s.

/** How long a finished worker session is quiet before its process ends. */
export const SLEEP_AFTER_MS = 15 * 60_000;

/** The most messages from other sessions that wait for one sleeping session. The user's own always go in. */
export const SLEEP_MAIL_MAX = 20;
/** ...and the longest one: what `send_to_session` takes, and a person's own a little more. */
export const SLEEP_MAIL_CHARS = 100_000;

/**
 * Why a sleeping session could not be woken.
 *
 *  * `folder`: the folder it works in is not there.
 *  * `limit`: the plan's usage limit is reached; `until` says when it is over.
 *  * `start`: its AI did not start, or its conversation could not be opened.
 */
export interface SleepFailure {
  why: 'folder' | 'limit' | 'start';
  /** epoch ms, for `limit` */
  until?: number;
}

/** A message for a sleeping session. It is on the card until the session has taken it. */
export interface SleepMail {
  /** the id it is sent under. Claude Code runs a prompt with a known id once, so sending it again is safe */
  id: string;
  text: string;
  /** the session that sent it; `starter`: the one that started this one. Absent: the user wrote it on the card */
  from?: { id: string; name: string; starter?: true };
}

/**
 * Why a sleeping worker session may not be set going without the user, although
 * something waits for it: a new start would be refused for the same reason.
 *
 *  * `paused`: the work it is part of is paused or stopped. What waits goes in
 *    when the user resumes that, and not before, also when they wake it.
 *  * `closed`: the user closed its PM. It goes in when that is open again.
 *  * `over`: its item has ended. `gone`: there is no such PM any more.
 *
 * The last three are up to the user too: waking it lets in what waits.
 *
 *  * `held`: nobody can wake it, the user neither (`HeldWorkers`, issue 2344). Its
 *    AI is not there any more, or cannot be held to its PM's mode.
 */
export type SleepHold = 'paused' | 'closed' | 'over' | 'gone' | 'held';

/** What a card keeps of its session's sleep. */
export interface CardSleep {
  /** ISO time it fell asleep. Absent: it is awake again, and has not taken all of `mail` yet */
  at?: string;
  mail?: SleepMail[];
  failed?: SleepFailure;
}

/** What the window is told of a sleeping card. */
export interface CardAsleep {
  /** messages that wait for it */
  waiting: number;
  failed?: SleepFailure;
  hold?: SleepHold;
}

/** Messages that a card's session has not taken yet, awake or asleep: closing the card would lose them. */
export interface CardUnread {
  count: number;
  /** one of them is the user's own */
  yours?: true;
}

/** `sessions:wakeAsleep`: the user opens a sleeping session, with or without a message. */
export interface WakeAnswer {
  ok: boolean;
  /** the message is kept: the box may be emptied */
  kept?: true;
}

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
}

function failureOf(raw: unknown): SleepFailure | undefined {
  const r = recordOf(raw);
  const why = (['folder', 'limit', 'start'] as const).find((w) => w === r?.why);
  if (!why) return undefined;
  return { why, ...(why === 'limit' && typeof r?.until === 'number' && Number.isFinite(r.until) ? { until: r.until } : {}) };
}

function mailOf(raw: unknown): SleepMail[] {
  if (!Array.isArray(raw)) return [];
  const out: SleepMail[] = [];
  let others = 0;
  for (const one of raw as unknown[]) {
    const r = recordOf(one);
    if (!r || typeof r.id !== 'string' || r.id === '' || r.id.length > 100) continue;
    if (typeof r.text !== 'string' || r.text === '') continue;
    const from = recordOf(r.from);
    // a message of another session is never taken for the user's own
    if (r.from !== undefined && (typeof from?.id !== 'string' || typeof from.name !== 'string')) continue;
    if (from && ++others > SLEEP_MAIL_MAX) continue;
    out.push({
      id: r.id,
      text: r.text.slice(0, SLEEP_MAIL_CHARS),
      ...(from ? { from: { id: String(from.id).slice(0, 200), name: String(from.name).slice(0, 200), ...(from.starter === true ? { starter: true as const } : {}) } } : {}),
    });
  }
  return out;
}

/** A value read back from disk, or nothing when it says neither that it sleeps nor holds a message. */
export function cardSleepOf(raw: unknown): CardSleep | undefined {
  const r = recordOf(raw);
  if (!r) return undefined;
  const at = typeof r.at === 'string' && r.at !== '' ? r.at.slice(0, 40) : undefined;
  const mail = mailOf(r.mail);
  if (at === undefined && mail.length === 0) return undefined;
  const failed = at === undefined ? undefined : failureOf(r.failed);
  return {
    ...(at === undefined ? {} : { at }),
    ...(mail.length > 0 ? { mail } : {}),
    ...(failed ? { failed } : {}),
  };
}

/** For the window: undefined when it is not asleep. */
export function asleepOf(s: CardSleep | undefined, hold?: SleepHold): CardAsleep | undefined {
  if (s?.at === undefined) return undefined;
  return { waiting: s.mail?.length ?? 0, ...(s.failed ? { failed: s.failed } : {}), ...(hold ? { hold } : {}) };
}

export function unreadOf(s: CardSleep | undefined): CardUnread | undefined {
  if (!s?.mail?.length) return undefined;
  return { count: s.mail.length, ...(s.mail.some((m) => !m.from) ? { yours: true as const } : {}) };
}

/** For another session: why one that sleeps cannot be read when its AI keeps no conversation file, and when it can (issue 2347). */
export const ASLEEP_UNREAD =
  'It had finished, and its AI keeps no conversation file that switchboard can read. It can be read once it is awake: ' +
  'a message from the session that started it, or the user, wakes it.';
