import { expect, it } from 'vitest';
import { exactSize } from './exact-size';

/** A window on a display scaled by `scale`, whose edges are on whole pixels of the screen. */
function screen(scale: number, bigger = 0) {
  let asked = 0;
  let is = { x: 0, y: 0, width: 0, height: 0 };
  const side = (from: number, size: number): number => {
    const start = Math.floor(from * scale);
    return Math.ceil((Math.ceil((from + size) * scale) - start) / scale) + bigger;
  };
  return {
    asked: () => asked,
    win: {
      setBounds: (b: Partial<Electron.Rectangle>) => {
        asked += 1;
        const { x = 0, y = 0, width = 0, height = 0 } = b;
        is = { x, y, width: side(x, width), height: side(y, height) };
      },
      getBounds: () => is,
    },
  };
}
const away = { x: -32000, y: -32000 };

it.each([[1, 0], [1.25, 0], [1.5, 0], [1.5, 1], [1.75, 0], [2, 1]])('is exact at a scale of %d, on a computer that adds %d', (scale, bigger) => {
  const { win } = screen(scale, bigger);
  const size = exactSize(away);
  for (let n = 300; n < 420; n++) {
    size(win, n, 719 - n);
    expect(win.getBounds()).toMatchObject({ width: n, height: 719 - n });
  }
});

it('asks once where a window is what was asked, and begins with what worked last', () => {
  const plain = screen(1);
  exactSize(away)(plain.win, 800, 600);
  expect(plain.asked()).toBe(1);
  const more = screen(1, 1);
  const size = exactSize(away);
  size(more.win, 800, 600);
  const before = more.asked();
  size(more.win, 500, 300);
  expect(more.asked()).toBe(before + 1);
});

it('gives up on a size that is not to be had, near it', () => {
  const { win, asked } = screen(1, 9);
  exactSize(away)(win, 800, 600);
  expect(asked()).toBe(9);
  expect(win.getBounds()).toMatchObject({ width: 809, height: 609 });
});
