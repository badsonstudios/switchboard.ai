// Which AIs a PM can run on (issue 2345), and what it does without on one of them.
//
// Asked by what an AI CAN DO and never by its name: it is set up and installed
// here, it is signed in as far as anybody knows, and it can go on with a
// conversation after its process has ended. A PM works for days, through restarts
// of the app, so the last one is not a matter of taste.
//
// NOT KNOWING IS NO REFUSAL: an AI added by hand never says whether it is signed
// in, and whether one can reopen a conversation is first known once it has run
// here (`EngineInfoEvent`). An AI whose modes the app does not know can be a PM
// too: that is said where the user picks it (`noLimits`), and is theirs to decide.
import type { AiListItem } from './ais';

/** What is asked of an AI here: a line of Settings > AIs, or as much of one as the reader has. */
export type PmAiFacts = Pick<AiListItem, 'registered' | 'noReopen' | 'pmLimits' | 'remoteControl' | 'weekLimit'> & {
  detection?: { installed: boolean | 'unknown'; login: 'logged-in' | 'logged-out' | 'unknown' };
};

export type PmAiNo = 'not-set-up' | 'not-installed' | 'signed-out' | 'no-reopen';

/** Why this AI cannot be a PM now; undefined = nothing speaks against it. */
export function whyNoPm(item: PmAiFacts | undefined): PmAiNo | undefined {
  if (!item?.registered) return 'not-set-up';
  // the one nobody can put right comes first
  if (item.noReopen) return 'no-reopen';
  if (item.detection?.installed === false) return 'not-installed';
  if (item.detection?.login === 'logged-out') return 'signed-out';
  return undefined;
}

/** What a PM does without on this AI, in the order it is said. */
export type PmAiLack =
  /** the app does not know what its modes let through */
  | 'no-limits'
  /** its session cannot be opened in the Claude app on the phone */
  | 'no-remote-control'
  /** its weekly limit cannot be read, so the work does not pause for it */
  | 'no-week';

export function pmAiLacks(item: PmAiFacts | undefined): PmAiLack[] {
  if (!item) return [];
  return [
    ...(item.pmLimits ? [] : ['no-limits' as const]),
    ...(item.remoteControl ? [] : ['no-remote-control' as const]),
    ...(item.weekLimit ? [] : ['no-week' as const]),
  ];
}

/** The same in English, for a refusal (the window has its own words, by the code). */
export function noPmWords(no: PmAiNo, ai: string): string {
  switch (no) {
    case 'not-set-up':
      return `${ai} is not set up here any more. Pick another AI for this PM.`;
    case 'not-installed':
      return `${ai} is not installed on this computer.`;
    case 'signed-out':
      return `Sign in to ${ai} first.`;
    case 'no-reopen':
      return `${ai} cannot pick up a conversation after a restart, so it cannot be a PM.`;
  }
}
