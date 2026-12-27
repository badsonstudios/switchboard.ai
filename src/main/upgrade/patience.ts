// Waiting for a file that somebody else has open (issue 2260). On Windows a virus
// scanner opens every file that was just written, and while it has it, the file
// cannot be renamed, removed or written, nor can the folder it is in be renamed.
//
// TWO RULES FOR WHOEVER USES THIS. Ask again for the smallest thing that failed:
// a file that is written once more is one more file for the scanner to open. And
// leave out what can be left out: a new file under its own name needs nobody's leave.
export type Patience = <T>(what: () => T, forMs?: number) => Promise<T>;

/** For a file somebody has open: a slow scanner on a slow disk is done by then. */
export const HELD_MS = 12_000;
/** For anything else, a full disk for one: waiting seldom helps, and the window waits too. */
export const OTHER_MS = 1_500;

const HELD = new Set(['EPERM', 'EBUSY', 'EACCES']);

export function patience(wait: (ms: number) => Promise<void>): Patience {
  return async (what, forMs) => {
    for (let waited = 0, ms = 50; ; ms = Math.min(ms * 2, 500)) {
      try {
        return what();
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | null)?.code ?? '';
        if (waited >= (forMs ?? (HELD.has(code) ? HELD_MS : OTHER_MS))) throw err;
      }
      await wait(ms);
      waited += ms;
    }
  };
}
