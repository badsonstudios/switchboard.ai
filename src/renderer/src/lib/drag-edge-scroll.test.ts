// @vitest-environment jsdom
// Issue 1727: a drag held near the edge of the Sessions list scrolls it.
//
// The speed curve is pure and tested as numbers. The controller is tested on
// a box whose layout and scroll position this file draws by hand (jsdom has no
// layout) and a frame clock it steps by hand, so "keeps going while the
// pointer rests" and "stops at once" are statements about frames, not about
// timing. That the real list scrolls under a real drag is the e2e's to show.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  attachDragEdgeScroll,
  edgeScrollSpeed,
  EDGE_SPEED_MAX,
  EDGE_SPEED_MIN,
  EDGE_SPEED_STEADY,
  EDGE_ZONE,
  EdgeScrollClock,
} from './drag-edge-scroll';

describe('edgeScrollSpeed — the zones and the speed curve', () => {
  // a list from y = 100 to y = 500
  const at = (y: number, reduced = false): number => edgeScrollSpeed(y, 100, 500, reduced);

  it('does nothing in the middle of the list, or outside it', () => {
    expect(at(300)).toBe(0);
    expect(at(100 + EDGE_ZONE)).toBe(0); // the inner side of the zone is outside it
    expect(at(500 - EDGE_ZONE)).toBe(0);
    expect(at(99)).toBe(0);
    expect(at(501)).toBe(0);
  });

  it('scrolls toward the start in the top zone and toward the end in the bottom one', () => {
    expect(at(110)).toBeLessThan(0);
    expect(at(490)).toBeGreaterThan(0);
  });

  it('is slow at the inner side of a zone and capped at the edge', () => {
    expect(at(500)).toBe(EDGE_SPEED_MAX);
    expect(at(100)).toBe(-EDGE_SPEED_MAX);
    const inner = at(500 - EDGE_ZONE + 0.01);
    expect(inner).toBeGreaterThanOrEqual(EDGE_SPEED_MIN);
    expect(inner).toBeLessThan(EDGE_SPEED_MIN + 1);
  });

  it('grows the closer the pointer is to the edge, never past the cap', () => {
    let previous = 0;
    for (let y = 500 - EDGE_ZONE + 1; y <= 500; y += 1) {
      const v = at(y);
      expect(v).toBeGreaterThan(previous);
      expect(v).toBeLessThanOrEqual(EDGE_SPEED_MAX);
      previous = v;
    }
    // the same curve, mirrored, at the top
    expect(at(105)).toBe(-at(495));
  });

  it('under reduced motion: one steady speed, no ramp', () => {
    expect(at(500 - EDGE_ZONE + 1, true)).toBe(EDGE_SPEED_STEADY);
    expect(at(500, true)).toBe(EDGE_SPEED_STEADY);
    expect(at(100, true)).toBe(-EDGE_SPEED_STEADY);
    expect(at(300, true)).toBe(0);
  });

  it('keeps a middle to rest in when the list is short', () => {
    // 60px tall: each zone is a third of it, not 40px that would overlap
    expect(edgeScrollSpeed(30, 0, 60)).toBe(0);
    expect(edgeScrollSpeed(19, 0, 60)).toBeLessThan(0);
    expect(edgeScrollSpeed(41, 0, 60)).toBeGreaterThan(0);
  });

  it('a box with no size never scrolls', () => {
    expect(edgeScrollSpeed(10, 10, 10)).toBe(0);
    expect(edgeScrollSpeed(10, 20, 10)).toBe(0);
  });
});

/** a frame clock stepped by hand, ~60 frames a second */
function fakeClock(): EdgeScrollClock & { advance: (ms: number) => void; pending: () => number } {
  let queue: Array<{ id: number; cb: (t: number) => void }> = [];
  let next = 0;
  let now = 0;
  return {
    frame: (cb) => {
      queue.push({ id: ++next, cb });
      return next;
    },
    cancel: (id) => {
      queue = queue.filter((q) => q.id !== id);
    },
    advance(ms) {
      const end = now + ms;
      while (now < end) {
        now += 16;
        const run = queue;
        queue = [];
        for (const q of run) q.cb(now);
      }
    },
    pending: () => queue.length,
  };
}

/** a jsdom drag event: jsdom has no DragEvent */
function drag(type: string, x: number, y: number, types: string[] = ['application/x-switchboard-group']): Event {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'dataTransfer', { value: { types } });
  return e;
}

describe('attachDragEdgeScroll — the list scrolls while a drag rests near its edge', () => {
  let list: HTMLDivElement;
  let clock: ReturnType<typeof fakeClock>;
  let detach: () => void;
  // the list's box on screen, and how far it can scroll
  const box = { left: 0, top: 100, right: 200, bottom: 500 };
  const max = { y: 1000, x: 800 };
  let pos: { x: number; y: number };

  beforeEach(() => {
    list = document.createElement('div');
    document.body.appendChild(list);
    pos = { x: 0, y: 0 };
    list.getBoundingClientRect = () =>
      ({ ...box, width: box.right - box.left, height: box.bottom - box.top, x: box.left, y: box.top }) as DOMRect;
    for (const axis of ['x', 'y'] as const) {
      Object.defineProperty(list, axis === 'y' ? 'scrollTop' : 'scrollLeft', {
        configurable: true,
        get: () => pos[axis],
        // as a browser does: clamped to the ends, never past them
        set: (v: number) => {
          pos[axis] = Math.max(axis === 'x' ? -max.x : 0, Math.min(max[axis], v));
        },
      });
    }
    clock = fakeClock();
    detach = attachDragEdgeScroll(list, 'y', clock);
  });

  afterEach(() => {
    detach();
    list.remove();
  });

  it('keeps scrolling down while the pointer rests at the bottom, with no further dragover', () => {
    list.dispatchEvent(drag('dragover', 100, 499));
    clock.advance(500);
    const after = pos.y;
    expect(after).toBeGreaterThan(0);
    clock.advance(500);
    expect(pos.y).toBeGreaterThan(after);
  });

  it('goes by time, not by frames: about the cap per second at the very edge', () => {
    list.dispatchEvent(drag('dragover', 100, 500));
    clock.advance(512); // 32 frames of 16ms
    expect(pos.y).toBeGreaterThan(EDGE_SPEED_MAX * 0.45);
    expect(pos.y).toBeLessThanOrEqual(EDGE_SPEED_MAX * 0.55);
  });

  it('is slower deeper in the zone than at the edge', () => {
    list.dispatchEvent(drag('dragover', 100, 500 - EDGE_ZONE + 5));
    clock.advance(500);
    const slow = pos.y;
    pos.y = 0;
    list.dispatchEvent(drag('dragover', 100, 499));
    clock.advance(500);
    expect(pos.y).toBeGreaterThan(slow * 3);
  });

  it('stops at once when the pointer leaves the zone', () => {
    list.dispatchEvent(drag('dragover', 100, 499));
    clock.advance(200);
    list.dispatchEvent(drag('dragover', 100, 300));
    const held = pos.y;
    expect(clock.pending()).toBe(0);
    clock.advance(500);
    expect(pos.y).toBe(held);
  });

  for (const ending of ['drop', 'dragend', 'pointermove'] as const) {
    it(`stops for good when the drag ends (${ending}), with nothing left running`, () => {
      list.dispatchEvent(drag('dragover', 100, 499));
      clock.advance(200);
      window.dispatchEvent(new MouseEvent(ending));
      const held = pos.y;
      expect(clock.pending()).toBe(0);
      clock.advance(1000);
      expect(pos.y).toBe(held);
    });
  }

  it('stops when the pointer leaves the window', () => {
    list.dispatchEvent(drag('dragover', 100, 499));
    clock.advance(200);
    list.dispatchEvent(drag('dragleave', 100, 499)); // relatedTarget: null
    expect(clock.pending()).toBe(0);
  });

  // Chromium fires `dragenter` + `dragleave`, and no `dragover`, for a move
  // onto a new element; Playwright's mouse showed it
  it('starts from a dragenter alone, and a move between two elements does not stop it', () => {
    const child = document.createElement('div');
    list.appendChild(child);
    child.dispatchEvent(drag('dragenter', 100, 499));
    // ...the old element's leave, with no related target, as Chromium may send it
    list.dispatchEvent(drag('dragleave', 100, 499));
    clock.advance(200);
    expect(pos.y).toBeGreaterThan(0);
    expect(clock.pending()).toBe(1);
  });

  it('stops at the bottom of the list, and does not run on there', () => {
    pos.y = max.y - 3;
    list.dispatchEvent(drag('dragover', 100, 499));
    clock.advance(200);
    expect(pos.y).toBe(max.y);
    expect(clock.pending()).toBe(0);
  });

  it('scrolls up at the top, and stops at the top', () => {
    pos.y = 120;
    list.dispatchEvent(drag('dragover', 100, 101));
    clock.advance(100);
    expect(pos.y).toBeLessThan(120);
    clock.advance(2000);
    expect(pos.y).toBe(0);
    expect(clock.pending()).toBe(0);
  });

  it('does nothing for a pointer level with the edge but beside the list', () => {
    list.dispatchEvent(drag('dragover', 260, 499));
    clock.advance(500);
    expect(pos.y).toBe(0);
    expect(clock.pending()).toBe(0);
  });

  it('hears a dragover that a drop target stopped from bubbling', () => {
    const child = document.createElement('div');
    list.appendChild(child);
    child.addEventListener('dragover', (e) => e.stopPropagation());
    child.dispatchEvent(drag('dragover', 100, 499));
    clock.advance(200);
    expect(pos.y).toBeGreaterThan(0);
  });

  it('once detached, a drag near the edge does nothing', () => {
    detach();
    list.dispatchEvent(drag('dragover', 100, 499));
    clock.advance(500);
    expect(pos.y).toBe(0);
  });

  it('across the top: the same thing sideways, at the left and right ends', () => {
    detach();
    detach = attachDragEdgeScroll(list, 'x', clock);
    list.dispatchEvent(drag('dragover', 199, 300));
    clock.advance(300);
    expect(pos.x).toBeGreaterThan(0);
    expect(pos.y).toBe(0);
    const right = pos.x;
    list.dispatchEvent(drag('dragover', 1, 300));
    clock.advance(300);
    expect(pos.x).toBeLessThan(right);
    // above the row is not over it
    list.dispatchEvent(drag('dragover', 199, 50));
    expect(clock.pending()).toBe(0);
  });

  describe('the drop feedback follows the scroll', () => {
    const delivered: Event[] = [];
    let target: HTMLDivElement;
    beforeEach(() => {
      delivered.length = 0;
      target = document.createElement('div');
      list.appendChild(target);
      target.addEventListener('dragover', (e) => delivered.push(e));
      // jsdom has neither, nor any layout to hit-test against
      class FakeTransfer {
        types: string[] = [];
        setData(type: string): void {
          if (!this.types.includes(type)) this.types.push(type);
        }
      }
      class FakeDrag extends MouseEvent {
        dataTransfer: unknown;
        constructor(type: string, init: MouseEventInit & { dataTransfer?: unknown }) {
          super(type, init);
          this.dataTransfer = init.dataTransfer;
        }
      }
      Object.assign(window, { DataTransfer: FakeTransfer, DragEvent: FakeDrag });
      document.elementFromPoint = () => target;
    });
    afterEach(() => {
      Object.assign(window, { DataTransfer: undefined, DragEvent: undefined });
      // the stub is an own property: deleting it leaves jsdom's own in place
      Reflect.deleteProperty(document, 'elementFromPoint');
    });
    /** every drag event the list and `target` hear, as `type:who` */
    const record = (): string[] => {
      const seen: string[] = [];
      const name = (e: Event): string => (e.target === list ? 'list' : e.target === target ? 'target' : 'other');
      for (const type of ['dragleave', 'dragenter', 'dragover']) {
        list.addEventListener(type, (e) => seen.push(`${type}:${name(e)}`));
      }
      return seen;
    };

    it('delivers dragover again at the resting pointer, with the drag’s types, as the list moves', () => {
      window.dispatchEvent(new MouseEvent('dragstart'));
      list.dispatchEvent(drag('dragover', 100, 499, ['application/x-switchboard-group', 'Files']));
      clock.advance(100);
      expect(delivered.length).toBeGreaterThan(0);
      const echo = delivered[0] as MouseEvent & { dataTransfer: { types: string[] } };
      expect([echo.clientX, echo.clientY]).toEqual([100, 499]);
      expect(echo.dataTransfer.types).toEqual(['application/x-switchboard-group']);
      expect(clock.pending()).toBe(1); // and the scroll goes on
    });

    it('when the scroll brings a different element under the pointer, it is entered and the old one left, in the browser’s order', () => {
      const seen = record();
      window.dispatchEvent(new MouseEvent('dragstart'));
      list.dispatchEvent(drag('dragover', 100, 499)); // the pointer is over the list itself
      seen.length = 0;
      clock.advance(40);
      // ...and the scroll has put `target` there
      expect(seen.slice(0, 3)).toEqual(['dragenter:target', 'dragleave:list', 'dragover:target']);
      const before = delivered.length;
      clock.advance(40);
      // later frames: the same element, so dragover only
      expect(seen.filter((s) => s.startsWith('dragleave')).length).toBe(1);
      expect(delivered.length).toBeGreaterThan(before);
      expect(clock.pending()).toBe(1);
    });

    // issue 2325: the line stayed on the last row, with the pointer below it
    it('when the browser’s own scroll takes the list to its end between two frames, the feedback is brought up to date there', () => {
      pos.y = max.y - 100;
      window.dispatchEvent(new MouseEvent('dragstart'));
      list.dispatchEvent(drag('dragover', 100, 499));
      clock.advance(16);
      expect(delivered.length).toBe(1);
      expect(pos.y).toBeLessThan(max.y);
      const end = document.createElement('div');
      list.appendChild(end);
      const seen = record();
      pos.y = max.y; // not by us
      document.elementFromPoint = () => end;
      end.addEventListener('dragover', (e) => delivered.push(e));
      clock.advance(16);
      expect(seen).toEqual(['dragenter:other', 'dragleave:target', 'dragover:other']);
      expect(delivered.length).toBe(2);
      // and that is the end of it
      expect(clock.pending()).toBe(0);
    });

    it('at the end of the list by our own step, the feedback is not sent a second time', () => {
      pos.y = max.y - 3;
      window.dispatchEvent(new MouseEvent('dragstart'));
      list.dispatchEvent(drag('dragover', 100, 499));
      clock.advance(200);
      expect(pos.y).toBe(max.y);
      expect(delivered.length).toBe(1);
      expect(clock.pending()).toBe(0);
    });

    // the browser still thinks the pointer is over the list: its own leave of
    // the window comes from there, and must still be read as one
    it('after an echo, the browser’s own "left the window" still stops it, and the echoed element is left', () => {
      const seen = record();
      window.dispatchEvent(new MouseEvent('dragstart'));
      list.dispatchEvent(drag('dragover', 100, 499));
      clock.advance(40); // the echo has moved on to `target`
      seen.length = 0;
      list.dispatchEvent(drag('dragleave', 100, 499)); // relatedTarget: null
      expect(clock.pending()).toBe(0);
      expect(seen).toContain('dragleave:target');
    });

    it('after an echo, a real move elsewhere leaves the element only the echo entered', () => {
      const other = document.createElement('div');
      list.appendChild(other);
      const seen = record();
      window.dispatchEvent(new MouseEvent('dragstart'));
      list.dispatchEvent(drag('dragover', 100, 499));
      clock.advance(40); // the echo has moved on to `target`
      seen.length = 0;
      // the browser moves from what IT thought was under the pointer (the list)
      other.dispatchEvent(drag('dragenter', 100, 300));
      expect(seen).toContain('dragleave:target');
    });

    it('does not for a drag from outside the window, which still scrolls the list', () => {
      list.dispatchEvent(drag('dragover', 100, 499, ['Files']));
      clock.advance(100);
      expect(pos.y).toBeGreaterThan(0);
      expect(delivered).toEqual([]);
    });
  });
});
