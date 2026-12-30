// #1668: the `looping` row is its own family on the Events feed, and quiet.
import { describe, it, expect, vi } from 'vitest';
import { EventFeed } from './feed';
import { shouldConsultRules, shouldNotify, DEFAULT_PREFS, Notifier } from './notifier';
import type { StatusChange } from '../sessions/session-manager';
import type { LoopingDto } from '../../shared/repeated-failure';

const dto = (over: Partial<LoopingDto> = {}): LoopingDto => ({
  count: 8,
  windowMinutes: 20,
  tool: 'Bash',
  line: 'Error: boom',
  seq: 41,
  ...over,
});

const change = (sessionId: string, to: string): StatusChange => ({
  sessionId,
  from: 'working',
  to: to as StatusChange['to'],
  cause: 'test',
  at: new Date().toISOString(),
});

describe('EventFeed: the looping row (#1668)', () => {
  it('files one row per session; a second episode replaces the first', () => {
    const f = new EventFeed();
    const first = f.fileLooping('a', dto());
    const second = f.fileLooping('a', dto({ line: 'Error: other' }));
    expect(second.id).not.toBe(first.id);
    expect(f.list().map((e) => `${e.sessionId}:${e.kind}:${e.looping?.line}`)).toEqual(['a:looping:Error: other']);
  });

  it('a status change neither replaces nor clears it, and it never displaces the status row', () => {
    const f = new EventFeed();
    f.fileLooping('a', dto());
    f.ingest(change('a', 'needs-permission'));
    f.ingest(change('a', 'working'));
    expect(f.list().map((e) => e.kind)).toEqual(['looping']);
    f.ingest(change('a', 'needs-input'));
    expect(f.list().map((e) => e.kind).sort()).toEqual(['looping', 'needs-input']);
  });

  it('updates IN PLACE: same id, and listeners hear a change with nothing to announce', () => {
    const f = new EventFeed();
    const row = f.fileLooping('a', dto());
    const heard: Array<unknown> = [];
    f.onEvent((e) => heard.push(e));
    expect(f.updateLooping('a', dto({ count: 9, seq: 50 }))).toBe(true);
    expect(f.list()).toHaveLength(1);
    expect(f.list()[0]).toMatchObject({ id: row.id, looping: { count: 9, seq: 50 } });
    expect(heard).toEqual([null]);
  });

  it('an update after a dismissal files nothing: a dismissed episode stays dismissed', () => {
    const f = new EventFeed();
    const row = f.fileLooping('a', dto());
    f.dismiss(row.id);
    expect(f.updateLooping('a', dto({ count: 12 }))).toBe(false);
    expect(f.list()).toEqual([]);
  });

  it('an episode marked as seen stays seen while its count goes up (issue 2334)', () => {
    const f = new EventFeed();
    const row = f.fileLooping('a', dto());
    f.markSeen(row.id);
    expect(f.updateLooping('a', dto({ count: 12 }))).toBe(true);
    expect(f.list()[0]).toMatchObject({ id: row.id, seen: true, looping: { count: 12 } });
    // ...and the next episode is news
    f.clearLooping('a');
    expect(f.fileLooping('a', dto()).seen).toBeUndefined();
  });

  it('clearLooping takes only that row', () => {
    const f = new EventFeed();
    f.ingest(change('a', 'needs-permission'));
    f.fileLooping('a', dto());
    f.clearLooping('a');
    expect(f.list().map((e) => e.kind)).toEqual(['needs-permission']);
  });

  it('forget takes it with the session', () => {
    const f = new EventFeed();
    f.fileLooping('a', dto());
    f.forget('a');
    expect(f.list()).toEqual([]);
  });
});

describe('the looping row is quiet', () => {
  it('no beep, flash, toast or rule: the notifier does not consult anything for it', () => {
    const f = new EventFeed();
    const row = f.fileLooping('a', dto());
    const prefs = { ...DEFAULT_PREFS, enabled: true };
    expect(shouldNotify(prefs, row, new Date())).toBe(false);
    expect(shouldConsultRules(prefs, row)).toBe(false);
    const fire = vi.fn(() => ({ replacesBeep: false }));
    const getWindow = vi.fn(() => null);
    new Notifier({ getWindow, getPrefs: () => prefs, rules: { fire }, muted: true }).handle(row);
    expect(fire).not.toHaveBeenCalled();
    expect(getWindow).not.toHaveBeenCalled();
  });
});
