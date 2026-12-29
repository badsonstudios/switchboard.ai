// What a question SAYS must reach the user (issue 2155). One test for each kind
// of question Codex's adapter 2.18.0 can ask, on the fake agent's frames
// (`FAKE_QUESTIONS`, its shapes), and the rule for when a title is only the
// command over again.
import { describe, expect, it } from 'vitest';
import { FAKE_QUESTIONS } from './fake-acp-agent';
import { readQuestion } from './acp-question';

const asked = (kind: string) => readQuestion(FAKE_QUESTIONS[kind].call, FAKE_QUESTIONS[kind].earlier);
const BACKSLASH = String.fromCharCode(92);
const winPath = (...parts: string[]): string => parts.join(BACKSLASH);
const execute = (title: string, command: unknown) => readQuestion({ kind: 'execute', title, rawInput: { command } });

describe('every kind of question Codex can ask', () => {
  it('network access: the host is in the title, with the command under it', () => {
    expect(asked('network')).toEqual({
      tool: 'https network access to example.test',
      displayName: 'https network access to example.test',
      agentKind: 'execute',
      input: FAKE_QUESTIONS.network.call.rawInput,
      reason: 'https access to example.test',
    });
  });

  it('a command that wants more permissions: they are named, with their paths', () => {
    expect(asked('grants')).toMatchObject({
      tool: 'Run command',
      input: { command: 'npm run build' },
      reason: 'Enable network access; write C:/tmp/elsewhere',
    });
  });

  it('more permissions on their own: every path and pattern', () => {
    expect(asked('permissions')).toMatchObject({
      tool: 'Additional sandbox permissions',
      reason: 'read filesystem pattern C:/tmp/**/*.md; write C:/tmp/elsewhere/out',
    });
  });

  it('a file change: each file, what happens to it, and the change from the earlier report', () => {
    const q = asked('files');
    expect(q).toEqual({
      tool: 'Edit files',
      displayName: 'Edit files',
      agentKind: 'edit',
      input: {
        edits: [
          { old_string: 'one', new_string: 'two' },
          { old_string: 'gone', new_string: '' },
        ],
      },
      reason: 'update C:/tmp/fake/a.txt; delete C:/tmp/fake/old.txt; C:/tmp/fake/big.bin (no details were sent)',
    });
    // no "Allow all in this file": it would cover a later delete too
    for (const key of ['file_path', 'notebook_path', 'path']) expect(q.input).not.toHaveProperty(key);
  });

  it('an MCP tool the adapter knows: server, tool and arguments, from the earlier report', () => {
    expect(asked('tool')).toEqual({
      tool: 'tracker: close_ticket',
      displayName: 'tracker: close_ticket',
      agentKind: 'execute',
      input: { server: 'tracker', tool: 'close_ticket', arguments: { id: 7 } },
    });
  });

  it('an MCP tool it does not know: the message', () => {
    expect(asked('unknowntool')).toMatchObject({
      tool: 'MCP tool call approval',
      input: { serverName: 'tracker' },
      reason: 'Allow tracker to run close_ticket?',
    });
  });

  it('an MCP server that wants a page opened: the address and the message', () => {
    expect(asked('url')).toMatchObject({
      tool: 'MCP server requests to open a URL',
      input: { url: 'https://example.test/sign-in' },
      reason: 'Sign in to the tracker',
    });
  });

  it('a plan: the plan, and one question mark', () => {
    expect(asked('planreview')).toEqual({
      tool: 'Implement this plan',
      displayName: 'Implement this plan',
      agentKind: 'switch_mode',
      input: { plan: 'Step one. Step two.' },
    });
  });

  it('a question that says nothing at all says that', () => {
    expect(readQuestion({ kind: 'execute' })).toEqual({
      tool: 'execute',
      agentKind: 'execute',
      input: {},
      reason: 'The question does not say what it is about.',
    });
    expect(readQuestion({})).toMatchObject({ tool: 'unknown', agentKind: 'other' });
  });

  it('permissions in a shape we do not know are shown as they came', () => {
    const q = readQuestion({ kind: 'execute', title: 'ls', rawInput: { command: 'ls', additionalPermissions: { camera: true } } });
    expect(q.reason).toBe('additionalPermissions: {"camera":true}');
  });
});

describe('"Run command" only for a title that is the command', () => {
  it('the command itself, and the script of the shell it runs in', () => {
    const exe = winPath('C:', '', 'WINDOWS', '', 'System32', '', 'powershell.exe');
    const same: Array<[string, unknown]> = [
      ['npm test', 'npm test'],
      ['npm test', ['npm', 'test']],
      ['ls -la', "/bin/bash -lc 'ls -la'"],
      ['ls -la', 'bash -lc "ls -la"'],
      // as Codex sends it on Windows: the path twice escaped in the command
      [
        `Set-Content -LiteralPath '${winPath('C:', 'tmp', 'x.txt')}' -Value 'hello'`,
        `"${exe}" -Command "Set-Content -LiteralPath '${winPath('C:', '', 'tmp', '', 'x.txt')}' -Value 'hello'"`,
      ],
    ];
    for (const [title, command] of same) expect(execute(title, command).tool, title).toBe('Run command');
  });

  it('anything else is kept, also when the command has the same words in it', () => {
    const host = 'https network access to example.test';
    const kept: Array<[string, string]> = [
      [host, 'curl https://example.test'],
      [host, `curl https://example.test # ${host}`],
      [host, `bash -lc "curl https://example.test # ${host}"`],
      ["Read file 'notes.md'", "bash -lc 'cat notes.md'"],
      ['ls', 'bash -lc "cd /tmp && ls"'],
    ];
    for (const [title, command] of kept) expect(execute(title, command).tool, command).toBe(title);
  });
});
