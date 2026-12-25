import { describe, expect, it } from 'vitest';
import { pmDefaults, type Job, type PmSettings } from '../../shared/pm';
import { NO_RULES } from '../../shared/pm-rules';
import { commandPreamble, workerPreamble } from '../../shared/started-sessions';
import { addItems, newJob } from './job-record';
import { SET_STAGE_TOOL, SET_STAGE_TOOL_FULL } from '../../shared/pm-tools';
import { BUS_SERVER_NAME } from '../bus/bus-paths';
import { TOOLS } from '../bus/bus-tools';
import en from '../../shared/i18n/locales/en.json';
import { BUILT_IN_PLAYBOOK } from './built-in-texts';
import { pickUpText } from './resume-words';
import { commandInstructions, describeJob, pmBriefing, settingsBlock, withProjectText, workerInstructions, workerPrompt } from './prompts';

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

// The text + PM starts with (issue 2193). A PM session given it must not look
// for work of its own, so none of the texts it reads may tell it to.
describe('a job that says to wait for the user', () => {
  const waiting = newJob({
    text: en.pmJob.defaultText,
    folder: '/repo',
    template: { id: 'simple', name: 'Simple', stages: ['Queued', 'Done'] },
    atOnce: 3,
    overrides: {},
    startedAt: '2026-12-24T10:00:00.000Z',
  });

  const words = (s: string): string => s.replace(/\s+/g, ' ');
  const pickUp = (j: Job, briefing = false): string =>
    pickUpText({
      head: 'x',
      job: j,
      items: [],
      reports: [],
      moreReports: 0,
      stuck: [],
      strays: [],
      ...(briefing ? { briefing: { settings: settings(), playbook: 'my own playbook' } } : {}),
    });

  it('the first message says so itself, also to a PM session whose playbook the user has changed', () => {
    const out = pmBriefing(waiting, settings(), 'my own playbook');
    expect(out.startsWith('I will tell you what to work on here')).toBe(true);
    expect(out).toContain('add no items, start no worker session');
    expect(out).toContain('What the user writes next is the job');
    // an ordinary job still starts at once
    expect(out).toContain('Start now; nobody will approve a plan first.');
  });

  // the sentence kept with tickets under it is what most people will do
  it.each<[string, () => string]>([
    ['the first message', () => pmBriefing(waiting, settings(), 'my own playbook')],
    ['read_job', () => describeJob(waiting, () => 'closed')],
    ['the message after a relaunch', () => pickUp(waiting)],
    ['the playbook: what it never does', () => BUILT_IN_PLAYBOOK.slice(0, BUILT_IN_PLAYBOOK.indexOf('## 1.'))],
    ['the playbook: splitting the job', () => BUILT_IN_PLAYBOOK.slice(BUILT_IN_PLAYBOOK.indexOf('## 1.'), BUILT_IN_PLAYBOOK.indexOf('## 2.'))],
  ])('%s says that a job that names any work is started, also with the waiting sentence in it', (_what, text) => {
    expect(words(text()).toLowerCase()).toContain('if the job names any work, start on it, also when it still says to wait for the first instruction');
    expect(words(text())).toContain('names no work');
  });

  it('the playbook says it before it says how to split a job, and asks for no item in its place', () => {
    const split = words(BUILT_IN_PLAYBOOK.slice(BUILT_IN_PLAYBOOK.indexOf('## 1.'), BUILT_IN_PLAYBOOK.indexOf('## 2.')));
    expect(split.indexOf('add no items, start no worker session')).toBeGreaterThan(0);
    expect(split.indexOf('add no items')).toBeLessThan(split.indexOf('1. Read the job'));
    expect(split).toContain('If the job names work and none of it can be done, add one item');
  });

  it('with items it is under way: the job given again after a relaunch says that the waiting is over', () => {
    const v = addItems(waiting, [{ id: '12', title: 'Fix it' }], waiting.startedAt);
    if (!v.ok) throw new Error(v.reason);
    const out = pickUp(v.job, true);
    expect(out).toContain('Wait for my first instruction.');
    expect(out).toContain('out of date');
    expect(out).not.toContain('add no items');
    expect(out).not.toContain('end your turn. What the user writes next');
    expect(out).toContain('its items are in the job record already');
    // with none yet, it still waits
    const none = pickUp(waiting, true);
    expect(none).toContain('add no items, start no worker session');
    expect(none).not.toContain('out of date');
  });

  it('without items, a relaunch that lost the conversation says what is gone, and speaks of no items in the record', () => {
    const out = pickUp(waiting, true);
    expect(out).not.toContain('items are in the job record');
    expect(out).toContain('Anything the user told you in it is gone. Say so, and if the job above names no work, ask them for it again.');
    // asking is what it is for, so nothing below may forbid it
    expect(out).not.toContain('without asking the user');
    expect(pickUp(waiting)).toContain('without asking the user');
  });

  it('a job with items is told nothing about waiting', () => {
    expect(pickUp(job())).not.toContain('names no work');
    expect(describeJob(job(), () => 'closed')).not.toContain('names no work');
  });
});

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

describe('a start command (issue 2145)', () => {
  const start = { command: '/start-ticket {item}' };

  it('the PM session: what is sent, who merges, who checks the work, and which folder', () => {
    const out = settingsBlock(settings(), job({ start }));
    expect(out).toContain('Start command: /start-ticket {item}.');
    expect(out).toContain('Merge policy: the start command decides.');
    expect(out).not.toContain('merges it once its CI checks are green');
    expect(out).toContain('starts no reviewer');
    expect(out).toContain('so give "branch" as usual');
    const own = settingsBlock(settings(), job({ start: { ...start, ownBranch: true } }));
    expect(own).toContain('Leave out "folder" and "branch"');
    // the playbook sends a retry to the first one's folder; here that is the main one
    expect(own).toContain('A retry starts the same way');
    expect(own).toContain('removes none of them when an item ends');
    expect(own).toContain('When an item is Done: switchboard closes its worker sessions and removes its worktree, when switchboard made it');
    expect(own).not.toContain('was made by switchboard');
    expect(out).toContain('When an item is Done: switchboard closes its worker sessions and removes its worktree');
  });

  it('a check of the work the job chose itself still counts', () => {
    const out = settingsBlock(settings(), job({ start, overrides: { qa: { mode: 'reviewer', maxRounds: 2 } } }));
    expect(out).toContain('a separate, fresh worker session reviews each item');
    expect(out).toContain('at most 2 fix-and-review rounds');
  });

  it('the worker session: its item, the project’s words, the note, and the report last; not the worker brief', () => {
    const j = job({ start });
    const out = commandInstructions({
      pmName: 'Runner',
      brief: '# Brief',
      settings: settings(),
      purpose: 'work',
      task: 'Mind the tests',
      job: j,
      item: j.items[0],
      command: '/start-ticket 12',
      rules: { ...NO_RULES, workerBrief: 'Never touch the database.' },
    });
    const order = ['`/start-ticket 12`', 'Item: 12, "Fix it"', 'set_item_stage', 'Never touch the database.', 'Mind the tests'];
    const at = order.map((w) => out.indexOf(w));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(out.endsWith(commandPreamble('Runner'))).toBe(true);
    expect(out).not.toContain('# Brief');
  });
});

it('a project’s own text goes under the app’s and is said to win; none adds nothing', () => {
  expect(withProjectText('# Playbook\n', ' \n', 'playbook')).toBe('# Playbook');
  const out = withProjectText('# Playbook\n', 'One at a time.', 'playbook');
  expect(out.startsWith('# Playbook\n\n## What this project adds to the playbook')).toBe(true);
  expect(out.endsWith('this is what counts.\n\nOne at a time.')).toBe(true);
});
