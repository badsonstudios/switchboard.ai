// A file being edited (E43 step 5, §5.37): what was loaded, what it is now, and
// whether the two differ.
//
// ONE PER EDITOR PANEL, IN A MODULE. The panel's own component is taken down and
// put back when it pops out, docks, or shows the rendered view, and unsaved text
// must outlive all three. It goes when the panel is closed (`closeBuffer`) or
// moves to another file.
//
// NO MONACO HERE. The model is held by the few methods this uses, so the panel,
// the tab and the close question can all import this without the editor.
//
// THE CLASH GUARD LIVES HERE TOO (step 6a, issue 2106). Three texts: `loaded` is
// the copy the typing was made from, `currentText()` is what is on screen, and
// `getState().clash` holds what the disk has instead, with who wrote it. It is
// set only while there is something to choose. Main compares the disk with
// `base` on every save and refuses a mismatch, whatever this file believes.
//
// A MERGE IS NOT A FOURTH TEXT (step 6b, issue 2107). Compare and merge edits
// this same model, so a half-done one is unsaved text like any other. What it adds
// here is `comparing`, the answers given so far, and `settled`: every difference
// has an answer, about this version.
import type {
  FileReadOk,
  FileReadOptions,
  FileReadResult,
  FileTextEncoding,
  FileVersion,
  FileWriteRefusal,
  FileWriteRequest,
  FileWriteResult,
  FileWriter,
} from '../../../shared/ipc/fs';
import { answered } from '../../../shared/ipc/refusal';
import type { FileCreateRequest, FileCreateResult } from '../../../shared/ipc/file-ops';
import { chooseDocumentEncoding, documentReadOptions } from './document-encoding';
import { documentKey } from './document-panels';
import { announceFileChange, pathAfter, subscribeFileChanges } from './file-changes';
import { putAside } from './unfinished-read';
import {
  BREAK,
  editLineBreaks,
  joinLines,
  lineBreaksOf,
  type LineBreak,
  type LineBreaks,
  type TextChange,
} from './line-breaks';
import type { Answers, LineEdit } from './merge-hunks';

/** The file as it was read. The one record of it. */
export interface LoadedFile {
  /** the path the panel opened, or what that file is called now; it is saved to this one */
  readonly path: string;
  /** the open session's folder it is in, as main named it */
  readonly root: string;
  readonly version: FileVersion;
  readonly text: string;
  readonly encoding: FileTextEncoding;
  readonly bom: boolean;
  /** the session that wrote this copy, when its own tool call says so */
  readonly writer?: FileWriter;
}

/** Unsaved text here, and another version on disk. */
export interface Clash {
  /** what the disk has; null when that can't be edited here */
  readonly theirs: LoadedFile | null;
  /** the panel had followed `theirs` already, and Undo went back to before it */
  readonly undone?: boolean;
}

interface ModelRange {
  readonly startLineNumber: number;
  readonly startColumn: number;
  readonly endLineNumber: number;
  readonly endColumn: number;
}

/** The little of a Monaco text model this needs. */
export interface BufferModel {
  getLinesContent(): string[];
  getAlternativeVersionId(): number;
  setValue(text: string): void;
  /** an edit Undo takes back; between two stack elements it is a step of its own */
  pushEditOperations(
    before: null,
    edits: Array<{ range: ModelRange; text: string }>,
    after: () => null
  ): unknown;
  pushStackElement(): void;
  /** 0 is LF, 1 is CRLF */
  pushEOL(eol: number): void;
  onDidChangeContent(cb: (e: { readonly changes: readonly TextChange[]; readonly isEolChange: boolean }) => void): {
    dispose(): void;
  };
  dispose(): void;
}

/**
 * The two a session writing this file is the reason for (step 6c, issue 2108):
 * a save, and a key that would have changed the text.
 */
export type HeldReason = 'session-writing' | 'session-typing';

/** Two that only putting a deleted file back can meet (step 8, issue 2095). */
export type SaveBackReason = 'name-taken' | 'folder-gone';

export interface SaveProblem {
  readonly reason: FileWriteRefusal | HeldReason | SaveBackReason;
  /** the sessions, for a `HeldReason` */
  readonly by?: readonly FileWriter[];
  readonly char?: string;
  readonly line?: number;
}

/** What the panel draws. A new object whenever any of it changes. */
export interface BufferState {
  readonly dirty: boolean;
  readonly saving: boolean;
  /** the disk no longer holds the copy that was loaded */
  readonly stale: boolean;
  /** ...and there is unsaved text, so somebody has to choose */
  readonly clash: Clash | null;
  /** the two are being compared, difference by difference */
  readonly comparing: boolean;
  readonly problem: SaveProblem | null;
  /** sessions are writing the file at this moment: the text stays as it is until they are done */
  readonly held: boolean;
  /** a moment behind the typing: for the rendered half and the outline */
  readonly text: string;
  readonly encoding: FileTextEncoding;
  readonly bom: boolean;
  readonly breaks: LineBreaks;
}

type Write = (req: FileWriteRequest) => Promise<FileWriteResult>;
type Create = (req: FileCreateRequest) => Promise<FileCreateResult>;

interface Bridge {
  canEdit?: boolean;
  write?: Write;
  create?: Create;
  read?: (path: string, opts?: FileReadOptions) => Promise<FileReadResult>;
  setUnsaved?: (files: string[]) => void;
}
function bridge(): Bridge | undefined {
  return (window as unknown as { switchboard?: { files?: Bridge } }).switchboard?.files;
}

function isHeld(p: SaveProblem | null): boolean {
  return p?.reason === 'session-writing' || p?.reason === 'session-typing';
}

/** Can files be edited in this build? Main's answer (`shared/edit-files.ts`). */
export function canEditFiles(): boolean {
  return bridge()?.canEdit === true;
}

/** how far the rendered half may lag the typing */
export const LIVE_TEXT_MS = 120;

const SYSTEM_BREAK: LineBreak = typeof navigator !== 'undefined' && /Win/.test(navigator.platform) ? '\r\n' : '\n';

/** how often a save is tried again when the disk turns out to hold what it was made from */
const SAVE_AGAIN = 3;
/** how often, and how far apart, the file is read when a save finds it changed but not finished */
const LOOKS = 5;
export const LOOK_AGAIN_MS = 200;

/**
 * Put `text` in the model as one edit that Undo takes back. Only the lines that
 * differ are replaced: the reader's folds and marks elsewhere stay, and the undo
 * list does not get a whole file for each time it is written.
 */
function editTo(model: BufferModel, text: string): void {
  const was = model.getLinesContent();
  const now = text.split(BREAK);
  const least = Math.min(was.length, now.length);
  let head = 0;
  while (head < least && was[head] === now[head]) head += 1;
  let tail = 0;
  while (tail < least - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1;
  // at least one line on each side, so the range is always whole lines
  if (head + tail === least) {
    if (head > 0) head -= 1;
    else tail -= 1;
  }
  const end = was.length - tail;
  const range = { startLineNumber: head + 1, startColumn: 1, endLineNumber: end, endColumn: was[end - 1].length + 1 };
  model.pushStackElement();
  model.pushEditOperations(null, [{ range, text: now.slice(head, now.length - tail).join('\n') }], () => null);
  model.pushStackElement();
}

/**
 * The copy of the file a read found. Null: its bytes are not text that can be
 * edited here. Undefined: the read says nothing about that, because the file may
 * not be written to (its session closed, or it is marked read-only).
 */
export function diskCopy(path: string, read: FileReadOk): LoadedFile | null | undefined {
  if (read.edit && read.encoding) {
    const { root, version, bom, writer } = read.edit;
    return { path, root, version, text: read.text, encoding: read.encoding, bom, ...(writer ? { writer } : {}) };
  }
  const { editRefusal: why } = read;
  return why === 'outside' || why === 'read-only' || why === 'app-data' ? undefined : null;
}

export class EditBuffer {
  loaded: LoadedFile;
  /** how many times it was saved: a read asked for before the last one is out of date */
  saves = 0;
  /** the editor's view of the file: cursor, selection, scroll, folds. Opaque here. */
  viewState: unknown = null;
  /** run a reload so the editor can keep the reader's place; set while one is up */
  keepPlace: ((reload: () => void) => void) | null = null;
  /** the version every difference has an answer about, if every one has; set while the compare is up */
  settled: (() => LoadedFile | null) | null = null;
  /** the answers so far. Here, because the compare is taken down as the panel pops out or docks. */
  answers: Answers | null = null;

  private state: BufferState;
  private model: BufferModel | null = null;
  private modelSub: { dispose(): void } | null = null;
  private listeners = new Set<() => void>();
  private breaks: LineBreaks;
  /** the breaks at each version of the model, so undo and redo bring back the real ones */
  private breaksAt = new Map<number, LineBreaks>();
  /**
   * Which copy of the file each version of the text came after: a number that goes
   * up when the panel follows the disk over text Undo can still reach.
   */
  private cameAfter = new Map<number, number>();
  private after = 0;
  private loadedAfter = 0;
  private reloads = 0;
  private wantsCompare = false;
  private savedVersionId = 0;
  /** the version with nothing to undo before it */
  private firstVersionId = 0;
  /** how many times the disk was seen: a look begun before the last one is out of date */
  private seen = 0;
  private savedBreaks: LineBreaks;
  /** what the disk was last seen to hold; `theirs` only when it is not `loaded` */
  private disk: { readonly hash: string | null; readonly theirs: LoadedFile | null };
  /** "Keep mine" was said about this copy, and about no other */
  private accepted: string | null = null;
  private problem: SaveProblem | null = null;
  private inFlight: Promise<boolean> | null = null;
  private reloading = false;
  /** the sessions writing the file now, as main says (step 6c) */
  private writing: readonly FileWriter[] = [];
  /** what the strip said before it had to say why no key does anything */
  private covered: SaveProblem | null = null;
  /** closed: a save still running may finish, but must not begin again without the text */
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private encoding: FileTextEncoding;
  private bom: boolean;

  constructor(loaded: LoadedFile) {
    this.loaded = loaded;
    this.encoding = loaded.encoding;
    this.bom = loaded.bom;
    this.breaks = lineBreaksOf(loaded.text, SYSTEM_BREAK);
    this.savedBreaks = this.breaks;
    this.disk = { hash: loaded.version.hash, theirs: null };
    this.state = this.compute(loaded.text);
  }

  // --- for React ------------------------------------------------------------
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  getState = (): BufferState => this.state;

  get dirty(): boolean {
    return this.edited || this.held;
  }

  /**
   * Undone all the way in the middle of a merge, or after "Keep mine" was said in
   * one. Nothing here differs from what was loaded, but the disk has something else
   * now and which of the two to have is not settled: following the disk would throw
   * away those answers, and what Redo still has.
   */
  private get held(): boolean {
    return this.disk.theirs !== null && (this.wantsCompare || !!this.answers?.kept.length);
  }

  private get edited(): boolean {
    return (
      (this.model?.getAlternativeVersionId() ?? 0) !== this.savedVersionId ||
      this.breaks !== this.savedBreaks ||
      this.encoding !== this.loaded.encoding ||
      this.bom !== this.loaded.bom
    );
  }

  /**
   * Would closing now lose something, or cut a save short? A save that is still
   * running counts whatever is on screen: undone meanwhile, the text is what was
   * loaded, and the disk is about to say otherwise.
   */
  get unsaved(): boolean {
    return this.dirty || this.inFlight !== null;
  }

  /** The text as it would be saved, to the character. */
  currentText(): string {
    return joinLines(this.model?.getLinesContent() ?? this.loaded.text.split(BREAK), this.breaks);
  }

  // --- the editor's side ----------------------------------------------------
  /** The text model, made on the first ask and kept until the buffer is closed. */
  modelFrom<M extends BufferModel>(create: (text: string) => M): M {
    if (!this.model) {
      const model = create(this.loaded.text);
      this.model = model;
      this.savedVersionId = this.firstVersionId = model.getAlternativeVersionId();
      this.breaksAt = new Map([[this.savedVersionId, this.savedBreaks]]);
      this.cameAfter = new Map([[this.savedVersionId, this.after]]);
      this.modelSub = model.onDidChangeContent((e) => this.changed(e));
    }
    return this.model as M;
  }

  private changed(e: { readonly changes: readonly TextChange[]; readonly isEolChange: boolean }): void {
    if (this.reloading) return;
    const id = this.model?.getAlternativeVersionId() ?? 0;
    // undone or redone back to a version whose breaks are known: those, not a
    // guess at them
    const known = this.breaksAt.get(id);
    if (known) this.breaks = known;
    else if (!e.isEolChange) this.breaks = editLineBreaks(this.breaks, e.changes);
    this.breaksAt.set(id, this.breaks);
    // typed: it follows what was there. Undone or redone: what it followed then.
    this.after = this.cameAfter.get(id) ?? this.after;
    this.cameAfter.set(id, this.after);
    this.refresh();
  }

  /** Put pieces of the disk's version in, as one edit that Undo takes back. */
  edit(edits: readonly LineEdit[]): void {
    if (!this.model || edits.length === 0) return;
    this.model.pushStackElement();
    this.model.pushEditOperations(null, [...edits], () => null);
    this.model.pushStackElement();
  }

  // --- changes from the status bar ------------------------------------------
  setLineBreak(to: '\n' | '\r\n'): void {
    if (this.breaks.each === null && this.breaks.usual === to) return;
    // through the model, so Undo takes it back. (Nothing happens there for a
    // mixed file whose usual ending is already `to`; the breaks still change.)
    this.model?.pushEOL(to === '\n' ? 0 : 1);
    this.breaks = { usual: to, each: null };
    if (this.model) this.breaksAt.set(this.model.getAlternativeVersionId(), this.breaks);
    this.refresh(true);
  }

  setFormat(encoding: FileTextEncoding, bom: boolean): void {
    if (this.encoding === encoding && this.bom === bom) return;
    this.encoding = encoding;
    this.bom = bom;
    if (this.problem?.reason === 'unencodable') this.problem = null;
    this.refresh(true);
  }

  // --- the disk's side --------------------------------------------------------
  /**
   * The file was read again. Clean: the panel follows it. Unsaved: the text on
   * screen is never replaced; the disk having moved on is noted instead.
   * `chosen`: the reader picked the encoding this was read with.
   */
  sees(read: LoadedFile | null, chosen = false): void {
    this.seen += 1;
    if (read === null) {
      // it changed into something that cannot be edited
      this.disk = { hash: null, theirs: null };
      this.refresh(true);
      return;
    }
    const { hash } = read.version;
    // seen before, and named then: a second look that names nobody takes nothing back
    const writer = read.writer ?? (hash === this.disk.hash ? this.disk.theirs?.writer : undefined);
    this.disk = { hash, theirs: hash === this.loaded.version.hash ? null : { ...read, writer } };
    if (read.version.hash === this.loaded.version.hash) {
      // The same bytes, so the same text, unless the reader picked another
      // encoding for them. A new GUESS is not that: after an edit the bytes can
      // look like another code page, and this file's encoding is known.
      if (!this.dirty && chosen && read.encoding !== this.loaded.encoding) this.load(read);
      else this.refresh(true);
      return;
    }
    if (this.dirty || this.inFlight) this.refresh(true);
    else this.load(read);
  }

  private load(next: LoadedFile): void {
    const { model } = this;
    // The same bytes read in another encoding: there is no going back to text
    // that was never in the file. Nothing to undo: nothing to keep either.
    const fresh =
      next.version.hash === this.loaded.version.hash || model?.getAlternativeVersionId() === this.firstVersionId;
    this.loaded = next;
    this.encoding = next.encoding;
    this.bom = next.bom;
    this.breaks = lineBreaksOf(next.text, this.breaks.usual);
    this.savedBreaks = this.breaks;
    this.disk = { hash: next.version.hash, theirs: null };
    this.accepted = null;
    this.problem = null;
    if (model) {
      // Undo still reaches what was typed before this: "Take theirs" promises it,
      // and the session often writes again a moment later.
      this.replace(() => (fresh ? model.setValue(next.text) : editTo(model, next.text)));
      this.savedVersionId = model.getAlternativeVersionId();
      if (fresh) {
        this.firstVersionId = this.savedVersionId;
        this.breaksAt.clear();
        this.cameAfter.clear();
      } else {
        this.loadedAfter = this.reloads += 1;
      }
      this.after = this.loadedAfter;
      this.cameAfter.set(this.savedVersionId, this.after);
      this.breaksAt.set(this.savedVersionId, this.savedBreaks);
    }
    this.refresh(true);
  }

  /** Change the whole text, leaving the reader where they are. */
  private replace(change: () => void): void {
    this.reloading = true;
    try {
      if (this.keepPlace) this.keepPlace(change);
      else change();
    } finally {
      this.reloading = false;
    }
  }

  /**
   * The file is called `to` now (step 8). Only its name: the text, what Undo can
   * reach and what the disk holds are as they were.
   */
  moved(to: string): void {
    this.loaded = { ...this.loaded, path: to };
    const { theirs } = this.disk;
    if (theirs) this.disk = { ...this.disk, theirs: { ...theirs, path: to } };
    this.refresh(true);
  }

  // --- while a session writes the file ------------------------------------------
  /**
   * These sessions are writing the file at this moment, or nobody is. Nothing is
   * saved and nothing typed meanwhile: whatever is on screen stays, and the disk
   * is looked at when they are done.
   */
  hold(by: readonly FileWriter[]): void {
    if (by.length === 0 && this.writing.length === 0) return;
    this.writing = by;
    if (by.length === 0 && isHeld(this.problem)) {
      this.problem = this.covered;
      this.covered = null;
    }
    this.refresh(true);
  }

  /** A key was pressed that would have changed the text. Say once why it did not. */
  refuseTyping(): void {
    if (this.writing.length === 0 || isHeld(this.problem)) return;
    this.sayHeld('session-typing');
  }

  /** Why nothing happens. What was said before comes back with the keys. */
  private sayHeld(reason: 'session-typing' | 'session-writing'): void {
    if (!isHeld(this.problem)) this.covered = this.problem;
    this.problem = { reason, by: this.writing };
    this.refresh(true);
  }

  // --- the clash guard ----------------------------------------------------------
  /**
   * Unsaved text, and a disk that has moved on from both the copy it was made
   * from and the one "Keep mine" was said about. While a save runs, what was
   * shown stays: the disk may be seen to hold that very save before its answer
   * is here.
   */
  private clashNow(): Clash | null {
    if (this.inFlight) return this.state.clash;
    const { hash, theirs } = this.disk;
    if (!this.dirty || (hash !== null && hash === this.accepted)) return null;
    if (hash !== this.loaded.version.hash) return { theirs };
    return this.undone ? { theirs: this.loaded, undone: true } : null;
  }

  /**
   * The text on screen is from before a version the panel followed by itself.
   * Saving it would take that version out without anybody having said so. (Undoing
   * "Take theirs" is not this: that version was asked about and answered.)
   */
  private get undone(): boolean {
    return this.after < this.loadedAfter;
  }

  /** The copy a save may replace: the one it was made from, or the one accepted. */
  private get base(): string {
    return this.accepted !== null && this.disk.hash === this.accepted ? this.accepted : this.loaded.version.hash;
  }

  /** Is `theirs` still what the disk has, and is there a choice to make about it? */
  private choosing(theirs: LoadedFile): boolean {
    if (this.inFlight || this.disk.hash !== theirs.version.hash) return false;
    return this.disk.hash !== this.loaded.version.hash || this.undone;
  }

  /** Compare the two, or stop. The text stays as it is either way. */
  compare(on: boolean): void {
    this.wantsCompare = on;
    this.refresh(true);
  }

  /**
   * The next save may write over `theirs`, the copy the user was told about. Not
   * over anything the disk holds after it.
   */
  keepMine(theirs: LoadedFile): boolean {
    if (!this.choosing(theirs)) return false;
    this.accepted = theirs.version.hash;
    if (this.problem?.reason === 'changed') this.problem = null;
    this.refresh(true);
    return true;
  }

  /** Show `theirs` instead of the unsaved text, as one edit that Undo takes back. */
  takeTheirs(theirs: LoadedFile): boolean {
    if (!this.choosing(theirs)) return false;
    const model = this.model;
    if (!model) {
      // nothing was typed yet: only the encoding or the line endings differ
      this.load(theirs);
      return true;
    }
    this.replace(() => editTo(model, theirs.text));
    this.loaded = theirs;
    this.encoding = theirs.encoding;
    this.bom = theirs.bom;
    this.breaks = lineBreaksOf(theirs.text, this.breaks.usual);
    this.savedBreaks = this.breaks;
    this.savedVersionId = model.getAlternativeVersionId();
    // the older versions stay, so undoing brings their line endings back too
    this.breaksAt.set(this.savedVersionId, this.breaks);
    this.after = this.loadedAfter;
    this.cameAfter.set(this.savedVersionId, this.after);
    this.disk = { hash: theirs.version.hash, theirs: null };
    this.accepted = null;
    this.problem = null;
    this.refresh(true);
    return true;
  }

  /**
   * Main found another copy on disk than the one a save was made from: which?
   * Null once `disk` says; otherwise why the save stays refused. A file that is
   * being written, or held by another program, is looked at again for a moment.
   */
  private async look(): Promise<FileWriteRefusal | null> {
    const read = bridge()?.read;
    if (!read) return 'changed';
    for (let i = 0; i < LOOKS; i += 1) {
      if (i > 0) await new Promise((r) => setTimeout(r, LOOK_AGAIN_MS));
      const { path } = this.loaded; // it can be renamed while this waits
      const before = this.seen;
      let found: FileReadResult | null = null;
      try {
        const opts = documentReadOptions(path);
        found = answered(await (opts ? read(path, opts) : read(path))) ?? null;
      } catch {
        found = null;
      }
      if (this.disposed) return 'changed';
      if (this.seen !== before) return null; // the panel saw a newer one meanwhile
      if (found?.ok && !putAside(found, null)) {
        const copy = diskCopy(this.loaded.path, found);
        if (copy === undefined) {
          const { editRefusal: why } = found;
          return why === 'read-only' || why === 'app-data' ? why : 'out-of-scope';
        }
        this.sees(copy);
        return null;
      }
      if (found && !found.ok && found.reason !== 'unreadable' && path === this.loaded.path) return found.reason;
    }
    return 'busy';
  }

  // --- saving -----------------------------------------------------------------
  /** Save. True when nothing is unsaved any more. Never rejects. */
  async save(write: Write | undefined = bridge()?.write): Promise<boolean> {
    // one at a time: a second Ctrl+S waits, then saves what was typed since
    while (this.inFlight) await this.inFlight;
    if (!this.dirty) return true;
    // it would be written over, or write over what the session is in the middle of
    if (this.writing.length > 0) {
      this.sayHeld('session-writing');
      return false;
    }
    // merged: every difference has an answer, about this version and no later one
    const settled = this.state.comparing ? this.settled?.() : null;
    const merged = !!settled && this.choosing(settled);
    const { accepted } = this;
    if (merged) this.accepted = settled.version.hash;
    this.inFlight = this.saveOnce(write, merged).finally(() => {
      // that answer was for this save: the text can be merged further before the next
      if (merged && this.accepted === settled.version.hash) this.accepted = accepted;
      this.inFlight = null;
      this.refresh(true);
    });
    this.refresh(true);
    await this.inFlight;
    return !this.dirty;
  }

  /**
   * The file was deleted and this text is wanted: make it again, then save into it.
   * Making it is what refuses a name that is in use by now, so nothing is written over.
   */
  async saveBack(): Promise<boolean> {
    while (this.inFlight) await this.inFlight;
    if (!this.dirty) return true;
    this.inFlight = this.makeAgain().finally(() => {
      this.inFlight = null;
      this.refresh(true);
    });
    this.refresh(true);
    await this.inFlight;
    return !this.dirty;
  }

  private async makeAgain(): Promise<boolean> {
    const { path, root } = this.loaded;
    const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    let made: FileCreateResult | null = null;
    try {
      made = answered(
        // the slash stays: `C:` alone is not the drive's folder
        await bridge()?.create?.({ root, dir: path.slice(0, cut + 1), name: path.slice(cut + 1), kind: 'file' })
      ) ?? null;
    } catch {
      made = null;
    }
    // it is on the disk now, whatever comes of the text
    if (made?.ok) announceFileChange({ type: 'made', dir: path.slice(0, cut + 1), path: made.path, kind: 'file' });
    if (this.disposed) return false;
    if (!made?.ok || !made.version) {
      const why = made && !made.ok ? made.reason : null;
      this.problem = {
        reason:
          why === 'exists' ? 'name-taken'
          : why === 'not-found' ? 'folder-gone'
          : why === 'out-of-scope' || why === 'app-data' ? why
          : 'failed',
      };
      return false;
    }
    // the empty file is what this save may write over, and nothing else
    this.disk = { hash: made.version.hash, theirs: null };
    this.accepted = made.version.hash;
    return this.saveOnce(bridge()?.write, false);
  }

  private async saveOnce(write: Write | undefined, merged: boolean, tried = 0): Promise<boolean> {
    const from = this.loaded;
    const { base, after } = this;
    // main would let this through: the disk does hold the copy that was loaded
    if (this.undone && this.accepted !== base) {
      this.problem = { reason: 'changed' };
      return false;
    }
    const versionId = this.model?.getAlternativeVersionId() ?? 0;
    const { breaks, encoding, bom } = this;
    const text = this.currentText();
    // the copy this takes the place of: not the loaded one, after "Keep mine"
    const { theirs } = this.disk;
    const replaced = theirs?.version.hash === base ? theirs.text : from.text;
    let result: FileWriteResult | null = null;
    try {
      result = answered(
        await write?.({ root: from.root, path: from.path, text, encoding, bom, base })
      ) ?? null;
    } catch {
      result = null;
    }
    if (!result?.ok) {
      // it got another name while this was on its way: once more, under that one
      if (result?.reason === 'not-found' && this.loaded.path !== from.path && tried < SAVE_AGAIN && !this.disposed) {
        return this.saveOnce(write, merged, tried + 1);
      }
      if (result?.reason === 'changed') {
        const why = await this.look();
        if (this.disposed) return false;
        // touched, or changed and changed back: the bytes are the ones it was
        // made from after all
        const same = why === null && this.disk.hash === this.base;
        // changed since it was answered for: not saved under that answer
        const other = merged && (this.model?.getAlternativeVersionId() ?? 0) !== versionId;
        if (same && !other && tried < SAVE_AGAIN) return this.saveOnce(write, merged, tried + 1);
        if (why || same) result = { ok: false, reason: why ?? 'busy' };
      }
      this.problem = result
        ? { reason: result.reason, char: result.char, line: result.line }
        : { reason: 'failed' };
      return false;
    }
    this.problem = null;
    this.saves += 1;
    const { path } = this.loaded; // and not `from.path`: it can have been renamed since
    this.loaded = { path, root: from.root, text, encoding, bom, version: result.version };
    this.savedVersionId = versionId;
    this.savedBreaks = breaks;
    this.breaksAt.set(versionId, breaks);
    this.loadedAfter = after;
    // read again, it is this encoding and not a new guess at one
    if (encoding !== 'utf-8' && encoding !== 'utf-16le' && encoding !== 'utf-16be') {
      chooseDocumentEncoding(path, encoding);
    }
    // our own save is what the disk holds now, unless something newer was seen
    if (this.disk.hash === base || this.disk.hash === result.version.hash) {
      this.disk = { hash: result.version.hash, theirs: null };
    }
    this.accepted = null;
    // the merge is what the file holds; whatever comes after it is an ordinary change
    if (!this.edited) {
      this.wantsCompare = false;
      this.answers = null;
    }
    for (const cb of [...saveListeners]) cb({ path, before: replaced, after: text });
    return true;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.modelSub?.dispose();
    this.model?.dispose();
    this.modelSub = null;
    this.model = null;
    this.savedVersionId = 0;
    this.listeners.clear();
  }

  // --- telling everybody --------------------------------------------------------
  private compute(text: string): BufferState {
    const clash = this.clashNow();
    return {
      dirty: this.dirty,
      saving: this.inFlight !== null,
      stale: this.disk.hash !== this.loaded.version.hash,
      clash,
      comparing: this.wantsCompare && !!clash?.theirs,
      problem: this.problem,
      held: this.writing.length > 0,
      text,
      encoding: this.encoding,
      bom: this.bom,
      breaks: this.breaks,
    };
  }

  /** `now`: bring the text up to date too, instead of a moment later. */
  private refresh(now = false): void {
    const wasDirty = this.state.dirty;
    const wasUnsaved = wasDirty || this.state.saving;
    // undone: there is nothing left that could not be saved
    if (!this.dirty && this.problem?.reason !== 'session-typing') this.problem = null;
    // put back as it was: the choice this message sends the user to is gone
    if (this.problem?.reason === 'changed' && !this.inFlight && !this.clashNow()) this.problem = null;
    if (!this.clashNow()) {
      this.wantsCompare = false;
      // answered as a whole ("Keep mine" on the bar): they still say so, until it is saved
      if (!this.disk.theirs) this.answers = null;
    }
    if (now) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
    } else {
      // restarted by every keystroke, so a long file is put together once per pause
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.refresh(true), LIVE_TEXT_MS);
    }
    const next = this.compute(now ? this.currentText() : this.state.text);
    // typing in a file that is already unsaved changes nothing on screen yet
    if (!now && next.dirty === wasDirty && next.breaks === this.state.breaks) return;
    this.state = next;
    for (const cb of [...this.listeners]) cb();
    if ((next.dirty || next.saving) !== wasUnsaved) announce();
  }
}

// --- the open ones ------------------------------------------------------------

/** One save that worked: the text the file had, and the text it has. */
export interface SavedEdit {
  readonly path: string;
  readonly before: string;
  readonly after: string;
}
const saveListeners = new Set<(s: SavedEdit) => void>();
export function subscribeSaves(cb: (s: SavedEdit) => void): () => void {
  saveListeners.add(cb);
  return () => saveListeners.delete(cb);
}

const buffers = new Map<string, EditBuffer>();
const watchers = new Set<() => void>();
let reported = '[]';

/** A buffer came, went, or became clean or unsaved. */
function announce(): void {
  const files = unsavedFiles();
  const key = JSON.stringify(files);
  if (key !== reported) {
    reported = key;
    bridge()?.setUnsaved?.(files);
  }
  for (const cb of [...watchers]) cb();
}

export function subscribeBuffers(cb: () => void): () => void {
  watchers.add(cb);
  return () => watchers.delete(cb);
}

/** The file being edited in this panel, if there is one. */
export function bufferOf(panelId: string | undefined): EditBuffer | undefined {
  return panelId === undefined ? undefined : buffers.get(panelId);
}

export function openBuffer(panelId: string, loaded: LoadedFile): EditBuffer {
  buffers.get(panelId)?.dispose();
  const buffer = new EditBuffer(loaded);
  buffers.set(panelId, buffer);
  announce();
  return buffer;
}

/** Forget it, unsaved text and all: whoever calls this has already asked. */
export function closeBuffer(panelId: string): void {
  const buffer = buffers.get(panelId);
  if (!buffer) return;
  buffers.delete(panelId);
  buffer.dispose();
  announce();
}

/** A panel whose window was taken away is built again under another id. */
export function moveBuffer(from: string, to: string): void {
  const buffer = buffers.get(from);
  if (!buffer) return;
  buffers.delete(from);
  buffers.set(to, buffer);
  announce();
}

subscribeFileChanges((c) => {
  if (c.type !== 'moved') return;
  let any = false;
  for (const b of buffers.values()) {
    const to = pathAfter(b.loaded.path, c.from, c.to);
    if (to === b.loaded.path) continue;
    b.moved(to);
    any = true;
  }
  // once everything else has followed: `edit-note` asks whether its files are open still
  if (any) queueMicrotask(announce);
});

/** Is this file being edited in any panel? */
export const isFileOpen = (path: string): boolean => [...buffers.values()].some((b) => b.loaded.path === path);

export function isUnsaved(panelId: string | undefined): boolean {
  return bufferOf(panelId)?.unsaved === true;
}

/** Of these panels, the ones with unsaved text. */
export function unsavedAmong(panelIds: readonly string[]): string[] {
  return panelIds.filter((id) => isUnsaved(id));
}

/** The text of this file as it is in the editor, if that is not what is saved. Any spelling of the path. */
export function unsavedTextOf(path: string): string | null {
  const key = documentKey(path);
  const buffer = [...buffers.values()].find((b) => b.unsaved && documentKey(b.loaded.path) === key);
  return buffer ? buffer.currentText() : null;
}

export function unsavedFiles(): string[] {
  return [...new Set([...buffers.values()].filter((b) => b.unsaved).map((b) => b.loaded.path))];
}

/** Save these panels' files one after another; answers the ones still unsaved. */
export async function saveBuffers(panelIds: readonly string[]): Promise<string[]> {
  for (const id of panelIds) await buffers.get(id)?.save();
  return unsavedAmong(panelIds);
}

/** Save everything; answers the files still unsaved (the app is closing). */
export async function saveEverything(): Promise<string[]> {
  await saveBuffers([...buffers.keys()]);
  return unsavedFiles();
}

/** for tests */
export function resetBuffers(): void {
  for (const b of buffers.values()) b.dispose();
  buffers.clear();
  watchers.clear();
  reported = '[]';
}
