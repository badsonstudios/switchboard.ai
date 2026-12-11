// The AI's suggested next prompt, per session (#1635): what keeps it, what
// clears it, and that one session's never shows on another.
import { describe, expect, it } from 'vitest';
import { StreamSuggestions } from './stream-suggestions';
import type { EngineEvent } from './engine-events';

const suggest = (text: string): EngineEvent => ({ type: 'prompt-suggestion', text });

function store(enabled: () => boolean = () => true) {
  const s = new StreamSuggestions(undefined, enabled);
  const changes: Array<[string, string | null]> = [];
  s.onChange((id, text) => changes.push([id, text]));
  return { s, changes };
}

describe('StreamSuggestions', () => {
  it('keeps the latest suggestion per session, and says so once per change', () => {
    const { s, changes } = store();
    s.ingest('a', suggest('run the tests'));
    s.ingest('a', suggest('run the tests')); // a repeat is not a change
    s.ingest('a', suggest('commit it'));
    expect(s.suggestionFor('a')).toBe('commit it');
    expect(changes).toEqual([
      ['a', 'run the tests'],
      ['a', 'commit it'],
    ]);
  });

  it('ignores every other event', () => {
    const { s, changes } = store();
    s.ingest('a', { type: 'turn-end', failed: false, label: 'result' });
    s.ingest('a', { type: 'model', id: 'haiku' });
    expect(s.suggestionFor('a')).toBeNull();
    expect(changes).toEqual([]);
  });

  it("session A's suggestion never shows on session B", () => {
    const { s } = store();
    s.ingest('a', suggest('for a'));
    expect(s.suggestionFor('b')).toBeNull();
    s.ingest('b', suggest('for b'));
    s.promptSent('b');
    expect(s.suggestionFor('a')).toBe('for a');
    expect(s.suggestionFor('b')).toBeNull();
  });

  it('a prompt sent clears it', () => {
    const { s, changes } = store();
    s.ingest('a', suggest('yes'));
    s.promptSent('a');
    expect(s.suggestionFor('a')).toBeNull();
    expect(changes.at(-1)).toEqual(['a', null]);
  });

  it('going busy clears it; resting does not', () => {
    const { s } = store();
    s.ingest('a', suggest('yes'));
    s.statusChanged('a', 'done');
    s.statusChanged('a', 'idle');
    expect(s.suggestionFor('a')).toBe('yes');
    for (const busy of ['working', 'needs-permission', 'needs-input', 'starting', 'crashed'] as const) {
      s.ingest('a', suggest('yes'));
      s.statusChanged('a', busy);
      expect(s.suggestionFor('a')).toBeNull();
    }
  });

  it("the window's dismiss (typed, taken, or Escape) clears it, and says whether there was one", () => {
    const { s } = store();
    s.ingest('a', suggest('yes'));
    expect(s.dismiss('a')).toBe(true);
    expect(s.dismiss('a')).toBe(false);
    expect(s.suggestionFor('a')).toBeNull();
  });

  it('an exit clears it, and a frame still draining afterwards does not bring it back', () => {
    const { s, changes } = store();
    s.ingest('a', suggest('yes'));
    s.forgetSession('a');
    s.ingest('a', suggest('late'));
    expect(s.suggestionFor('a')).toBeNull();
    expect(changes).toEqual([
      ['a', 'yes'],
      ['a', null],
    ]);
  });

  it('a restart is a new live id, so it starts with nothing', () => {
    const { s } = store();
    s.ingest('old', suggest('yes'));
    s.forgetSession('old');
    expect(s.suggestionFor('new')).toBeNull();
  });

  it('switched off: arrivals are dropped, and clearAll empties every session', () => {
    let on = true;
    const { s, changes } = store(() => on);
    s.ingest('a', suggest('one'));
    s.ingest('b', suggest('two'));
    on = false;
    s.clearAll();
    s.ingest('a', suggest('three'));
    expect(s.suggestionFor('a')).toBeNull();
    expect(s.suggestionFor('b')).toBeNull();
    expect(changes.slice(-2)).toEqual([
      ['a', null],
      ['b', null],
    ]);
  });

  it('a switch that throws reads as off, and a listener that throws costs only itself', () => {
    const s = new StreamSuggestions(undefined, () => {
      throw new Error('boom');
    });
    s.ingest('a', suggest('yes'));
    expect(s.suggestionFor('a')).toBeNull();

    const t = new StreamSuggestions();
    const seen: string[] = [];
    t.onChange(() => {
      throw new Error('bad listener');
    });
    t.onChange((id) => seen.push(id));
    t.ingest('a', suggest('yes'));
    expect(seen).toEqual(['a']);
  });
});
