import { describe, expect, it } from 'vitest';
import { pmDefaults, type PmSettings } from '../../shared/pm';
import { workerPreamble } from '../../shared/started-sessions';
import { addItems, newJob } from './job-record';
import { SET_STAGE_TOOL, SET_STAGE_TOOL_FULL } from '../../shared/pm-tools';
import { BUS_SERVER_NAME } from '../bus/bus-paths';
import { TOOLS } from '../bus/bus-tools';
import { pmBriefing, settingsBlock, workerInstructions, workerPrompt } from './prompts';

const settings = (over: Partial<PmSettings> = {}): PmSettings => ({ ...pmDefaults(), ...over });

function job(over: object = {}) {
  const j = newJob({
    text: 'Do the job',
    folder: '/repo',
    template: { id: 'simple', name: 'Simple', stages: ['Queued', 'Working', 'Done'] },
    atOnce: 3,
    overrides: {},
    startedAt: '2026-12-22T10:00:00.000Z',
    ...over,
  });
  const v = addItems(j, [{ id: '12', title: 'Fix it', link: 'https://x.test/12' }], j.startedAt);
  if (!v.ok) throw new Error(v.reason);
  return v.job;
}

describe('the settings, as a PM session reads them', () => {
  it('says each one that applies', () => {
    const out = settingsBlock(settings(), job());
    expect(out).toContain('Stages (template "Simple"): Queued > Working > Done');
    expect(out).toContain('Worker sessions at once: 3.');
    expect(out).toContain('Worker default: model opus, effort high.');
    expect(out).toContain('Light option, for routine items: model sonnet, effort medium.');
    expect(out).toContain('merges it once its CI checks are green');
    expect(out).toContain('a separate, fresh worker session reviews each item');
    expect(out).toContain('at most 3 fix-and-review rounds');
    expect(out).toContain('the same as yours');
    expect(out).toContain('from 90% used');
  });

  it('and what each other choice changes', () => {
    const out = settingsBlock(
      settings({
        worker: { model: '', effort: '' },
        qa: { mode: 'self', maxRounds: 1 },
        workerMode: 'ask',
        slowDown: { on: false, percent: 90 },
        mergePolicy: 'open-pr',
      }),
      job()
    );
    expect(out).toContain("Worker default: the user's default model and effort.");
    expect(out).toContain('reviews its own work; at most 1 fix-and-review round.');
    expect(out).toContain('Permission mode of worker sessions: ask, or yours if that is stricter.');
    expect(out).toContain('no slow-down');
    expect(out).toContain('The PM session merges nothing.');
    expect(settingsBlock(settings({ mergePolicy: 'leave-branch' }), job())).toContain('No pull request, and nothing is merged');
    expect(settingsBlock(settings(), job({ noCi: true }))).toContain('no CI switchboard could find');
  });
});

it('the briefing: the job, then the playbook, then the settings', () => {
  const out = pmBriefing(job(), settings(), '# Playbook\n\nWords\n');
  expect(out.indexOf('Do the job')).toBe(0);
  expect(out.indexOf('# Playbook')).toBeLessThan(out.indexOf('## The settings for this job'));
  expect(out).toContain('this session is now a PM session');
});

describe('a worker session', () => {
  const base = { pmName: 'Runner', brief: '# Brief\n', settings: settings(), purpose: 'work' as const };

  it('the task first, the report-back contract last', () => {
    const j = job();
    const out = workerPrompt({ ...base, task: 'Fix it', job: j, item: j.items[0] });
    expect(out.startsWith('Fix it\n\n# Brief')).toBe(true);
    expect(out.endsWith(workerPreamble('Runner'))).toBe(true);
    expect(out).toContain('Item: 12, "Fix it" (https://x.test/12)');
    expect(out).toContain('The item is at "Queued" now');
  });

  it('is told every stage, the tool by both names, to report going back, and what is not its to set', () => {
    const j = job({ template: { id: 'o', name: 'O', stages: ['Ingest', 'Implement', 'QA', 'Shipped'] } });
    const out = workerInstructions({ ...base, job: j, item: j.items[0] });
    expect(out).toContain('Stages of this job: Ingest > Implement > QA > Shipped.');
    expect(out).toContain('set_item_stage (its full name is mcp__switchboard__set_item_stage)');
    expect(out).toContain('goes back to an earlier one');
    expect(out).toContain('Leave "Shipped" to the PM session');
  });

  it('the checking stage is the reviewer’s when there is one, or the first review would read as round 2', () => {
    const j = job();
    const told = (mode: 'reviewer' | 'self'): string =>
      workerInstructions({ ...base, settings: settings({ qa: { mode, maxRounds: 3 } }), job: j, item: j.items[0] });
    expect(told('reviewer')).toContain('leave the stage for that review, and every stage after it');
    expect(told('self')).not.toContain('leave the stage for that review');
    // and somebody moves it on when the review finds nothing: the PM session, which is the only one told so
    expect(told('reviewer')).not.toContain('with update_item');
    const pm = (mode: 'reviewer' | 'self'): string => settingsBlock(settings({ qa: { mode, maxRounds: 3 } }), j);
    expect(pm('reviewer')).toContain('move the item to its next stage yourself, with update_item');
    expect(pm('self')).not.toContain('with update_item');
  });

  it('a reviewer sets the checking stage and moves the item no further', () => {
    const j = job();
    const out = workerInstructions({ ...base, purpose: 'review', job: j, item: j.items[0] });
    expect(out).toContain('Queued > Working > Done');
    expect(out).toContain('the stage for checking the work');
    expect(out).toContain('Do not move the item after that');
    expect(out).not.toContain('counts the rounds');
  });

  it('the full name is the one the CLI makes of the server and the tool', () => {
    expect(SET_STAGE_TOOL_FULL).toBe(`mcp__${BUS_SERVER_NAME}__${SET_STAGE_TOOL}`);
    expect(TOOLS.map((x) => x.name)).toContain(SET_STAGE_TOOL);
  });

  it('a reviewer is told to change nothing', () => {
    const j = job();
    expect(workerInstructions({ ...base, purpose: 'review', job: j, item: j.items[0] })).toContain('Change nothing.');
  });

  it('with no item there is no item to talk about, and it still reports', () => {
    const out = workerPrompt({ ...base, task: 'Look around' });
    expect(out).not.toContain('## Your item');
    expect(out).toContain('report_to_orchestrator');
  });
});
