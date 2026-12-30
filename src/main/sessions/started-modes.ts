// Which mode a session that a PM started may be in, on an AI that is not Claude
// (issue 2430). ONE PLACE for the start, for a change by the user, and for a change
// of the PM's own mode; what a mode IS on that AI is the AI's own table
// (`ProviderCapabilities.startedModes`), which its engine goes by.
//
//  * An AI without a table has not been checked: full-auto only, where no question
//    is expected of it.
//  * NEVER MORE THAN ITS PM, at any time. A worker is not a way round the mode the
//    user picked for the PM. When the PM gets stricter, its running workers do too;
//    when it gets looser, they stay as they are.
//
// Claude's are not here: its modes are its own, and nothing about them changed.
import { errorText } from '../../shared/error-text';
import type { AutonomyMode } from '../../shared/sessions';
import type { Logger } from '../log/logger';
import { modeRank } from './started-sessions';

export interface StartedModesDeps {
  /** started cards on another AI than Claude */
  cards(): readonly { cardId: string; pmCard: string }[];
  liveIdFor(cardId: string): string | null;
  /** the mode a running session is in now */
  modeOf(liveId: string): AutonomyMode | null;
  /** the mode a card that is not running would start in */
  storedMode(cardId: string): AutonomyMode | undefined;
  /** switch a card's running session, and keep the mode on the card */
  set(cardId: string, mode: AutonomyMode): void;
  /** the AI's table; undefined = it has none */
  table(ai: string): Partial<Record<AutonomyMode, string>> | undefined;
  log: Logger;
}

const FULL: AutonomyMode = 'full-auto';

export class StartedModes {
  constructor(private readonly deps: StartedModesDeps) {}

  /** May a PM start a session on this AI in this mode? */
  allows(ai: string, mode: AutonomyMode): boolean {
    return mode === FULL || this.deps.table(ai)?.[mode] !== undefined;
  }

  /** The mode a session of this PM's gets when `want` is asked for. Without a readable PM: ask at most. */
  cap(pmCard: string, want: AutonomyMode | undefined): AutonomyMode {
    let top: AutonomyMode = 'ask';
    try {
      const live = this.deps.liveIdFor(pmCard);
      top = (live ? this.deps.modeOf(live) : this.deps.storedMode(pmCard)) ?? 'ask';
    } catch (err) {
      this.deps.log.warn("started-modes: a PM's mode could not be read", { error: errorText(err) });
    }
    const mode = want ?? 'ask';
    return modeRank(mode) <= modeRank(top) ? mode : top;
  }

  /**
   * This card's session is in another mode, or has begun. When it is a PM's, its
   * running workers follow it down; one that is not running is capped as it starts.
   */
  moved(pmCard: string): void {
    try {
      for (const c of this.deps.cards()) {
        if (c.pmCard !== pmCard) continue;
        const live = this.deps.liveIdFor(c.cardId);
        const now = live ? this.deps.modeOf(live) : null;
        if (now === null) continue;
        const mode = this.cap(pmCard, now);
        if (mode === now) continue;
        this.deps.log.info('a started session follows its PM to a stricter mode', { cardId: c.cardId, was: now, mode });
        this.deps.set(c.cardId, mode);
      }
    } catch (err) {
      this.deps.log.warn("started-modes: a PM's change of mode threw", { cardId: pmCard, error: errorText(err) });
    }
  }
}
