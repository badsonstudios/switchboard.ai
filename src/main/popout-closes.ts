// Did the user close a popped-out window, or did the app that was asked to exit
// (issue 2316)?
//
// To the renderer both look the same: the window is gone. And an exit that is
// asked for closes them all even when it does not go through: Electron asks every
// window to close, one after the other, and the main window refuses (Cancel, or a
// save that is still under way) while the others go. Only main knows that the exit
// was asked for, so main says it.
export class PopoutCloses {
  private asked = false;
  private last: 'user' | 'exit' = 'user';

  constructor(
    /** the main window is going, whatever it was that closed it */
    private readonly going: () => boolean,
    /** after everything that belongs to the exit of now */
    private readonly afterwards: (run: () => void) => void = (run) => void setImmediate(run)
  ) {}

  /** The app was asked to exit: what closes now closes because of that. */
  exitAsked(): void {
    this.asked = true;
  }

  /**
   * The main window did not go. The other windows are asked to close in the same
   * breath as it was, some of them after it, so that breath still counts.
   */
  exitRefused(): void {
    this.afterwards(() => (this.asked = false));
  }

  /** A new main window: nothing of the exit before it is left. */
  started(): void {
    this.asked = false;
  }

  /** Watch a popped-out window until it is gone. */
  watch(win: { on(event: 'close' | 'closed', run: () => void): unknown }): void {
    // whatever an exit closed is gone by the time there is a new window
    this.last = 'user';
    let said = false;
    const note = (): void => {
      said = true;
      this.last = this.asked || this.going() ? 'exit' : 'user';
    };
    win.on('close', note);
    // one that was taken away without being asked
    win.on('closed', () => {
      if (!said) note();
    });
  }

  /** The window that closed last: did it go because of an exit? */
  byExit(): boolean {
    return this.last === 'exit';
  }
}
