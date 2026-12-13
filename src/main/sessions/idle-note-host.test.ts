// #1618 — the idle note's host: the sweep, the side call, the landing. Every
// outside thing is a fake: a clock, a store, a transcript, a side call.
import { describe, it, expect, vi } from 'vitest';
import type { CardStatus } from '../../shared/sessions';
import type { IdleNoteSettings, SessionNote } from '../../shared/session-note';
import type { OneShotRequest, OneShotResult, OneShotUsage } from '../extensibility/contributions';
import type { FeedBlock } from '../feed/blocks';
import type { Logger } from '../log/logger';
import { IdleNoteHost, lastTurnIn, type IdleCard } from './idle-note-host';

const HOUR = 60 * 60_000;
const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet };
const T0 = Date.parse('2026-12-12T09:00:00.000Z');

const TALK: FeedBlock[] = [
  { seq: 1, kind: 'user', text: 'add the login page' } as FeedBlock,
  { seq: 2, kind: 'assistant', text: 'Done. Want tests?' } as FeedBlock,
];

function rig(opts: { cards?: IdleCard[]; answer?: OneShotResult | (() => Promise<OneShotResult>) } = {}) {
  let now = T0;
  const settings: IdleNoteSettings = { on: true, minutes: 60 };
  const cards: IdleCard[] = opts.cards ?? [{ id: 'c1', folder: 'C:/work/app', providerId: 'claude', nativeSessionId: 'n1' }];
  const status = new Map<string, CardStatus>();
  const mtimes = new Map<string, number>([['C:/t/c1.jsonl', T0]]);
  const turns = new Map<string, number>();
  const notes = new Map<string, SessionNote>();
  const waiting = new Map<string, SessionNote>();
  const stretches = new Map<string, number>();
  const runs: OneShotRequest[] = [];
  const usage: OneShotUsage[] = [];
  const logs: string[] = [];
  const log: Logger = {
    debug: (m) => void logs.push(`debug ${m}`),
    info: (m) => void logs.push(`info ${m}`),
    warn: (m) => void logs.push(`warn ${m}`),
    error: (m) => void logs.push(`error ${m}`),
    child: () => log,
  };
  const answer = opts.answer ?? {
    ok: true,
    text: 'Login page built; waiting on you about tests.',
    ms: 900,
    truncated: false,
    usage: { tokens: { input: 900, output: 20, cacheRead: 0, cacheCreate: 0 }, model: 'claude-haiku-4-5' },
  };
  const runner = vi.fn((req: OneShotRequest): Promise<OneShotResult> => {
    runs.push(req);
    return typeof answer === 'function' ? answer() : Promise.resolve(answer);
  });
  let hasRunner = true;
  const host = new IdleNoteHost({
    log,
    settings: () => ({ ...settings }),
    cards: () => cards,
    statusOf: (id) => status.get(id) ?? 'suspended',
    transcriptFor: (card) => (mtimes.has(`C:/t/${card.id}.jsonl`) ? `C:/t/${card.id}.jsonl` : null),
    runnerFor: () => (hasRunner ? runner : undefined),
    speakerFor: () => 'Claude',
    notes: {
      cardNote: (id) => notes.get(id),
      cardWaitingNote: (id) => waiting.get(id),
      write: (id, n) => void notes.set(id, n),
    },
    stretch: { get: (id) => stretches.get(id), set: (id, at) => void stretches.set(id, at) },
    onUsage: (u) => void usage.push(u),
    now: () => now,
    mtimeOf: (f) => mtimes.get(f),
    // the newest turn: the mtime unless a test sets it apart
    lastTurnOf: (f) => (turns.has(f) ? turns.get(f) : mtimes.get(f)),
    readBlocks: () => TALK,
  });
  return {
    host,
    settings,
    cards,
    status,
    mtimes,
    turns,
    notes,
    waiting,
    stretches,
    runs,
    usage,
    logs,
    runner,
    noRunner: () => {
      hasRunner = false;
    },
    at: (t: number) => {
      now = t;
    },
  };
}

describe('the sweep writes a note for an idle card', () => {
  it('after the threshold, from the transcript, marked automatic, and counts the usage', async () => {
    const r = rig();
    r.at(T0 + HOUR - 1);
    await r.host.sweep();
    expect(r.runs).toHaveLength(0);
    r.at(T0 + HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(1);
    expect(r.runs[0]).toMatchObject({ cwd: 'C:/work/app', usage: true });
    expect(r.runs[0].prompt).toContain('User: add the login page');
    expect(r.notes.get('c1')).toEqual({
      text: 'Login page built; waiting on you about tests.',
      by: 'ai',
      at: new Date(T0 + HOUR).toISOString(),
      auto: { idleMinutes: 60 },
    });
    expect(r.usage).toEqual([{ tokens: { input: 900, output: 20, cacheRead: 0, cacheCreate: 0 }, model: 'claude-haiku-4-5' }]);
    // the log says it happened, without the words
    expect(r.logs).toContain('info idle note written');
  });

  it('a card with no running process counts: idle from its transcript\'s last write', async () => {
    const r = rig();
    r.status.set('c1', 'ended');
    r.at(T0 + 2 * HOUR);
    await r.host.sweep();
    expect(r.notes.get('c1')?.auto).toEqual({ idleMinutes: 60 });
  });

  it('a busy card is left alone, however long ago its transcript was written', async () => {
    const r = rig();
    r.status.set('c1', 'needs-permission');
    r.at(T0 + 5 * HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(0);
  });

  it('does nothing while switched off', async () => {
    const r = rig();
    r.settings.on = false;
    r.at(T0 + 5 * HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(0);
    expect(r.stretches.size).toBe(0);
  });
});

describe('only if empty, never overwriting', () => {
  it('a note already there: no side call, and the stretch is spent', async () => {
    const r = rig();
    r.notes.set('c1', { text: 'mine', by: 'user', at: 'x' });
    r.at(T0 + HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(0);
    expect(r.notes.get('c1')?.text).toBe('mine');
    expect(r.stretches.get('c1')).toBe(T0);
    // the user deletes their note: nothing comes straight back in the same stretch
    r.notes.delete('c1');
    r.at(T0 + 3 * HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(0);
  });

  it('a waiting note counts as a note', async () => {
    const r = rig();
    r.waiting.set('c1', { text: 'need a call', by: 'ai', at: 'x' });
    r.at(T0 + HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(0);
  });

  it('a note typed while the side call ran wins: the answer is dropped', async () => {
    let release: (v: OneShotResult) => void = () => {};
    const r = rig({ answer: () => new Promise<OneShotResult>((res) => (release = res)) });
    r.at(T0 + HOUR);
    const swept = r.host.sweep();
    await vi.waitFor(() => expect(r.runs).toHaveLength(1));
    r.notes.set('c1', { text: 'typed meanwhile', by: 'user', at: 'x' });
    release({ ok: true, text: 'auto words', ms: 1, truncated: false });
    await swept;
    expect(r.notes.get('c1')?.text).toBe('typed meanwhile');
  });

  it('a session used while the side call ran: the answer is dropped', async () => {
    let release: (v: OneShotResult) => void = () => {};
    const r = rig({ answer: () => new Promise<OneShotResult>((res) => (release = res)) });
    r.at(T0 + HOUR);
    const swept = r.host.sweep();
    await vi.waitFor(() => expect(r.runs).toHaveLength(1));
    r.host.activity('c1', T0 + HOUR + 1);
    release({ ok: true, text: 'auto words', ms: 1, truncated: false });
    await swept;
    expect(r.notes.has('c1')).toBe(false);
  });

  it('a card moved to another conversation or closed meanwhile: dropped', async () => {
    let release: (v: OneShotResult) => void = () => {};
    const r = rig({ answer: () => new Promise<OneShotResult>((res) => (release = res)) });
    r.at(T0 + HOUR);
    const swept = r.host.sweep();
    await vi.waitFor(() => expect(r.runs).toHaveLength(1));
    r.cards[0] = { ...r.cards[0], nativeSessionId: 'n2' };
    release({ ok: true, text: 'auto words', ms: 1, truncated: false });
    await swept;
    expect(r.notes.has('c1')).toBe(false);
  });
});

describe('once per idle stretch, and the reset', () => {
  it('a deleted automatic note does not come back until the session is used and idles again', async () => {
    const r = rig();
    r.at(T0 + HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(1);
    r.notes.delete('c1'); // the user ×'d it
    r.at(T0 + 4 * HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(1);
    // used again: a prompt
    r.host.activity('c1', T0 + 5 * HOUR);
    r.at(T0 + 5 * HOUR + 59 * 60_000);
    await r.host.sweep();
    expect(r.runs).toHaveLength(1);
    r.at(T0 + 6 * HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(2);
  });

  it('the spent stretch survives a restart (it is the store\'s, not memory)', async () => {
    const r = rig();
    r.at(T0 + HOUR);
    await r.host.sweep();
    r.notes.delete('c1');
    // a fresh host on the same store: the transcript has not been written since
    const again = new IdleNoteHost({
      log: quiet,
      settings: () => ({ on: true, minutes: 60 }),
      cards: () => r.cards,
      statusOf: () => 'suspended',
      transcriptFor: () => 'C:/t/c1.jsonl',
      runnerFor: () => r.runner,
      speakerFor: () => 'Claude',
      notes: { cardNote: (id) => r.notes.get(id), cardWaitingNote: () => undefined, write: (id, n) => void r.notes.set(id, n) },
      stretch: { get: (id) => r.stretches.get(id), set: (id, at) => void r.stretches.set(id, at) },
      now: () => T0 + 9 * HOUR,
      mtimeOf: () => T0,
      lastTurnOf: () => T0,
      readBlocks: () => TALK,
    });
    await again.sweep();
    expect(r.runs).toHaveLength(1);
  });

  it('a new turn in the transcript starts a new stretch too', async () => {
    const r = rig();
    r.at(T0 + HOUR);
    await r.host.sweep();
    r.notes.delete('c1');
    r.mtimes.set('C:/t/c1.jsonl', T0 + 2 * HOUR);
    r.at(T0 + 3 * HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(2);
  });

  it('bookkeeping the CLI writes after the last turn (on exit) is not activity', async () => {
    const r = rig();
    r.at(T0 + HOUR);
    await r.host.sweep();
    r.notes.delete('c1');
    // the app quit: the CLI appended cost-state, but no prompt or reply
    r.turns.set('C:/t/c1.jsonl', T0);
    r.mtimes.set('C:/t/c1.jsonl', T0 + 2 * HOUR);
    r.at(T0 + 4 * HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(1);
  });
});

describe('calm and fail-open', () => {
  it('a failed side call is one log line, no note, and no retry', async () => {
    const r = rig({ answer: { ok: false, failure: 'timeout', ms: 45_000 } });
    r.at(T0 + HOUR);
    await r.host.sweep();
    await r.host.sweep();
    r.at(T0 + 3 * HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(1);
    expect(r.notes.has('c1')).toBe(false);
    expect(r.logs.filter((l) => l.startsWith('warn idle note not written'))).toHaveLength(1);
  });

  it('a side call that throws is the same as one that failed', async () => {
    const r = rig({ answer: () => Promise.reject(new Error('boom')) });
    r.at(T0 + HOUR);
    await expect(r.host.sweep()).resolves.toBeUndefined();
    expect(r.notes.has('c1')).toBe(false);
  });

  it('an unusable answer (markup, empty) writes nothing', async () => {
    const r = rig({ answer: { ok: true, text: '<function_calls>', ms: 1, truncated: false } });
    r.at(T0 + HOUR);
    await r.host.sweep();
    expect(r.notes.has('c1')).toBe(false);
  });

  it('an AI with no side call, or a conversation with nothing said, spends nothing', async () => {
    const r = rig();
    r.noRunner();
    r.at(T0 + HOUR);
    await r.host.sweep();
    expect(r.runner).not.toHaveBeenCalled();
    expect(r.stretches.get('c1')).toBe(T0);
  });

  it('one side call at a time: twenty idle cards are one call per sweep', async () => {
    const cards = Array.from({ length: 3 }, (_v, i) => ({ id: `c${i}`, folder: 'C:/w', providerId: 'claude' }));
    const r = rig({ cards });
    for (const c of cards) r.mtimes.set(`C:/t/${c.id}.jsonl`, T0);
    r.at(T0 + HOUR);
    await r.host.sweep();
    expect(r.runs).toHaveLength(1);
    await r.host.sweep();
    await r.host.sweep();
    expect(r.runs).toHaveLength(3);
    expect([...r.notes.keys()].sort()).toEqual(['c0', 'c1', 'c2']);
  });

  it('a sweep while a call is out starts nothing', async () => {
    let release: (v: OneShotResult) => void = () => {};
    const cards = [
      { id: 'c1', folder: 'C:/w', providerId: 'claude' },
      { id: 'c2', folder: 'C:/w', providerId: 'claude' },
    ];
    const r = rig({ cards, answer: () => new Promise<OneShotResult>((res) => (release = res)) });
    r.mtimes.set('C:/t/c2.jsonl', T0);
    r.at(T0 + HOUR);
    const first = r.host.sweep();
    await vi.waitFor(() => expect(r.runs).toHaveLength(1));
    await r.host.sweep();
    expect(r.runs).toHaveLength(1);
    release({ ok: true, text: 'words', ms: 1, truncated: false });
    await first;
  });
});

describe('lastTurnIn: when the conversation last moved', () => {
  it('is the newest prompt or reply, not the bookkeeping after it', () => {
    expect(
      lastTurnIn([
        { type: 'user', timestamp: '2026-12-12T09:00:00.000Z' },
        { type: 'assistant', timestamp: '2026-12-12T09:01:00.000Z' },
        { type: 'queue-operation', timestamp: '2026-12-12T12:00:00.000Z' },
        { type: 'cost-state', sessionId: 'x' },
        { type: 'last-prompt', lastPrompt: 'hi' },
      ])
    ).toBe(Date.parse('2026-12-12T09:01:00.000Z'));
  });

  it('skips an entry with no readable time, and answers undefined for none', () => {
    expect(lastTurnIn([{ type: 'user', timestamp: '2026-12-12T09:00:00.000Z' }, { type: 'assistant' }])).toBe(
      Date.parse('2026-12-12T09:00:00.000Z')
    );
    expect(lastTurnIn([{ type: 'cost-state' }])).toBeUndefined();
    expect(lastTurnIn([])).toBeUndefined();
  });
});
