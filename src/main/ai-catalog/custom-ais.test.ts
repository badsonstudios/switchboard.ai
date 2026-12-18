// "Something else" (#1291): the id scheme and what a draft may contain.
import { describe, expect, it } from 'vitest';
import { checkDraft, customIdFor, slugOf, validCustomAi } from './custom-ais';

describe('the custom: id scheme', () => {
  it('slugs the name', () => {
    expect(slugOf('My local Qwen')).toBe('my-local-qwen');
    expect(slugOf('  Gemini (work) ++ ')).toBe('gemini-work');
    expect(slugOf('☃☃☃')).toBe('ai');
    expect(slugOf('a'.repeat(80)).length).toBe(40);
  });

  it('is prefixed, and numbered on a collision', () => {
    const taken = new Set(['custom:qwen', 'custom:qwen-2']);
    expect(customIdFor('Qwen', (id) => taken.has(id))).toBe('custom:qwen-3');
    expect(customIdFor('Other', (id) => taken.has(id))).toBe('custom:other');
  });
});

describe('checkDraft', () => {
  it('takes a name, a command and arguments, trimmed, with blank arguments dropped', () => {
    expect(checkDraft({ name: ' My local Qwen ', command: ' opencode ', args: ['acp', ' ', '--model', 'ollama/qwen3-coder'] })).toEqual({
      ok: true,
      draft: { name: 'My local Qwen', command: 'opencode', args: ['acp', '--model', 'ollama/qwen3-coder'] },
    });
  });

  it('takes a program name or a FULL path; refuses a relative one (it would resolve inside the project)', () => {
    expect(checkDraft({ name: 'x', command: 'C:/Program Files/agent/agent.exe' }).ok).toBe(true);
    expect(checkDraft({ name: 'x', command: '/usr/local/bin/agent' }).ok).toBe(true);
    for (const rel of ['./agent', 'bin/agent', '.' + String.fromCharCode(92) + 'agent.exe']) {
      const r = checkDraft({ name: 'x', command: rel });
      expect(r.ok, rel).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/full path/);
    }
  });

  // Issue 2033: both of these were refused while the stream transport let
  // libuv build the `.cmd` line, which `cmd /c` split at `C:\Program`. A real
  // start from such folders is in `providers/acp/custom-acp.test.ts`.
  it('takes a command path with brackets, spaces and the other cmd.exe characters', () => {
    for (const command of ['C:/Program Files (x86)/agent/agent.exe', 'C:/tools/amp & co/agent.cmd', 'C:/tools/100% sure/agent.cmd']) {
      expect(checkDraft({ name: 'x', command }), command).toMatchObject({ ok: true, draft: { command } });
    }
  });

  it('takes an argument with a space in it, as one argument', () => {
    expect(checkDraft({ name: 'x', command: 'x', args: ['--system-prompt', 'Keep answers short.'] })).toMatchObject({
      ok: true,
      draft: { args: ['--system-prompt', 'Keep answers short.'] },
    });
  });

  it('refuses a double quote in the command (cmd.exe cannot be given one safely)', () => {
    const r = checkDraft({ name: 'x', command: 'C:/a"b/agent.cmd' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/double quote/);
  });

  it.each([
    [{ command: 'x' }, /name/],
    [{ name: 'x' }, /program/],
    [{ name: 'x', command: 'x', args: 'acp' }, /list/],
    [{ name: 'x', command: 'x', args: [1] }, /text/],
    [{ name: 'x', command: 'x', args: ['a&calc'] }, /may not contain/],
    [{ name: 'x', command: 'x', args: ['%PATH%'] }, /may not contain/],
    [{ name: 'x', command: 'x', args: ['a"b'] }, /may not contain/],
    [{ name: 'x', command: 'x"calc' }, /may not contain a double quote/],
    [{ name: 'x', command: 'x', env: { 'BAD NAME': 'v' } }, /environment variable/],
    [{ name: 'x', command: 'x', env: [] }, /name = value/],
  ])('refuses %j', (raw, why) => {
    const r = checkDraft(raw);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(why);
  });

  it('refuses a control character anywhere', () => {
    const nl = String.fromCharCode(10);
    expect(checkDraft({ name: 'x', command: 'x', args: [`a${nl}b`] }).ok).toBe(false);
    expect(checkDraft({ name: `x${nl}y`, command: 'x' }).ok).toBe(false);
    const cmd = checkDraft({ name: 'x', command: `x${nl}y` });
    expect(cmd.ok).toBe(false);
    if (!cmd.ok) expect(cmd.error).toMatch(/cannot be shown/);
    // a tab is a control character too, so it stays refused in an argument
    expect(checkDraft({ name: 'x', command: 'x', args: [`a${String.fromCharCode(9)}b`] }).ok).toBe(false);
  });
});

describe('validCustomAi', () => {
  it('needs the custom: prefix and a usable draft', () => {
    const ok = { id: 'custom:x', name: 'x', command: 'x', args: [], addedAt: 5 };
    expect(validCustomAi(ok)).toEqual(ok);
    expect(validCustomAi({ ...ok, id: 'x' })).toBeNull();
    expect(validCustomAi({ ...ok, id: 'custom:' })).toBeNull();
    expect(validCustomAi({ ...ok, addedAt: 'yesterday' })).toEqual({ ...ok, addedAt: 0 });
  });
});
