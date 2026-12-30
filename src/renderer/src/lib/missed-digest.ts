// What quiet hours held back, for the banner that says it when they are over
// (P2-E14-05c, issue 2334). The list is main's (`shared/suppressed.ts`), the
// arithmetic is `digest.ts`; this is the subscription and the clock.
//
// NOT WHILE IT IS QUIET. A banner that grew through the night would be the
// noise the user asked not to have. So it waits for the window to end, and
// since main has no push for that, the state is asked for every so often, only
// while something is held. An answer that does not come counts as "not quiet":
// a digest shown early is better than one never shown.
import React from 'react';
import { answered } from '../../../shared/ipc/refusal';
import type { SuppressedEvent } from '../../../shared/suppressed';
import type { QuietState } from '../../../shared/quiet-hours';
import { buildDigest, EMPTY_DIGEST, type Digest } from './digest';

/** How often to ask whether quiet hours are over, while something is held. */
export const QUIET_POLL_MS = 30_000;

export interface MissedDigest {
  digest: Digest;
  /** clears exactly the ids the banner accounted for, never "everything" */
  clear: (ids: readonly string[]) => void;
}

/** `settings`: the quiet hours as the Settings page last had them; a new object asks again at once. */
export function useMissedDigest(settings: QuietState | null): MissedDigest {
  const [held, setHeld] = React.useState<readonly SuppressedEvent[]>([]);
  // null: not known yet, and then nothing is drawn, so that neither a start in
  // the middle of the night nor the first thing held in it flashes the banner
  const [quiet, setQuiet] = React.useState<boolean | null>(null);

  const reload = React.useCallback(() => {
    void Promise.resolve(window.switchboard?.notifications?.listSuppressed?.())
      // `answered` before `??` (#440): a refusal is neither null nor undefined
      .then((list) => setHeld(answered(list) ?? []))
      .catch(() => undefined);
  }, []);

  React.useEffect(() => {
    reload();
    const off = window.switchboard?.notifications?.onSuppressed?.((rec) =>
      // by id: a push can race the first read
      setHeld((prev) => (prev.some((e) => e.id === rec.id) ? prev : [...prev, rec]))
    );
    return () => off?.();
  }, [reload]);

  const waiting = held.length > 0;
  React.useEffect(() => {
    if (!waiting) {
      // the answer was about what was held then: the next one, tonight, asks again
      setQuiet(null);
      return;
    }
    let alive = true;
    const ask = (): void => {
      void Promise.resolve(window.switchboard?.notifications?.quietState?.())
        .then((s) => answered(s)?.active === true)
        .catch(() => false)
        .then((active) => {
          if (alive) setQuiet(active);
        });
    };
    ask();
    const timer = setInterval(ask, QUIET_POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [waiting, settings]);

  const clear = React.useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      const drop = new Set(ids);
      // at once, then corrected by main's answer: a refused clear puts it back
      setHeld((prev) => prev.filter((e) => !drop.has(e.id)));
      void Promise.resolve(window.switchboard?.notifications?.clearSuppressed?.(ids))
        .then((res) => {
          const answer = answered(res);
          if (answer) setHeld(answer.remaining);
          else reload();
        })
        .catch(() => reload());
    },
    [reload]
  );

  const digest = React.useMemo(() => (quiet === false ? buildDigest(held) : EMPTY_DIGEST), [held, quiet]);
  return { digest, clear };
}
