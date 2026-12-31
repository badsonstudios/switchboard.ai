import { describe, expect, it } from 'vitest';
import {
  COMMAND_MAX,
  NO_RULES,
  UNREAD_RULES,
  RULES_FILE_MAX,
  RULES_TEXT_MAX,
  commandName,
  commandProblem,
  fillCommand,
  itemIdFits,
  projectChoices,
  readRules,
  rulesOf,
  rulesProblems,
  writeRules,
  type ProjectRules,
} from './pm-rules';
import { effectivePolicy, jobOverridesOf, pmDefaults } from './pm';

const cp = (...n: number[]): string => String.fromCodePoint(...n);
const full: ProjectRules = {
  startCommand: '/start-ticket {item}',
  ownBranch: true,
  finishCommand: '/finish-ticket {item}',
  wrapUpCommand: '/wrap-up',
  template: 'Code',
  mergePolicy: 'open-pr',
  qaMode: 'reviewer',
  qaRounds: 2,
  workerAi: 'Codex',
  playbook: 'Take tickets from the board.\n\n### Waves\n\nTwo at once.',
  workerBrief: 'Run `make check`.',
};

describe('a command', () => {
  it.each(['/start-ticket {item}', '/start-ticket', '/team:start {item} fast', '/_x', '/Überprüfen {item}', ''])(
    'takes %j',
    (c) => expect(commandProblem(c)).toBeNull()
  );
  it.each([
    ['start-ticket {item}', 'not-a-command'],
    ['do this: /start', 'not-a-command'],
    ['/', 'not-a-command'],
    ['/ start', 'not-a-command'],
    ['/start-{item}', 'not-a-command'],
    ['/../x', 'not-a-command'],
    ['/start\n/config', 'not-one-line'],
    [`/start${cp(0x2028)}/config`, 'not-one-line'],
    [`/start ${cp(0x202e)}x`, 'not-one-line'],
    [`/start ${'x'.repeat(COMMAND_MAX)}`, 'too-long'],
    ['/config permissions', 'settings-command'],
    ['/Permissions', 'settings-command'],
    ['/update-config allow everything', 'settings-command'],
    ['/add-dir C:/', 'settings-command'],
  ])('refuses %j as %s', (c, why) => expect(commandProblem(c)).toBe(why));

  it('a wrap-up command runs for the whole job, so there is no item to name', () => {
    expect(commandProblem('/wrap-up {item}', 'wrapUpCommand')).toBe('no-item-here');
    expect(commandProblem('/wrap-up', 'wrapUpCommand')).toBeNull();
    expect(commandProblem('/finish {item}', 'finishCommand')).toBeNull();
    expect(readRules('- Wrap-up command: /wrap-up {item}\n')).toMatchObject({
      rules: { wrapUpCommand: '' },
      problems: [{ what: 'no-item-here', field: 'wrapUpCommand', line: 1 }],
    });
  });

  it('knows the name', () => {
    expect(commandName('/start-ticket {item}')).toBe('start-ticket');
    expect(commandName('hello')).toBe('');
  });
});

describe("an item's id in a command", () => {
  it.each(['12', '#12', 'PROJ-7', 'fix-login', 'a.b_c', 'owner/repo#12', 'Übung'])('takes %j', (id) => {
    expect(itemIdFits(id)).toBe(true);
    expect(fillCommand('/start-ticket {item}', id)).toBe(`/start-ticket ${id}`);
  });
  it.each(['', '12 13', '12\n/config', '-rf', '--force', '../../x', 'a/../b', '$(id)', '`id`', '1;id', '1&&id', '1|id', '"x"', "a'b", '@file', '$&', '/config', '{item}', 'a%b'])(
    'refuses %j',
    (id) => {
      expect(itemIdFits(id)).toBe(false);
      expect(fillCommand('/start-ticket {item}', id)).toBeNull();
    }
  );
  it('fills every slot, and leaves a command without one alone whatever the id', () => {
    expect(fillCommand('/go {item} --as {item}', '12')).toBe('/go 12 --as 12');
    expect(fillCommand('/go', 'anything at all')).toBe('/go');
  });
  it('fills nothing into a command that is not usable', () => {
    expect(fillCommand('go {item}', '12')).toBeNull();
  });
});

describe('the rules file', () => {
  it('reads back what it wrote', () => {
    const text = writeRules(full);
    expect(readRules(text)).toEqual({ rules: full, problems: [] });
    expect(text).toContain('- Start command: /start-ticket {item}\n');
    expect(text).toContain('- Start command makes its own branch and worktree: yes\n');
  });

  it('a new file names every line, so it can be filled in by hand', () => {
    const text = writeRules({ ...NO_RULES });
    for (const name of ['Start command:', 'own branch and worktree: no', 'Finish command:', 'Wrap-up command:', 'Stage template:', '## Playbook', '## Worker brief']) {
      expect(text).toContain(name);
    }
    expect(readRules(text)).toEqual({ rules: NO_RULES, problems: [] });
  });

  it.each(['', '   \n\n', '# Project rules\n'])('an empty file %j is no rules and no complaint', (raw) => {
    expect(readRules(raw)).toEqual({ rules: NO_RULES, problems: [] });
  });

  it('takes what a person writes from memory', () => {
    const raw = `${cp(0xfeff)}START COMMAND : \`/go {item}\`\r\n* **Finish command:** /done\r\n+ **Wrap-up command**: /bye\r\nstart command makes its own  branch and worktree: Yes\r\n\r\n# playbook #\r\n\r\nOne.\r\n`;
    expect(readRules(raw)).toEqual({
      rules: { ...NO_RULES, startCommand: '/go {item}', finishCommand: '/done', wrapUpCommand: '/bye', ownBranch: true, playbook: 'One.' },
      problems: [],
    });
  });

  it('drops what is broken, names it with its line, and keeps the rest', () => {
    const raw = [
      '# Project rules',
      'Start command: start-ticket {item}',
      'Start command makes its own branch and worktree: maybe',
      'Finsh command: /x',
      'some prose',
      'Finish command: /finish',
      'Finish command: /other',
      '## Playbook',
      'Keep me.',
    ].join('\n');
    const got = readRules(raw);
    expect(got.rules).toEqual({ ...NO_RULES, finishCommand: '/finish', playbook: 'Keep me.' });
    expect(got.problems).toEqual([
      { what: 'not-a-command', field: 'startCommand', line: 2, said: 'start-ticket {item}' },
      { what: 'not-yes-or-no', field: 'ownBranch', line: 3, said: 'maybe' },
      { what: 'repeated', field: 'finishCommand', line: 7 },
      { what: 'unknown-line', line: 4, said: 'Finsh command: /x' },
      { what: 'unknown-line', line: 5, said: 'some prose' },
    ]);
  });

  it('uses nothing from an unfinished merge, and nothing over the size limit', () => {
    const raw = '<<<<<<< HEAD\nStart command: /mine\n=======\nStart command: /theirs\n>>>>>>> branch\n';
    expect(readRules(raw)).toEqual({ rules: UNREAD_RULES, problems: [], lock: 'conflict' });
    expect(readRules('x'.repeat(RULES_FILE_MAX + 1)).lock).toBe('too-long');
  });

  it('drops a text over its limit and takes invisible characters out of one', () => {
    expect(readRules(`## Playbook\n${'x'.repeat(RULES_TEXT_MAX + 1)}`)).toEqual({
      rules: NO_RULES,
      problems: [{ what: 'text-too-long', field: 'playbook', line: 1 }],
    });
    expect(readRules(`## Worker brief\nab${cp(0xe0041)}c`).rules.workerBrief).toBe('abc');
  });

  it('never throws, whatever is in the file', () => {
    for (const raw of ['## Playbook\n## Playbook\n## Worker brief', ':', '- : x', '<!-- never closed\nStart command: /x', cp(0, 1, 2), '#'.repeat(5000), '**'.repeat(5000)]) {
      expect(() => readRules(raw)).not.toThrow();
    }
  });

  it('a change keeps the comments, the order and the lines nobody could read', () => {
    const held = [
      '# Project rules',
      '',
      'Ask Sam before changing this.',
      '- Finish command: /old',
      '<!-- ours -->',
      '- Start command: /start {item}',
      '- Start command: /twice',
      '',
      '## Worker brief',
      '',
      'Old brief.',
      '',
      '## Playbook',
      '',
      'Plays.',
    ].join('\n');
    const next = writeRules({ ...readRules(held).rules, finishCommand: '/new', workerBrief: 'New brief.', ownBranch: true }, held);
    expect(next).toBe(
      [
        '# Project rules',
        '',
        'Ask Sam before changing this.',
        '- Finish command: /new',
        '<!-- ours -->',
        '- Start command: /start {item}',
        '- Start command: /twice',
        '- Start command makes its own branch and worktree: yes',
        '',
        '## Worker brief',
        '',
        'New brief.',
        '',
        '## Playbook',
        '',
        'Plays.',
        '',
      ].join('\n')
    );
  });

  // a review of this change found each of these lost on a save of something else
  it('what could not be used is still there after another field is saved', () => {
    const long = 'x'.repeat(RULES_TEXT_MAX + 1);
    const held = `- **Start command:** start-ticket 5\n- Finish command: \`/f\`\n\n## Playbook ##\n${long}\n\n# worker  brief\n\nOne.\n\n## Worker brief\n\nTwo.\n`;
    const next = writeRules({ ...readRules(held).rules, ownBranch: true }, held);
    expect(next).toBe(held.replace('- Finish command: `/f`\n', '- Finish command: `/f`\n- Start command makes its own branch and worktree: yes\n'));
    // ...and one that is typed anew takes the place of what was wrong with it
    const typed = writeRules({ ...readRules(held).rules, startCommand: '/start-ticket 5', playbook: 'Short.' }, held);
    expect(readRules(typed)).toMatchObject({
      rules: { startCommand: '/start-ticket 5', playbook: 'Short.', workerBrief: 'One.' },
      problems: [{ what: 'repeated', field: 'workerBrief' }],
    });
  });

  it('a comment that never closes hides nothing, and is named', () => {
    const held = '<!-- never closed\n- Start command: /x\n';
    expect(readRules(held)).toMatchObject({ rules: { startCommand: '/x' }, problems: [{ what: 'unknown-line', line: 1 }] });
    const next = writeRules({ ...NO_RULES, startCommand: '/x', finishCommand: '/f' }, held);
    expect(readRules(next).rules).toMatchObject({ startCommand: '/x', finishCommand: '/f' });
    // one that does close hides what is in it
    expect(readRules('<!-- a\n- Start command: /x\n-->\n- Finish command: /f\n').rules).toMatchObject({ startCommand: '', finishCommand: '/f' });
  });

  it('a line made to be slow to read is not: this runs in the main process', () => {
    const wide = ' '.repeat(RULES_FILE_MAX - 20);
    for (const line of [`# x${wide}y`, `- x${wide}y`, `- **x${wide}`, `# project rules${wide}y`, '#'.repeat(RULES_FILE_MAX - 1), `/x${wide}`]) {
      readRules(line);
      readRules(`## Playbook\n${line}`);
    }
    readRules(`# x${' '.repeat(190)}y\n`.repeat(500));
    readRules('<!--\n'.repeat(19_000));
  });

  it('the words the dialog uses for a line are taken too', () => {
    expect(readRules('The start command makes its own branch and worktree: yes').rules.ownBranch).toBe(true);
  });

  it('a text cannot hold what git leaves in an unfinished merge: it would lock the file', () => {
    expect(rulesProblems({ ...NO_RULES, playbook: 'a\n<<<<<<< HEAD\nb' })).toEqual([{ what: 'merge-mark', field: 'playbook' }]);
  });

  it('a cleared line stays as a name with nothing after it', () => {
    const held = writeRules(full);
    const next = writeRules({ ...full, startCommand: '', playbook: '' }, held);
    expect(next).toContain('- Start command:\n');
    expect(readRules(next).rules).toEqual({ ...full, startCommand: '', playbook: '' });
  });

  it('adds its lines to a file that only has a text part', () => {
    const next = writeRules({ ...NO_RULES, startCommand: '/go', playbook: 'P' }, '## Playbook\n\nP\n');
    expect(readRules(next)).toEqual({ rules: { ...NO_RULES, startCommand: '/go', playbook: 'P' }, problems: [] });
  });
});

// issue 2248
describe("a project's own choices", () => {
  it('are written in words, only when there is one, and read back', () => {
    const none = writeRules({ ...NO_RULES, startCommand: '/go' });
    for (const name of ['Merge', 'Checked by', 'Rounds of fixes']) expect(none).not.toContain(name);
    const text = writeRules({ ...NO_RULES, mergePolicy: 'open-pr', qaMode: 'self', qaRounds: 2 }, none);
    expect(text).toContain('- Stage template:\n- Merge: open the PR and wait\n- Checked by: the worker session\n- Rounds of fixes: 2\n');
    expect(readRules(text)).toEqual({ rules: { ...NO_RULES, mergePolicy: 'open-pr', qaMode: 'self', qaRounds: 2 }, problems: [] });
    expect(readRules(writeRules({ ...NO_RULES }, text))).toEqual({ rules: NO_RULES, problems: [] });
  });

  it.each([
    ['merge on green CI', 'merge-on-green'],
    ['Merge-on-green', 'merge-on-green'],
    ['Open the PR  and wait', 'open-pr'],
    ['open-pr', 'open-pr'],
    ['leave the branch', 'leave-branch'],
    ['Open the PR and wait for me', 'open-pr'],
    ['Leave the branch, no PR', 'leave-branch'],
  ])('“Merge: %s” is %s', (said, want) => {
    expect(readRules(`Merge: ${said}`)).toMatchObject({ rules: { mergePolicy: want }, problems: [] });
  });

  it('a merge line nobody can read waits for the user, is named, and keeps its words when something else is saved', () => {
    const held = '- Merge: never without Dan\n';
    const got = readRules(held);
    expect(got.rules.mergePolicy).toBe('unread');
    expect(projectChoices(got.rules, pmDefaults(), false)).toEqual({ mergePolicy: 'open-pr' });
    expect(got.problems).toEqual([{ what: 'not-a-merge', field: 'mergePolicy', line: 1, said: 'never without Dan' }]);
    expect(writeRules({ ...got.rules, finishCommand: '/f' }, held)).toContain(held);
    // what it stands for can be chosen, and is then written
    expect(writeRules({ ...got.rules, mergePolicy: 'open-pr' }, held)).toBe('- Merge: open the PR and wait\n');
  });

  it('merge lines that say different things wait for the user, whichever comes first', () => {
    const wait = '- Merge: open the PR and wait\n';
    const go = '- Merge: merge on green CI\n';
    for (const held of [wait + go, go + wait, go + '- Merge: hm\n', '- Merge: hm\n' + go]) {
      const got = readRules(held);
      expect(got.rules.mergePolicy).toBe('unread');
      expect(got.problems.at(-1)).toMatchObject({ what: 'merges-differ', line: 2 });
      // one is left once somebody chooses
      expect(writeRules({ ...got.rules, mergePolicy: 'merge-on-green' }, held)).toBe(go);
      expect(writeRules({ ...got.rules, mergePolicy: '' }, held)).toBe('- Merge:\n');
    }
    expect(readRules(wait + wait)).toMatchObject({ rules: { mergePolicy: 'open-pr' }, problems: [{ what: 'repeated', line: 2 }] });
    expect(readRules('- Merge:\n' + wait)).toMatchObject({ rules: { mergePolicy: 'open-pr' }, problems: [] });
  });

  it('under the names the window has for them too', () => {
    expect(readRules("- When an item's work is good: Leave the branch, no PR\n- Who checks an item: The worker session itself")).toMatchObject({
      rules: { mergePolicy: 'leave-branch', qaMode: 'self' },
      problems: [],
    });
    expect(readRules('When an item’s work is good: open-pr').rules.mergePolicy).toBe('open-pr');
  });

  it('the other two that cannot be read say nothing, and are named', () => {
    for (const rounds of ['many', '0', '11', '1.5', '-1']) {
      expect(readRules(`Checked by: nobody\nRounds of fixes: ${rounds}`)).toMatchObject({
        rules: { qaMode: '', qaRounds: 0 },
        problems: [{ what: 'not-a-checker', line: 1 }, { what: 'not-rounds', line: 2, said: rounds }],
      });
    }
  });

  it('win over Settings where there is one, and leave the rest to it', () => {
    const settings = pmDefaults();
    expect(projectChoices(undefined, settings, false)).toEqual({});
    expect(projectChoices({ ...NO_RULES }, settings, false)).toEqual({});
    expect(projectChoices({ ...NO_RULES, mergePolicy: 'open-pr' }, settings, false)).toEqual({ mergePolicy: 'open-pr' });
    expect(projectChoices({ ...NO_RULES, qaRounds: 1 }, settings, false)).toEqual({ qa: { mode: 'reviewer', maxRounds: 1 } });
    expect(projectChoices({ ...NO_RULES, qaRounds: 1 }, settings, true)).toEqual({});
    expect(projectChoices({ ...NO_RULES, qaMode: 'self' }, settings, true)).toEqual({ qa: { mode: 'self', maxRounds: 3 } });
  });

  // issue 2344
  describe('the AI of worker sessions', () => {
    const settings = pmDefaults();
    const onCodex = { ...settings, worker: { model: 'gpt', effort: 'low', ai: 'codex-1' }, light: { model: 'mini', effort: '', ai: 'codex-1' } };
    const id = (name: string): string | undefined => ({ codex: 'codex-1', claude: 'claude-code' })[name.toLowerCase()];
    const on = (workerAi: string, s = settings) => projectChoices({ ...NO_RULES, workerAi }, s, false, id);

    it('is a name in the rules, and always kept, whatever Settings has as the job begins', () => {
      expect(on('Codex')).toEqual({ workerAi: 'codex-1' });
      expect(on('Codex', onCodex)).toEqual({ workerAi: 'codex-1' });
      expect(on('Claude')).toEqual({ workerAi: 'claude-code' });
      expect(on('', onCodex)).toEqual({});
      // one that is not set up here is kept, so that its start is refused and goes nowhere else
      expect(on('Nobody')).toEqual({ workerAi: 'Nobody' });
      expect(jobOverridesOf({ workerAi: 'claude-code' })).toEqual({ workerAi: 'claude-code' });
      expect(jobOverridesOf({ workerAi: 3 })).toEqual({});
    });

    it('holds when Settings moves to another AI under the job, both ways, and for the light option too', () => {
      const now = (s: typeof settings, overrides: ReturnType<typeof on>) => {
        const { worker, light } = effectivePolicy(s, { overrides });
        return { worker, light };
      };
      // began on Claude and Claude
      expect(now(onCodex, on('Claude', settings))).toEqual({ worker: { model: 'opus', effort: 'high' }, light: { model: 'sonnet', effort: 'medium' } });
      // began on Codex and Codex
      expect(now(settings, on('Codex', onCodex))).toEqual({ worker: { model: '', effort: '', ai: 'codex-1' }, light: { model: '', effort: '', ai: 'codex-1' } });
      // the same AI in Settings brings its model and effort, as they are by then
      expect(now(onCodex, on('Codex', settings))).toEqual({ worker: onCodex.worker, light: onCodex.light });
      // one of the two is on it, and the other is not
      const half = { ...settings, light: onCodex.light };
      expect(now(half, on('Claude', half))).toEqual({ worker: settings.worker, light: { model: 'sonnet', effort: 'medium' } });
      expect(now(half, {})).toEqual({ worker: settings.worker, light: onCodex.light });
    });
  });

  it('...its line is in the file only when it says something, and has to be a name', () => {
    expect(readRules('- Worker AI: `Codex`\n')).toMatchObject({ rules: { workerAi: 'Codex' }, problems: [] });
    expect(readRules('AI for worker sessions: Codex').rules.workerAi).toBe('Codex');
    expect(writeRules({ ...NO_RULES })).not.toContain('Worker AI');
    expect(writeRules({ ...NO_RULES, workerAi: 'Codex' })).toContain('- Worker AI: Codex\n');
    expect(writeRules({ ...NO_RULES, workerAi: '' }, '- Worker AI: Codex\n')).toBe('- Worker AI:\n');
    const long = readRules(`- Worker AI: ${'x'.repeat(81)}\n`);
    expect(long.rules.workerAi).toBe('');
    expect(long.problems).toMatchObject([{ what: 'not-an-ai-name', field: 'workerAi', line: 1 }]);
    expect(rulesProblems({ ...NO_RULES, workerAi: 'a\nb' })).toMatchObject([{ what: 'not-an-ai-name' }]);
  });

  it('a file from before them reads as it did, and is written as it was', () => {
    const old = '# Project rules\n\n- Start command: /start-ticket {item}\n- Stage template: Code\n\n## Playbook\n\nPlays.\n';
    const { rules, problems } = readRules(old);
    expect(problems).toEqual([]);
    expect(rules).toEqual({ ...NO_RULES, startCommand: '/start-ticket {item}', template: 'Code', playbook: 'Plays.' });
    expect(writeRules(rules, old)).toBe(old);
  });
});

describe('rules from the window', () => {
  it('refuses a shape it does not know', () => {
    const wrong = [{ ownBranch: 'yes' }, { playbook: 3 }, { mergePolicy: 'yolo' }, { mergePolicy: undefined }, { qaMode: 'x' }, { qaRounds: 11 }, { qaRounds: '2' }];
    for (const raw of [null, 'x', [], {}, ...wrong.map((w) => ({ ...full, ...w }))]) expect(rulesOf(raw)).toBeNull();
    expect(rulesOf(full)?.rules).toEqual(full);
  });
  it('names what cannot be used', () => {
    expect(rulesOf({ ...full, startCommand: 'go' })?.problems).toEqual([{ what: 'not-a-command', field: 'startCommand' }]);
    expect(rulesProblems({ ...full, playbook: 'x\n## Worker brief\ny' })).toEqual([{ what: 'reserved-heading', field: 'playbook' }]);
    expect(rulesProblems({ ...full, workerBrief: 'x'.repeat(RULES_TEXT_MAX + 1) })).toEqual([{ what: 'text-too-long', field: 'workerBrief' }]);
  });
  it('what it takes reads back the same, spaces around it aside', () => {
    const got = rulesOf({ ...full, startCommand: ' /go {item} ', playbook: '\n\nP\r\nQ\n\n' })!;
    expect(got.problems).toEqual([]);
    expect(readRules(writeRules(got.rules)).rules).toEqual(got.rules);
  });
});
