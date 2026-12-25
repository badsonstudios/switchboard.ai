// The two looks of the Sessions list with no boxes (issue 2198), read off
// their stylesheet: Boxed cannot be touched by it, and what is written on the
// band behind the open session and under the pointer can be read, in every
// shipped theme.
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { contrast } from '../../../shared/note-colour-math';
import { builtinThemes } from './builtin-themes';

const read = (f: string): string => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const css = read('list-look.css');
const tokensCss = read('tokens.css');
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');

/** split at the top level: `:is(a, b)` is one selector */
function selectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let at = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === '(') depth++;
    else if (list[i] === ')') depth--;
    else if (list[i] === ',' && depth === 0) {
      out.push(list.slice(at, i));
      at = i + 1;
    }
  }
  return [...out, list.slice(at)].map((s) => s.trim());
}
const all = [...bare.matchAll(/(^|[{}])\s*([^{}@]+?)\s*\{/g)].flatMap((m) => selectors(m[2])).filter((s) => !/^(from|to|[\d%, ]+)$/.test(s));

/** things only the two looks draw */
const OWN = /\.(need-mark|need-shape|need-sign|worker-ring|away-glyph|branch-glyph)\b|^\[data-row-notch\]$/;

describe('list-look.css', () => {
  it('has a rule for nothing the Boxed look draws', () => {
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((s) => !s.includes('[data-plain-list') && !OWN.test(s))).toEqual([]);
  });

  it('is loaded after tokens.css, some of whose rules it undoes with the same weight', () => {
    const main = read('../main.tsx');
    const at = (f: string): number => main.indexOf(`import './theme/${f}';`);
    expect(at('tokens.css')).toBeGreaterThan(-1);
    expect(at('list-look.css')).toBeGreaterThan(at('tokens.css'));
  });

  it('writes no colour of its own', () => {
    expect(bare.match(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/gi)).toBeNull();
  });

  it('lets a state word go on to a second line, and cuts only the name of a stage', () => {
    expect(bare).toMatch(/\[data-plain-list\] \[data-rail-state\] \{[^}]*min-inline-size: 0;[^}]*white-space: normal;/);
    expect(bare).toMatch(/\[data-rail-state\]\[data-stage\] \{\s*overflow: hidden;\s*text-overflow: ellipsis;\s*white-space: nowrap;/);
  });

  it('draws what a drag says: the row in flight is pale, the group it would land in has a line', () => {
    expect(bare).toMatch(/:is\(\.rail-row, \[data-project-worktree\]\)\[data-dragging='true'\] > \* \{\s*opacity: 0\.4;/);
    expect(bare).toMatch(/\[data-group-card\]\[data-drop-target='true'\] > \.rail-head \{\s*box-shadow: inset 0 -2px 0 /);
  });

  it('switches off everything that moves, for whoever asked for less movement', () => {
    const reduced = bare.slice(bare.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain("[data-need-mark='approval']");
    expect(reduced).toContain('.worker-ring');
  });
});

function declared(from: string, selector: string): Record<string, string> {
  const start = from.indexOf(selector);
  expect(start, selector).toBeGreaterThan(-1);
  const text = from.slice(from.indexOf('{', start), from.indexOf('\n}', start));
  return Object.fromEntries([...text.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)].map((m) => [m[1], m[2].trim()]));
}
const semantic = declared(tokensCss, ':root {\n  /* status machine');
const preset: Record<string, Record<string, string>> = {
  nordic: declared(tokensCss, ":root,\n:root[data-theme='nordic']"),
  daylight: declared(tokensCss, ":root[data-theme='daylight']"),
};
const own = declared(css, '[data-plain-list] {');

const ch = (hex: string): number[] => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16));
const mix = (a: string, b: string, share: number): string =>
  '#' + ch(a).map((v, i) => Math.round(v * share + ch(b)[i] * (1 - share)).toString(16).padStart(2, '0')).join('');
function paint(value: string, t: Record<string, string>): string {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(value);
  if (ref) return paint(t[ref[1]], t);
  const m = /^color-mix\(in srgb, (var\([^)]+\)) (\d+)%, (var\([^)]+\))\)$/.exec(value);
  expect(m, `cannot read ${value}`).not.toBeNull();
  return mix(paint(m![1], t), paint(m![3], t), Number(m![2]) / 100);
}

/** the state words' share of their own ink on the band, as the stylesheet mixes it */
const wordShare = Number(/color: color-mix\(in srgb, var\(--word\) (\d+)%, var\(--text\)\);/.exec(css)![1]) / 100;
/** the band of the beat after a jump */
const flashShare = Number(/\[data-flash='true'\] \{\n {2}background: color-mix\(in srgb, var\(--text\) (\d+)%, var\(--rail-card\)\);/.exec(css)![1]) / 100;
const INKS = ['working', 'waiting', 'needs-input', 'needs-permission', 'done', 'crashed'];

describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s', (_id, theme) => {
  const t = { ...semantic, ...preset[theme.base], ...theme.tokens, ...own };
  const card = paint('var(--rail-card)', t);
  const canvas = paint('var(--rail-canvas)', t);
  const text = paint('var(--text)', t);
  const sel = paint(own['--look-sel'], t);
  const inks = INKS.filter((i) => t[`--status-${i}-ink`]).map((i) => paint(`var(--status-${i}-ink)`, t));

  it('a name reads on the card, on the open band and on the band of a jump', () => {
    for (const bg of [card, canvas, sel, mix(text, card, flashShare)]) expect(contrast(text, bg)).toBeGreaterThanOrEqual(4.5);
  });

  it('a state word reads at rest, and mixed for the open band', () => {
    expect(inks.length).toBeGreaterThanOrEqual(5);
    for (const ink of inks) {
      expect(contrast(ink, card)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(ink, canvas)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(mix(ink, text, wordShare), sel)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the muted lines read on the card and in a group below it', () => {
    for (const bg of [card, canvas]) expect(contrast(paint('var(--muted)', t), bg)).toBeGreaterThanOrEqual(4.5);
  });
});
