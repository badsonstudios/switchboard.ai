// The free-text search of the stand-in table (issue 2378): what it must find
// and, just as much, what it must leave alone. Every name is invented.
import { describe, it, expect } from 'vitest';
import { machineNames, StandIns } from './stand-ins';

function table(): StandIns {
  const t = new StandIns({ users: ['marigold'], computers: ['WORKBENCH-77'], homes: ['C:\\Users\\marigold'] });
  t.name('project', 'Quillfeather');
  t.name('project', 'app');
  t.name('session', 'Fix the Pellucid login');
  t.learnFolder('D:\\Work\\Quillfeather');
  t.learnFolder('D:\\Work\\My Big App');
  return t;
}

describe('names in free text', () => {
  it.each([
    ['Quillfeather is gone', 'project 1 is gone'],
    ['QUILLFEATHER-api and quillfeather_test', 'project 1-api and project 1_test'],
    ['QuillfeatherApi', 'project 1-Api'],
    ['branch fix-the-pellucid-login', 'branch session 1'],
    ['fix_the_pellucid_login.', 'session 1.'],
    ['marigold on WORKBENCH-77', 'user on computer'],
  ])('%s', (raw, want) => expect(table().text(raw)).toBe(want));

  it('does not let a short, ordinary name wreck the log', () => {
    const t = table();
    expect(t.text('app started; the app has 3 windows')).toBe('app started; the app has 3 windows');
    // where it is clearly the name, it goes
    expect(t.text("no project 'app' here")).toBe("no project 'project 2' here");
    expect(t.name('project', 'app')).toBe('project 2');
  });

  it('does not find a name inside another word, an id or a hash', () => {
    const t = new StandIns({ users: ['dan'], computers: [], homes: [] });
    t.name('project', 'beef');
    const id = 'a0adec55-beef-4d29-948f-7a86889eebf3';
    expect(t.text(`redundant ${id} abundance`)).toBe(`redundant ${id} abundance`);
    expect(t.text('dan has beef')).toBe('user has project 1');
  });

  it('finds a name that is not written in Latin letters', () => {
    const t = new StandIns({ users: [], computers: [], homes: [] });
    t.name('project', '請求書');
    t.name('project', 'Überweisung');
    expect(t.text('open 請求書を failed; U\u0308berweisung')).toBe('open project 1を failed; project 2');
  });
});

describe('paths in free text', () => {
  it.each([
    ["open 'D:\\Work\\Quillfeather\\a b\\plan.ts'", "open 'folder 2\\folder 4\\file 1.ts'"],
    ['D:/work/quillfeather: not found', 'folder 2: not found'],
    ['D:\\\\Work\\\\Quillfeather\\\\src', 'folder 2\\src'],
    ['at D:\\Work\\My Big App failed', 'at folder 3 failed'],
    ['at D:\\Work\\My Big App\\src\\index.ts:12:5', 'at folder 3\\src\\index.ts:12:5'],
    ['~/Quillnotes/x.md', 'home folder/folder 4/file 1.md'],
    ['/mnt/d/Work/Quillfeather/src', 'folder 2/src'],
    ['D%3A%5CWork%5CQuillfeather', 'folder 2'],
    ['D--Work-Quillfeather', 'folder 2'],
    ['\\\\nas\\share\\plan.ts', '\\folder 4\\folder 5\\file 1.ts'],
    ['/home/tulip/thing/x.py', '/home/folder 4/folder 5/file 1.py'],
    ['C:\\Windows\\System32\\cmd.exe', 'C:\\Windows\\System32\\cmd.exe'],
  ])('%s', (raw, want) => expect(table().text(raw)).toBe(want));

  it('keeps our own place in a stack trace', () => {
    const at = 'at f (C:\\Users\\marigold\\AppData\\Local\\Programs\\switchboard\\resources\\app.asar\\out\\main\\index.js:12:5)';
    expect(table().text(at)).toBe('at f (app.asar\\out\\main\\index.js:12:5)');
  });
});

describe('addresses', () => {
  it.each([
    ['https://github.com/tulip/thing/pull/12', 'repository 1/pull/12'],
    ['git@github.com:tulip/thing.git', 'repository 1'],
    ['https://tok@dev.azure.com/tulip/thing/_git/thing', 'repository 1/_git'],
    ['mail tulip.jones@example.org now', 'mail e-mail 1 now'],
    ['https://wiki.tulip.example/page?q=1', 'address 2'],
    ['getaddrinfo ENOTFOUND git.tulip.example', 'getaddrinfo ENOTFOUND address 1'],
    ['connect ECONNREFUSED 10.1.2.3:443', 'connect ECONNREFUSED address 1:443'],
    ['calling mcp__tulip__lookup failed', 'calling name 1 failed'],
    ['calling mcp__switchboard__read_job failed', 'calling mcp__switchboard__read_job failed'],
    ['http://127.0.0.1:62765/x', 'http://127.0.0.1:62765/[...]'],
    ['https://api.anthropic.com/v1/x', 'https://api.anthropic.com/[...]'],
  ])('%s', (raw, want) => expect(table().text(raw)).toBe(want));
});

describe('what stays readable', () => {
  it.each([
    'Error: ENOENT: no such file or directory',
    "Cannot read properties of undefined (reading 'cardId')",
    'exit 0; parseFailures=0 overlongLines=0 pendingBytes=0',
    'electron 43.0.1, chrome 150.0.7871.46, node v22.4.0',
    '2026-12-01T10:00:00.000Z took 41 ms (99.5%)',
    'text/html and read/write, 3/4 done',
    "'git' is not recognized as an internal or external command",
    '/startup',
  ])('%s', (s) => expect(table().text(s)).toBe(s));

  it('a failed command keeps its program and switches, not what it was given', () => {
    expect(table().text('Command failed: git branch --force zinnia --author=tulip\nfatal: bad revision')).toBe(
      'Command failed: git branch --force [...] --author=[...]\nfatal: bad revision'
    );
  });
});

it('asks the computer for its names, and does without the ones it will not give', () => {
  const os = {
    hostname: () => 'WORKBENCH-77',
    homedir: () => 'C:\\Users\\marigold',
    userInfo: (): { username: string } => {
      throw new Error('no such user');
    },
  };
  expect(machineNames(os, { USERNAME: 'marigold', USERDOMAIN: 'TULIPCORP' })).toEqual({
    homes: ['C:\\Users\\marigold'],
    users: ['marigold'],
    computers: ['WORKBENCH-77', 'TULIPCORP'],
  });
});
