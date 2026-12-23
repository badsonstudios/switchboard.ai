import { describe, expect, it } from 'vitest';
import {
  COMMAND_MAX,
  NO_RULES,
  RULES_FILE_MAX,
  RULES_TEXT_MAX,
  commandName,
  commandProblem,
  fillCommand,
  itemIdFits,
  readRules,
  rulesOf,
  rulesProblems,
  writeRules,
  type ProjectRules,
} from './pm-rules';

const cp = (...n: number[]): string => String.fromCodePoint(...n);
const full: ProjectRules = {
  startCommand: '/start-ticket {item}',
  ownBranch: true,
  finishCommand: '/finish-ticket {item}',
  wrapUpCommand: '/wrap-up',
  template: 'Code',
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
    expect(readRules(raw)).toEqual({ rules: NO_RULES, problems: [], lock: 'conflict' });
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

describe('rules from the window', () => {
  it('refuses a shape it does not know', () => {
    for (const raw of [null, 'x', [], {}, { ...full, ownBranch: 'yes' }, { ...full, playbook: 3 }]) expect(rulesOf(raw)).toBeNull();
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
