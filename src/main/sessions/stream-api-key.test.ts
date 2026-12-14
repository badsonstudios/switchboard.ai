// Issue 1920 — which credential each session says it bills.
//
// Fed through Claude's real translator, so the frame shape and the store are
// pinned together: an init carrying `apiKeySource` is what the CLI sends on
// every turn (`spike/findings/1920-api-key-source.md`).
import { describe, expect, it, vi } from 'vitest';
import { claudeEvents } from './fixtures/claude-fed-stores';
import { StreamApiKey } from './stream-api-key';

const init = (apiKeySource?: unknown) => ({
  type: 'system',
  subtype: 'init',
  session_id: 'conv-1',
  model: 'claude-fake-1',
  slash_commands: [],
  ...(apiKeySource !== undefined && { apiKeySource }),
});

function fed(): StreamApiKey & { offer(id: string, frame: Record<string, unknown>): void } {
  const s = new StreamApiKey() as StreamApiKey & { offer(id: string, frame: Record<string, unknown>): void };
  s.offer = (id, frame) => {
    for (const ev of claudeEvents(frame)) s.ingest(id, ev);
  };
  return s;
}

describe('StreamApiKey (issue 1920)', () => {
  it('knows nothing until the CLI says something', () => {
    expect(new StreamApiKey().sourceFor('s1')).toBeNull();
  });

  it('keeps what each session last said, per session', () => {
    const s = fed();
    s.offer('s1', init('none'));
    s.offer('s2', init('ANTHROPIC_API_KEY'));
    expect(s.sourceFor('s1')).toBe('none');
    expect(s.sourceFor('s2')).toBe('ANTHROPIC_API_KEY');
  });

  it('announces a CHANGE only — not every turn`s init', () => {
    const s = fed();
    const heard = vi.fn();
    s.onChange(heard);
    s.offer('s1', init('ANTHROPIC_API_KEY'));
    s.offer('s1', init('ANTHROPIC_API_KEY'));
    s.offer('s1', init('ANTHROPIC_API_KEY'));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith('s1', 'ANTHROPIC_API_KEY');
    s.offer('s1', init('none'));
    expect(heard).toHaveBeenLastCalledWith('s1', 'none');
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('an init without the field changes nothing: silence is not "back on the subscription"', () => {
    const s = fed();
    s.offer('s1', init('apiKeyHelper'));
    s.offer('s1', init());
    s.offer('s1', init(42));
    expect(s.sourceFor('s1')).toBe('apiKeyHelper');
  });

  it('ignores every other event', () => {
    const s = new StreamApiKey();
    s.ingest('s1', { type: 'model', id: 'x' });
    expect(s.sourceFor('s1')).toBeNull();
  });

  it('forgets a session silently', () => {
    const s = fed();
    const heard = vi.fn();
    s.offer('s1', init('ANTHROPIC_API_KEY'));
    s.onChange(heard);
    s.forgetSession('s1');
    expect(s.sourceFor('s1')).toBeNull();
    expect(heard).not.toHaveBeenCalled();
  });

  it('a listener that throws costs neither the write nor the other listeners', () => {
    const s = fed();
    const later = vi.fn();
    s.onChange(() => {
      throw new Error('boom');
    });
    s.onChange(later);
    s.offer('s1', init('ANTHROPIC_API_KEY'));
    expect(s.sourceFor('s1')).toBe('ANTHROPIC_API_KEY');
    expect(later).toHaveBeenCalledOnce();
  });

  it('unsubscribes', () => {
    const s = fed();
    const heard = vi.fn();
    const off = s.onChange(heard);
    off();
    s.offer('s1', init('ANTHROPIC_API_KEY'));
    expect(heard).not.toHaveBeenCalled();
  });
});
