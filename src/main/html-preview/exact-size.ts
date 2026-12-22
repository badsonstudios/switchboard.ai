// A hidden window that is exactly the size asked for (issue 2090).
//
// Windows works in the screen's own pixels, so on a scaled display a window comes out
// one or two bigger than asked, and which it is depends on where the window is as well:
// at 150% some widths are only to be had one place along. The window says what became
// of it at once, so the right question is found by asking.
//
// NOT with the debugger's `setDeviceMetricsOverride`, which is exact: it takes the
// whole app down when the page's process has just died, and a page can arrange that
// (`spike/probes/2090/size-probe.cjs`).
type Sized = Pick<Electron.BrowserWindow, 'setBounds' | 'getBounds'>;

/** How far along, and how much less to ask for. */
const WAYS = [0, 1].flatMap((along) => [0, 1, 2, 3].map((less) => ({ along, less })));

/** Sizes windows, beginning with what worked for the last one. */
export function exactSize(at: { x: number; y: number }): (win: Sized, width: number, height: number) => void {
  let across = 0;
  let down = 0;
  const ask = (win: Sized, width: number, height: number): Electron.Rectangle => {
    const [w, h] = [WAYS[across % WAYS.length], WAYS[down % WAYS.length]];
    win.setBounds({ x: at.x + w.along, y: at.y + h.along, width: width - w.less, height: height - h.less });
    return win.getBounds();
  };
  return (win, width, height) => {
    // both ways at once, each until it is right
    for (let tries = 0; tries < WAYS.length; tries++) {
      const got = ask(win, width, height);
      if (got.width === width && got.height === height) return;
      if (got.width !== width) across += 1;
      if (got.height !== height) down += 1;
    }
    // no such size here: near enough, and not looked for again until the next one
    across = down = 0;
    ask(win, width, height);
  };
}
