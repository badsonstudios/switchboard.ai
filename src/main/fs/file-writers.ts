// Which session wrote a file (E43 step 6a, issue 2106, §5.37).
//
// The CLI tells us itself: its `PostToolUse` hook fires after a tool call that
// WORKED (a failed one is `PostToolUseFailure`) and names the tool and the file.
// Only the writing tools count. A shell command that writes a file names none.
//
// NOT A GUESS. The hook says that a session wrote the file, not that what is on
// disk now is what it wrote. So the file is looked at when the hook arrives, and
// that copy (its time and its size) is the session's if it was last written at,
// or shortly before, the moment the hook started. Any other copy has no name: a
// later write, or an older file moved over it. Two sessions fit: nobody is named.
//
// Not told apart: another program writing in the moment between a tool's write
// and its hook starting. The session did change the file then, just not last.
import type { FileWriter } from '../../shared/ipc/fs';
import { toolCategory } from '../../shared/tool-taxonomy';
import { EXACT } from './edit-state';
import { isWithinRoot } from './read-scope';

/** A tool call that wrote a file, as the hook reported it. */
export interface ToolWrite {
  readonly file: string;
  /** when the hook started, which is just after the tool finished */
  readonly at: number;
}

/** How long before the hook the write may have been: starting a process can be slow. */
export const WRITTEN_BEFORE_MS = 30_000;
/** the disk's clock and ours are read differently, and can differ by a little */
export const CLOCK_SLACK_MS = 50;
/** writes remembered per file, and files */
const PER_FILE = 8;
const FILES = 500;

/** The file a `PostToolUse` hook says was written, or null for any other hook. */
export function toolWriteOf(payload: Readonly<Record<string, unknown>>, at: number): ToolWrite | null {
  if (payload.hook_event_name !== 'PostToolUse' || typeof payload.tool_name !== 'string') return null;
  if (toolCategory(payload.tool_name) !== 'edit') return null;
  const input = (payload.tool_input ?? {}) as { file_path?: unknown; notebook_path?: unknown };
  const file = input.file_path ?? input.notebook_path;
  return typeof file === 'string' && file !== '' ? { file, at } : null;
}

/** Which copy of a file: enough to tell two apart, without reading it. */
export interface CopyStat {
  readonly mtimeMs: number;
  readonly size: number;
}

interface Entry extends FileWriter, CopyStat {}

export class FileWriters {
  /** real path -> its last writes, oldest first; the least recently written file goes first */
  private readonly files = new Map<string, Entry[]>();

  /**
   * `real` is `ReadScope`'s spelling, as it is in `writerOf`; `at` is when the
   * hook started, and `copy` what the disk had when it reached us.
   */
  record(real: string, writer: FileWriter, at: number, copy: CopyStat): void {
    if (copy.mtimeMs > at + CLOCK_SLACK_MS || copy.mtimeMs < at - WRITTEN_BEFORE_MS) return;
    const was = this.files.get(real) ?? [];
    this.files.delete(real);
    this.files.set(real, [...was, { ...writer, mtimeMs: copy.mtimeMs, size: copy.size }].slice(-PER_FILE));
    if (this.files.size > FILES) this.files.delete(this.files.keys().next().value as string);
  }

  /** `from`, a file or a folder of them, goes by the name `to` now (E43 step 8). */
  moved(from: string, to: string): void {
    for (const [real, entries] of [...this.files]) {
      if (!isWithinRoot(from, real, EXACT)) continue;
      this.files.delete(real);
      this.files.set(to + real.slice(from.length), entries);
    }
  }

  /** Who wrote this copy of `real`, if anybody said so. */
  writerOf(real: string, copy: CopyStat): FileWriter | undefined {
    const fits = (this.files.get(real) ?? []).filter((e) => e.mtimeMs === copy.mtimeMs && e.size === copy.size);
    const last = fits.at(-1);
    if (!last || fits.some((e) => e.session !== last.session)) return undefined;
    return { session: last.session, name: last.name };
  }
}
