// The reader's mouse and keys, on their way into a previewed page (issue 2090).
//
// The page never has the keyboard: the app's own panel does, and hands on what is
// meant for a page. So a page cannot take keys from a prompt being typed, and the
// app's shortcuts never reach it. What arrives here crossed the bridge, so it is
// checked and not trusted.
import { HTML_KEYS, type HtmlInput } from '../../shared/html-preview';

export type PageInput =
  | Electron.MouseInputEvent
  | Electron.MouseWheelInputEvent
  | Electron.KeyboardInputEvent;

/** The most one message may hold. The panel sends a frame's worth at a time. */
export const MAX_INPUTS = 100;

const spot = (v: unknown): number => Math.round(Math.min(20_000, Math.max(-20_000, Number(v) || 0)));

/** One thing the reader did, as what Electron is to send. [] for anything not understood. */
export function pageInputs(raw: unknown): PageInput[] {
  const input = (raw ?? {}) as HtmlInput;
  switch (input.type) {
    case 'move':
    case 'leave':
    case 'down':
    case 'up': {
      const at = { x: spot(input.x), y: spot(input.y) };
      const shift = input.shift === true ? (['shift'] as const) : [];
      if (input.type === 'leave') return [{ type: 'mouseLeave', ...at }];
      if (input.type === 'move') {
        return [{ type: 'mouseMove', ...at, modifiers: input.held === true ? [...shift, 'leftbuttondown'] : [...shift] }];
      }
      return [
        {
          type: input.type === 'down' ? 'mouseDown' : 'mouseUp',
          ...at,
          button: 'left',
          clickCount: Math.min(3, Math.max(1, spot(input.clicks))),
          modifiers: [...shift],
        },
      ];
    }
    case 'wheel':
      // Electron counts a wheel the other way round from the DOM
      return [{ type: 'mouseWheel', x: spot(input.x), y: spot(input.y), deltaX: -spot(input.dx), deltaY: -spot(input.dy), canScroll: true }];
    case 'key': {
      if (typeof input.key !== 'string') return [];
      const named = Object.hasOwn(HTML_KEYS, input.key) ? HTML_KEYS[input.key] : undefined;
      // a control character is not one that can be typed
      const typed = named === undefined && [...input.key].length === 1 && input.key >= ' ' ? input.key : undefined;
      const keyCode = named ?? typed;
      if (keyCode === undefined) return [];
      const modifiers: Electron.InputEvent['modifiers'] = input.shift === true ? ['shift'] : [];
      const text = named === 'Return' ? String.fromCharCode(13) : typed;
      return [
        { type: 'keyDown', keyCode, modifiers },
        ...(text === undefined ? [] : [{ type: 'char', keyCode: text, modifiers } as const]),
        { type: 'keyUp', keyCode, modifiers },
      ];
    }
    default:
      return [];
  }
}

/** Did the reader just press something, in the sense a browser means it before it follows a link? */
export function isPress(raw: unknown): boolean {
  const input = (raw ?? {}) as HtmlInput;
  return input.type === 'up' || (input.type === 'key' && (input.key === 'Enter' || input.key === ' '));
}
