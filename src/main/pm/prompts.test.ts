import { describe, expect, it } from 'vitest';
import { pmDefaults, type Job, type PmSettings } from '../../shared/pm';
import { NO_RULES } from '../../shared/pm-rules';
import { commandPreamble, workerPreamble } from '../../shared/started-sessions';
import { addItems, newJob } from './job-record';
import { SET_STAGE_TOOL, SET_STAGE_TOOL_FULL } from '../../shared/pm-tools';
import { BUS_SERVER_NAME } from '../bus/bus-paths';
import { TOOLS } from '../bus/bus-tools';
import { BUILT_IN_WORKER_BRIEF } from './built-in-texts';
import { pickUpText } from './resume-words';
import { EMPTY_BOARD, commandInstructions, describeBoard, describeJob, jobName, jobOnBoard, pmCatchUp, pmStanding, settingsBlock, withProjectText, workerInstructions, workerPrompt } from './prompts';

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

// A job + PM could start in version 0.8.167 (issue 2193). A PM that takes it up
// again must not look for work of its own, so none of what it reads may tell it to.
describe('a job that says to wait for the user', () => {
  const waiting = newJob({
    text: 'I will tell you what to work on here, and you will manage it. Wait for my first instruction.',
    folder: '/repo',
    template: { id: 'simple', name: 'Simple', stages: ['Queued', 'Done'] },
    atOnce: 3,
    overrides: {},
    startedAt: '2026-12-24T10:00:00.000Z',
  });

  const board = (j: Job): string => describeBoard({ jobs: [j], settings: settings(), atOnce: 3, stateOf: () => 'closed' });
  /** After a relaunch. `lost`: the conversation is gone, so it is given the whole board. */
  const pickUp = (j: Job, lost = false): string =>
    pickUpText({
      head: 'x',
      job: j,
      items: [],
      reports: [],
      moreReports: 0,
      stuck: [],
      strays: [],
      ...(lost ? { briefing: board(j) } : {}),
    });

  // the sentence kept with tickets under it is what most people will have done
  it.each<[string, () => string]>([
    ['read_job', () => board(waiting)],
    ['the message after a relaunch', () => pickUp(waiting)],
    ['...also when the conversation is gone', () => pickUp(waiting, true)],
  ])('%s says that a job that names any work is started, also with the waiting sentence in it', (_what, text) => {
    expect(text()).toContain('If the job names any work, start on it, also when it still says to wait for the first instruction');
    expect(text().match(/names no work, what/g)).toHaveLength(1);
  });

  it('without items, a relaunch that lost the conversation says what is gone, and speaks of no items', () => {
    const out = pickUp(waiting, true);
    expect(out).toContain('Wait for my first instruction.');
    expect(out).toContain('Anything else the user told you in it is gone. Say so, and if the board above names no work, ask them for it again.');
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
    expect(out).toContain('Worker sessions at once, for all jobs together: 3.');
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
    expect(out).toContain('The PM merges nothing.');
    expect(settingsBlock(settings({ mergePolicy: 'leave-branch' }), job())).toContain('No pull request, and nothing is merged');
    expect(settingsBlock(settings(), job({ noCi: true }))).toContain('no CI switchboard could find');
  });
});

describe('what a PM is told (issue 2254)', () => {
  it('in its system prompt: who it is, what a message is, to read the board back, and then the playbook', () => {
    const out = pmStanding('Repo', '# Playbook\n\nWords\n');
    expect(out).toContain('a PM of this project, with a board of its own');
    expect(out).toContain('call the switchboard tool start_job');
    expect(out).toContain('asks something, starts no job');
    expect(out).toContain('call read_job before you do or answer anything else');
    expect(out).toContain('The project can have other PMs');
    expect(out.endsWith('# Playbook\n\nWords')).toBe(true);
  });

  it('a conversation from before that hears the same rules, and where the new playbook is', () => {
    const out = pmCatchUp('Repo');
    expect(out).toContain('this session is a PM of the project "Repo"');
    expect(out).toContain('There is no job form');
    expect(out).toContain('call the switchboard tool start_job');
    expect(out).toContain('playbook set to true');
  });

  it('every tool those name exists', () => {
    const names = TOOLS.map((x) => x.name);
    const named = (s: string): string[] => [...s.matchAll(/\b(?:[a-z]+_)+(?:jobs?|items?|sessions?)\b/g)].map((m) => m[0]);
    for (const tool of [pmStanding('R', ''), pmCatchUp('R'), EMPTY_BOARD, jobOnBoard({ ...job(), no: 1 }, [], settings(), 3)].flatMap(named)) {
      expect(names).toContain(tool);
    }
  });

  it('the board: each job with its words, its own instruction and its items, and the settings once when they are the same', () => {
    const one = { ...job(), no: 4, instruction: 'show me first' };
    const two = { ...job({ text: 'Another' }), no: 5 };
    const say = (jobs: Job[]): string => describeBoard({ jobs, settings: settings(), atOnce: 3, stateOf: () => 'closed' });
    const out = say([one, two]);
    expect(out).toContain('2 of the 2 jobs on the board are open');
    expect(out.indexOf('Job 4, running')).toBeLessThan(out.indexOf('One-off instruction, for this job only: show me first'));
    expect(out.indexOf('show me first')).toBeLessThan(out.indexOf('Job 5, running'));
    expect(out).toContain('Settings for every job:');
    expect(out.match(/Stages \(template/g)).toHaveLength(1);
    // one that began under others says its own
    const apart = say([one, { ...two, overrides: { mergePolicy: 'leave-branch' } }]);
    expect(apart).toContain('Settings for job 4:');
    expect(apart).toContain('Settings for job 5:');
    // alone it is told as it always was
    expect(say([job()])).toContain('Settings for this job:');
  });

  it('a job is called by its number and how it begins', () => {
    expect(jobName({ no: 2, text: 'Fix the footer\nand more' })).toContain('job 2 ("Fix the footer');
    expect(jobName({ no: 2, text: 'x'.repeat(100) }).length).toBeLessThan(80);
    expect(jobName({ text: 'From before' })).toBe('the job');
  });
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
    expect(out).toContain('Leave "Shipped" to the PM');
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

  it('a brief the user made their own is sent with the report tool’s name of now (issue 2258)', () => {
    const rules = { ...NO_RULES, workerBrief: 'Then report_to_orchestrator again.' };
    const out = workerPrompt({ ...base, brief: 'End with `report_to_orchestrator`.', rules, task: 'Look' });
    expect(out).toContain('End with `report_to_pm`.');
    expect(out).toContain('Then report_to_pm again.');
    expect(out).not.toMatch(/orchestrator/i);
  });

  // The groundwork for other AIs must not change a word for Claude (issue 2430)
  it('on Claude it is word for word what it was: the brief, and the contract', () => {
    expect(workerPrompt({ ...base, task: 'Look', windows: true })).toBe(
      'Look\n\n# Brief\n\n[switchboard: this session was started by another session, "Runner", to do the task above. When the task is ' +
        'finished, or you cannot finish it, call the switchboard tool report_to_pm EXACTLY ONCE with the outcome ("done", "failed" or ' +
        '"blocked") and a short summary of what you did and what is left. That report is how "Runner" learns you are finished: ending ' +
        'your turn without it tells it nothing. Do not report progress, and do not report twice. If you need a decision or an approval, ' +
        'ask the user in the normal way; the user sees this session like any other.]'
    );
  });

  it('on another AI: its own tools, the project’s rules by file, and what a no and a first command do (issue 2430)', () => {
    const j = job();
    const ai = { name: 'Codex', reads: ['AGENTS.md'] };
    const out = workerInstructions({ ...base, brief: BUILT_IN_WORKER_BRIEF, ai, windows: true, job: j, item: j.items[0] });
    expect(out).toContain('## While you run on Codex');
    expect(out).toContain('report_to_pm, set_item_stage, set_session_note and set_waiting_note');
    // names only Claude makes of a tool
    expect(out).not.toContain('mcp__');
    expect(out).toContain('look for CLAUDE.md and .claude/CLAUDE.md in the project');
    expect(out).toContain('can hang for some minutes');
    expect(out).toContain('Unless this session is in full-auto, a commit, a push');
    expect(out).toContain('A no can end your turn');
    // the task is not in here, so there is nothing "above"
    expect(out).toContain('to do the task in its first message');
    expect(out).not.toContain('the task above');
    expect(out).toContain('Item: 12, "Fix it"');
    const elsewhere = workerInstructions({ ...base, ai: { name: 'Mine', reads: ['CLAUDE.md'] } });
    expect(elsewhere).not.toContain('look for CLAUDE.md');
    expect(elsewhere).not.toContain('can hang');
  });

  it('with no item there is no item to talk about, and it still reports', () => {
    const out = workerPrompt({ ...base, task: 'Look around' });
    expect(out).not.toContain('## Your item');
    expect(out).toContain('report_to_pm');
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

describe('worker sessions on another AI, in the words of the PM (issue 2344)', () => {
  const ais = { of: (s: { ai?: string }) => s.ai ?? 'claude-code', name: (ai: string) => (ai === 'codex' ? 'Codex' : ai === 'claude-code' ? 'Claude Code' : ai) };
  const codex = { ai: 'codex', model: '', effort: '' };

  it('the settings name an AI only where one of the two choices is not on Claude', () => {
    const plain = settingsBlock(settings(), job(), 1, ais);
    expect(plain).toBe(settingsBlock(settings(), job(), 1));
    expect(plain).not.toMatch(/Codex|Claude Code|"ai"/);
    const out = settingsBlock(settings({ worker: codex }), job(), 1, ais);
    expect(out).toContain('Worker default: Codex, its default model and effort. Pass "ai" set to "Codex" at every start that is to use it. Switchboard fills in the rest');
    expect(out).toContain('Pass it yourself, with "ai" set to "Claude Code".');
    const both = settingsBlock(settings({ worker: codex, light: { ...codex, model: 'small' } }), job(), 1, ais);
    expect(both).toContain('Light option, for routine items: Codex, model small, the default effort. Pass it yourself, with "ai" set to "Codex".');
    // a project's rule for Claude leaves nothing of the AI in Settings in either line (round 1 of the review)
    const ruled = job({ overrides: { workerAi: 'claude-code' } });
    expect(settingsBlock(settings({ worker: codex, light: codex }), ruled, 1, ais)).toBe(plain);
    expect(settingsBlock(settings({ light: codex }), job(), 1, ais)).toContain('with "ai" set to "Codex"');
  });

  it('a PM is told when it may name one: when the user asked or the settings name it, and never as a stand-in', () => {
    for (const words of [pmStanding('Repo', 'BOOK'), pmCatchUp('Repo')]) {
      expect(words).toContain('when they asked for it, for an item, a review or the whole job');
      expect(words).toContain('when the settings of the job name one as the worker default or the light option: that is their choice too');
      expect(words).toContain('Never pick one yourself');
      expect(words).toContain('tell them instead of using another');
    }
  });
});
