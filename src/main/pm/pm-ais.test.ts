// Can this AI be a PM's: main's one answer for all who ask (issue 2345).
import { describe, expect, it, vi } from 'vitest';
import type { AiListItem, DetectionResult } from '../../shared/ais';
import { PmAis, type PmAisDeps } from './pm-ais';

const item = (id: string, login: DetectionResult['login'] = 'logged-in', more: object = {}): AiListItem => ({
  kind: 'provider',
  entry: { id, name: id },
  providerId: id,
  registered: true,
  detection: { installed: true, login, probedAt: 0 },
  ...more,
});

function world(items: AiListItem[], over: Partial<PmAisDeps> = {}) {
  const w = { items, checked: [] as string[], finds: undefined as AiListItem[] | undefined, def: 'codex', warn: vi.fn() };
  const ais = new PmAis({
    items: () => w.items,
    check: (ai) => {
      w.checked.push(ai);
      if (w.finds) w.items = w.finds;
      return Promise.resolve();
    },
    nameOf: (ai) => ai.toUpperCase(),
    defaultAi: () => w.def,
    log: { warn: w.warn },
    ...over,
  });
  return { w, ais };
}

describe('a refusal', () => {
  it('names the AI and the reason, as a code for the window too', async () => {
    const { ais } = world([item('codex', 'logged-out')]);
    expect(await ais.refusal('codex')).toEqual({
      ok: false,
      reason: 'other-ai',
      message: 'Sign in to CODEX first.',
      ai: { no: 'signed-out', name: 'CODEX' },
    });
  });

  it('that signing in can have put right is looked at again first', async () => {
    const { w, ais } = world([item('codex', 'logged-out')]);
    w.finds = [item('codex')];
    expect(await ais.refusal('codex')).toBeUndefined();
    expect(w.checked).toEqual(['codex']);
  });

  it('is not looked at again when it can be a PM, or never can', async () => {
    const { w, ais } = world([item('codex'), item('old', 'logged-in', { noReopen: true })]);
    expect(await ais.refusal('codex')).toBeUndefined();
    expect((await ais.refusal('old'))?.ai?.no).toBe('no-reopen');
    expect((await ais.refusal('gone'))?.ai?.no).toBe('not-set-up');
    expect(w.checked).toEqual([]);
  });

  it('a look that fails leaves what was known, and a list that cannot be read is no refusal', async () => {
    const { w, ais } = world([item('codex', 'logged-out')], { check: () => Promise.reject(new Error('x')) });
    expect((await ais.refusal('codex'))?.ai?.no).toBe('signed-out');
    expect(w.warn).toHaveBeenCalledTimes(1);
    const broken = world([], { items: () => { throw new Error('x'); } });
    expect(await broken.ais.refusal('codex')).toBeUndefined();
  });
});

describe('the AI a new PM is made on', () => {
  it('is the user’s default one, also while it has to be signed in to first', () => {
    const { w, ais } = world([item('codex')]);
    expect(ais.forNew()).toBe('codex');
    w.items = [item('codex', 'logged-out')];
    expect(ais.forNew()).toBe('codex');
  });

  it('is Claude when that one can never be a PM', () => {
    const { w, ais } = world([item('codex', 'logged-in', { noReopen: true })]);
    expect(ais.forNew()).toBe('claude-code');
    w.items = [];
    expect(ais.forNew()).toBe('claude-code');
  });
});
