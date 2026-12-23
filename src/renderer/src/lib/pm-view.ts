// The words and small sums the PM's row and its board share (issue 2144).
// What is counted, and in which order, is `shared/pm-board`'s; this only says it.
import type { TFunction } from 'i18next';
import { limitReachedUntil, type PlanLimitReport } from '../../../shared/plan-limit';
import { roundOf, type JobItem } from '../../../shared/pm';
import { stageWord, type BoardRow, type CountPart, type JobCounts, type Tone } from '../../../shared/pm-board';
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

/** What a chip says: how the item ended, that it needs the user, or its stage as the job spells it. */
export function chipWord(t: TFunction, row: BoardRow): string {
  if (row.item.ending) return t(`pmBoard.ended.${row.item.ending.kind}`);
  return row.needsYou ? t('pmBoard.needsYou') : row.item.stage;
}

/** Is the chip's word the stage itself? Else it says that the item needs the user, or that it failed or was cancelled. */
export const chipSaysStage = (row: BoardRow): boolean => !row.needsYou && (!row.item.ending || row.item.ending.kind === 'done');

/** "Implement", and "Implement · round 2" when the item has come back to it. */
export function stageAndRound(t: TFunction, item: Pick<JobItem, 'stage' | 'history'>, round = roundOf(item)): string {
  return round > 1 ? t('pmBoard.round', { stage: item.stage, n: round }) : item.stage;
}

/** "#123" for an address that ends in a pull request's number, else the plain word. */
export function prLabel(t: TFunction, url: string): string {
  const m = /\/(?:pull|pulls|merge_requests|pull-requests|pullrequest)\/(\d+)(?:[/?#]|$)/i.exec(url);
  return m ? `#${m[1]}` : t('pmBoard.pr');
}

export interface WeekUsed {
  /** whole percent, when the AI said how much is used */
  percent?: number;
  state: 'unknown' | 'under' | 'near' | 'reached';
  resetsAt?: number;
}

/** The plan's own week. One model's weekly limit (`seven_day_opus`, ...) is not it. */
const weekly = (r: PlanLimitReport): boolean => r.window === 'seven_day';

/**
 * How much of the plan's week is used, out of what every session last heard.
 * The limit is the ACCOUNT's, so the fullest answer that still stands is the
 * nearest one: usage only goes up until the reset. A number is given only when
 * the AI gave one for the weekly window; a report about another window still
 * says the week is not what is holding things up.
 */
export function weekOf(reports: Iterable<PlanLimitReport>, now: number): WeekUsed {
  const all = [...reports].filter((r) => r.resetsAt === undefined || r.resetsAt > now);
  const week = all.filter(weekly);
  if (week.length === 0) return { state: all.some((r) => r.state !== 'reached') ? 'under' : 'unknown' };
  // a "reached" with no reset time cannot be told from an old one, so it counts
  // only while no other session has heard better
  const reached = week.some((r) => limitReachedUntil(r, now) !== null) || week.every((r) => r.state === 'reached');
  const state = reached ? 'reached' : week.some((r) => r.state === 'warning') ? 'near' : 'under';
  const used = week.flatMap((r) => (r.used === undefined ? [] : [r.used]));
  const resetsAt = week.find((r) => r.resetsAt !== undefined)?.resetsAt;
  return {
    state,
    ...(used.length > 0 ? { percent: Math.min(100, Math.floor(Math.max(...used) * 100)) } : {}),
    ...(resetsAt !== undefined ? { resetsAt } : {}),
  };
}

export function weekWords(t: TFunction, w: WeekUsed, now: number): { text: string; hint: string } {
  const text = w.percent !== undefined && w.state !== 'reached' ? t('pmBoard.week.used', { n: w.percent }) : t(`pmBoard.week.${w.state}`);
  return { text, hint: w.resetsAt !== undefined ? t('pmBoard.week.resets', { when: resetWhen(w.resetsAt, now) }) : t('pmBoard.week.hint') };
}
