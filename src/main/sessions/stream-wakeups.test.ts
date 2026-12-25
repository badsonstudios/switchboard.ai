// A scheduled wakeup, from the CLI's own frames to the finished row (issue
// 2200). The frames are the ones measured on CLI 2.1.337
// (`spike/probes/1752/captures/wakeup.json`), read from that file.
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { EventFeed } from '../events/feed';
import { wakeups } from '../providers/claude-wakeups';
import type { StatusChange } from './session-manager';
import { StreamWakeups, WAKEUP_MAX_AHEAD_MS } from './stream-wakeups';

const capture = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../../spike/probes/1752/captures/wakeup.json'), 'utf8')
) as { lines: Array<{ dir: string; msg: Record<string, unknown> }> };
const frames = capture.lines.filter((l) => l.dir === 'IN').map((l) => l.msg);

const change = (to: string): StatusChange =>
  ({ sessionId: 's', from: 'working', to, at: '2026-12-24T12:00:00.000Z' }) as unknown as StatusChange;

describe('wakeups', () => {
  it('the captured conversation: due in the result of the call, then fired, and that BEFORE its time', () => {
    expect(frames.flatMap((f) => wakeups(f))).toEqual([
      { type: 'wakeup', at: 1796907600000 },
      { type: 'wakeup', at: null },
    ]);
    const fired = frames.find((f) => f.type === 'command_lifecycle' && f.state === 'started');
    expect(Date.parse(fired?.written_at as string)).toBeLessThan(1796907600000);
  });

  it('so the turn it was set in ends with one pending, and the turn it started does not', () => {
    // the clock never reaches the time it named: only the frames say it fired
    const w = new StreamWakeups(() => Date.parse('2026-12-10T12:58:00Z'));
    const pending: boolean[] = [];
    for (const f of frames) {
      for (const e of wakeups(f)) w.ingest('s', e);
      if (f.type === 'result' || 'stop_reason' in f) pending.push(w.dueAt('s') !== undefined);
    }
    expect(pending).toEqual([true, false]);
  });

  it('a call that stops the loop calls it off', () => {
    const call = (input: unknown): Record<string, unknown> => ({
      type: 'assistant',
      message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name: 'ScheduleWakeup', id: 't', input }] },
    });
    expect(wakeups(call({ stop: true }))).toEqual([{ type: 'wakeup', at: null }]);
    expect(wakeups(call({ delaySeconds: 60 }))).toEqual([]);
  });

  it("leaves out a subagent's, another tool's result, and what it cannot read", () => {
    const result = { scheduledFor: 5, clampedDelaySeconds: 60, wasClamped: false };
    expect(wakeups({ type: 'user', parent_tool_use_id: 'toolu_1', tool_use_result: result })).toEqual([]);
    expect(wakeups({ type: 'user', tool_use_result: { scheduledFor: 5 } })).toEqual([]);
    expect(wakeups({ type: 'user', tool_use_result: { ...result, scheduledFor: 'soon' } })).toEqual([]);
    for (const odd of ['text', null, undefined, 7]) expect(wakeups({ type: 'user', tool_use_result: odd })).toEqual([]);
    expect(wakeups({ type: 'assistant', message: null })).toEqual([]);
  });
});

describe('StreamWakeups', () => {
  it('is pending until its time, a new one replaces it, and one called off is gone', () => {
    let now = 1_000;
    const w = new StreamWakeups(() => now);
    w.ingest('s', { type: 'wakeup', at: 5_000 });
    expect(w.dueAt('s')).toBe(5_000);
    expect(w.dueAt('other')).toBeUndefined();
    w.ingest('s', { type: 'wakeup', at: 9_000 });
    now = 5_000;
    expect(w.dueAt('s')).toBe(9_000);
    now = 9_000;
    expect(w.dueAt('s')).toBeUndefined();
    w.ingest('s', { type: 'wakeup', at: 20_000 });
    w.ingest('s', { type: 'wakeup', at: null });
    expect(w.dueAt('s')).toBeUndefined();
  });

  it('does not believe a time that is days away, and forgets a session that ended', () => {
    const w = new StreamWakeups(() => 0);
    w.ingest('s', { type: 'wakeup', at: WAKEUP_MAX_AHEAD_MS + 1 });
    expect(w.dueAt('s')).toBeUndefined();
    w.ingest('s', { type: 'wakeup', at: 10 });
    w.forgetSession('s');
    w.ingest('s', { type: 'wakeup', at: 10 }); // a frame still draining
    expect(w.dueAt('s')).toBeUndefined();
  });
});

describe('the finished row carries it', () => {
  it('on a done, also one that is filed again, and on no other kind', () => {
    const feed = new EventFeed();
    let due: number | undefined = 5_000;
    feed.setWakeupProbe(() => due);
    expect(feed.ingest(change('done'))).toMatchObject({ kind: 'done', wakeAt: 5_000 });
    due = undefined;
    expect(feed.refileDone('s')).not.toHaveProperty('wakeAt');
    due = 6_000;
    expect(feed.ingest(change('needs-permission'))).not.toHaveProperty('wakeAt');
  });

  it('a probe that throws files the row as it always was', () => {
    const feed = new EventFeed();
    feed.setWakeupProbe(() => {
      throw new Error('no');
    });
    expect(feed.ingest(change('done'))).toEqual({ id: 1, sessionId: 's', kind: 'done', at: '2026-12-24T12:00:00.000Z' });
  });
});
