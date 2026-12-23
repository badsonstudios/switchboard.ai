// What a control shows between the click and main's answer (issue 2143).
//
// A page that shows only what main holds would flick the radio you clicked back
// to the old one for the length of a round trip. So it shows what you picked
// until the answer is in, and from then on what is held.
import React from 'react';

/** `[what to show, pick]`; `pick` is given the store call the pick started. */
export function useWanted<T>(held: T): [T, (value: T, stored: Promise<unknown>) => void] {
  const [wanted, setWanted] = React.useState<{ value: T } | null>(null);
  const latest = React.useRef(0);
  const pick = (value: T, stored: Promise<unknown>): void => {
    const mine = ++latest.current;
    setWanted({ value });
    const done = (): void => {
      if (latest.current === mine) setWanted(null);
    };
    void stored.then(done, done);
  };
  return [wanted ? wanted.value : held, pick];
}
