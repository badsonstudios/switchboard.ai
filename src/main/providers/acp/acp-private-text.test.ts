// What an agent says with our server's private name in it, cut into pieces in every
// possible way (issue 2430).
import { expect, it } from 'vitest';
import { DISPLAY_CAPS } from '../../feed/blocks';
import type { EngineEvent } from '../../sessions/engine-events';
import { AcpContent } from './acp-events';

const NAME = 'switchboard_0123456789abcdef';
/** from an earlier start */
const OLD = 'switchboard_fedcba9876543210';
const say = (c: AcpContent, text: string): EngineEvent[] =>
  c.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }) ?? [];
const streamed = (evs: EngineEvent[]): string => evs.map((e) => (e.type === 'chunk' ? e.text : '')).join('');
const whole = (evs: EngineEvent[]): string => {
  const m = evs.find((e) => e.type === 'message');
  const [i] = m?.type === 'message' ? m.derive(DISPLAY_CAPS, {}) : [];
  return i?.t === 'block' ? (i.block.text ?? '') : '';
};

it.each([
  [`My tool ${NAME}: report_to_pm`, 'My tool switchboard: report_to_pm'],
  [`${NAME}${NAME} and ${OLD}`, 'switchboardswitchboard and switchboard'],
  ['switchboard_0123456 is not it, nor switchboard_x', 'switchboard_0123456 is not it, nor switchboard_x'],
  ['ssswitchboard sswitch', 'ssswitchboard sswitch'],
])('%s: never the name, never a letter lost, wherever it is cut', (raw, want) => {
  for (let i = 0; i <= raw.length; i++) {
    for (let j = i; j <= raw.length; j++) {
      const c = new AcpContent();
      const evs = [raw.slice(0, i), raw.slice(i, j), raw.slice(j)].flatMap((p) => say(c, p));
      expect(streamed(evs)).not.toMatch(/switchboard_(0123456789|fedcba9876)/);
      const end = c.flush();
      expect(streamed([...evs, ...end])).toBe(want);
      expect(whole(end)).toBe(want);
    }
  }
});

it('a reply is out whole before the turn ends, whatever letters it ends in', () => {
  // a dispatch reads the reply when its session is done, which is before the last flush
  for (const text of ['These are the files', 'MCP: switchboard', `MCP: ${NAME}`, 'Use the switch']) {
    const c = new AcpContent();
    expect(streamed(say(c, text))).toBe(text.replace(NAME, 'switchboard'));
  }
});

it('a command that prints it, in two pieces: the result has the name the user knows, wherever it was cut', () => {
  const raw = `tools of ${NAME}: 3`;
  for (let i = 0; i <= raw.length; i++) {
    const c = new AcpContent();
    c.update({ sessionUpdate: 'tool_call', toolCallId: 'c', kind: 'execute', title: 'list', rawInput: { command: 'list' }, status: 'in_progress' });
    for (const data of [raw.slice(0, i), raw.slice(i)]) {
      c.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c', _meta: { terminal_output_delta: { terminal_id: 'c', data } } });
    }
    const done = c.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed' }) ?? [];
    const results = done.flatMap((e) => (e.type === 'message' ? e.derive(DISPLAY_CAPS, {}) : [])).filter((b) => b.t === 'tool-result');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ out: 'tools of switchboard: 3' });
  }
});
