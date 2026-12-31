import type { AutonomyMode } from '../../shared/sessions';

/**
 * The mode a running session is in: one answer for its chip, for what a PM may start, and
 * for the workers held to their PM's mode (issue 2345).
 *
 * What the session says of itself goes first. One that says nothing is in the mode it was
 * started at. Only an AI without modes the app knows (one added by hand) is different: its
 * mode is nothing but the app's own rule, so it is the one on its card.
 */
export function modeNow(s: {
  /** what the session said last */
  said: AutonomyMode | null;
  /** the mode it was started at; null = it is not running */
  startedAt: AutonomyMode | null;
  noModes: boolean;
  /** the mode on its card */
  onCard: AutonomyMode | undefined;
}): AutonomyMode | null {
  if (s.said) return s.said;
  if (s.startedAt === null) return null;
  return (s.noModes ? s.onCard : undefined) ?? s.startedAt;
}
