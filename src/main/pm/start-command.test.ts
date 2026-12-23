import { describe, expect, it } from 'vitest';
import type { ControlVerdict } from '../../shared/control';
import { hasCommand } from './start-command';

const says = (v: unknown) => ({ listCommands: () => Promise.resolve(v as ControlVerdict) });

describe('is a start command there?', () => {
  it('yes and no, from the names the session gives', async () => {
    const s = says({ ok: true, response: { commands: ['clear', 'start-ticket'] } });
    expect(await hasCommand(s, 'l', 'start-ticket')).toBe(true);
    expect(await hasCommand(s, 'l', 'start')).toBe(false);
  });

  it('"it would not say" is neither: a command is never called missing on a guess', async () => {
    for (const s of [
      says({ ok: false, reason: 'timeout', message: 'x' }),
      says({ ok: true, response: { commands: [] } }),
      says({ ok: true }),
      says(undefined),
      {},
      { listCommands: () => Promise.reject(new Error('gone')) },
    ]) {
      expect(await hasCommand(s, 'l', 'start-ticket')).toBeNull();
    }
  });
});
