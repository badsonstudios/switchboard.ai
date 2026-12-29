// The files a session sent the user (issue 2358): which path a handle names.
//
// THIS LIST IS THE PERMISSION. A sent file is usually outside the session's
// folder (a temp folder, most often), where the app's read rules open nothing.
// What makes one readable is that THIS process read its path out of a
// `SendUserFile` call the CLI said went through, and wrote it down here. The
// page holds the handle and no path, so it can ask about nothing else.
//
// Paths only, and never a byte of the file: it is read when it is looked at,
// so what is shown is the file as it is now.
import { randomUUID } from 'crypto';
import path from 'path';
import type { SendCall } from '../../shared/sent-file';

interface Held {
  owner: object;
  /** absolute, or undefined when nobody could say where the file is */
  file: string | undefined;
}

export class SentFileStore {
  private readonly held = new Map<string, Held>();

  constructor(private readonly mint: () => string = randomUUID) {}

  /** Write these paths down for `owner`, and answer one handle each, in order. */
  keep(owner: object, files: readonly (string | undefined)[]): string[] {
    return files.map((file) => {
      const id = this.mint();
      this.held.set(id, { owner, file });
      return id;
    });
  }

  /** Is this a handle of ours? One can name a file whose place is not known. */
  has(id: string): boolean {
    return this.held.has(id);
  }

  /** The path this handle names, or undefined. */
  get(id: string): string | undefined {
    return this.held.get(id)?.file;
  }

  drop(ids: readonly string[]): void {
    for (const id of ids) this.held.delete(id);
  }

  dropOwner(owner: object): void {
    for (const [id, h] of this.held) if (h.owner === owner) this.held.delete(id);
  }

  get size(): number {
    return this.held.size;
  }
}

/** The app's one store. Every Feed buffer keeps into it unless told otherwise. */
export const sentFiles = new SentFileStore();

/** The last name in a path, whichever way its slashes lean. */
const lastName = (file: string): string => file.split(/[\\/]/).filter(Boolean).pop() ?? file;

/** A character that shows as nothing, or turns the text after it round. */
const misleads = (code: number): boolean =>
  code < 0x20 ||
  (code >= 0x7f && code <= 0x9f) ||
  (code >= 0x200b && code <= 0x200f) ||
  (code >= 0x2028 && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

/**
 * What a file is called on screen. An agent chose this name, so a character
 * that can make `fdp.exe` read as `exe.pdf` is shown as the "not a character"
 * mark instead of doing that.
 */
export function sentName(file: string): string {
  return [...lastName(file)]
    .map((c) => (misleads(c.codePointAt(0) ?? 0) ? String.fromCharCode(0xfffd) : c))
    .join('');
}

/**
 * Where each file of a call is, absolute.
 *
 * The CLI's own answer first (`attached`): it worked the path out from the
 * folder it was in, which is not always the session's. It is taken only when
 * it plainly answers THIS call: as many as were asked for, and each with the
 * name that was asked for. Without it an absolute path stands as it is, and a
 * relative one is worked out from the folder on the call's own line. With
 * neither, nobody knows, and nothing is guessed.
 */
export function sentPaths(call: SendCall, attached: readonly string[] | undefined): (string | undefined)[] {
  const answers = attached?.length === call.files.length ? attached : undefined;
  return call.files.map((asked, i) => {
    const said = answers?.[i];
    if (said !== undefined && path.isAbsolute(said) && lastName(said) === lastName(asked)) return said;
    if (path.isAbsolute(asked)) return asked;
    return call.cwd !== undefined && path.isAbsolute(call.cwd) ? path.resolve(call.cwd, asked) : undefined;
  });
}
