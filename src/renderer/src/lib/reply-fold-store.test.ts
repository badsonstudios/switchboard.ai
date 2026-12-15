// Issue 1609: the folded replies are kept per card across a relaunch, bounded,
// and retired with the card.
import { describe, it, expect, beforeEach } from 'vitest';
import { uiAll, uiDelete, uiGet } from './ui-state';
import {
  loadReplyFolds,
  pruneReplyFolds,
  REPLY_FOLDS_KEPT,
  saveReplyFolds,
  staleReplyFoldKeys,
} from './reply-fold-store';

beforeEach(() => {
  uiDelete(Object.keys(uiAll()));
});

describe('the folded replies of a card', () => {
  it('round-trips, per card', () => {
    saveReplyFolds('card-1', ['id:a', 'ts:2026-12-15T10:00:00Z']);
    saveReplyFolds('card-2', ['id:b']);
    expect(loadReplyFolds('card-1')).toEqual(['id:a', 'ts:2026-12-15T10:00:00Z']);
    expect(loadReplyFolds('card-2')).toEqual(['id:b']);
  });

  it('⚠️ never writes a fold kept by seq: the next replay renumbers the blocks', () => {
    saveReplyFolds('card-1', ['seq:4', 'id:a']);
    expect(uiGet('feedReplyFolds.card-1', null)).toEqual(['id:a']);
  });

  it('a card with no durable id keeps nothing', () => {
    saveReplyFolds(undefined, ['id:a']);
    expect(loadReplyFolds(undefined)).toEqual([]);
    expect(Object.keys(uiAll())).toEqual([]);
  });

  it('nothing folded: the key goes', () => {
    saveReplyFolds('card-1', ['id:a']);
    saveReplyFolds('card-1', []);
    expect(Object.keys(uiAll())).toEqual([]);
  });

  it('keeps the newest folds up to the cap', () => {
    const many = Array.from({ length: REPLY_FOLDS_KEPT + 5 }, (_, i) => `id:${i}`);
    saveReplyFolds('card-1', many);
    const kept = loadReplyFolds('card-1');
    expect(kept).toHaveLength(REPLY_FOLDS_KEPT);
    expect(kept[kept.length - 1]).toBe(`id:${REPLY_FOLDS_KEPT + 4}`);
  });

  it('reads back only strings, whatever a hand-edited file holds', () => {
    saveReplyFolds('card-1', ['id:a']);
    (uiAll() as Record<string, unknown>)['feedReplyFolds.card-1'] = ['id:a', 7, null, 'seq:3'];
    expect(loadReplyFolds('card-1')).toEqual(['id:a']);
  });
});

describe('retired with the card', () => {
  it('prunes the folds of cards that no longer exist', () => {
    saveReplyFolds('card-1', ['id:a']);
    saveReplyFolds('gone', ['id:b']);
    pruneReplyFolds(new Set(['card-1']));
    expect(loadReplyFolds('card-1')).toEqual(['id:a']);
    expect(loadReplyFolds('gone')).toEqual([]);
  });

  it('⚠️ an empty known set is a failed read, and prunes nothing', () => {
    saveReplyFolds('card-1', ['id:a']);
    expect(staleReplyFoldKeys(uiAll(), new Set())).toEqual([]);
  });
});
