// #1782: the words main and the window share about Remote Control.
import { describe, expect, it } from 'vitest';
import { isRemoteControlLink, readRemoteControlView, remoteControlName } from './remote-control';

describe('remoteControlName', () => {
  it('folds whitespace, trims, and caps', () => {
    expect(remoteControlName('  Fix   the\nbuild ')).toBe('Fix the build');
    expect(remoteControlName('x'.repeat(200))).toHaveLength(80);
  });
  it.each([[''], ['   '], [null], [undefined], [7]])('is null for %j', (v) => {
    expect(remoteControlName(v)).toBeNull();
  });
});

describe('isRemoteControlLink', () => {
  it('takes https only', () => {
    expect(isRemoteControlLink('https://claude.ai/code/session_x')).toBe(true);
    expect(isRemoteControlLink('http://claude.ai/code/session_x')).toBe(false);
    expect(isRemoteControlLink('javascript:alert(1)')).toBe(false);
    expect(isRemoteControlLink('not a url')).toBe(false);
    expect(isRemoteControlLink(42)).toBe(false);
  });
});

describe('readRemoteControlView', () => {
  it('reads on, connecting, reconnecting and off, and keeps only a usable link', () => {
    expect(readRemoteControlView({ state: { status: 'reconnecting', name: 'W' } })).toEqual({
      state: { status: 'reconnecting', name: 'W' },
    });
    expect(readRemoteControlView({ state: { status: 'on', name: 'W', link: 'https://claude.ai/code/s' } })).toEqual({
      state: { status: 'on', name: 'W', link: 'https://claude.ai/code/s' },
    });
    expect(readRemoteControlView({ state: { status: 'connecting', name: 'W', link: 'file:///x' } })).toEqual({
      state: { status: 'connecting', name: 'W' },
    });
    expect(readRemoteControlView({ state: null })).toEqual({ state: null });
  });

  it('keeps a well-formed error, and drops a malformed one', () => {
    expect(readRemoteControlView({ state: null, error: { during: 'dropped', reason: 'gone' } })).toEqual({
      state: null,
      error: { during: 'dropped', reason: 'gone' },
    });
    expect(readRemoteControlView({ state: null, error: { during: 'sometime', reason: 'x' } })).toEqual({ state: null });
  });

  it('is null for what is not a view', () => {
    expect(readRemoteControlView(null)).toBeNull();
    expect(readRemoteControlView({ state: { status: 'maybe', name: 'W' } })).toBeNull();
    expect(readRemoteControlView({ state: { status: 'on', name: '' } })).toBeNull();
    expect(readRemoteControlView({ state: 'on' })).toBeNull();
  });
});
