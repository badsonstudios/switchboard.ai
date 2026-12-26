// A PM with a job, for the specs that need one at work (issue 2254). The fake AI
// calls no tools, so what the PM would do with a message is played through the
// production handler of `start_job`; how a project gets its PM, and how that one
// starts, is `pm-sessions.spec.ts`.
import { expect } from '@playwright/test';
import type { LaunchedApp } from './app';

/** `pm: true` on a session that is there, as version 0.8.167 left it. A project opened later takes it as its PM. */
export const makePm = (a: LaunchedApp, cardId: string): Promise<void> =>
  a.app.evaluate((_e, id) => (globalThis as unknown as { __switchboardOldPm: (c: string) => void }).__switchboardOldPm(id), cardId);

export interface JobAsk {
  /** the user's words */
  words: string;
  /** what counts for this job only */
  instruction?: string;
  /** the stage template every job is on that has no other; it is a setting */
  templateId?: string;
  /** worker sessions at once, for the whole project */
  atOnce?: number;
  /** the words are typed to the PM first, as they are in life */
  typed?: boolean;
}

/** The PM puts a job on its board. Answers what the tool said to it. */
export async function startJob(a: LaunchedApp, pm: { cardId: string; liveId: string }, ask: JobAsk): Promise<string> {
  const w = a.window;
  if (ask.templateId) {
    const set = await w.evaluate((id) => window.switchboard.pm.setSettings({ defaultTemplate: id }), ask.templateId);
    expect(set.refused).toEqual([]);
  }
  if (ask.typed) {
    expect(await w.evaluate(([id, text]) => window.switchboard.sessions.submitPrompt(id, text), [pm.liveId, ask.words] as const)).toBeTruthy();
  }
  const r = await a.app.evaluate(
    (_e, [caller, input]) =>
      (
        globalThis as unknown as {
          __switchboardPm: { startJob: (c: string, i: unknown) => Promise<{ ok: boolean; reason?: string; value?: { text: string } }> };
        }
      ).__switchboardPm.startJob(caller, input),
    [pm.liveId, { words: ask.words, ...(ask.instruction ? { instruction: ask.instruction } : {}) }] as const
  );
  expect(r.ok, r.reason).toBe(true);
  if (ask.atOnce !== undefined) {
    expect(await w.evaluate(([id, n]) => window.switchboard.pm.setAtOnce(id, n), [pm.cardId, ask.atOnce] as const)).toMatchObject({ ok: true });
  }
  return r.value?.text ?? '';
}

/**
 * The turn in which the PM writes the final report of a job that has just ended.
 * The items were ended from outside a turn, so it has to have one. After it, the
 * job is among the finished ones (issue 2255).
 */
export async function writeReport(a: LaunchedApp, pm: { cardId: string; liveId: string }): Promise<void> {
  const w = a.window;
  await w.evaluate((id) => window.switchboard.sessions.submitPrompt(id, 'The report, please'), pm.liveId);
  await expect
    .poll(async () => (await w.evaluate(() => window.switchboard.pm.all())).find((r) => r.cardId === pm.cardId)?.past.at(-1)?.report, { timeout: 25_000 })
    .toBe('written');
}
