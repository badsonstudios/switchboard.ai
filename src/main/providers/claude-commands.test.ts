// Asking a session which commands it has, before its first prompt (issue 2145).
import { describe, expect, it } from 'vitest';
import { createClaudeControls } from './claude-controls';
import { readCommandNames } from './claude-protocol';

describe('readCommandNames', () => {
  it('names and aliases, without the slash, and nothing ragged', () => {
    const commands = [
      { name: 'clear', aliases: ['reset', 7] },
      { name: '/start-ticket', source: 'project' },
      { name: '' },
      { description: 'no name' },
      null,
      'text',
    ];
    expect(readCommandNames({ commands })).toEqual(['clear', 'reset', 'start-ticket']);
  });

  it('no list is null, not an empty one', () => {
    for (const x of [null, undefined, {}, { commands: 'clear' }]) expect(readCommandNames(x)).toBeNull();
  });
});

describe("Claude's command list", () => {
  const asked = (response: unknown) => {
    const sent: Array<{ request_id: string; request: Record<string, unknown> }> = [];
    const controls = createClaudeControls({ id: 's1', send: (f: unknown) => (sent.push(f as never), true) }, () => false);
    const verdict = controls.slashCommands!.list!();
    controls.receive?.({
      type: 'control_response',
      response: { subtype: 'success', request_id: sent[0].request_id, response },
    });
    return { sent, verdict };
  };

  it('asks with a bare initialize: a word about suggestions there would switch them', async () => {
    const { sent, verdict } = asked({ commands: [{ name: 'start-ticket' }] });
    expect(sent.map((f) => f.request)).toEqual([{ subtype: 'initialize' }]);
    expect(await verdict).toEqual({ ok: true, response: { commands: ['start-ticket'] } });
  });

  it('an answer without a list is a refusal, so nobody takes it for "no commands"', async () => {
    expect(await asked({ models: [] }).verdict).toMatchObject({ ok: false, reason: 'refused' });
  });
});
