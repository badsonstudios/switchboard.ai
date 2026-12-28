// The board's colours can be read, in every shipped theme (issue 2144).
//
// `pm-board.css` gives an item's tone two values: a fill, and an ink for words
// and thin marks. The inks of the states are measured in `tokens.drift.test`;
// the two that are MIXED here (review and pull request) are measured here, on
// every surface the row and the board put them on. The file is read, so a
// different mix is a different measurement.
import { describe, expect, it } from 'vitest';
import fs from 'fs';
import path from 'path';
import { ACCENTS } from '../../../shared/accents';
import { contrast } from '../../../shared/note-colour-math';
import { builtinThemes } from './builtin-themes';

const read = (f: string): string => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n');
const tokensCss = read('tokens.css');
const boardCss = read('pm-board.css');

function declared(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  expect(start, selector).toBeGreaterThan(-1);
  const text = css.slice(css.indexOf('{', start), css.indexOf('\n}', start));
  return Object.fromEntries([...text.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)].map((m) => [m[1], m[2].trim()]));
}
const semantic = declared(tokensCss, ':root {\n  /* status machine');
const preset: Record<string, Record<string, string>> = {
  nordic: declared(tokensCss, ":root,\n:root[data-theme='nordic']"),
  daylight: declared(tokensCss, ":root[data-theme='daylight']"),
};
const own = declared(boardCss, ':root {');

const ch = (hex: string): number[] => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16));
const mix = (a: string, b: string, share: number): string =>
  '#' + ch(a).map((v, i) => Math.round(v * share + ch(b)[i] * (1 - share)).toString(16).padStart(2, '0')).join('');

/** what a token comes to in a theme: a colour, `var(--x)`, or a mix of two */
function paint(value: string, t: Record<string, string>): string {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const ref = /^var\((--[a-z0-9-]+)\)$/.exec(value);
  if (ref) return paint(t[ref[1]], t);
  const m = /^color-mix\(in srgb, (var\([^)]+\)) (\d+)%, (var\([^)]+\))\)$/.exec(value);
  expect(m, `cannot read ${value}`).not.toBeNull();
  return mix(paint(m![1], t), paint(m![3], t), Number(m![2]) / 100);
}

/** tone -> its fill and its ink, as the stylesheet says */
const TONES = ['working', 'review', 'pr', 'done', 'needs', 'failed'].map((tone) => {
  const d = declared(boardCss, `[data-tone='${tone}'] {`);
  return [tone, d['--tone'], d['--tone-ink']] as const;
});

describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s', (_id, theme) => {
  const t = { ...semantic, ...preset[theme.base], ...theme.tokens, ...own };
  // the row (on its card, and under the PM tint) and the board's own surfaces
  const surfaces = ['--rail-card', '--panel', '--panel2', '--card-bg'].filter((s) => t[s]);
  const accent = paint(own['--pm-accent'], t);

  it.each(TONES)('%s: its word reads on every surface, on its own chip, and on the PM tint', (_tone, fill, ink) => {
    expect(surfaces.length).toBeGreaterThanOrEqual(3);
    for (const s of surfaces) {
      const at = paint(t[s], t);
      const word = paint(ink, t);
      expect(contrast(word, at), `${ink} on ${s}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(word, mix(paint(fill, t), at, 0.14)), `${ink} on its chip over ${s}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(word, mix(accent, at, 0.08)), `${ink} on the PM tint over ${s}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('a bar’s segments are seen against its track', () => {
    for (const [tone, , ink] of TONES) expect(contrast(paint(ink, t), paint(t['--chip'], t)), tone).toBeGreaterThanOrEqual(3);
  });

  it('the PM tag’s word reads on its fill', () => {
    expect(contrast(paint(t['--accent-ink-on-fill'], t), accent)).toBeGreaterThanOrEqual(4.5);
  });
});

// A worker session's row wears the item's stage in its own colour, and while the
// session works the row is FILLED with the session's colour (the default look,
// `tokens.css` "3 · FILL"). The word has to read there too. Done and Failed are
// plain text there, and "working" is the blue every working row has.
describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s: a stage’s word on a working row', (_id, theme) => {
  const t = { ...semantic, ...preset[theme.base], ...theme.tokens, ...own };
  it.each(TONES.filter(([tone]) => ['review', 'pr', 'needs'].includes(tone)))('%s', (_tone, _fill, ink) => {
    const share = Number(/\[data-working-look='fill'\][^{]*\{\s*background: color-mix\(in srgb, var\(--work-accent\) (\d+)%/.exec(tokensCss)![1]) / 100;
    for (const a of ACCENTS) {
      expect(contrast(paint(ink, t), mix(a.value, paint(t['--rail-card'], t), share)), `${ink} on ${a.name}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

// A project's heading in the Sessions list is washed with the project's colour, and
// a PM's row has a badge (issue 2354). Their words are measured on what they stand on.
describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s: a project’s heading and a PM’s row', (_id, theme) => {
  const t = { ...semantic, ...preset[theme.base], ...theme.tokens, ...own };
  const rowCss = read('project-row.css');
  const card = paint(t['--rail-card'], t);
  const wash = Number(/^const WASH = (\d+);$/m.exec(fs.readFileSync(path.join(__dirname, '../components/ProjectCard.tsx'), 'utf8'))![1]) / 100;
  const quiet = paint(/--project-quiet: ([^;]+);/.exec(rowCss)![1], t);
  const inText = Number(/\[data-tone\] \{\s*color: color-mix\(in srgb, var\(--tone-ink\) (\d+)%, var\(--text\)\)/.exec(rowCss)![1]) / 100;

  it.each(ACCENTS.map((a) => [a.name, a.value] as const))('the heading’s words read on %s', (_name, colour) => {
    const at = mix(colour, card, wash);
    expect(contrast(paint(t['--text'], t), at), 'the name').toBeGreaterThanOrEqual(4.5);
    expect(contrast(quiet, at), 'how it stands').toBeGreaterThanOrEqual(4.5);
    for (const [tone, , ink] of TONES) expect(contrast(mix(paint(ink, t), paint(t['--text'], t), inText), at), `folded: ${tone}`).toBeGreaterThanOrEqual(4.5);
  });

  it('the badge’s word reads, also on that of a PM that has not started, and the branch does', () => {
    const word = paint(t['--accent-ink-on-fill'], t);
    const badge = paint(t['--pm-badge'], t);
    const share = Number(/data-pm-not-started\] > \.pm-tag \{\s*background: color-mix\(in srgb, var\(--pm-badge\) (\d+)%/.exec(rowCss)![1]) / 100;
    expect(contrast(word, badge)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(word, mix(badge, card, share))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(paint(t['--muted'], t), card), 'the branch').toBeGreaterThanOrEqual(4.5);
  });
});
