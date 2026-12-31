import { describe, expect, it, vi } from 'vitest';
import type { AiListItem, DetectionResult } from '../../shared/ais';
import type { StartOffer } from '../../shared/models';
import { CHECK_FRESH_MS, WorkerAis, type WorkerAisDeps } from './worker-ais';

const NOW = 1_000_000;
const fresh = (d: Partial<DetectionResult> = {}): DetectionResult => ({ installed: true, login: 'logged-in', probedAt: NOW, ...d });

function item(id: string, name: string, detection?: DetectionResult, registered = true, entryId = id): AiListItem {
  return { kind: 'catalog', entry: { id: entryId, name } as never, providerId: id, registered, ...(detection ? { detection } : {}) };
}

/** Claude, Codex, a custom one nobody has a table for, and one in the catalog that is not set up. */
function world(over: Partial<WorkerAisDeps> = {}, items?: AiListItem[]) {
  const w = {
    items: items ?? [
      item('claude-code', 'Claude Code', fresh()),
      item('codex', 'Codex', fresh(), true, 'codex-acp'),
      { kind: 'custom', entry: { id: 'custom:mine', name: 'My AI', command: 'x', args: [], addedAt: 0 }, providerId: 'custom:mine', registered: true, detection: fresh({ login: 'unknown' }) },
      { kind: 'catalog', entry: { id: 'gemini', name: 'Gemini CLI' } as never, registered: false },
    ],
    checked: [] as (string | undefined)[],
    /** what the next look finds, by provider id */
    finds: new Map<string, DetectionResult>(),
  };
  const check = vi.fn((ai?: string) => {
    w.checked.push(ai);
    w.items = w.items.map((i) => {
      const found = i.providerId && (ai === undefined || ai === i.providerId) ? w.finds.get(i.providerId) : undefined;
      return found ? ({ ...i, detection: found }) : i;
    });
    return Promise.resolve();
  });
  const ais = new WorkerAis({
    items: () => w.items,
    check,
    adapter: (ai) =>
      ai === 'codex'
        ? { displayName: 'Codex', capabilities: { startedModes: { ask: 'read-only' }, instructionFiles: ['AGENTS.md'] } }
        : w.items.some((i) => i.providerId === ai && i.registered)
          ? { displayName: w.items.find((i) => i.providerId === ai)!.entry.name }
          : undefined,
    runningOn: () => [],
    offersOf: () => Promise.resolve(null),
    log: { warn: () => undefined },
    now: () => NOW,
    ...over,
  });
  return { w, ais };
}

describe('the AI somebody means', () => {
  it('goes by id and by name, in any case, and by no part of a name', () => {
    const { ais } = world();
    expect(['Codex', ' codex ', 'codex-acp', 'CODEX'].map((s) => ais.idOf(s))).toEqual(Array(4).fill('codex'));
    expect(['Claude', 'claude code', 'claude-code'].map((s) => ais.idOf(s))).toEqual(Array(3).fill('claude-code'));
    expect(ais.idOf('my ai')).toBe('custom:mine');
    expect(['cod', 'gpt', '', 'Gemini CLI'].map((s) => ais.idOf(s))).toEqual(Array(4).fill(undefined));
  });

  it('an AI the user added cannot take the name of another one', () => {
    const custom = (id: string, name: string): AiListItem => ({ kind: 'custom', entry: { id, name, command: 'x', args: [], addedAt: 0 }, providerId: id, registered: true });
    const { ais } = world({}, [custom('custom:a', 'Claude'), custom('custom:b', 'codex'), item('codex', 'Codex', fresh(), true, 'codex-acp')]);
    expect(ais.idOf('claude')).toBe('claude-code');
    expect(ais.idOf('codex')).toBe('codex');
  });
});

describe('can it be used now?', () => {
  it('Claude is asked about like any other: a PM can be on another AI (issue 2345)', async () => {
    const signedOut = item('claude-code', 'Claude Code', fresh({ login: 'logged-out' }));
    const { w, ais } = world({}, [signedOut, item('codex', 'Codex', fresh(), true, 'codex-acp')]);
    const no = await ais.refusal('claude-code');
    expect(no).toContain('Claude Code is not signed in');
    // it is not offered in the same breath
    expect(no).toContain('The AIs that can be used now: Codex.');
    expect(w.checked[0]).toBe('claude-code');
    expect(await world().ais.refusal('claude-code')).toBeUndefined();
  });

  it('a new answer is taken as it is, an old one is asked again', async () => {
    const { w, ais } = world();
    expect(await ais.refusal('codex')).toBeUndefined();
    expect(w.checked).toEqual([]);
    w.items[1] = item('codex', 'Codex', fresh({ probedAt: NOW - CHECK_FRESH_MS - 1 }));
    w.finds.set('codex', fresh({ login: 'logged-out' }));
    expect(await ais.refusal('codex')).toContain('Codex is not signed in');
    expect(w.checked[0]).toBe('codex');
  });

  it('somebody who has just signed in, or installed it, is not refused on the old answer', async () => {
    for (const was of [undefined, fresh({ login: 'logged-out' }), fresh({ installed: false, login: 'unknown' })]) {
      const { w, ais } = world();
      w.items[1] = item('codex', 'Codex', was);
      w.finds.set('codex', fresh());
      expect(await ais.refusal('codex')).toBeUndefined();
      expect(w.checked).toEqual(['codex']);
    }
  });

  it('refuses with why, and with the ones that can be used now', async () => {
    const { w, ais } = world();
    w.items[1] = item('codex', 'Codex', fresh({ installed: false, login: 'unknown' }));
    const no = (await ais.refusal('codex'))!;
    expect(no).toContain('Codex is not installed on this computer');
    expect(no).toContain('The AIs that can be used now: Claude Code, My AI (only while you are in full-auto).');
    expect(no).toContain('Do not start the work on another AI');
    const unknown = await ais.unknown('Gemini CLI');
    expect(unknown).toContain('"Gemini CLI" is not an AI that is set up here');
    expect(await ais.unknown('x')).not.toContain('Codex');
    expect(await ais.refusal('gone')).toContain('gone is not set up here');
  });

  it('one that cannot say whether it is signed in may be tried', async () => {
    const { ais } = world();
    expect(await ais.refusal('custom:mine')).toBeUndefined();
  });

  it('a look that fails keeps the answer there was', async () => {
    const { w, ais } = world({ check: () => Promise.reject(new Error('no')) });
    w.items[1] = item('codex', 'Codex', fresh({ login: 'logged-out' }));
    expect(await ais.refusal('codex')).toContain('is not signed in');
  });
});

describe('what it offers', () => {
  const list: StartOffer[] = [{ value: 'big', efforts: ['low'] }];

  it('its own list comes first, then a session of it that is running, else nothing', async () => {
    const offersOf = vi.fn(() => Promise.resolve([{ value: 'running', efforts: [] }]));
    const own = world({ adapter: () => ({ displayName: 'Codex', capabilities: { startOffers: () => Promise.resolve(list) } }), runningOn: () => ['s1'], offersOf });
    expect(await own.ais.offers('codex')).toEqual(list);
    expect(offersOf).not.toHaveBeenCalled();
    const none = world({ adapter: () => ({ displayName: 'X', capabilities: { startOffers: () => Promise.resolve(undefined) } }), runningOn: () => ['s1'], offersOf });
    expect(await none.ais.offers('codex')).toEqual([{ value: 'running', efforts: [] }]);
    expect(await world().ais.offers('codex')).toBeNull();
    const throws = world({ adapter: () => ({ displayName: 'X', capabilities: { startOffers: () => Promise.reject(new Error('x')) } }) });
    expect(await throws.ais.offers('codex')).toBeNull();
  });

  it('what its worker sessions are told of it', () => {
    const { ais } = world();
    expect(ais.words('codex')).toEqual({ name: 'Codex', reads: ['AGENTS.md'] });
    expect(ais.words('custom:mine')).toEqual({ name: 'My AI', mayAsk: true });
    expect([ais.words('claude-code'), ais.words('gone')]).toEqual([undefined, undefined]);
    expect(['claude-code', 'codex', 'custom:mine'].map((a) => ais.limited(a))).toEqual([true, true, false]);
  });
});
