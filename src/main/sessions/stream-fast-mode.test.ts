// Issue 1793 — whether fast mode serves each session, as it says.
//
// Fed through Claude's real translator, so the frame shapes and the store are
// pinned together: `fast_mode_state` rides `system:init` and every `result`
// (`spike/findings/1793-fast-mode-state.md`).
import { describe, expect, it, vi } from 'vitest';
import { claudeEvents } from './fixtures/claude-fed-stores';
import { StreamFastMode } from './stream-fast-mode';

const init = (fast_mode_state?: unknown) => ({
  type: 'system',
  subtype: 'init',
  session_id: 'conv-1',
  model: 'claude-fake-1',
  slash_commands: [],
  ...(fast_mode_state !== undefined && { fast_mode_state }),
});

const result = (fast_mode_state?: unknown) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  ...(fast_mode_state !== undefined && { fast_mode_state }),
});

function fed(): StreamFastMode & { offer(id: string, frame: Record<string, unknown>): void } {
  const s = new StreamFastMode() as StreamFastMode & { offer(id: string, frame: Record<string, unknown>): void };
  s.offer = (id, frame) => {
    for (const ev of claudeEvents(frame)) s.ingest(id, ev);
  };
  return s;
}

describe('StreamFastMode (issue 1793)', () => {
  it('knows nothing until the CLI says something', () => {
    expect(new StreamFastMode().stateFor('s1')).toBeNull();
  });

  it('keeps what each session last said, per session', () => {
    const s = fed();
    s.offer('s1', init('off'));
    s.offer('s2', init('on'));
    expect(s.stateFor('s1')).toBe('off');
    expect(s.stateFor('s2')).toBe('on');
  });

  it('a mid-session /fast reaches it through the turn`s result', () => {
    const s = fed();
    s.offer('s1', init('off'));
    s.offer('s1', result('on'));
    expect(s.stateFor('s1')).toBe('on');
    s.offer('s1', result('cooldown'));
    expect(s.stateFor('s1')).toBe('cooldown');
  });

  it('announces a CHANGE only — not every turn`s init and result', () => {
    const s = fed();
    const heard = vi.fn();
    s.onChange(heard);
    s.offer('s1', init('on'));
    s.offer('s1', result('on'));
    s.offer('s1', init('on'));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith('s1', 'on');
    s.offer('s1', result('off'));
    expect(heard).toHaveBeenLastCalledWith('s1', 'off');
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('a frame without the field changes nothing: silence is not "off"', () => {
    const s = fed();
    s.offer('s1', init('on'));
    s.offer('s1', init());
    s.offer('s1', result());
    s.offer('s1', result(42));
    expect(s.stateFor('s1')).toBe('on');
  });

  it('ignores every other event', () => {
    const s = new StreamFastMode();
    s.ingest('s1', { type: 'api-key', source: 'none' });
    expect(s.stateFor('s1')).toBeNull();
  });

  it('forgets a session silently', () => {
    const s = fed();
    const heard = vi.fn();
    s.offer('s1', init('on'));
    s.onChange(heard);
    s.forgetSession('s1');
    expect(s.stateFor('s1')).toBeNull();
    expect(heard).not.toHaveBeenCalled();
  });

  it('a listener that throws costs neither the write nor the other listeners', () => {
    const s = fed();
    const later = vi.fn();
    s.onChange(() => {
      throw new Error('boom');
    });
    s.onChange(later);
    s.offer('s1', init('on'));
    expect(s.stateFor('s1')).toBe('on');
    expect(later).toHaveBeenCalledOnce();
  });

  it('unsubscribes', () => {
    const s = fed();
    const heard = vi.fn();
    const off = s.onChange(heard);
    off();
    s.offer('s1', init('on'));
    expect(heard).not.toHaveBeenCalled();
  });
});
