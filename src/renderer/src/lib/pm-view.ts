// The words and small sums the PM's row and its board share (issue 2144).
// What is counted, and in which order, is `shared/pm-board`'s; this only says it.
import type { TFunction } from 'i18next';
import type { WeekUsed } from '../../../shared/plan-limit';
import { roundOf, type JobItem } from '../../../shared/pm';
import { CALLS, SESSION_CALLS, stageWord, type BoardRow, type Call, type CountPart, type JobCounts, type PmStands, type ProjectStands, type SessionCall, type Tone } from '../../../shared/pm-board';
import { resetWhen } from './plan-limit-view';

/** "3 working", "1 QA", "1 needs you", "2 done". */
export function countWords(t: TFunction, p: CountPart): string {
  if (p.stage !== undefined && p.tone !== 'done') return t('pmBoard.count.stage', { n: p.count, stage: stageWord(p.stage) });
  return t(`pmBoard.count.${p.tone}`, { n: p.count });
}

/** The row's summary in pieces, each with the colour of what it counts: "... · 2 done of 8". */
export function summaryWords(t: TFunction, c: JobCounts): { tone: Tone; text: string }[] {
  return [
    ...c.parts.map((p) => ({ tone: p.tone, text: countWords(t, p) })),
    { tone: 'done' as const, text: t('pmBoard.count.doneOf', { n: c.done, total: c.total }) },
  ];
}

export interface StandsWord {
  key: Call | 'paused' | 'pausedPms' | 'working' | 'busy' | 'calm' | 'idle';
  tone?: Tone;
  text: string;
}

/** The colour each call is said in. */
export const CALL_TONE: Readonly<Record<Call, Tone>> = { needs: 'needs', crashed: 'failed', stuck: 'stuck', looping: 'waiting', waiting: 'waiting' };

/** "1 needs you", "2 waiting for you", "1 stuck", "1 crashed", "1 keeps failing": the same words wherever they are counted. */
export const callWords = (t: TFunction, call: Call, n: number): string => t(`projects.stands.${call}`, { n });

/** "1 needs you, 1 crashed": sessions that call the user, each kind in its own words, for a hover or a screen reader. */
export const callsText = (t: TFunction, counts: Readonly<Record<SessionCall, number>>): string =>
  SESSION_CALLS.filter((c) => counts[c] > 0).map((c) => callWords(t, c, counts[c])).join(t('calls.join'));

/** "1 needs you · 3 working": how a PM stands, or a project (issues 2256 and 2353). */
export function standsWords(t: TFunction, s: PmStands & Partial<Pick<ProjectStands, 'pausedPms'>>): StandsWord[] {
  const word: 'busy' | 'calm' | 'idle' | undefined = s.word === 'working' ? 'busy' : s.word;
  return [
    ...CALLS.filter((c) => s[c] > 0).map((c) => ({ key: c, tone: CALL_TONE[c], text: callWords(t, c, s[c]) })),
    ...(s.paused ? [{ key: 'paused' as const, text: t('projects.stands.paused') }] : []),
    ...(s.pausedPms ? [{ key: 'pausedPms' as const, text: t('projects.stands.pausedPms', { n: s.pausedPms }) }] : []),
    ...(s.working > 0 ? [{ key: 'working' as const, tone: 'working' as const, text: t('projects.stands.working', { n: s.working }) }] : []),
    ...(word ? [{ key: word, ...(word === 'busy' ? { tone: 'working' as const } : {}), text: t(`projects.stands.${word}`) }] : []),
  ];
}

/** What a chip says: whose move it is when it is the user's, how the item ended, or its stage as the job spells it. */
export function chipWord(t: TFunction, row: BoardRow): string {
  // first: an ended item is stuck when its finish command did not go through
  if (row.move) return t(`pmBoard.move.${row.move.tone}`);
  return row.item.ending ? t(`pmBoard.ended.${row.item.ending.kind}`) : row.item.stage;
}

/** Is the chip's word the stage itself? Else it says that the item is the user's move, or that it failed or was cancelled. */
export const chipSaysStage = (row: BoardRow): boolean => !row.move && (!row.item.ending || row.item.ending.kind === 'done');

/** "Implement", and "Implement · round 2" when the item has come back to it. */
export function stageAndRound(t: TFunction, item: Pick<JobItem, 'stage' | 'history'>, round = roundOf(item)): string {
  return round > 1 ? t('pmBoard.round', { stage: item.stage, n: round }) : item.stage;
}

/** "#123" for an address that ends in a pull request's number, else the plain word. */
export function prLabel(t: TFunction, url: string): string {
  const m = /\/(?:pull|pulls|merge_requests|pull-requests|pullrequest)\/(\d+)(?:[/?#]|$)/i.exec(url);
  return m ? `#${m[1]}` : t('pmBoard.pr');
}

export function weekWords(t: TFunction, w: WeekUsed, now: number): { text: string; hint: string } {
  const text = w.percent !== undefined && w.state !== 'reached' ? t('pmBoard.week.used', { n: w.percent }) : t(`pmBoard.week.${w.state}`);
  return { text, hint: w.resetsAt !== undefined ? t('pmBoard.week.resets', { when: resetWhen(w.resetsAt, now) }) : t('pmBoard.week.hint') };
}
