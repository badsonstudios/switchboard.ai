import { describe, it, expect } from 'vitest';
import { SESSION_NOTE_MAX, cleanNoteText, idleNoteSettingsOf, sanitizeNote } from './session-note';

describe('cleanNoteText (#1544)', () => {
  it('makes one line: breaks and tabs become single spaces, ends trimmed', () => {
    expect(cleanNoteText(' a\r\n\tb   c \n')).toBe('a b c');
  });

  it('drops other control characters', () => {
    const bell = String.fromCodePoint(7);
    const c1 = String.fromCodePoint(0x9b);
    expect(cleanNoteText(`a${bell}b${c1}c`)).toBe('abc');
  });

  it('answers empty for nothing but whitespace, and for a non-string', () => {
    expect(cleanNoteText('  \n ')).toBe('');
    expect(cleanNoteText(undefined)).toBe('');
    expect(cleanNoteText(12)).toBe('');
  });

  it('caps by code point, never splitting an emoji', () => {
    const emoji = String.fromCodePoint(0x1f4dd);
    const out = cleanNoteText('a'.repeat(SESSION_NOTE_MAX - 1) + emoji + 'zzz');
    expect(Array.from(out)).toHaveLength(SESSION_NOTE_MAX);
    expect(out.endsWith(emoji)).toBe(true);
  });

  it('keeps markup as literal text (it is drawn as plain text, never parsed)', () => {
    expect(cleanNoteText('<b>hi</b> **x**')).toBe('<b>hi</b> **x**');
  });
});

describe('sanitizeNote', () => {
  it('keeps a good note', () => {
    const n = { text: 'Need a PR review', by: 'ai', at: '2026-11-06T10:00:00.000Z' };
    expect(sanitizeNote(n)).toEqual(n);
  });

  it('drops a note with no usable text, or one that is not an object', () => {
    expect(sanitizeNote({ text: '  ', by: 'user', at: '2026-11-06T10:00:00.000Z' })).toBeUndefined();
    expect(sanitizeNote('hello')).toBeUndefined();
    expect(sanitizeNote(null)).toBeUndefined();
  });

  it('reads an unknown author as the user, and a bad time as now', () => {
    const before = Date.now();
    const n = sanitizeNote({ text: 'x'.repeat(300), by: 'robot', at: 'yesterday' })!;
    expect(n.text).toBe('x'.repeat(SESSION_NOTE_MAX));
    expect(n.by).toBe('user');
    expect(Date.parse(n.at)).toBeGreaterThanOrEqual(before);
  });
});

describe('the automatic idle note marker (#1618)', () => {
  const base = { text: 'Left off on tests', by: 'ai', at: '2026-12-12T10:00:00.000Z' };

  it('is kept on an AI note with a sane figure', () => {
    expect(sanitizeNote({ ...base, auto: { idleMinutes: 60 } })).toEqual({ ...base, auto: { idleMinutes: 60 } });
  });

  it('is dropped from a user note, and when the figure is not a positive whole number', () => {
    expect(sanitizeNote({ ...base, by: 'user', auto: { idleMinutes: 60 } })).toEqual({ ...base, by: 'user' });
    for (const bad of [0, -5, 1.5, '60', null, 1e9]) {
      expect(sanitizeNote({ ...base, auto: { idleMinutes: bad } })).toEqual(base);
    }
    expect(sanitizeNote({ ...base, auto: 'yes' })).toEqual(base);
  });
});

describe('idleNoteSettingsOf (#1618)', () => {
  it('defaults to on at an hour', () => {
    expect(idleNoteSettingsOf(undefined)).toEqual({ on: true, minutes: 60 });
    expect(idleNoteSettingsOf('junk')).toEqual({ on: true, minutes: 60 });
  });

  it('only a real boolean moves the switch; the minutes are rounded and clamped', () => {
    expect(idleNoteSettingsOf({ on: 'no', minutes: 30 })).toEqual({ on: true, minutes: 30 });
    expect(idleNoteSettingsOf({ on: false, minutes: 29.6 })).toEqual({ on: false, minutes: 30 });
    expect(idleNoteSettingsOf({ minutes: 0 })).toEqual({ on: true, minutes: 5 });
    expect(idleNoteSettingsOf({ minutes: 1e9 })).toEqual({ on: true, minutes: 1440 });
    expect(idleNoteSettingsOf({ minutes: Number.NaN })).toEqual({ on: true, minutes: 60 });
  });

  it('keeps what a partial request does not name', () => {
    expect(idleNoteSettingsOf({ on: false }, { on: true, minutes: 90 })).toEqual({ on: false, minutes: 90 });
  });
});
