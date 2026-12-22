// Which sessions are writing a file at this moment (E43 step 6c, issue 2108).
// `stream-file-edits.ts` says what each session writes; this answers it per file,
// for the viewers that have one open. Several sessions can write the same file.
import type { FileWriter } from '../../shared/ipc/fs';
import { HOST_STYLE, isWithinRoot } from './read-scope';

/** What a session is writing now. `files` as its tools named them, made absolute. */
export interface SessionEditing {
  /** the RUNNING session: its card may be gone by the time it says it is done */
  readonly liveId: string;
  readonly writer: FileWriter;
  readonly files: readonly string[];
}

export class FileHolders {
  private readonly held = new Map<string, { writer: FileWriter; reals: ReadonlySet<string> }>();

  /** Replaces what this session is writing. Returns the files whose answer changed. */
  set(liveId: string, writer: FileWriter, reals: readonly string[]): string[] {
    const was = this.held.get(liveId)?.reals ?? new Set<string>();
    const now = new Set(reals);
    if (now.size > 0) this.held.set(liveId, { writer, reals: now });
    else this.held.delete(liveId);
    return [...new Set([...was, ...now])].filter((real) => was.has(real) !== now.has(real));
  }

  of(real: string): FileWriter[] {
    return [...this.held.values()].filter((s) => s.reals.has(real)).map((s) => s.writer);
  }

  /** Who is writing `real` or, when it is a folder, anything in it (E43 step 8). */
  within(real: string): FileWriter[] {
    return [...this.held.values()]
      .filter((s) => [...s.reals].some((held) => isWithinRoot(real, held, HOST_STYLE)))
      .map((s) => s.writer);
  }
}
