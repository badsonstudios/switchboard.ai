// The words and small sums the PM session's row and its board share (issue 2144).
import { beforeAll, describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { initI18nForTests } from '../i18n/test-i18n';
import { weekOf, type PlanLimitReport } from '../../../shared/plan-limit';
import type { Job, JobItem } from '../../../shared/pm';
import { jobCounts } from '../../../shared/pm-board';
import { prLabel, summaryWords, weekWords } from './pm-view';

beforeAll(async () => {
  await initI18nForTests();
});

const AT = '2026-12-22T10:00:00.000Z';
const NOW = Date.parse(AT);
const HOUR = 3_600_000;

describe('the summary line', () => {
  const item = (id: string, stage: string, over: Partial<JobItem> = {}): JobItem => ({ id, title: id, stage, history: [], sessions: [], ...over });
  const job = (items: JobItem[]): Job => ({
    id: 'j',
    text: 'x',
    folder: '/r',
    template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'PR', 'Done'] },
    atOnce: 5,
    overrides: {},
    state: 'running',
    startedAt: AT,
    items,
  });
  const line = (items: JobItem[]): string =>
    summaryWords(i18next.t, jobCounts(job(items), () => undefined))
      .map((w) => w.text)
      .join(' · ');
  const done = { ending: { kind: 'done' as const, at: AT } };

  it('is the design’s own sentence', () => {
    expect(
      line([
        item('1', 'Working'),
        item('2', 'Working'),
        item('3', 'Working'),
        item('4', 'QA'),
        item('5', 'PR'),
        item('6', 'PR', { needsYou: { reason: 'merge', at: AT } }),
        item('7', 'Done', done),
        item('8', 'Done', done),
      ])
    ).toBe('3 working · 1 QA · 1 PR · 1 waiting for you · 2 done of 8');
  });

  it('two that wait for the user, and what ended badly, are said too', () => {
    const needs = { needsYou: { reason: 'x', at: AT } };
    expect(
      line([item('1', 'QA', needs), item('2', 'PR', needs), item('3', 'QA', { ending: { kind: 'failed', reason: 'x', at: AT } }), item('4', 'Queued')])
    ).toBe('2 waiting for you · 1 failed · 1 queued · 0 done of 4');
  });
});

describe('a pull request’s label', () => {
  it.each([
    ['https://github.com/a/b/pull/45', '#45'],
    ['https://github.com/a/b/pull/45/files', '#45'],
    ['https://gitlab.com/a/b/-/merge_requests/7', '#7'],
    ['https://dev.azure.com/o/p/_git/r/pullrequest/9?_a=x', '#9'],
    ['https://example.com/review/abc', 'PR'],
  ])('%s', (url, label) => {
    expect(prLabel(i18next.t, url)).toBe(label);
  });
});

describe('how much of the plan’s week is used', () => {
  const r = (over: Partial<PlanLimitReport>): PlanLimitReport => ({ state: 'allowed', resetsAt: NOW + 48 * HOUR, window: 'seven_day', ...over });

  it('the fullest answer any session gave, for the account has one week', () => {
    expect(weekOf([r({ used: 0.41 }), r({ used: 0.639 }), r({})], NOW)).toEqual({ state: 'under', percent: 63, resetsAt: NOW + 48 * HOUR });
  });

  it('no number was given: a word, never an invented one', () => {
    expect(weekOf([r({})], NOW)).toEqual({ state: 'under', resetsAt: NOW + 48 * HOUR });
    expect(weekOf([], NOW)).toEqual({ state: 'unknown' });
  });

  it('a five-hour figure is not the week’s', () => {
    expect(weekOf([r({ window: 'five_hour', used: 0.9 })], NOW)).toEqual({ state: 'under' });
    expect(weekOf([r({ window: 'five_hour', state: 'reached' })], NOW)).toEqual({ state: 'unknown' });
  });

  it('what was said before the last reset is not said again', () => {
    expect(weekOf([r({ used: 0.98, resetsAt: NOW - 1 })], NOW)).toEqual({ state: 'unknown' });
  });

  it('close to the limit, and at it', () => {
    expect(weekOf([r({ state: 'warning' })], NOW).state).toBe('near');
    expect(weekOf([r({ state: 'warning' }), r({ state: 'reached', used: 1.02 })], NOW)).toMatchObject({ state: 'reached', percent: 100 });
  });

  it('one model’s weekly limit is not the plan’s week', () => {
    expect(weekOf([r({ window: 'seven_day_opus', used: 0.95, state: 'warning' })], NOW)).toEqual({ state: 'under' });
  });

  it('reached, with no word on when it resets, until some session hears better', () => {
    const stuck: PlanLimitReport = { state: 'reached', window: 'seven_day' };
    expect(weekOf([stuck], NOW)).toEqual({ state: 'reached' });
    expect(weekOf([stuck, r({ used: 0.1 })], NOW).state).toBe('under');
  });

  it('in words', () => {
    // a plan that refuses says so, whatever the number beside it
    expect(weekWords(i18next.t, { state: 'reached', percent: 98 }, NOW).text).toBe('limit reached');
    expect(weekWords(i18next.t, { state: 'under', percent: 63 }, NOW).text).toBe('63% used');
    expect(weekWords(i18next.t, { state: 'unknown' }, NOW).text).toBe('not reported yet');
    expect(weekWords(i18next.t, { state: 'near', resetsAt: NOW + HOUR }, NOW).hint).toContain('Resets');
  });
});
