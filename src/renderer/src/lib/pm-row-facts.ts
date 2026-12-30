// What a PM's row says of its PM, beside what every session's row says (issue
// 2354): its branch, how it stands, and all of it in full on hover.
//
// The counts are `usePmStands`' (issue 2353), the ones on its board. What the row
// SHOWS of them is only what would else be out of sight: with its work folded
// away, all of it; with its work under it, only that it is paused.
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { openJobs, type PmRecord } from '../../../shared/pm';
import { CALLS, countedJobs, countsOf, type Called } from '../../../shared/pm-board';
import type { RailSession } from '../model/types';
import { usePmBranchName } from './pm-branch-name';
import { usePmRecord, usePmStands, useWaiting } from './pm-records';
import { standsWords, summaryWords, type StandsWord } from './pm-view';

export interface PmRowFacts {
  branch?: string;
  /** beside the state word, or in its place; empty: the state word alone */
  words: StandsWord[];
  /** what those of them count that call the user (issue 2298) */
  called: readonly Called[];
  /** the state word is said after them */
  ownToo: boolean;
  /** for the hover, a line each */
  hint: string[];
  /** the user closed it, and this waits for it (issue 2432): on the hover too */
  owed?: string;
  /** for a screen reader, after the row's name */
  spoken: string;
}

/**
 * What waits for a PM the user closed, in words: on its row and on its card. It is
 * nothing to read or to send there, as a message in a box is: the PM gets it by itself.
 */
export function owedToPm(t: TFunction, count: number | undefined, record: PmRecord | undefined): string | undefined {
  if (!count) return undefined;
  return t(openJobs(record).some((j) => j.state === 'paused') ? 'pm.closed.owedPaused' : 'pm.closed.owed', { count });
}

export function usePmRowFacts(s: RailSession, folded: boolean): PmRowFacts {
  const { t } = useTranslation();
  const branch = usePmBranchName(s.id);
  const { stands, called } = usePmStands(s.id);
  const record = usePmRecord(s.id);
  const waiting = useWaiting();
  const all = standsWords(t, stands);
  const counted = folded && (stands.working > 0 || CALLS.some((c) => stands[c] > 0));
  const words = counted ? all : all.filter((w) => w.key === 'paused');
  const jobs = countedJobs(record);
  const join = t('pmBoard.row.join');
  const onBranch = branch ? [t('rail.pmBranch', { branch })] : [];
  const owed = owedToPm(t, s.owed, record);
  return {
    ...(branch ? { branch } : {}),
    ...(owed ? { owed } : {}),
    words,
    called: counted ? called : [],
    ownToo: !counted && words.length > 0,
    hint: [
      s.title,
      ...onBranch,
      ...(owed ? [owed] : []),
      ...(jobs.length > 0 ? [summaryWords(t, countsOf(jobs, waiting)).map((w) => w.text).join(join)] : []),
      ...jobs.map((j) => j.text),
    ],
    spoken: [...onBranch, ...all.map((w) => w.text)].join(', '),
  };
}
