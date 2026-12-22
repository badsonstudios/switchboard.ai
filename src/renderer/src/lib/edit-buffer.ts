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
// FOR STEP 6 (issue 2092): `loaded` is the copy the text was made from, with its
// time, size and hash, and `stale` says the disk has moved on from it. Main
// refuses a save made from an old copy whatever this file believes.
import type {
  FileReadOk,
  FileTextEncoding,
  FileVersion,
  FileWriteRefusal,
  FileWriteRequest,
  FileWriteResult,
} from '../../../shared/ipc/fs';
import { answered } from '../../../shared/ipc/refusal';
import { chooseDocumentEncoding } from './document-encoding';
import {
  BREAK,
  editLineBreaks,
  joinLines,
  lineBreaksOf,
  type LineBreak,
  type LineBreaks,
  type TextChange,
} from './line-breaks';

/** The file as it was read. The one record of it. */
export interface LoadedFile {
  /** the path the panel opened, which is also the one it is saved to */
  readonly path: string;
  /** the open session's folder it is in, as main named it */
  readonly root: string;
  readonly version: FileVersion;
  readonly text: string;
  readonly encoding: FileTextEncoding;
  readonly bom: boolean;
}

/** The little of a Monaco text model this needs. */
export interface BufferModel {
  getLinesContent(): string[];
  getAlternativeVersionId(): number;
  setValue(text: string): void;
  /** 0 is LF, 1 is CRLF */
  pushEOL(eol: number): void;
  onDidChangeContent(cb: (e: { readonly changes: readonly TextChange[]; readonly isEolChange: boolean }) => void): {
    dispose(): void;
  };
  dispose(): void;
}

export interface SaveProblem {
  readonly reason: FileWriteRefusal;
  readonly char?: string;
  readonly line?: number;
}

/** What the panel draws. A new object whenever any of it changes. */
export interface BufferState {
  readonly dirty: boolean;
  readonly saving: boolean;
  /** the disk no longer holds the copy that was loaded */
  readonly stale: boolean;
  readonly problem: SaveProblem | null;
  /** a moment behind the typing: for the rendered half and the outline */
  readonly text: string;
  readonly encoding: FileTextEncoding;
  readonly bom: boolean;
  readonly breaks: LineBreaks;
}

type Write = (req: FileWriteRequest) => Promise<FileWriteResult>;

interface Bridge {
  canEdit?: boolean;
  write?: Write;
  setUnsaved?: (files: string[]) => void;
}
function bridge(): Bridge | undefined {
  return (window as unknown as { switchboard?: { files?: Bridge } }).switchboard?.files;
}

/** Can files be edited in this build? Main's answer (`shared/edit-files.ts`). */
export function canEditFiles(): boolean {
  return bridge()?.canEdit === true;
}

/** how far the rendered half may lag the typing */
export const LIVE_TEXT_MS = 120;

const SYSTEM_BREAK: LineBreak = typeof navigator !== 'undefined' && /Win/.test(navigator.platform) ? '\r\n' : '\n';

export function loadedFrom(path: string, read: FileReadOk): LoadedFile | null {
  if (!read.edit || !read.encoding) return null;
  const { root, version, bom } = read.edit;
  return { path, root, version, text: read.text, encoding: read.encoding, bom };
}

export class EditBuffer {
  loaded: LoadedFile;
  /** how many times it was saved: a read asked for before the last one is out of date */
  saves = 0;
  /** the editor's view of the file: cursor, selection, scroll, folds. Opaque here. */
  viewState: unknown = null;
  /** run a reload so the editor can keep the reader's place; set while one is up */
  keepPlace: ((reload: () => void) => void) | null = null;

  private state: BufferState;
  private model: BufferModel | null = null;
  private modelSub: { dispose(): void } | null = null;
  private listeners = new Set<() => void>();
  private breaks: LineBreaks;
  /** the breaks at each version of the model, so undo and redo bring back the real ones */
  private breaksAt = new Map<number, LineBreaks>();
  private savedVersionId = 0;
  private savedBreaks: LineBreaks;
  private diskHash: string | null;
  private problem: SaveProblem | null = null;
  private inFlight: Promise<boolean> | null = null;
  private reloading = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private encoding: FileTextEncoding;
  private bom: boolean;

  constructor(loaded: LoadedFile) {
    this.loaded = loaded;
    this.encoding = loaded.encoding;
    this.bom = loaded.bom;
    this.breaks = lineBreaksOf(loaded.text, SYSTEM_BREAK);
    this.savedBreaks = this.breaks;
    this.diskHash = loaded.version.hash;
    this.state = this.compute(loaded.text);
  }

  // --- for React ------------------------------------------------------------
  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };
  getState = (): BufferState => this.state;

  get dirty(): boolean {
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
      this.savedVersionId = model.getAlternativeVersionId();
      this.breaksAt = new Map([[this.savedVersionId, this.savedBreaks]]);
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
    this.refresh();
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
    if (read === null) {
      // it changed into something that cannot be edited
      this.diskHash = null;
      this.refresh(true);
      return;
    }
    this.diskHash = read.version.hash;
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
    this.loaded = next;
    this.encoding = next.encoding;
    this.bom = next.bom;
    this.breaks = lineBreaksOf(next.text, this.breaks.usual);
    this.savedBreaks = this.breaks;
    this.diskHash = next.version.hash;
    this.problem = null;
    const model = this.model;
    if (model) {
      this.reloading = true;
      try {
        const reload = (): void => model.setValue(next.text);
        if (this.keepPlace) this.keepPlace(reload);
        else reload();
      } finally {
        this.reloading = false;
      }
      this.savedVersionId = model.getAlternativeVersionId();
      this.breaksAt = new Map([[this.savedVersionId, this.savedBreaks]]);
    }
    this.refresh(true);
  }

  // --- saving -----------------------------------------------------------------
  /** Save. True when nothing is unsaved any more. Never rejects. */
  async save(write: Write | undefined = bridge()?.write): Promise<boolean> {
    // one at a time: a second Ctrl+S waits, then saves what was typed since
    while (this.inFlight) await this.inFlight;
    if (!this.dirty) return true;
    this.inFlight = this.saveOnce(write).finally(() => {
      this.inFlight = null;
      this.refresh(true);
    });
    this.refresh(true);
    await this.inFlight;
    return !this.dirty;
  }

  private async saveOnce(write: Write | undefined): Promise<boolean> {
    const from = this.loaded;
    const versionId = this.model?.getAlternativeVersionId() ?? 0;
    const { breaks, encoding, bom } = this;
    const text = this.currentText();
    let result: FileWriteResult | null = null;
    try {
      result = answered(
        await write?.({ root: from.root, path: from.path, text, encoding, bom, base: from.version.hash })
      ) ?? null;
    } catch {
      result = null;
    }
    if (!result?.ok) {
      this.problem = result
        ? { reason: result.reason, char: result.char, line: result.line }
        : { reason: 'failed' };
      return false;
    }
    this.problem = null;
    this.saves += 1;
    this.loaded = { ...from, text, encoding, bom, version: result.version };
    this.savedVersionId = versionId;
    this.savedBreaks = breaks;
    this.breaksAt.set(versionId, breaks);
    // read again, it is this encoding and not a new guess at one
    if (encoding !== 'utf-8' && encoding !== 'utf-16le' && encoding !== 'utf-16be') {
      chooseDocumentEncoding(from.path, encoding);
    }
    // our own save is what the disk holds now, unless something newer was seen
    if (this.diskHash === from.version.hash) this.diskHash = result.version.hash;
    return true;
  }

  dispose(): void {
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
    return {
      dirty: this.dirty,
      saving: this.inFlight !== null,
      stale: this.diskHash !== this.loaded.version.hash,
      problem: this.problem,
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
    if (!this.dirty) this.problem = null;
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

export function isUnsaved(panelId: string | undefined): boolean {
  return bufferOf(panelId)?.unsaved === true;
}

/** Of these panels, the ones with unsaved text. */
export function unsavedAmong(panelIds: readonly string[]): string[] {
  return panelIds.filter((id) => isUnsaved(id));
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
