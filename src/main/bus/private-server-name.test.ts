// The private name of our tool server (issue 2430).
import { describe, expect, it } from 'vitest';
import { redactString } from '../log/redact';
import { TOOLS } from './bus-tools';
import { begunName, isPrivateServerName, newPrivateServerName, shownText, shownValue } from './private-server-name';

const A = 'switchboard_0123456789abcdef';
const B = 'switchboard_fedcba9876543210';

describe('newPrivateServerName', () => {
  it('is another one every time', () => {
    const names = Array.from({ length: 50 }, () => newPrivateServerName());
    expect(names.every(isPrivateServerName)).toBe(true);
    expect(new Set(names).size).toBe(50);
  });

  it("leaves room for every tool: a tool's full name is 64 characters at most", () => {
    const name = newPrivateServerName();
    for (const t of TOOLS) expect(`mcp__${name}__${t.name}`.length, t.name).toBeLessThanOrEqual(64);
  });

  it('never gets into the log', () => {
    const name = newPrivateServerName();
    expect(redactString(`skipping server ${name}: exists`)).not.toContain(name);
  });
});

describe('what is shown', () => {
  it('the plain name for every private one, whichever start it is from', () => {
    expect(shownText(`${A}: x, ${B}: y`)).toBe('switchboard: x, switchboard: y');
    const v = { a: [`x ${A}: y`], [B]: 1 };
    expect(shownValue(v)).toEqual({ a: ['x switchboard: y'], switchboard: 1 });
  });
  it('nothing else is touched: the same object comes back', () => {
    const v = { a: [1, 'switchboard', 'switchboard_x', 'switchboard_0123456789ABCDEF', 'switchboard_0123'], b: null };
    expect(shownValue(v)).toBe(v);
  });
  it('knows how much of an end can be the beginning of a name', () => {
    expect(begunName('ask switchboard_01')).toBe('switchboard_01'.length);
    expect(begunName('ask switchboard_f9')).toBe('switchboard_f9'.length);
    expect(begunName(`ask ${A.slice(0, -1)}`)).toBe(A.length - 1);
    expect(begunName('ask switchboard_0x')).toBe(0);
    expect(begunName('it is')).toBe(1);
    expect(begunName('')).toBe(0);
  });
});
