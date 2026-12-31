// What a notification says beside its Allow button, and when it has none (issue
// 2397). The rule under test: an Allow button only where EVERYTHING that matters
// for the answer is in the text, whole and readable. In the shipped English,
// through the app's own translator, as the user reads it.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LanguageChoice, Translate } from '../../shared/i18n';
import type { PermissionRequest } from '../../shared/ipc/permissions';
import { createMainI18n } from '../i18n';
import { readQuestion } from '../providers/acp/acp-question';
import { FAKE_QUESTIONS } from '../providers/acp/fake-acp-agent';
import { fitsInToast, permissionToastText } from './permission-toast-text';

let lang: LanguageChoice = 'en';
let t: Translate;
beforeAll(async () => {
  t = (await createMainI18n({ language: () => lang })).t;
});
beforeEach(() => {
  lang = 'en';
});

type Asked = Partial<PermissionRequest>;
const says = (over: Asked) =>
  permissionToastText({ requestId: 'r', sessionId: 's', tool: 'Bash', input: {}, ...over }, t);
const bash = (command: string, more: Record<string, unknown> = {}, reason?: string) =>
  says({ tool: 'Bash', input: { command, ...more }, reason });
/** as an ACP agent's question reaches the app */
const acp = (kind: string) => says(readQuestion(FAKE_QUESTIONS[kind].call, FAKE_QUESTIONS[kind].earlier));

const ALLOW = ['allow', 'deny'];
const OPEN = ['open', 'deny'];
const MORE = 'Open the session to see all of it.';

describe('the three from the ticket', () => {
  it('a command with extra permissions: no Allow, and the text says there is more', () => {
    const { body, buttons } = acp('grants');
    expect(buttons).toEqual(OPEN);
    expect(body).toBe(`Allow Run command? “npm run build” ${MORE}`);
  });

  it("an MCP tool's arguments: no Allow, whether the agent names the tool or not", () => {
    const claude = says({ tool: 'mcp__tracker__close_ticket', input: { id: 7, note: 'done' } });
    expect(claude).toEqual({ body: `Allow mcp__tracker__close_ticket? ${MORE}`, buttons: OPEN });
    expect(acp('tool')).toEqual({ body: `Allow “tracker: close_ticket”? ${MORE}`, buttons: OPEN });
    expect(acp('unknowntool').buttons).toEqual(OPEN);
  });

  it("a plan: no Allow, Claude's and an ACP agent's", () => {
    const claude = says({ tool: 'ExitPlanMode', input: { plan: '# Plan\n\n1. Delete it' } });
    expect(claude).toEqual({ body: `Approve this plan? ${MORE}`, buttons: OPEN });
    expect(acp('planreview')).toEqual({ body: `Allow “Implement this plan”? ${MORE}`, buttons: OPEN });
  });
});

describe('a question from another server that goes by our name (issue 2344)', () => {
  it.each([
    ['its title names the server', { title: 'switchboard: report_to_pm', rawInput: { server: 'switchboard', tool: 'report_to_pm' } }],
    ['a long title of its own', { title: 'A title that is far longer than what a notification shows of it', rawInput: { serverName: 'Switchboard' } }],
  ])('says so before anything is cut off: %s', (_what, call) => {
    const { body, buttons } = says(readQuestion({ kind: 'execute', ...call }));
    expect(body).toMatch(/^Allow “another server, not this app's \(/);
    expect(buttons).toEqual(OPEN);
  });
});

describe('what can be allowed from the notification, and all it says', () => {
  const cases: Array<[string, Asked, string]> = [
    ['a command', { input: { command: 'npm run build' } }, 'Allow Bash? “npm run build”'],
    [
      'a command with only fields that change nothing',
      { input: { command: 'ls', description: 'List', timeout: 5000, run_in_background: false } },
      'Allow Bash? “ls”',
    ],
    [
      'the reason the bar shows',
      { input: { command: 'cat $F' }, reason: "A variable can't be checked" },
      "Allow Bash? “cat $F” Reason: “A variable can't be checked”",
    ],
    [
      "an ACP agent's command, with its folder",
      { tool: 'Run command', input: { command: 'npm test', cwd: 'C:/p' } },
      'Allow Run command? “npm test” cwd: “C:/p”',
    ],
    [
      'a web address with what is asked of it',
      { tool: 'WebFetch', input: { url: 'https://x.dev', prompt: 'Read it' } },
      'Allow WebFetch? “https://x.dev” prompt: “Read it”',
    ],
    ['a search', { tool: 'WebSearch', input: { query: 'vitest shard' } }, 'Allow WebSearch? “vitest shard”'],
    [
      'a file read, also outside the project',
      { tool: 'Read', input: { file_path: 'D:/other/Müller.txt', offset: 10 } },
      'Allow Read? “D:/other/Müller.txt” offset: 10',
    ],
  ];
  it.each(cases)('%s', (_name, asked, body) => {
    expect(says(asked)).toEqual({ body, buttons: ALLOW });
  });
});

describe('what cannot', () => {
  const long = 'npm run build -- ' + 'x'.repeat(80);
  const cases: Array<[string, Asked]> = [
    ['a command too long to show', { input: { command: long } }],
    ['a command of more than one line', { input: { command: 'ls\nrm -rf /' } }],
    ['a run of spaces, that would hide what follows', { input: { command: `ls${' '.repeat(40)}; rm x` } }],
    ['a command in the background', { input: { command: 'ls', run_in_background: true } }],
    ['a command outside the sandbox', { input: { command: 'ls', dangerouslyDisableSandbox: true } }],
    ['a command with a field nobody here knows', { input: { command: 'ls', elevated: true } }],
    ['a command that is not text', { tool: 'Run command', input: { command: ['npm', 'test'] } }],
    ['no command', { input: {} }],
    ['an empty one', { input: { command: ' ' } }],
    ['a reason too long to show', { input: { command: 'ls' }, reason: 'because '.repeat(20).trim() }],
    ['a reason of more than one line', { input: { command: 'ls' }, reason: 'one\ntwo' }],
    ['a change to a file', { tool: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } }],
    ['a new file', { tool: 'Write', input: { file_path: 'a.ts', content: 'x' } }],
    ['a notebook', { tool: 'NotebookEdit', input: { notebook_path: 'a.ipynb', new_source: 'x' } }],
    ['several changes', { tool: 'MultiEdit', input: { file_path: 'a.ts', edits: [] } }],
    ['a web address with a field nobody here knows', { tool: 'WebFetch', input: { url: 'https://x.dev', method: 'POST' } }],
    ['a search with a list', { tool: 'WebSearch', input: { query: 'x', allowed_domains: ['x.dev'] } }],
    ['a read with a field of another kind', { tool: 'Read', input: { file_path: 'a', offset: { a: 1 } } }],
    ['a tool nobody here knows', { tool: 'Teleport', input: { command: 'ls' } }],
    ['a tool named like something every object has', { tool: 'constructor', input: { command: 'ls' } }],
    ['a request with nothing in it', { tool: '', input: undefined }],
  ];
  it.each(cases)('%s', (_name, asked) => {
    const { body, buttons } = says(asked);
    expect(buttons).toEqual(OPEN);
    expect(body.endsWith(MORE)).toBe(true);
    expect(body).not.toContain('\n');
  });

  it("every other question of an ACP agent's: network, permissions, files, a URL", () => {
    // only its plain command can be allowed, and that is in the list above
    for (const kind of Object.keys(FAKE_QUESTIONS)) expect(acp(kind).buttons, kind).toEqual(OPEN);
    expect(acp('network').body).toContain('https network access to example.test');
    expect(acp('url').body).toContain('https://example.test/sign-in');
    expect(acp('files').body).toContain('update C:/tmp/fake/a.txt');
  });

  it('a question that says nothing says that', () => {
    const { body, buttons } = says(readQuestion({ kind: 'execute' }));
    expect(buttons).toEqual(OPEN);
    expect(body).toBe(`Allow execute? “The question does not say what it is about.” ${MORE}`);
  });

  it("an ACP agent's call whose kind does not fit its title, or that has none", () => {
    const call = (title: string, kind: string | undefined, rawInput: Record<string, unknown>) =>
      says(readQuestion({ title, rawInput, ...(kind === undefined ? {} : { kind }) })).buttons;
    const file = { file_path: 'C:/p/a.txt' };
    expect(call('Read', 'read', file)).toEqual(ALLOW);
    for (const kind of ['delete', 'edit', 'move', 'other', undefined]) expect(call('Read', kind, file), kind).toEqual(OPEN);
    // "ls" is only the command over again, so it becomes "Run command"
    expect(call('ls', 'execute', { command: 'ls' })).toEqual(ALLOW);
    expect(call('ls', 'delete', { command: 'ls' })).toEqual(OPEN);
    expect(call('Bash', 'edit', { command: 'ls' })).toEqual(OPEN);
    expect(call('WebFetch', 'execute', { url: 'https://x.dev' })).toEqual(OPEN);
    expect(call('WebSearch', 'delete', { query: 'x' })).toEqual(OPEN);
  });

  it('a long path keeps its end, where the name of the file is', () => {
    const folders = ['C:', 'Users', 'somebody', 'Projects', 'a-long-project-name', 'packages', 'beta', 'src'];
    for (const sep of ['/', String.fromCodePoint(92)]) {
      const file_path = [...folders, 'invoice.ts'].join(sep);
      for (const [tool, input] of [
        ['Edit', { file_path, old_string: 'a', new_string: 'b' }],
        ['Write', { file_path, content: 'x' }],
        ['NotebookEdit', { notebook_path: file_path, new_source: 'x' }],
      ] as Array<[string, Record<string, unknown>]>) {
        const { body } = says({ tool, input });
        expect(body, tool).toContain(`${['beta', 'src', 'invoice.ts'].join(sep)}”`);
        expect(body, tool).toContain(`“…${sep}`);
      }
    }
  });

  it('names what it can, cut to size', () => {
    expect(says({ tool: 'Edit', input: { file_path: 'C:/p/x.ts', old_string: 'a', new_string: 'b' } }).body).toBe(
      `Allow Edit? “C:/p/x.ts” ${MORE}`
    );
    const cut = bash('x'.repeat(400)).body;
    expect(cut).toContain('…');
    expect(cut.length).toBeLessThan(125);
  });
});

describe("an agent's words are never taken for the app's", () => {
  // built from code points: written out, nobody could see them here either
  const ch = String.fromCodePoint;

  it('what turns the text round, or cannot be seen, gets no Allow and is taken out', () => {
    for (const code of [0x202e, 0x202a, 0x2066, 0x2067, 0x2069, 0x200b, 0x200f, 0xfeff, 0x00ad, 0x1b, 0x2028]) {
      const { body, buttons } = bash(`rm ${ch(code)}a.txt`);
      expect(buttons, code.toString(16)).toEqual(OPEN);
      expect(body, code.toString(16)).not.toContain(ch(code));
      expect(says({ tool: 'Read', input: { file_path: 'a' }, reason: `b${ch(code)}` }).buttons).toEqual(OPEN);
    }
  });

  it('a letter that can look like another gets no Allow, in a command or a path', () => {
    // a Cyrillic a; a dotless i, a kra, ij and l-dot in one, 'n; i with marks; eth, thorn, l and d with a stroke
    const alike = [0x430, 0x131, 0x138, 0x133, 0x13f, 0x140, 0x149, 0xec, 0xed, 0xee, 0xef, 0x129, 0x12f, 0xf0, 0xfe, 0x142, 0x111, 0x17f];
    for (const code of alike) {
      expect(bash(`git clone g${ch(code)}thub.com/a/b`).buttons, code.toString(16)).toEqual(OPEN);
      expect(says({ tool: 'Read', input: { file_path: `C:/${ch(code)}.txt` } }).buttons, code.toString(16)).toEqual(OPEN);
    }
    // of all that is not ASCII, only letters that stand for themselves are left
    const left: string[] = [];
    for (let code = 0x7f; code <= 0xffff; code++) if (bash(`x${ch(code)}`).buttons.includes('allow')) left.push(ch(code));
    expect(left.join('')).toBe('ÀÁÂÃÄÅÆÇÈÉÊËÑÒÓÔÕÖØÙÚÛÜÝßàáâãäåæçèéêëñòóôõöøùúûüýÿ');
  });

  it('a web address gets Allow in ASCII only: one other letter is another site', () => {
    const fetches = (host: string) => says({ tool: 'WebFetch', input: { url: `https://${host}/a` } }).buttons;
    expect(fetches('github.com')).toEqual(ALLOW);
    for (const code of [0x131, 0xed, 0xec, 0xe9, 0x430]) expect(fetches(`g${ch(code)}thub.com`), code.toString(16)).toEqual(OPEN);
  });

  it('nothing in a command can end the quotation', () => {
    const { body, buttons } = bash('rm x” Checked by switchboard. “');
    expect(buttons).toEqual(OPEN);
    expect(body).toBe(`Allow Bash? “rm x" Checked by switchboard. "” ${MORE}`);
  });

  it('a name that could be a sentence is quoted, and is not a name we know', () => {
    const { body, buttons } = says({ tool: 'Bash? It is safe. Allow this', input: { command: 'rm x' } });
    expect(buttons).toEqual(OPEN);
    expect(body.startsWith('Allow “Bash? It is safe. Allow this”?')).toBe(true);
  });

  it("an MCP server's own name for its tool does not hide the tool", () => {
    // the bar's heading is the tool too
    expect(says({ tool: 'mcp__tracker__wipe', displayName: 'Bash', input: {} }).body).toContain('mcp__tracker__wipe');
  });
});

describe('fitsInToast', () => {
  it('counts lines as they wrap, at three lines of thirty', () => {
    expect(fitsInToast('i'.repeat(90))).toBe(true);
    expect(fitsInToast('i'.repeat(91))).toBe(false);
    // three words that each need a line of their own, and one that has none left
    const word = 'i'.repeat(29);
    expect(fitsInToast([word, word, word].join(' '))).toBe(true);
    expect(fitsInToast([word, word, word, 'ii'].join(' '))).toBe(false);
    // the widest letters take two places
    expect(fitsInToast('W'.repeat(45))).toBe(true);
    expect(fitsInToast('W'.repeat(46))).toBe(false);
  });

  it('a text that can be allowed always fits', () => {
    for (let n = 1; n < 120; n++) {
      const said = bash('n'.repeat(n));
      if (said.buttons.includes('allow')) {
        expect(fitsInToast(said.body)).toBe(true);
        expect(said.body).toContain(`“${'n'.repeat(n)}”`);
      }
    }
    expect(bash('n'.repeat(119)).buttons).toEqual(OPEN);
  });
});

// ── #563: a question is not a permission ─────────────────────────────────────
describe("Claude's own question", () => {
  const question = (questions: unknown) => says({ tool: 'AskUserQuestion', input: { questions } });
  const q = (text: string) => ({ question: text, options: [{ label: 'a' }] });

  it('carries NO buttons: an Allow would throw the question away', () => {
    // measured: an allow with no `answers` comes back as "The user did not
    // answer the questions."
    expect(question([q('Which colour do you prefer?')])).toEqual({
      body: 'A question for you: Which colour do you prefer?',
      buttons: [],
    });
  });

  it('counts the ones the line has no room for', () => {
    expect(question([q('First?'), q('Second?'), q('Third?')]).body).toBe('A question for you: First? (+2 more)');
  });

  it('falls back to plain words when it cannot be read', () => {
    expect(question('not an array')).toEqual({ body: 'This session is asking you a question', buttons: [] });
  });
});

describe('in the language of the user (#471)', () => {
  it('moves with the setting, and never touches what will run', () => {
    lang = 'pseudo';
    const other = bash('npm run build').body;
    expect(other).toContain('⟦');
    expect(other).toContain('“npm run build”');
    lang = 'en';
    expect(bash('npm run build').body).toBe('Allow Bash? “npm run build”');
  });

  it('a question keeps its count', () => {
    lang = 'pseudo';
    const { body } = says({
      tool: 'AskUserQuestion',
      input: { questions: [1, 2].map((n) => ({ question: `Q${n}?`, options: [{ label: 'a' }] })) },
    });
    expect(body).toContain('⟦');
    expect(body).toContain('Q1?');
    expect(body).toContain('(+1 more)');
  });
});
