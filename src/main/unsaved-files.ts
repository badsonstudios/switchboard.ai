// The unsaved-files question when the app closes (E43 step 5, §5.37).
//
// The TEXT lives in the window; main only knows which files have some, because
// the window says so on every change (`fs:unsaved`). Main has to ask: a window
// cannot hold its own close open while it waits for an answer, and a popped-out
// panel has no page of its own to ask from.
//
// SAVE IS THE WINDOW'S JOB. Main asks it to save everything (`fs:saveAll`) and
// waits to be told what is still unsaved (`fs:saveAllDone`). Anything other
// than "nothing" keeps the app open, and so does no answer at all.
//
// A SAVE THAT IS RUNNING IS WAITED FOR, whatever the answer was: the window
// counts its file as unsaved until it has landed, and main waits for the ones the
// window no longer knows about (its tab was closed, or "Don't save").
import path from 'path';
import type { Logger } from './log/logger';

/** `true`: nothing is lost by closing now, or the user said to lose it. */
export type UnsavedAnswer = boolean;

export interface UnsavedBox {
  type: 'warning';
  buttons: string[];
  defaultId: number;
  cancelId: number;
  title: string;
  message: string;
  detail?: string;
}

export interface UnsavedFilesDeps {
  /** the native box; answers the index of the button */
  ask: (box: UnsavedBox) => number;
  /** ask the window to save everything; false when there is nobody to ask */
  requestSave: (id: number) => boolean;
  /** saves on their way to the disk (`fs/write-file.ts`) */
  writes?: { running: () => boolean; landed: () => Promise<void> };
  log: Pick<Logger, 'info' | 'warn'>;
  /** how long the window has to answer */
  timeoutMs?: number;
}

/** long enough for a network folder; the user can always choose Don't save after it */
const SAVE_TIMEOUT_MS = 30_000;
/** names a native box can show without outgrowing a small screen */
const LISTED = 10;

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p): p is string => typeof p === 'string') : []);

export function listed(files: readonly string[]): string {
  const lines = files.slice(0, LISTED).map((f) => `${path.basename(f)}  (${path.dirname(f)})`);
  if (files.length > LISTED) lines.push(`and ${files.length - LISTED} more`);
  return lines.join('\n');
}

export class UnsavedFiles {
  private files: readonly string[] = [];
  private asking: Promise<UnsavedAnswer> | null = null;
  private waiting: { id: number; done: (left: string[], lost?: boolean) => void } | null = null;
  private lastId = 0;
  /** the user said to lose what is listed, and nothing was listed since */
  private discarded = false;

  constructor(private readonly deps: UnsavedFilesDeps) {}

  /** `fs:unsaved`: the whole list, every time it changes. */
  report(files: unknown): void {
    this.files = strings(files);
    this.discarded = false;
  }

  /** `fs:saveAllDone`: what is STILL unsaved after trying. */
  saved(id: unknown, left: unknown): void {
    // an answer that is not a list says nothing about any of them
    if (this.waiting?.id === id) this.waiting?.done(Array.isArray(left) ? strings(left) : [...this.files]);
  }

  /** The window's page is gone, and its unsaved text with it. */
  windowLost(): void {
    if (this.files.length > 0) this.deps.log.warn('the window was lost with unsaved files', { files: this.files.length });
    // a save that was running did not finish as far as anybody knows
    const lost = [...this.files];
    this.files = [];
    this.waiting?.done(lost, true);
  }

  /** Must closing wait: for an answer, or for a save to land? */
  any(): boolean {
    return this.files.length > 0 || this.deps.writes?.running() === true;
  }

  /** After `settle` said yes: is that still so? Text can be typed in between. */
  mayClose(): boolean {
    return this.discarded || !this.any();
  }

  /** Ask, save if told to, and say whether it is all right to close now. */
  settle(): Promise<UnsavedAnswer> {
    if (!this.any()) return Promise.resolve(true);
    this.asking ??= this.run().finally(() => {
      this.asking = null;
    });
    return this.asking;
  }

  private async run(): Promise<UnsavedAnswer> {
    this.discarded = false;
    const n = this.files.length;
    // only a save nobody is editing any more: nothing to ask
    if (n === 0) return this.landed();
    const choice = this.deps.ask({
      type: 'warning',
      buttons: ['Save', "Don't save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      title: 'Unsaved changes',
      message: n === 1 ? 'Save the changes to this file?' : `Save the changes to these ${n} files?`,
      detail: `${listed(this.files)}\n\nChanges you don't save are lost.`,
    });
    if (choice === 1) {
      this.deps.log.info('closing without saving, as asked', { files: n });
      this.discarded = true;
      return this.landed();
    }
    if (choice !== 0) return false;
    const { left, lost } = await this.saveAll();
    // typed in again while the rest was being saved: that text needs an answer too
    if (left.length === 0) return this.files.length > 0 ? this.run() : this.landed();
    this.deps.log.warn('still open: files could not be saved', { files: left.length, lost });
    this.deps.ask({
      type: 'warning',
      buttons: ['OK'],
      defaultId: 0,
      cancelId: 0,
      title: 'Not saved',
      message: lost
        ? 'The window stopped working while these files were being saved. Some of them may not have been.'
        : 'Some files could not be saved, so the app is still open.',
      detail: lost ? listed(left) : `${listed(left)}\n\nThe reason is shown above each file's text.`,
    });
    return false;
  }

  /**
   * Wait for the saves on their way to the disk. One that never ends does not
   * keep the app open for ever: no text on screen depends on it, and a file is
   * replaced whole or not at all.
   */
  private async landed(): Promise<true> {
    if (!this.deps.writes?.running()) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), this.deps.timeoutMs ?? SAVE_TIMEOUT_MS)));
    const end = await Promise.race([this.deps.writes.landed(), late]);
    clearTimeout(timer);
    if (end === 'late') this.deps.log.warn('closing although a save has not finished');
    return true;
  }

  private saveAll(): Promise<{ left: string[]; lost: boolean }> {
    const id = ++this.lastId;
    return new Promise((resolve) => {
      const finish = (left: string[], lost = false): void => {
        clearTimeout(timer);
        this.waiting = null;
        resolve({ left, lost });
      };
      const timer = setTimeout(() => finish([...this.files]), this.deps.timeoutMs ?? SAVE_TIMEOUT_MS);
      this.waiting = { id, done: finish };
      if (!this.deps.requestSave(id)) finish([...this.files]);
    });
  }
}

/**
 * The window is closing. True: refuse this close; `closeAgain` is called once
 * nothing is left to lose, and never if something is. Its argument says whether
 * that still held a moment later: if not, this has to be asked again.
 */
export function holdClose(files: UnsavedFiles, closeAgain: (agreed: boolean) => void): boolean {
  if (!files.any()) return false;
  void files.settle().then((go) => {
    // a turn later: Electron is still finishing the close it was refused
    if (go) setTimeout(() => closeAgain(files.mayClose()), 0);
  });
  return true;
}
