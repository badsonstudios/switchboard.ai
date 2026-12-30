// Telling a session what the user changed (E43 step 6c, issue 2108, §5.37).
//
// After a save, a session that has read the file goes on working from what it read.
// The note says which file and which lines, and nothing of what is in them: the
// session reads the file itself.
//
// OFFERED, NOT SENT. One quiet line in the panel, and a press puts the note in that
// session's prompt box behind whatever is typed there. With "always" on in Settings
// it is sent as a prompt of its own, once the session is waiting for one: never into
// a running turn, and never touching what is half typed.
//
// ONE NOTE FOR ONE PIECE OF WORK. Saves add up until the note has gone, been turned
// down, or somebody else has written the file in between. Counted for each session
// by itself: one may have been told while another still waits. A note that is still
// unsent in a prompt box is brought up to date there, and not offered again.
//
// A FILE'S NAME IS NOT OURS. It can be anything a cloned folder says, and here it
// goes into a prompt: `noteText` keeps it one word in quotes, and a name that is not
// plain is never sent without the user having seen it.
import i18next from 'i18next';
import type { FileKnower } from '../../../shared/ipc/fs';
import { answered } from '../../../shared/ipc/refusal';
import { cleanSenderName } from '../../../shared/sibling-message';
import { sessionStore } from '../store/session-store';
import { submitUnattended } from './composer';
import { loadDraft } from './composer-draft';
import { changeDraft } from './draft-port';
import { isAt, pathAfter, subscribeFileChanges } from './file-changes';
import { isFileOpen, subscribeBuffers, subscribeSaves, type SavedEdit } from './edit-buffer';
import { getEditNoteAlways, subscribeEditNoteAlways } from './edit-note-pref';
import { BREAK } from './line-breaks';
import { announce } from './live-region';
import type { LineSpan } from './merge-hunks';
import { recallInto } from './prompt-history';
import { beginSend, isSendInFlight } from './sibling-inbox';

/** how many places a note names before it says "and more" */
export const PLACES_MAX = 3;
/** how much of a long path is kept: its end, which is the part that says something */
const FILE_MAX = 200;
/** "always": the typing has to have stopped for this long, so a run of saves is one note */
export const SETTLE_MS = 3_000;

/** A session to tell, and what it has not been told yet. */
export interface ToTell extends FileKnower {
  /** the lines the changes are on now, 1-based, the end not included */
  readonly places: readonly LineSpan[];
}

export interface NoteOffer {
  readonly to: readonly ToTell[];
  /** it is on its way: sent as soon as the session is waiting for a prompt */
  readonly sending: boolean;
}

/** What one session knows of the user's changes. */
interface Told {
  /** the file as this session has it: what is different since then is news to it */
  base: string;
  /** the note in its prompt box, and the file that note is about */
  put?: { note: string; upTo: string };
}

interface Edited {
  /** the file after the last save */
  after: string;
  offer: NoteOffer | null;
  /** by card */
  told: Map<string, Told>;
  /** main is being asked who knows the file */
  looking: boolean;
}

const edits = new Map<string, Edited>();
/** "No" was said about these, until they are opened again */
const declined = new Set<string>();
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

export function subscribeNotes(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
export const noteFor = (path: string): NoteOffer | null => edits.get(path)?.offer ?? null;
const tell = (): void => {
  for (const cb of [...listeners]) cb();
};

// --- the words ----------------------------------------------------------------

function placeText(p: LineSpan): string {
  // lines were taken out, and the place they were is between two others
  if (p.end <= p.start) return i18next.t('editNote.near', { line: Math.max(1, p.start - 1) });
  if (p.end - p.start === 1) return i18next.t('editNote.line', { line: p.start });
  return i18next.t('editNote.lines', { from: p.start, to: p.end - 1 });
}

/** Characters that show nothing, or change how the rest is shown. The last is a blank Braille cell. */
const HIDDEN = new RegExp(`[\\p{Cf}\\p{Default_Ignorable_Code_Point}${String.fromCodePoint(0x2800)}]`, 'gu');
/** ...of which these are how some scripts and emoji are written: the two joiners, the variation selectors */
const isWriting = (c: string): boolean => {
  const at = c.codePointAt(0)!;
  return at === 0x200c || at === 0x200d || (at >= 0xfe00 && at <= 0xfe0f);
};

/** The file's name as it may stand in a prompt: one line, nothing hidden, no quote that ends it. */
export function promptName(file: string): string {
  const end = file.length > FILE_MAX ? `...${[...file.slice(-FILE_MAX)].slice(1).join('')}` : file;
  return cleanSenderName(end)
    .replace(HIDDEN, (c) => (isWriting(c) ? c : ''))
    .replace(/`/g, "'");
}

/**
 * May this name go into a prompt nobody looks at first? Only one that needed no
 * cleaning, has nothing in it that cannot be seen, and has no space: that keeps out
 * a sentence as it is normally written. It cannot keep out one written with dashes.
 */
export const isPlainName = (file: string): boolean =>
  promptName(file) === file && !/\s/.test(file) && file.search(HIDDEN) < 0;

export function noteText(file: string, places: readonly LineSpan[]): string {
  const named = places.slice(0, PLACES_MAX).map(placeText);
  if (places.length > PLACES_MAX) named.push(i18next.t('editNote.more', { count: places.length - PLACES_MAX }));
  return i18next.t('editNote.prompt', { file: promptName(file), places: named.join(', ') });
}

// --- after a save ---------------------------------------------------------------

interface Bridge {
  knownBy?: (path: string) => Promise<FileKnower[]>;
}
const bridge = (): Bridge | undefined =>
  (window as unknown as { switchboard?: { files?: Bridge } }).switchboard?.files;

async function placesOf(before: string, after: string): Promise<LineSpan[]> {
  // the diff is Monaco's: loaded with the editor, and never by a test of this file's neighbours
  const { diffLines } = await import('./merge-diff');
  return diffLines(before.split(BREAK), after.split(BREAK)).map((h) => h.mine);
}

async function saved({ path, before, after }: SavedEdit): Promise<void> {
  if (declined.has(path)) return;
  const was = edits.get(path);
  // the same piece of work goes on, unless somebody else wrote the file in between
  const now: Edited = { after, offer: was?.offer ?? null, told: was?.after === before ? was.told : new Map<string, Told>(), looking: true };
  edits.set(path, now);
  stopWaiting(path);
  await look(path, now, before);
}

/** Who has something to be told about this file now? `before` is what a session new to us has read. */
async function look(path: string, e: Edited, before: string): Promise<void> {
  const known = await Promise.resolve(bridge()?.knownBy?.(path)).then(
    (r) => answered(r) ?? [],
    () => [] as FileKnower[]
  );
  // also when a later save is already looking: that one starts from what is noted here
  for (const s of known) if (!e.told.has(s.card)) e.told.set(s.card, { base: before });
  const to: ToTell[] = [];
  for (const s of known) {
    let unsent: boolean;
    let places: LineSpan[];
    do {
      const told = e.told.get(s.card)!;
      unsent = isUnsent(s.card, told);
      // it has gone: what is changed after that is another note
      if (told.put && !unsent) e.told.set(s.card, { base: told.put.upTo });
      places = await placesOf(e.told.get(s.card)!.base, e.after);
      if (edits.get(path) !== e) return; // saved again, or turned down, meanwhile
    } while (unsent && !isUnsent(s.card, e.told.get(s.card)!)); // sent while we counted
    if (unsent) updateBox({ ...s, places }, e);
    else if (places.length > 0) to.push({ ...s, places });
  }
  if (edits.get(path) !== e) return;
  e.looking = false;
  e.offer = to.length > 0 ? { to, sending: false } : null;
  if (e.offer && getEditNoteAlways() && to.every((s) => isPlainName(s.file))) {
    e.offer = { ...e.offer, sending: true };
    timers.set(path, setTimeout(() => sendWhenFree(path), SETTLE_MS));
  }
  dropIfClosed(path, e);
  tell();
}

/** Is the note still in this prompt box, and not on its way out of it? */
const isUnsent = (card: string, told: Told): boolean =>
  !!told.put && !isSendInFlight(card) && loadDraft(card).includes(told.put.note);

/** The note that is in the prompt box says what is so now. Nothing else there is touched. */
function updateBox(to: ToTell, e: Edited): void {
  const told = e.told.get(to.card)!;
  const old = told.put!.note;
  // changed back: there is nothing to tell
  if (to.places.length === 0) {
    changeDraft(to.card, (draft) => draft.replace(draft.includes(`\n\n${old}`) ? `\n\n${old}` : old, ''));
    e.told.set(to.card, { base: told.base });
    return;
  }
  const note = noteText(to.file, to.places);
  changeDraft(to.card, (draft) => draft.replace(old, () => note));
  e.told.set(to.card, { base: told.base, put: { note, upTo: e.after } });
}

/** Put the note in this session's prompt box. The user sends it, or does not. */
export function putNote(path: string, card: string): void {
  const e = edits.get(path);
  const to = e?.offer?.to.find((s) => s.card === card);
  if (!e || !to) return;
  const note = noteText(to.file, to.places);
  changeDraft(card, (draft) => recallInto(draft, note));
  e.told.set(card, { base: e.told.get(card)!.base, put: { note, upTo: e.after } });
  answeredFor(e, to);
  announce(i18next.t('editNote.putSaid', { name: to.name }));
  tell();
}

/** One session has been told: the line stays for the others. */
function answeredFor(e: Edited, to: ToTell): void {
  const left = e.offer?.to.filter((s) => s.card !== to.card) ?? [];
  e.offer = e.offer && left.length > 0 ? { ...e.offer, to: left } : null;
}

/** Not about this file, until it is opened again. */
export function declineNote(path: string): void {
  stopWaiting(path);
  edits.delete(path);
  declined.add(path);
  tell();
}

// --- "always" -------------------------------------------------------------------

let watching: (() => void) | null = null;
/** files whose typing has stopped: their note goes as soon as a session is free */
const ready = new Set<string>();

function stopWaiting(path: string): void {
  const timer = timers.get(path);
  if (timer) clearTimeout(timer);
  timers.delete(path);
  ready.delete(path);
  if (ready.size > 0) return;
  watching?.();
  watching = null;
}

function sendWhenFree(path: string): void {
  timers.delete(path);
  ready.add(path);
  watching ??= sessionStore.subscribe(() => {
    for (const p of [...ready]) sendNow(p);
  });
  sendNow(path);
}

/** Is this session waiting for a prompt: no turn running, and no question open? */
const isFree = (card: string): boolean => {
  const status = sessionStore.getCardStatus(card);
  return (status === 'idle' || status === 'done') && !isSendInFlight(card);
};

/** Its process is gone, or the card is: there is nobody to tell. */
const isGone = (card: string): boolean => {
  const status = sessionStore.getCardStatus(card);
  return status === undefined || status === 'ended' || status === 'crashed' || status === 'suspended' || status === 'asleep';
};

function sendNow(path: string): void {
  const e = edits.get(path);
  if (!e?.offer?.sending) return stopWaiting(path);
  for (const to of e.offer.to) {
    if (isGone(to.card)) answeredFor(e, to);
    else if (isFree(to.card)) void sendTo(path, e, to);
  }
  if (!e.offer) stopWaiting(path);
  tell();
}

async function sendTo(path: string, e: Edited, to: ToTell): Promise<void> {
  // held from here on, so nothing else is sent to it while main is asked
  const done = beginSend(to.card);
  try {
    // it can be a long time since the save: the conversation may have been cleared
    const known = answered(await bridge()?.knownBy?.(path)) ?? [];
    const now = known.find((s) => s.card === to.card);
    // saved again, turned down or switched off meanwhile
    if (edits.get(path) !== e || !e.offer?.sending || !e.offer.to.includes(to)) return;
    const status = sessionStore.getCardStatus(to.card);
    if (now && status !== 'idle' && status !== 'done') return;
    answeredFor(e, to);
    if (!e.offer) stopWaiting(path);
    tell();
    if (!now) return;
    const told = e.told.get(to.card)!;
    e.told.set(to.card, { base: e.after });
    if (await submitUnattended(now.liveId, `${noteText(to.file, to.places)} ${i18next.t('editNote.nothingToDo')}`)) {
      return announce(i18next.t('editNote.sentSaid', { name: to.name }));
    }
    // it did not go: offered instead, for the user to see, with what was saved since
    const last = edits.get(path);
    if (last?.told !== e.told) return;
    last.told.set(to.card, told);
    stopWaiting(path);
    await look(path, last, told.base);
    if (edits.get(path) === last) unsend(path, last);
  } catch {
    // main did not answer: nothing was sent
    unsend(path, e);
  } finally {
    done();
    // another file's note may be waiting for this same session
    for (const p of [...ready]) sendNow(p);
  }
}

/** Not sent by itself after all: offered. */
function unsend(path: string, e: Edited): void {
  stopWaiting(path);
  if (!e.offer?.sending) return;
  e.offer = { ...e.offer, sending: false };
  dropIfClosed(path, e);
  tell();
}

/** Nobody can see an offer about a file that is closed. A note on its way still goes. */
function dropIfClosed(path: string, e: Edited): void {
  const onItsWay = !!e.offer?.sending || (e.looking && getEditNoteAlways());
  if (!isFileOpen(path) && !onItsWay && edits.get(path) === e) edits.delete(path);
}

// --- while this module is loaded --------------------------------------------------

subscribeSaves((s) => void saved(s).catch(() => undefined));
// switched off while a note waits: it is asked about, like any other
subscribeEditNoteAlways(() => {
  if (!getEditNoteAlways()) for (const [path, e] of [...edits]) unsend(path, e);
});
// the last panel on a file closed: nothing is offered about it any more, and it
// starts afresh when it is opened again.
subscribeBuffers(() => {
  for (const path of [...declined]) if (!isFileOpen(path)) declined.delete(path);
  for (const [path, e] of [...edits]) dropIfClosed(path, e);
});

// renamed: the sessions that read it know it by the old name, so what was to be said
// about that one is not said. "No" goes on being the answer for the same file.
subscribeFileChanges((c) => {
  if (c.type !== 'moved') return;
  for (const path of [...edits.keys()].filter((p) => isAt(p, c.from))) {
    stopWaiting(path);
    edits.delete(path);
  }
  for (const path of [...declined]) {
    const to = pathAfter(path, c.from, c.to);
    if (to !== path) declined.add(to);
  }
  tell();
});

/** for tests */
export function resetNotes(): void {
  for (const path of [...ready, ...timers.keys()]) stopWaiting(path);
  edits.clear();
  declined.clear();
}
