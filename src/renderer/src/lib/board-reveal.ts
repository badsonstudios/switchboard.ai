// "Show me this item on its board" (issue 2298): a click on a count in the
// Sessions list opens the PM's board, which can be behind another tab, in a
// project that is not on screen, or not drawn yet. So the wish is kept here, and
// the board takes it when it is on screen.
import * as React from 'react';

interface Wish {
  pm: string;
  jobId: string;
  itemId: string;
  at: number;
}

/** A board that takes longer than this never came: do not jump about later. */
const KEPT_MS = 15_000;

let wish: Wish | undefined;
const listeners = new Set<() => void>();
const emit = (): void => {
  for (const l of listeners) l();
};

export function revealItem(pm: string, jobId: string, itemId: string): void {
  wish = { pm, jobId, itemId, at: Date.now() };
  emit();
}

/** Done, or no use any more. */
export function revealed(done: Wish): void {
  if (wish !== done) return;
  wish = undefined;
  emit();
}

const wishFor = (pm: string): Wish | undefined => (wish?.pm === pm && Date.now() - wish.at < KEPT_MS ? wish : undefined);

/** The item this PM's board is asked to show, until it has. */
export function useWish(pm: string): Wish | undefined {
  return React.useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => wishFor(pm),
    () => undefined
  );
}
