// Which worker sessions nothing but the user may set going (issue 2344).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startedByOf, type StartedBy } from '../../shared/started-sessions';
import type { Logger } from '../log/logger';
import { HELD_TELL_AFTER_MS, HeldWorkers, heldRefusal, heldWords, type HeldWorkersDeps } from './held-workers';

const log = { debug() {}, info() {}, warn: vi.fn(), error: vi.fn() } as unknown as Logger;

function world() {
  const by: StartedBy = { cardId: 'pm', name: 'PM', at: 'x' };
  const w = {
    cards: new Map<string, { ai: string; startedBy: StartedBy; title?: string }>([
      ['own', { ai: 'my-own', startedBy: by, title: 'T-1' }],
      ['codex', { ai: 'codex', startedBy: by, title: 'T-2' }],
      ['claude', { ai: 'claude-code', startedBy: by, title: 'T-3' }],
    ]),
    there: new Set(['my-own', 'codex', 'claude-code']),
    running: new Set(['own', 'codex', 'claude']),
    full: true,
    pmThere: true,
    /** its AI takes a mode while it runs */
    live: false,
    waits: false,
    over: new Set<string>(),
    pm: 'now' as 'now' | 'queued' | 'gone',
    told: [] as string[],
    queued: [] as { text: string; sent(): void; lost(): void; wanted(): boolean }[],
    changed: 0,
    freed: 0,
  };
  const deps: HeldWorkersDeps = {
    cards: () => [...w.cards].map(([cardId, c]) => ({ cardId, ...c })),
    cardIdFor: (liveId) => (w.cards.has(liveId.slice(2)) ? liveId.slice(2) : null),
    setLink: (id, link) => {
      const c = w.cards.get(id)!;
      // as it is kept on the card
      w.cards.set(id, { ...c, startedBy: startedByOf(JSON.parse(JSON.stringify(link)))! });
    },
    running: (id) => w.running.has(id),
    registered: (ai) => w.there.has(ai),
    limited: (ai) => ai === 'codex' || ai === 'claude-code',
    nameOf: (ai) => ({ 'my-own': 'My Own', codex: 'Codex', 'claude-code': 'Claude Code' })[ai] ?? ai,
    inFullAuto: () => w.full,
    pmThere: () => w.pmThere,
    takesModes: () => w.live,
    waits: () => w.waits,
    itemOver: (id) => w.over.has(id),
    tell: (_pm, text, sent, lost, wanted) => {
      if (w.pm === 'gone') return false;
      if (w.pm === 'queued') w.queued.push({ text, sent, lost, wanted });
      else {
        w.told.push(text);
        sent();
      }
      return true;
    },
    changed: () => void w.changed++,
    freed: () => void w.freed++,
    log,
  };
  let held = new HeldWorkers(deps);
  const mode = (full: boolean): void => {
    w.full = full;
    held.look();
  };
  return { w, mode, get held() { return held; }, restart: () => ((held = new HeldWorkers(deps)), held.look()) };
}
const wait = (ms = HELD_TELL_AFTER_MS): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

describe('a worker session on an AI nothing limits', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('is held while its PM is not in full-auto, and only that one', () => {
    const { w, mode, held } = world();
    mode(true);
    expect(['own', 'codex', 'claude', 'nobody'].map((c) => held.held(c))).toEqual([undefined, undefined, undefined, undefined]);
    expect(held.mayWrite('s-own')).toBe(true);
    mode(false);
    expect(held.held('own')).toEqual({ why: 'limit', ai: 'My Own' });
    expect(['codex', 'claude'].map((c) => held.held(c))).toEqual([undefined, undefined]);
    expect(['s-own', 's-codex', 's-nobody'].map((l) => held.mayWrite(l))).toEqual([false, true, true]);
    expect(w.changed).toBe(1);
    held.look();
    expect(w.changed).toBe(1);
  });

  it('its PM is told once, a restart included, and once more when it may go on', async () => {
    const x = world();
    x.mode(false);
    await wait();
    expect(x.w.told).toHaveLength(1);
    expect(x.w.told[0]).toContain('"T-1"');
    expect(x.w.told[0]).not.toContain('T-2');
    expect(x.w.told[0]).toContain('My Own');
    x.held.look();
    x.restart();
    await wait();
    expect(x.w.told).toHaveLength(1);
    x.mode(true);
    expect(x.w.freed).toBe(1);
    await wait();
    expect(x.w.told).toHaveLength(2);
    expect(x.w.told[1]).toContain('may go on again: "T-1"');
    x.held.look();
    await wait();
    expect(x.w.told).toHaveLength(2);
  });

  it('its PM is told that the mode counts only once it is started again', async () => {
    const x = world();
    x.mode(false);
    await wait();
    for (const words of [x.w.told[0], heldRefusal(x.held.held('own')!)]) {
      expect(words).toContain('put you back in full-auto and start you again, because you take a new mode only when you start');
    }
  });

  it('a PM that takes a mode while it runs is not said to have to be started again (issue 2345)', async () => {
    const x = world();
    x.w.live = true;
    x.mode(false);
    await wait();
    for (const words of [x.w.told[0], heldRefusal(x.held.held('own')!)]) {
      expect(words).toContain('or put you back in full-auto. ');
      expect(words).not.toContain('start you again');
    }
  });

  it('with its PM gone, that is said, and the window hears of the change', () => {
    const { w, mode, held } = world();
    mode(false);
    expect(held.held('own')).not.toHaveProperty('pmGone');
    const before = w.changed;
    w.pmThere = false;
    held.look();
    expect(held.held('own')).toEqual({ why: 'limit', ai: 'My Own', pmGone: true });
    expect(w.changed).toBe(before + 1);
  });

  it('a user who steps through the modes costs no turn', async () => {
    const { w, mode } = world();
    mode(false);
    await wait(HELD_TELL_AFTER_MS / 2);
    mode(true);
    await wait(HELD_TELL_AFTER_MS * 3);
    expect(w.told).toEqual([]);
  });

  it('a PM whose work is held up, or that is not running, is told when that is over', async () => {
    const { w, mode, held } = world();
    w.waits = true;
    mode(false);
    await wait();
    w.waits = false;
    w.pm = 'gone';
    held.look();
    await wait();
    expect(w.told).toEqual([]);
    w.pm = 'now';
    held.look();
    await wait();
    expect(w.told).toHaveLength(1);
  });

  it('what waited in the queue of a PM and is not so any more is not said', async () => {
    const { w, mode } = world();
    w.pm = 'queued';
    mode(false);
    await wait();
    expect(w.queued).toHaveLength(1);
    expect(w.queued[0].wanted()).toBe(true);
    mode(true);
    expect(w.queued[0].wanted()).toBe(false);
    w.pm = 'now';
    await wait();
    expect(w.told).toEqual([]);
  });

  it('one that has reported, whose item is over, or that the user moved to another AI is not worth a turn', async () => {
    const { w, mode, held } = world();
    const link = w.cards.get('own')!.startedBy;
    w.cards.set('own', { ...w.cards.get('own')!, startedBy: { ...link, reported: 'done' } });
    w.cards.set('own-2', { ai: 'my-own', startedBy: link, title: 'T-4' });
    w.over.add('own-2');
    w.cards.set('own-3', { ai: 'my-own', startedBy: link, title: 'T-5' });
    mode(false);
    await wait();
    // held all the same
    expect(['own', 'own-2'].map((c) => held.held(c)?.why)).toEqual(['limit', 'limit']);
    expect(w.told).toHaveLength(1);
    expect(w.told[0]).toContain('"T-5"');
    expect(w.told[0]).not.toMatch(/T-1|T-4/);
    w.cards.set('own-3', { ...w.cards.get('own-3')!, ai: 'claude-code' });
    held.look();
    await wait();
    expect(w.told).toHaveLength(1);
    expect(w.cards.get('own-3')!.startedBy).not.toHaveProperty('toldHeld');
  });
});

describe('a worker session whose AI was taken out of the settings', () => {
  it('is held under the name that AI had; one that still runs goes on', () => {
    const { w, held } = world();
    held.look();
    w.there.delete('codex');
    expect(held.held('codex')).toBeUndefined();
    w.running.delete('codex');
    expect(held.held('codex')).toEqual({ why: 'missing', ai: 'Codex' });
    // a card that never started has no AI yet
    w.cards.set('new', { ai: '', startedBy: { cardId: 'pm', name: 'PM', at: 'x' } });
    expect(held.held('new')).toBeUndefined();
  });

  it('is no news of a limit, and tells its PM what it is when it writes there', () => {
    const held = { why: 'missing' as const, ai: 'Codex' };
    expect(heldWords(held)).toContain('not set up on this computer any more');
    expect(heldRefusal(held)).toContain('Nothing was sent');
    expect(heldRefusal(held)).not.toContain('full-auto');
    expect(heldRefusal({ why: 'limit', ai: 'My Own' })).toContain('put you back in full-auto');
  });
});
