// Has this control moved in the last moment? (issue 2195)
//
// A click lands on what is under the pointer NOW, and the user aimed at what was
// there a moment ago. Anything can move a control: a bar that comes or goes, a
// message box that grows, a pane that is dragged. So nobody reports a move here;
// where the control is gets compared with where it was, at intervals and at the
// press itself.
import { REARM_MS } from './rearm';

/** how often the places are written down; the press is judged against the last time */
export const LOOK_MS = 100;

interface Place {
  x: number;
  y: number;
  /** how far everything around it is scrolled */
  sx: number;
  sy: number;
}

const placeOf = (el: Element): Place => {
  const { left, top } = el.getBoundingClientRect();
  const at = { x: left, y: top, sx: 0, sy: 0 };
  for (let up = el.parentElement; up; up = up.parentElement) {
    at.sx += up.scrollLeft;
    at.sy += up.scrollTop;
  }
  return at;
};

/**
 * Scrolled by the user, a control is where he put it: it moved on the screen by
 * as much as something around it was scrolled. One that is pinned does not move
 * on the screen at all.
 */
const moved = (a: Place, b: Place): boolean =>
  (Math.abs(a.x - b.x) > 1 && Math.abs(a.x + a.sx - b.x - b.sx) > 1) ||
  (Math.abs(a.y - b.y) > 1 && Math.abs(a.y + a.sy - b.y - b.sy) > 1);

export class MovedUnder {
  private readonly seen = new WeakMap<Element, { place: Place; movedAt: number }>();

  /** Write down where these are. `own`: what the user just did moved them, so that is no surprise. */
  look(els: Iterable<Element>, own = false): void {
    for (const el of els) {
      const place = placeOf(el);
      const was = this.seen.get(el);
      const movedAt = was && !own && moved(was.place, place) ? performance.now() : (was?.movedAt ?? -Infinity);
      this.seen.set(el, { place, movedAt });
    }
  }

  /** Has it been where it is for a moment? One never seen before has not moved. */
  steady(el: Element): boolean {
    return performance.now() - (this.seen.get(el)?.movedAt ?? -Infinity) >= REARM_MS;
  }
}
