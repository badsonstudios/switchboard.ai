// What main tells the window about keep-awake (#1670): whether the computer is
// being kept awake right now, and which sessions are the reason.
export interface KeepAwakeState {
  active: boolean;
  /** the names of the sessions responsible; empty when not active */
  sessions: string[];
}
