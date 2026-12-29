// What a PM's row says of its PM, beside what every session's row says (issue
// 2354): its branch, how it stands, and all of it in full on hover.
//
// The counts are `usePmStands`' (issue 2353), the ones on its board. What the row
// SHOWS of them is only what would else be out of sight: with its work folded
// away, all of it; with its work under it, only that it is paused.
import { useTranslation } from 'react-i18next';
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
  /** for a screen reader, after the row's name */
  spoken: string;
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
  return {
    ...(branch ? { branch } : {}),
    words,
    called: counted ? called : [],
    ownToo: !counted && words.length > 0,
    hint: [
      s.title,
      ...onBranch,
      ...(jobs.length > 0 ? [summaryWords(t, countsOf(jobs, waiting)).map((w) => w.text).join(join)] : []),
      ...jobs.map((j) => j.text),
    ],
    spoken: [...onBranch, ...all.map((w) => w.text)].join(', '),
  };
}
