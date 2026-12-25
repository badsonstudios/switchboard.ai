// Can a held request be read where it is drawn? (issues 2195, 2203 and 2216)
//
// An approval bar shares its column with a conversation and a message box, and
// what gives when the column is short is the text of the request: Allow and Deny
// never do (#972). So the text can be squeezed to nothing beside a working Allow.
// Whoever draws an approval asks here, about the elements as they are laid out.
import React from 'react';
import { LOOK_MS } from './moved-under';

/** the least of a request's text that can be called readable: a few lines */
const READABLE_PX = 75;
const READABLE_DIFF_PX = 96;

const over = (el: Element): boolean => el.scrollHeight > el.clientHeight + 1;

/** Is enough of the request's text beside its buttons? True for a bar that is not drawn. */
export function canBeRead(bar: HTMLElement): boolean {
  if (bar.clientHeight === 0) return true;
  const diff = bar.querySelector('[data-approval-diff-slot]');
  const text = bar.querySelector('[data-approval-plan], [data-preview]');
  const enough =
    // a short change needs only the room it takes, as a short command does
    (!diff || diff.clientHeight >= READABLE_DIFF_PX || diff.querySelector('[data-all-shown]') !== null) &&
    (diff !== null || !text || text.clientHeight >= Math.min(text.scrollHeight, READABLE_PX));
  // a bar that scrolls has some of it under its pinned buttons
  return enough && !over(bar);
}

const TEXTS =
  ':scope > [data-preview], :scope > [data-preview] *, [data-approval-argument], [data-approval-reason]';

/**
 * Does the text in the simple boxes go on beyond what they show? However far it
 * is scrolled: this says that there is more than fits, not where the user is.
 * Not a diff or a plan, which are made to be scrolled and look it.
 */
export function goesBeyond(card: HTMLElement): boolean {
  return [...card.querySelectorAll(TEXTS)].some(
    (el) => el.scrollHeight > el.clientHeight + 4 && el.clientHeight > 0
  );
}

/** Is the heading's one line cut, where what it names stands nowhere else? */
export function lineIsCut(card: HTMLElement): boolean {
  const line = card.querySelector('[data-approval-line]');
  return line !== null && line.scrollWidth > line.clientWidth + 1;
}

/** what of a request has to be seen: its tool, what it names, why it is asked, and its text */
const PARTS =
  '[data-approval-name], [data-approval-argument], [data-approval-reason], [data-approval-plan], [data-preview]';
/** something in it runs off sideways, where nobody looks for the rest */
const runsOff = (el: Element): boolean => el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1;

/**
 * Is ALL of the request on screen (issue 2249)? The stricter question of a place
 * that has little room and scrolls: nothing cut, nothing to be scrolled to in a
 * box of its own, down or sideways, a plan included, nothing folded away in one,
 * and no part of it outside of `port`, the part that scrolls around the card.
 */
export function allInSight(card: HTMLElement, port: Element | null): boolean {
  // folded away by the plan itself, whatever its size
  if (card.querySelector('[data-approval-plan] details:not([open])')) return false;
  if (card.clientHeight === 0) return true; // not drawn
  if (!canBeRead(card) || goesBeyond(card)) return false;
  const plan = card.querySelector('[data-approval-plan]');
  if (plan && over(plan)) return false;
  const parts = [...card.querySelectorAll(PARTS)];
  if (parts.some((el) => runsOff(el) || [...el.querySelectorAll('*')].some(runsOff))) return false;
  if (!port) return true;
  const view = port.getBoundingClientRect();
  return parts
    .map((el) => el.getBoundingClientRect())
    .every((box) => box.top >= view.top - 1 && box.bottom <= view.bottom + 1);
}

export interface ApprovalRoom {
  /** too little of it can be seen: it has to say so, and nothing here may allow it */
  small: boolean;
  /** it goes on beyond what is shown */
  beyond: boolean;
  /** the end of the path or the address in the heading is cut off */
  lineCut: boolean;
  /** look now, and say whether it can be read: for the moment of a press */
  look: () => boolean;
}

/**
 * The room a request has, kept up to date. Looked at after every render and then
 * at intervals, like `moved-under`: a pane that is dragged, a message box that
 * grows and a diff that loads all change it, and none of them reports it here.
 */
export function useApprovalRoom(card: React.RefObject<HTMLElement | null>, on: boolean): ApprovalRoom {
  const [small, setSmall] = React.useState(false);
  const [beyond, setBeyond] = React.useState(false);
  const [lineCut, setLineCut] = React.useState(false);
  const look = (): boolean => {
    if (!on || !card.current) return true;
    const read = canBeRead(card.current);
    setSmall(!read);
    setBeyond(goesBeyond(card.current));
    setLineCut(lineIsCut(card.current));
    return read;
  };
  // before the first paint: there is no frame with an Allow beside nothing
  React.useLayoutEffect(() => void look());
  React.useEffect(() => {
    if (!on) return;
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [on]);
  return { small, beyond, lineCut, look };
}
