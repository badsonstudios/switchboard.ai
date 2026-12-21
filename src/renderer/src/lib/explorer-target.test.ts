import { describe, it, expect, beforeEach } from 'vitest';
import { explorerTarget, livePick } from './explorer-target';
import { rememberedOpenDirs, rememberOpenDirs, resetExplorerMemory } from './explorer-memory';

const sessions = [{ id: 'a' }, { id: 'b' }];

describe('whose folder the Explorer shows', () => {
  it('follows the focused session', () => {
    expect(explorerTarget(sessions, 'a', null)?.id).toBe('a');
    expect(explorerTarget(sessions, 'b', null)?.id).toBe('b');
    expect(explorerTarget(sessions, null, null)).toBeNull();
    expect(explorerTarget(sessions, 'closed', null)).toBeNull();
  });

  it('a pick wins until focus moves', () => {
    const pick = { cardId: 'b', under: 'a' };
    expect(explorerTarget(sessions, 'a', pick)?.id).toBe('b');
    expect(livePick(pick, 'c')).toBeNull();
    expect(explorerTarget([...sessions, { id: 'c' }], 'c', pick)?.id).toBe('c');
  });

  it('a picked session that closes falls back to the focused one', () => {
    expect(explorerTarget([{ id: 'a' }], 'a', { cardId: 'b', under: 'a' })?.id).toBe('a');
  });

  it('works with nothing focused at all', () => {
    expect(explorerTarget(sessions, null, { cardId: 'b', under: null })?.id).toBe('b');
  });
});

describe('what was open, per folder', () => {
  beforeEach(resetExplorerMemory);

  it('keeps each folder’s own', () => {
    rememberOpenDirs('/one', ['/one/src']);
    rememberOpenDirs('/two', ['/two/docs']);
    expect(rememberedOpenDirs('/one')).toEqual(['/one/src']);
    rememberOpenDirs('/one', []);
    expect(rememberedOpenDirs('/one')).toEqual([]);
    expect(rememberedOpenDirs('/two')).toEqual(['/two/docs']);
  });

  it('is bounded, and drops the folder unused for longest', () => {
    for (let i = 0; i < 100; i++) rememberOpenDirs(`/f${i}`, ['x']);
    rememberOpenDirs('/f0', ['x']); // used again
    rememberOpenDirs('/new', ['x']);
    expect(rememberedOpenDirs('/f0')).toEqual(['x']);
    expect(rememberedOpenDirs('/f1')).toEqual([]);
  });
});
