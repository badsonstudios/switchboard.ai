// "Copy resume command" (#1694): the line, per shell and per AI, and which
// conversation it is for. The real shells read these lines back in
// `resume-command.shells.test.ts`; this file pins the text.
import { describe, expect, it } from 'vitest';
import {
  buildResumeCommand,
  conversationHandle,
  FoundConversations,
  quotePosix,
  quotePowerShell,
  resolveConversation,
  resumeArgv,
  resumeShellFor,
  type CanResume,
  type ConversationCard,
} from './resume-command';
import { catalogEntries, catalogEntryForProvider } from '../ai-catalog/catalog';

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const CLAUDE = catalogEntryForProvider('claude-code');
const CODEX = catalogEntryForProvider('codex');

const command = (shell: 'powershell' | 'posix', folder: string, argv = ['claude', '--resume', ID]): string => {
  const r = buildResumeCommand(shell, folder, argv);
  if (!('command' in r)) throw new Error(`no command: ${r.missing}`);
  return r.command;
};

describe('the shell, by OS', () => {
  it('PowerShell on Windows, POSIX everywhere else', () => {
    expect(resumeShellFor('win32')).toBe('powershell');
    expect(resumeShellFor('darwin')).toBe('posix');
    expect(resumeShellFor('linux')).toBe('posix');
  });
});

describe('each AI owns its resume syntax, in the catalog', () => {
  it('Claude Code: claude --resume <id>', () => {
    expect(resumeArgv(CLAUDE, ID)).toEqual(['claude', '--resume', ID]);
  });

  it('Codex: codex resume <id>', () => {
    expect(resumeArgv(CODEX, ID)).toEqual(['codex', 'resume', ID]);
  });

  it('no other AI has a form, so none is invented for it', () => {
    const withForm = catalogEntries()
      .filter((e) => e.resume)
      .map((e) => e.id)
      .sort();
    expect(withForm).toEqual(['claude-code', 'codex-acp']);
    for (const e of catalogEntries().filter((x) => !x.resume)) expect(resumeArgv(e, ID), e.id).toBeNull();
    expect(resumeArgv(undefined, ID)).toBeNull();
  });

  it('every form is plain words and one {id}, so nothing in it needs quoting', () => {
    for (const e of catalogEntries().filter((x) => x.resume)) {
      expect(e.resume!.args.filter((a) => a === '{id}'), e.id).toHaveLength(1);
      expect(e.resume!.args.filter((a) => a !== '{id}').every((a) => /^-{0,2}[a-z][a-z-]*$/.test(a)), e.id).toBe(true);
    }
  });

  it('a form with no {id} is not a form', () => {
    expect(resumeArgv({ ...CLAUDE!, resume: { args: ['--continue'] } }, ID)).toBeNull();
  });
});

describe('the line itself', () => {
  it('POSIX: cd into the quoted folder, then the AI', () => {
    expect(command('posix', '/home/me/proj')).toBe(`cd '/home/me/proj' && claude --resume ${ID}`);
  });

  it('PowerShell: a literal path, then the AI only if that worked — no `&&` (5.1 cannot parse it)', () => {
    expect(command('powershell', 'C:\\Projects\\api')).toBe(
      `Set-Location -LiteralPath 'C:\\Projects\\api'; if ($?) { claude --resume ${ID} }`
    );
    expect(command('powershell', 'C:\\Projects\\api')).not.toContain('&&');
  });

  it('Codex too', () => {
    expect(command('posix', '/p', ['codex', 'resume', ID])).toBe(`cd '/p' && codex resume ${ID}`);
  });
});

describe('hostile folder names are quoted, never run', () => {
  // [folder, POSIX quoting, PowerShell quoting]
  const cases: [string, string, string][] = [
    ['with space', `'with space'`, `'with space'`],
    [`it's`, `'it'"'"'s'`, `'it''s'`],
    ['say "hi"', `'say "hi"'`, `'say "hi"'`],
    ['$HOME $(whoami) ${x}', `'$HOME $(whoami) \${x}'`, `'$HOME $(whoami) \${x}'`],
    ['`whoami`', "'`whoami`'", "'`whoami`'"],
    ['a & b', `'a & b'`, `'a & b'`],
    ['a; rm -rf ~', `'a; rm -rf ~'`, `'a; rm -rf ~'`],
    ['a|b>c<d', `'a|b>c<d'`, `'a|b>c<d'`],
    ['trailing\\', `'trailing'"\\\\"''`, `'trailing\\'`],
    ['fish\\\'; echo x', `'fish'"\\\\"''"'"'; echo x'`, `'fish\\''; echo x'`],
    ['naïve 日本語 🙂', `'naïve 日本語 🙂'`, `'naïve 日本語 🙂'`],
    ['curly ‘q’ ‚low‛', `'curly ‘q’ ‚low‛'`, `'curly ‘‘q’’ ‚‚low‛‛'`],
    ['[ab]*?', `'[ab]*?'`, `'[ab]*?'`],
    ['!!history', `'!!history'`, `'!!history'`],
    ['%PATH% ^&', `'%PATH% ^&'`, `'%PATH% ^&'`],
  ];
  for (const [name, posix, ps] of cases) {
    it(`${JSON.stringify(name)}`, () => {
      expect(quotePosix(name)).toBe(posix);
      expect(quotePowerShell(name)).toBe(ps);
      expect(command('posix', `/x/${name}`)).toBe(`cd ${quotePosix(`/x/${name}`)} && claude --resume ${ID}`);
      // Windows: offered unless cmd.exe would split or expand it (below)
      if (/[&|<>^%"]/.test(name)) {
        expect(buildResumeCommand('powershell', `C:\\x\\${name}`, ['claude', '--resume', ID])).toEqual({
          missing: 'cmd',
        });
      } else {
        expect(command('powershell', `C:\\x\\${name}`)).toBe(
          `Set-Location -LiteralPath ${quotePowerShell(`C:\\x\\${name}`)}; if ($?) { claude --resume ${ID} }`
        );
      }
    });
  }

  it('a POSIX quote is single-quoted runs with no backslash in them (fish reads one there), joined by "\'" and "\\\\"', () => {
    for (const [name] of cases) {
      const q = quotePosix(name);
      let i = 0;
      let rebuilt = '';
      while (i < q.length) {
        const open = q[i];
        expect(open === "'" || open === '"', `${name}: ${q}`).toBe(true);
        const end = q.indexOf(open, i + 1);
        expect(end, `${name}: unterminated in ${q}`).toBeGreaterThan(i);
        const body = q.slice(i + 1, end);
        if (open === "'") {
          expect(body.includes('\\'), `${name}: ${q}`).toBe(false);
          rebuilt += body;
        } else {
          // only ever a quote, or one escaped backslash
          expect(["'", '\\\\'], `${name}: ${q}`).toContain(body);
          rebuilt += body === "'" ? "'" : '\\';
        }
        i = end + 1;
      }
      expect(rebuilt).toBe(name);
    }
  });

  describe('Windows: withheld for a folder cmd.exe would split or expand', () => {
    // measured: `&` ran what followed it (also after `^`), and `%NAME%` ran what
    // a variable's value held after an `&`; `| < > "` cannot be in a Windows
    // name but are cmd's pipe, redirects and quote
    for (const ch of ['&', '|', '<', '>', '^', '%', '"']) {
      it(`${JSON.stringify(ch)}: no command on Windows, the usual line elsewhere`, () => {
        for (const name of [`a${ch}b`, `${ch}`, `R${ch}D tools`, `%TEMP%${ch}`]) {
          expect(buildResumeCommand('powershell', `C:\\x\\${name}`, ['claude', '--resume', ID]), name).toEqual({
            missing: 'cmd',
          });
          expect(command('posix', `/x/${name}`), name).toBe(`cd ${quotePosix(`/x/${name}`)} && claude --resume ${ID}`);
        }
      });
    }

    it('an ordinary Windows folder still gets its line: spaces, brackets, apostrophes, ! ; , = $ ` and non-ASCII', () => {
      for (const name of [
        'My Projects (old)',
        "Dan's app",
        'naïve 日本語 🙂',
        'x[1] {a} @b =c ,d',
        'a; b',
        '!important',
        '$x `y',
        'C# (2)',
      ]) {
        expect(command('powershell', `C:\\Users\\me\\${name}`), name).toBe(
          `Set-Location -LiteralPath ${quotePowerShell(`C:\\Users\\me\\${name}`)}; if ($?) { claude --resume ${ID} }`
        );
      }
    });

    it('the card carries the reason, and still the id', () => {
      const c: ConversationCard = { identity: { folder: 'C:\\R&D\\app', providerId: 'claude-code' }, nativeSessionId: ID };
      expect(conversationHandle(c, ID, CLAUDE, 'win32')).toEqual({ id: ID, noCommand: 'cmd' });
      // ...and the same name on a Mac is fine
      const m: ConversationCard = { identity: { folder: '/Users/me/R&D/app', providerId: 'claude-code' }, nativeSessionId: ID };
      expect(conversationHandle(m, ID, CLAUDE, 'darwin')?.resumeCommand).toBe(`cd '/Users/me/R&D/app' && claude --resume ${ID}`);
    });
  });

  it('a folder no one line can carry gets no command: newline, CR, tab, ESC, DEL, C1, U+2028', () => {
    for (const bad of ['a\nb', 'a\rb', 'a\tb', 'a\u001b[31mb', 'a\u007fb', 'a\u0085b', 'a\u2028b', 'a\u2029b']) {
      expect(buildResumeCommand('posix', `/x/${bad}`, ['claude', '--resume', ID]), JSON.stringify(bad)).toEqual({
        missing: 'folder',
      });
      expect(buildResumeCommand('powershell', `C:\\x\\${bad}`, ['claude', '--resume', ID])).toEqual({
        missing: 'folder',
      });
    }
  });

  it('only an absolute folder for that shell', () => {
    expect(buildResumeCommand('posix', 'relative/p', ['claude'])).toEqual({ missing: 'folder' });
    expect(buildResumeCommand('posix', '', ['claude'])).toEqual({ missing: 'folder' });
    expect(buildResumeCommand('powershell', '/home/me', ['claude'])).toEqual({ missing: 'folder' });
    expect(buildResumeCommand('powershell', 'Projects\\x', ['claude'])).toEqual({ missing: 'folder' });
    expect(buildResumeCommand('powershell', 'C:Projects', ['claude'])).toEqual({ missing: 'folder' });
    expect(command('powershell', 'D:/forward/slashes')).toContain(`'D:/forward/slashes'`);
    expect(command('powershell', '\\\\server\\share\\p')).toContain(`'\\\\server\\share\\p'`);
  });
});

describe('nothing but plain words after the folder', () => {
  it('an id that is not a plain word or a UUID is never put on the line', () => {
    for (const id of [`x'; calc; '`, 'a b', '$(id)', '`id`', 'a&b', '"q"', '-', '1e5', '0x10', '12345', '1-', '-1', 'a--b;', '']) {
      expect(buildResumeCommand('posix', '/p', ['claude', '--resume', id]), id).toEqual({ missing: 'ai' });
      expect(buildResumeCommand('powershell', 'C:\\p', ['claude', '--resume', id]), id).toEqual({ missing: 'ai' });
    }
  });

  it('UUID-shaped ids go on the line as they are, the e2e fake\'s included', () => {
    for (const id of [ID, '01a1458a-05e8-7980-a376-5728e620650d', '00000000-fake-4000-8000-000000000000']) {
      expect(buildResumeCommand('posix', '/p', ['claude', '--resume', id]), id).toEqual({
        command: `cd '/p' && claude --resume ${id}`,
      });
    }
  });

  it('a program that is not a plain name is no program', () => {
    for (const p of ['', 'Claude', 'claude;calc', '../claude', 'c:\\claude.exe', '-x']) {
      expect(buildResumeCommand('posix', '/p', [p, '--resume', ID]), p).toEqual({ missing: 'ai' });
    }
  });
});

describe('which conversation (the resume check a start makes)', () => {
  const card = (over: Partial<ConversationCard> = {}): ConversationCard => ({
    identity: { folder: 'C:\\p', providerId: 'claude-code' },
    ...over,
  });
  /** a disk holding these (folder, id) pairs */
  const disk = (...have: [string, string][]): CanResume => ({ folder, nativeSessionId }) =>
    have.some(([f, i]) => f === folder && i === nativeSessionId);

  it('none for a card that never had one', () => {
    expect(resolveConversation(card(), { canResume: () => true })).toBeUndefined();
  });

  it('the head, when it is on disk', () => {
    expect(resolveConversation(card({ nativeSessionId: 'h' }), { canResume: disk(['C:\\p', 'h']) })).toBe('h');
  });

  it('none for a head the CLI announced before any turn (no transcript yet)', () => {
    expect(resolveConversation(card({ nativeSessionId: 'h' }), { canResume: disk() })).toBeUndefined();
  });

  it('the ancestor a start would fall back to, when the head has no transcript', () => {
    const c = card({ nativeSessionId: 'h', nativeSessionLineage: ['a1', 'a2'] });
    expect(resolveConversation(c, { canResume: disk(['C:\\p', 'a2']) })).toBe('a2');
  });

  it('a conversation filed under the worktree its agent moved into', () => {
    const c = card({ nativeSessionId: 'h', workFolder: 'C:\\p\\.claude\\worktrees\\w' });
    expect(resolveConversation(c, { canResume: disk(['C:\\p\\.claude\\worktrees\\w', 'h']) })).toBe('h');
  });

  it('the head, filed somewhere the card does not know, BEFORE the conversation it replaced (#1664)', () => {
    const c = card({ nativeSessionId: 'h', nativeSessionLineage: ['old'] });
    const located: string[] = [];
    const id = resolveConversation(c, {
      canResume: disk(['C:\\elsewhere', 'h'], ['C:\\p', 'old']),
      locate: ({ nativeSessionId }) => {
        located.push(nativeSessionId);
        return nativeSessionId === 'h' ? 'C:\\elsewhere' : null;
      },
    });
    expect(id).toBe('h');
    expect(located).toEqual(['h']);
  });

  it('a located folder is still checked: a wrong answer from locate finds nothing', () => {
    const c = card({ nativeSessionId: 'h' });
    expect(resolveConversation(c, { canResume: disk(), locate: () => 'C:\\elsewhere' })).toBeUndefined();
  });

  it('never a conversation the card gave up', () => {
    const c = card({ nativeSessionId: 'h', cededNativeIds: ['gone'] });
    expect(resolveConversation(c, { canResume: disk(['C:\\p', 'gone']) })).toBeUndefined();
  });

  it('none for a provider with no resume check, or one that throws (the menu dims; nothing breaks)', () => {
    expect(resolveConversation(card({ nativeSessionId: 'h' }), {})).toBeUndefined();
    expect(
      resolveConversation(card({ nativeSessionId: 'h' }), {
        canResume: () => {
          throw new Error('locked');
        },
      })
    ).toBeUndefined();
  });

  it('asks with the provider\'s own transcript root', () => {
    const roots: string[] = [];
    resolveConversation(card({ nativeSessionId: 'h' }), {
      projectsRoot: 'R',
      canResume: (q) => {
        roots.push(q.projectsRoot);
        return true;
      },
    });
    expect(roots).toEqual(['R']);
  });
});

describe('what the card carries', () => {
  const yes: CanResume = () => true;
  const claudeCard = (folder: string): ConversationCard => ({
    identity: { folder, providerId: 'claude-code' },
    nativeSessionId: ID,
  });

  it('Claude on Windows: the id and a PowerShell line for the START folder, not the worktree', () => {
    const c = { ...claudeCard('C:\\p'), workFolder: 'C:\\p\\.claude\\worktrees\\w' };
    expect(conversationHandle(c, resolveConversation(c, { canResume: yes }), CLAUDE, 'win32')).toEqual({
      id: ID,
      resumeCommand: `Set-Location -LiteralPath 'C:\\p'; if ($?) { claude --resume ${ID} }`,
      shell: 'powershell',
    });
  });

  it('Codex on a Mac', () => {
    const c: ConversationCard = { identity: { folder: '/Users/me/p', providerId: 'codex' }, nativeSessionId: ID };
    expect(conversationHandle(c, ID, CODEX, 'darwin')).toEqual({
      id: ID,
      resumeCommand: `cd '/Users/me/p' && codex resume ${ID}`,
      shell: 'posix',
    });
  });

  it('an AI with no confirmed form: the id, and why there is no command', () => {
    const c: ConversationCard = { identity: { folder: '/p', providerId: 'gemini' }, nativeSessionId: ID };
    expect(conversationHandle(c, ID, undefined, 'linux')).toEqual({ id: ID, noCommand: 'ai' });
  });

  it('an id that is not a plain word: copied, but not put on a command line', () => {
    const c: ConversationCard = { ...claudeCard('/p'), nativeSessionId: `x'; calc` };
    expect(conversationHandle(c, `x'; calc`, CLAUDE, 'linux')).toEqual({ id: `x'; calc`, noCommand: 'id' });
  });

  it('a folder no line can carry: the id, and why', () => {
    expect(conversationHandle(claudeCard('/p/a\nb'), ID, CLAUDE, 'linux')).toEqual({
      id: ID,
      noCommand: 'folder',
    });
  });

  it('nothing at all with no conversation', () => {
    expect(conversationHandle(claudeCard('/p'), undefined, CLAUDE, 'linux')).toBeUndefined();
  });
});

describe('remembering what was found (sessions:cards runs this on every refresh)', () => {
  const card = (over: Partial<ConversationCard> = {}): ConversationCard => ({
    identity: { folder: '/p', providerId: 'claude-code' },
    nativeSessionId: 'h',
    ...over,
  });
  function counting(answer: () => boolean): { check: { canResume: CanResume }; asked: () => number } {
    let n = 0;
    return {
      check: {
        canResume: () => {
          n++;
          return answer();
        },
      },
      asked: () => n,
    };
  }

  it('a found conversation is not asked about again while nothing about the card changed', () => {
    let t = 0;
    const found = new FoundConversations(30_000, () => t);
    const c = counting(() => true);
    expect(found.resolve('c1', card(), c.check)).toBe('h');
    t = 29_999;
    expect(found.resolve('c1', card(), c.check)).toBe('h');
    expect(c.asked()).toBe(1);
    // ...and is checked again once the time is up (deleted by hand since?)
    t = 30_000;
    found.resolve('c1', card(), c.check);
    expect(c.asked()).toBe(2);
  });

  it('a conversation NOT found is asked about every time: the first turn writes it', () => {
    let there = false;
    const found = new FoundConversations(30_000, () => 0);
    const c = counting(() => there);
    expect(found.resolve('c1', card(), c.check)).toBeUndefined();
    there = true;
    expect(found.resolve('c1', card(), c.check)).toBe('h');
  });

  it('a new conversation id, folder or AI on the card is asked about at once', () => {
    const found = new FoundConversations(30_000, () => 0);
    const c = counting(() => true);
    found.resolve('c1', card(), c.check);
    expect(found.resolve('c1', card({ nativeSessionId: 'n', nativeSessionLineage: ['h'] }), c.check)).toBe('n');
    found.resolve('c1', card({ nativeSessionId: 'n', nativeSessionLineage: ['h'], workFolder: '/p/w' }), c.check);
    found.resolve('c1', card({ identity: { folder: '/p', providerId: 'codex' }, nativeSessionId: 'n' }), c.check);
    expect(c.asked()).toBe(4);
  });

  it('asks the expensive locate about a missing id at most once per interval', () => {
    let t = 0;
    let located = 0;
    const found = new FoundConversations(30_000, () => t, 10_000);
    const check = {
      canResume: () => false,
      locate: () => {
        located++;
        return null;
      },
    };
    found.resolve('c1', card(), check);
    t = 9_999;
    found.resolve('c1', card(), check);
    expect(located).toBe(1);
    t = 10_000;
    found.resolve('c1', card(), check);
    expect(located).toBe(2);
  });

  it('remembers per card', () => {
    const found = new FoundConversations(30_000, () => 0);
    const c = counting(() => true);
    found.resolve('c1', card(), c.check);
    found.resolve('c2', card(), c.check);
    expect(c.asked()).toBe(2);
  });
});
