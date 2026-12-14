import { describe, it, expect } from 'vitest';
import { pseudolocalize, pseudolocalizeResource } from './pseudo';
import en from './locales/en.json';

function leafStrings(node: unknown, acc: string[] = []): string[] {
  if (typeof node === 'string') acc.push(node);
  else if (typeof node === 'object' && node !== null) {
    for (const v of Object.values(node)) leafStrings(v, acc);
  }
  return acc;
}

describe('pseudolocalize', () => {
  it('wraps and mangles plain text', () => {
    const out = pseudolocalize('Session done');
    expect(out.startsWith('⟦')).toBe(true);
    expect(out.endsWith('⟧')).toBe(true);
    expect(out).not.toContain('Session');
  });

  it('preserves ICU argument blocks verbatim', () => {
    const out = pseudolocalize('theme: {theme} of {count, number}');
    expect(out).toContain('{theme}');
    expect(out).toContain('{count, number}');
  });

  it('keeps a <Trans> component tag, which the component is found by (issue 1901)', () => {
    const out = pseudolocalize('Made by <maker/>, {when}; <0>see</0> and <link>more</link>');
    expect(out).toContain('<maker/>');
    expect(out).toContain('<0>');
    expect(out).toContain('</0>');
    expect(out).toContain('<link>');
    expect(out).toContain('</link>');
    expect(out).toContain('{when}');
    // the words around them are still mangled
    expect(out).not.toContain('Made');
    expect(out).not.toContain('see');
    // a `<` that opens no tag is text
    expect(pseudolocalize('<{count}m')).toBe('⟦<{count}ɱ⟧');
  });

  it('mangles EVERY leaf string of the real en.json (the done-when)', () => {
    const pseudo = pseudolocalizeResource(en);
    const before = leafStrings(en);
    const after = leafStrings(pseudo);
    expect(after).toHaveLength(before.length);
    for (const s of after) {
      expect(s.startsWith('⟦')).toBe(true);
      expect(s.endsWith('⟧')).toBe(true);
    }
    // and none survive unmangled
    for (let i = 0; i < before.length; i++) {
      expect(after[i]).not.toBe(before[i]);
    }
  });
});
