// The guard on a control whose QUESTION can change under the pointer (P2-E14-02,
// shared since issue 2195).
//
// "Needs you" in the Sessions list, and the strip of worker sessions' requests in a PM session,
// swap in the next held request where the last one was. A second click, or a
// double click, would then answer a request nobody has read. So what a new
// request shows takes no answer for a moment.
import React from 'react';

/** how long after a NEW request shows before it takes an answer */
export const REARM_MS = 400;
/** the longest an answer that never lands can hold the controls back */
export const REARM_CEILING_MS = 5_000;

/**
 * Has `id` been on screen for long enough to be answered?
 *
 * False from the very render that shows another id, not from an effect after
 * it: the answer is compared with the id that was armed, so there is no frame
 * in which the new request has the old one's permission to be clicked.
 */
export function useArmed(id: string | null): boolean {
  const [armed, setArmed] = React.useState<string | null>(null);
  React.useEffect(() => {
    setArmed(null);
    if (id === null) return;
    const timer = setTimeout(() => setArmed(id), REARM_MS);
    return () => clearTimeout(timer);
  }, [id]);
  return id !== null && armed === id;
}
