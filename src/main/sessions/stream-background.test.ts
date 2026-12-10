// #1752: what each session has running in the background, kept for the window.
import { describe, expect, it } from 'vitest';
import { StreamBackground } from './stream-background';
import type { BackgroundTask } from '../../shared/background-tasks';

const task = (id: string, startedAt = 0, description = `task ${id}`): BackgroundTask => ({
  id,
  kind: 'local_bash',
  description,
  startedAt,
});
const bg = (...tasks: BackgroundTask[]) => ({ type: 'background-work' as const, running: tasks.length, tasks });

describe('StreamBackground (#1752)', () => {
  it('keeps the list per session and tells listeners only on a real change', () => {
    const store = new StreamBackground(undefined, () => 1000);
    const seen: Array<[string, string[]]> = [];
    store.onChange((id, tasks) => seen.push([id, tasks.map((t) => t.id)]));
    store.ingest('s1', bg(task('a', 500)));
    store.ingest('s1', bg(task('a', 500))); // the same list again
    store.ingest('s2', bg(task('b', 700)));
    expect(store.tasksFor('s1')).toEqual([task('a', 500)]);
    expect(store.tasksFor('s2')).toEqual([task('b', 700)]);
    expect(seen).toEqual([
      ['s1', ['a']],
      ['s2', ['b']],
    ]);
  });

  it('REPLACES the list on every event, and an empty one means nothing is running', () => {
    const store = new StreamBackground(undefined, () => 1000);
    const seen: number[] = [];
    store.onChange((_id, tasks) => seen.push(tasks.length));
    store.ingest('s', bg(task('a', 1), task('b', 2)));
    store.ingest('s', bg(task('b', 2)));
    store.ingest('s', bg());
    expect(store.tasksFor('s')).toEqual([]);
    expect(store.all().size).toBe(0);
    expect(seen).toEqual([2, 1, 0]);
  });

  it('stamps a task with no start time when it is FIRST seen, and keeps that stamp', () => {
    let now = 1000;
    const store = new StreamBackground(undefined, () => now);
    store.ingest('s', bg(task('a')));
    now = 61_000;
    store.ingest('s', bg(task('a'), task('b')));
    expect(store.tasksFor('s').map((t) => t.startedAt)).toEqual([1000, 61_000]);
  });

  it('ignores every other event', () => {
    const store = new StreamBackground();
    store.ingest('s', { type: 'mode', mode: 'ask' });
    expect(store.all().size).toBe(0);
  });

  it('empties a session whose process is gone, and says so once', () => {
    const store = new StreamBackground(undefined, () => 1);
    const seen: Array<[string, number]> = [];
    store.onChange((id, tasks) => seen.push([id, tasks.length]));
    store.ingest('s', bg(task('a', 5)));
    store.forgetSession('s');
    store.forgetSession('s'); // nothing left: silent
    store.forgetSession('never-seen');
    expect(store.tasksFor('s')).toEqual([]);
    expect(seen).toEqual([
      ['s', 1],
      ['s', 0],
    ]);
  });

  it('a late event for a session already gone puts nothing back', () => {
    const store = new StreamBackground(undefined, () => 1);
    const seen: number[] = [];
    store.onChange((_id, tasks) => seen.push(tasks.length));
    store.ingest('s', bg(task('a', 5)));
    store.forgetSession('s');
    store.ingest('s', bg(task('a', 5))); // parsed from the last stdout chunk after exit
    expect(store.tasksFor('s')).toEqual([]);
    expect(store.all().size).toBe(0);
    expect(seen).toEqual([1, 0]);
  });

  it('a listener that throws costs nothing else', () => {
    const store = new StreamBackground(undefined, () => 1);
    const got: number[] = [];
    store.onChange(() => {
      throw new Error('boom');
    });
    store.onChange((_id, tasks) => got.push(tasks.length));
    store.ingest('s', bg(task('a', 5)));
    expect(got).toEqual([1]);
    expect(store.tasksFor('s')).toHaveLength(1);
  });
});
