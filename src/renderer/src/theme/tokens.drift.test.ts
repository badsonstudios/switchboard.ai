// The tests that keep "a theme is a token map" true after this commit
// (P2-E15-05, §5.20).
//
// Three things are asserted, and each one guards a different way this decays:
//  1. DRIFT — tokens.css and theme/tokens.ts name the same tokens. An
//     enumerable list that silently misses a token is worse than no list: the
//     future theme editor would show 41 of 42 swatches and nobody would notice
//     which one it can't reach.
//  2. COVERAGE — a theme that makes a contrast CLAIM defines every themeable
//     token. One that inherits half its palette is a contrast theme by luck.
//  3. CONTRAST — the ratios that make those themes accessibility rather than
//     decoration, computed from the files themselves. §5.20 calls high-contrast
//     an accessibility feature; this is what makes the claim checkable, and it
//     is what stops the softer variant drifting into a merely dimmer one.
//
// Every rule below is applied to the themes as DATA, never to one hard-coded
// import: theme #4 arrived after these tests were written and met all of them
// without a line being added here.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  SEMANTIC_TOKENS,
  THEME_MAP_TOKENS,
  THEME_TOKENS,
  TOKEN_GROUPS,
  tokensOfKind,
} from './tokens';
import { builtinThemes } from './builtin-themes';
// the status ramp and the var() pair a component paints it with (#221): the
// pill's ratio is measured for the pair the app really substitutes, not for one
// spelled out again here
import { ROLLUP_TOKEN, statusVars, STATUS_TOKENS, WAIT_TOKEN, WAIT_WASH, type StatusToken } from '../lib/rail-view';
import { hueOf, isReservedColor, RESERVED_HUE_TO } from '../../../shared/reserved-hue';
// #946: the §5.11 palette's other home. See the drift assertion further down.
import { ACCENTS } from '../../../shared/accents';
import { GROUP_PALETTE } from '../../../shared/group-palette';
// #1599: with group colours off, a group you made is drawn in the theme's
// `--group-frame` grey; every check that holds a palette colour holds it too
const NEUTRAL = 'neutral (group colours off)';
// #1326: the one place a catalog id becomes its icon ink's token name
import { aiInk, aiInkToken } from '../lib/ai-ink';
// E43: which file wears which symbol, and in which of the inks measured below
import { YOUR_MIX } from '../lib/file-symbols';

const cssPath = path.join(__dirname, 'tokens.css');
// normalized: a selector spanning two lines would never match against CRLF.
// `.gitattributes` pins checkouts to LF (#280); this stays as cheap insurance
// for a working copy that predates it.
const css = fs.readFileSync(cssPath, 'utf8').replace(/\r\n/g, '\n');

/** the text of one `<selector> { … }` block, by the selector's exact text */
function block(selector: string): string {
  const start = css.indexOf(selector);
  expect(start, `selector not found in tokens.css: ${selector}`).toBeGreaterThan(-1);
  // ...and found ONCE. This is a substring lookup, so a selector that also
  // appears inside a grouped selector list resolves to whichever comes first in
  // the file and every ratio below it measures a rule the browser applies to
  // something else — silently. `.urgency-lamp[data-lit='true'] {` was one edit
  // away from being exactly that (#267), which is why the group in tokens.css
  // leads with it.
  expect(
    css.split(selector).length - 1,
    `selector matches more than one rule in tokens.css — reword the lookup or the ` +
      `grouped selector it collides with: ${selector}`
  ).toBe(1);
  const open = css.indexOf('{', start);
  const close = css.indexOf('\n}', open);
  return css.slice(open, close);
}

/** custom-property names DECLARED in a block (not the ones it references) */
function declaredTokens(text: string): string[] {
  return [...text.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gim)].map((m) => m[1]);
}

/** the same declarations, with their VALUES — what a theme inherits */
function declaredValues(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/gim)) out[m[1]] = m[2].trim();
  return out;
}

/** the one neutral ink a word writes on an accent field (#269; the §5.11 badge
 *  that introduced it was removed in #1433) */
const ACCENT_INK = '--accent-ink-on-fill';

const nordic = declaredTokens(block(":root,\n:root[data-theme='nordic']"));
const daylight = declaredTokens(block(":root[data-theme='daylight']"));
describe('themeable token list', () => {
  it('matches the nordic preset in tokens.css exactly', () => {
    expect([...THEME_MAP_TOKENS].sort()).toEqual([...nordic].sort());
  });

  it('is declared identically by both built-in presets', () => {
    // a token one preset forgets renders as the OTHER theme's value, which is
    // how a light theme ends up with one dark surface
    expect([...daylight].sort()).toEqual([...nordic].sort());
  });

  it('lists only semantic tokens tokens.css actually declares', () => {
    const semantic = declaredTokens(block(':root {\n  /* status machine'));
    for (const token of SEMANTIC_TOKENS) expect(semantic).toContain(token);
  });

  it('leaves session accents, type and metrics out of a theme (§5.20)', () => {
    // identity survives a theme switch — a theme that could repaint accents
    // would change what a session IS, not how the app looks. Read from the
    // FILE rather than matched by a pattern spelled here: a hand-rolled regex
    // is this test writing its own copy of the rule.
    const semantic = declaredTokens(block(':root {\n  /* status machine'));
    const identity = semantic.filter((t) => !SEMANTIC_TOKENS.includes(t));
    expect(identity.length, 'nothing left for a theme to leave alone').toBeGreaterThan(0);
    for (const token of identity) {
      expect(THEME_TOKENS, `${token} must not be themeable`).not.toContain(token);
    }
  });

  it('leaves the derived layer-3 tokens out of a theme', () => {
    // overriding one is how you get a card that disagrees with its own panel
    for (const token of declaredTokens(block(':root {\n  --card-bg'))) {
      expect(THEME_TOKENS, `${token} is derived — not themeable`).not.toContain(token);
    }
  });

  it('has no duplicate token across groups', () => {
    expect(new Set(THEME_TOKENS).size).toBe(THEME_TOKENS.length);
  });

  it('gives every group a value kind', () => {
    for (const g of TOKEN_GROUPS) expect(['color', 'shadow']).toContain(g.kind);
  });
});

/**
 * The themes that make a CONTRAST CLAIM, and are therefore held to it.
 *
 * They must be complete: a contrast theme that inherits half its palette from
 * the nordic preset is a contrast theme by luck. That rule is deliberately NOT
 * applied to every theme — §5.20 promises the ten-token tweaker too, and a
 * small overlay is a legitimate theme. It is the claim that brings the duty.
 */
const CONTRAST_THEMES = ['high-contrast', 'soft-contrast'];

describe.each(CONTRAST_THEMES)('%s is data, and complete', (id) => {
  const tokens = builtinThemes.find((t) => t.id === id)!.tokens;

  it('defines every themeable token', () => {
    expect(Object.keys(tokens).sort()).toEqual([...THEME_TOKENS].sort());
  });

  it('sets no token the applier would drop', () => {
    for (const name of Object.keys(tokens)) expect(THEME_TOKENS).toContain(name);
  });
});

// Applied to EVERY built-in map, not just today's one JSON: the whole point of
// this item is that theme #4 is a file somebody drops in, and a rule enforced
// against a hard-coded import is a rule the next theme never meets.
const mapped = builtinThemes.filter((t) => Object.keys(t.tokens).length > 0);

describe.each(mapped.map((t) => [t.id, t.tokens] as const))('%s: token values', (id, tokens) => {
  it('never says "none" for a shadow', () => {
    // `none` is a whole-property keyword, not a list item: at the call sites
    // that concatenate (`0 0 0 2px <accent>, var(--group-lift)` in the rail)
    // it makes the declaration invalid and the browser drops the LOT — so the
    // theme that most needs the drop-target ring is the one that loses it. A
    // transparent shadow is how a theme says "no lift".
    for (const token of tokensOfKind('shadow')) {
      if (tokens[token] === undefined) continue; // an overlay may inherit it
      expect(tokens[token], `${id} ${token} must be a shadow, not "none"`).not.toBe('none');
    }
  });

  it('gives every color token something a browser reads as a color', () => {
    // Deliberately conservative — it rejects valid CSS (`white`,
    // `transparent`, `currentColor`) and would accept a malformed `#12345`.
    // It is a smell test over OUR files, not a CSS parser; a theme arriving
    // from outside the bundle needs real validation in applyTheme, which is
    // what the token kinds are the hook for.
    for (const token of tokensOfKind('color')) {
      if (tokens[token] === undefined) continue;
      expect(tokens[token], `${id} ${token}`).toMatch(
        /^(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|color-mix\()/i
      );
    }
  });
});

// --- WCAG contrast, computed from the file ---------------------------------

function luminance(hex: string): number {
  const n = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  const [hi, lo] = x > y ? [x, y] : [y, x];
  return (hi + 0.05) / (lo + 0.05);
}

/** [ink, surface, minimum] — AAA (7:1) for body text, AA (4.5:1) for
 *  secondary ink, 1.4.11's 3:1 for the edges that carry structure. */
const PAIRS: Array<[string, string, number]> = [
  ['--text', '--bg', 7],
  ['--text', '--panel', 7],
  ['--text', '--panel2', 7],
  ['--text', '--chip', 7],
  ['--term', '--bg', 7],
  ['--muted', '--panel', 7],
  ['--faint', '--panel', 4.5],
  // the urgency strip (E9-04) is the first surface to put secondary ink on
  // --panel2, and it is a functional readout rather than chrome
  ['--muted', '--panel2', 7],
  ['--faint', '--panel2', 4.5],
  ['--border', '--panel', 3],
  // `--group-frame` used to be here, against `--bg` only and for these two
  // themes only. It moved to "the container frame reads against every surface
  // it borders" below (#648), which is strictly stronger: all six surfaces the
  // edge actually touches, in all four themes. Leaving a weaker copy here
  // would be a second place to fix when the frame moves.
  ['--rail-divider', '--rail-card', 3],
  ['--rail-close', '--rail-card', 4.5],
  ['--rail-close-hover', '--rail-card', 4.5],
  ['--auto-ink', '--rail-card', 4.5],
  ['--status-working-ink', '--rail-card', 4.5],
  ['--status-needs-input-ink', '--rail-card', 4.5],
  ['--status-needs-permission-ink', '--rail-card', 4.5],
  ['--status-idle-ink', '--rail-card', 4.5],
  ['--status-done-ink', '--rail-card', 4.5],
  ['--status-crashed-ink', '--rail-card', 4.5],
  // the events drawer's tab (P2-E14-01) tints its edge with the queue's hottest
  // kind and its notice dot with `--status-working-ink`. Both are non-text
  // objects that carry meaning, so 1.4.11's 3:1 — and against `--panel`, which
  // is the tab's own background. The RAW `--status-*` hues are one set of
  // values for every theme and measure 1.9–2.5:1 here, which is exactly why the
  // tab uses the per-theme inks; these lines are what keeps it that way.
  ['--status-working-ink', '--panel', 3],
  ['--status-needs-input-ink', '--panel', 3],
  ['--status-needs-permission-ink', '--panel', 3],
  ['--status-done-ink', '--panel', 3],
  ['--status-crashed-ink', '--panel', 3],
  ['--link', '--panel', 4.5],
  ['--subagent', '--panel', 4.5],
  ['--diff-added', '--panel', 4.5],
  ['--diff-removed', '--panel', 4.5],
  ['--btn-primary-text', '--btn-primary-bg', 4.5],
  ['--btn-secondary-text', '--btn-secondary-bg', 4.5],
];

// Both contrast themes, same bars. `soft-contrast` is the comfort variant —
// pure white and pure black pulled back a step because the hard one glares —
// and holding it to the identical thresholds is what stops "softer" drifting
// into "worse": body text measures 15:1 against high contrast's 21:1, and both
// are AAA.
describe.each(CONTRAST_THEMES)('%s is accessibility, not decoration', (id) => {
  const tokens = builtinThemes.find((t) => t.id === id)!.tokens;

  it.each(PAIRS)('%s on %s clears %s:1', (ink, surface, min) => {
    // luminance() reads 6-digit hex only; without this the failure would read
    // "expected NaN to be >= 7" and say nothing about which value is wrong
    for (const token of [ink, surface]) {
      expect(tokens[token], `${token} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(ratio(tokens[ink], tokens[surface])).toBeGreaterThanOrEqual(min);
  });
});

// --- Text on a FILLED surface, in EVERY shipped theme (#206) ----------------
//
// The bars above are a promise the two contrast themes make about themselves.
// This one is different in kind: a legibility FLOOR that holds for nordic and
// daylight too, because a banner nobody can read is not a "less accessible"
// banner, it is a warning that did not arrive. It is what the drift test could
// not catch before — the list of pairs was global, so a token that resolves to
// white on one preset and near-black on another (which is exactly what `--bar`
// does) sailed through: the preflight banner shipped at ~2.5:1 on daylight.
//
// Deliberately NOT the whole PAIRS list applied to all four themes: nordic and
// daylight make no contrast CLAIM (daylight's --faint on --panel is 2.8:1 by
// design, a hairline hint rather than text), and inventing that claim here
// would be this test rewriting the design instead of guarding it.

/** what a theme actually paints: its base preset, plus its own overrides */
const preset: Record<string, Record<string, string>> = {
  nordic: declaredValues(block(":root,\n:root[data-theme='nordic']")),
  daylight: declaredValues(block(":root[data-theme='daylight']")),
};
const semanticDefaults = declaredValues(block(':root {\n  /* status machine'));
function resolved(theme: (typeof builtinThemes)[number]): Record<string, string> {
  return { ...semanticDefaults, ...preset[theme.base], ...theme.tokens };
}

// --- The two filled BUTTONS, in EVERY shipped theme (#1471) ----------------
//
// Unlike the PAIRS above this IS a claim nordic and daylight make: a filled
// button's label is its whole reason to exist, so its words clear AA
// everywhere. And the question bar puts the secondary (blue, Next question)
// right beside the primary (green, Send answer), so the two fills must differ
// in LIGHTNESS too: §5.32's colour-blind rule, never hue alone. The issue's
// example blue, #1f6feb, measures 1.00 against the default green — the same
// grey — which is the defect this floor exists to catch.
const SECONDARY_VS_PRIMARY_MIN = 1.3;
describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s: filled buttons', (id, theme) => {
  const tokens = resolved(theme);

  it.each([
    ['--btn-primary-text', '--btn-primary-bg'],
    ['--btn-secondary-text', '--btn-secondary-bg'],
  ])('%s on %s clears 4.5:1', (ink, fill) => {
    for (const token of [ink, fill]) {
      expect(tokens[token], `${id} ${token} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(ratio(tokens[ink], tokens[fill]), `${id}: ${tokens[ink]} on ${tokens[fill]}`).toBeGreaterThanOrEqual(
      4.5
    );
  });

  it('keeps the secondary fill a different lightness from the primary', () => {
    const [secondary, primary] = [tokens['--btn-secondary-bg'], tokens['--btn-primary-bg']];
    expect(
      ratio(secondary, primary),
      `${id}: ${secondary} against ${primary} reads as one grey`
    ).toBeGreaterThanOrEqual(SECONDARY_VS_PRIMARY_MIN);
  });
});

// --- The sticky note's ink on its paper, in EVERY shipped theme (#1544) -----
//
// The note is the same paper in every theme, so its words are measured against
// the paper and nothing else: AAA for the note's text, AA for the author line
// and the AI label, 3:1 for the AI edge (a non-text object carrying meaning).
describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s: the session note', (id, theme) => {
  const tokens = resolved(theme);
  it.each([
    ['--note-ink', 7],
    ['--note-ink-muted', 4.5],
    ['--note-ai-ink', 4.5],
    ['--note-ai', 3],
  ] as const)('%s on --note-paper clears %s:1', (ink, min) => {
    expect(ratio(tokens[ink], tokens['--note-paper']), `${id}: ${tokens[ink]} on paper`).toBeGreaterThanOrEqual(min);
  });
});

// #717: the prompt's landmark colours. The rule above it and the prompt's
// edge are a non-text object that marks a boundary (1.4.11, 3:1 against the
// panel beside them); the caption is also the colour of the fold arrow and the
// "click to expand" hint INSIDE the prompt, so it is measured on the fill too.
describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s: your prompt (#717)', (id, theme) => {
  const tokens = resolved(theme);
  it('its edge and rule clear 3:1 against the panel', () => {
    expect(ratio(tokens['--prompt-edge'], tokens['--panel']), id).toBeGreaterThanOrEqual(3);
  });
  it('its caption and hint clear 4.5:1 on its fill', () => {
    expect(ratio(tokens['--prompt-cap'], tokens['--prompt-bg']), id).toBeGreaterThanOrEqual(4.5);
  });
  // the "N files attached" marker inside a prompt is 9.5px grey on the fill
  it('the grey text inside it (the attachment marker) clears 4.5:1 on its fill', () => {
    expect(ratio(tokens['--muted'], tokens['--prompt-bg']), id).toBeGreaterThanOrEqual(4.5);
  });
  it('its fill is not a reserved "needs you" hue (#1165)', () => {
    for (const t of ['--prompt-bg', '--prompt-edge', '--prompt-cap']) {
      expect(isReservedColor(tokens[t]), `${id} ${t}`).toBe(false);
    }
  });
});

/** the rules that fill OPAQUELY with a color and write on it, and the floor
 *  each owes. Tinted fills are the same promise measured differently — see
 *  "Text on a TINTED fill" below. */
const FILLED_RULES: Array<[string, number]> = [
  ['.preflight-banner', 4.5],
  // P2-E14-07's corroboration strip. Same pair as the preflight banner, and on
  // the list for the same reason: a warning nobody can read is a warning that
  // did not arrive.
  ['.service-health-banner', 4.5],
  // The conversation's turn boundary (#640). Not a warning — the opposite, a
  // piece of permanent furniture — but it is on this list because it is the
  // first divider in the app that makes a PROMINENCE claim, and the way that
  // claim dies is silently: swap the ink back for `--border` and the rule is
  // 1.30:1 on nordic again, which is the defect #640 was filed over rather than
  // a subtler take on it. AA rather than 1.4.11's 3:1 because the caption is
  // real text (9px). Since #717 the rule is its own colour (`--prompt-edge`),
  // measured at 3:1 against the panel in "your prompt (#717)" above.
  ['.turn-divider', 4.5],
  // Your own prompt (#717): the words on the prompt's own fill.
  ['.feed-prompt', 4.5],
  // The subagent run caption (#788). The turn divider's old neutral ink (the
  // divider took the prompt's colour in #717; this stays `--muted`), and on the
  // list for the turn divider's reason plus one of its own: it is the
  // ONLY place in the app that says which of several concurrent agents is
  // speaking. A caption at 1.3:1 does not degrade to a subtler hint, it
  // degrades to the interleaved-anonymous-run bug this item was filed over.
  ['.agent-divider', 4.5],
  // The events drawer's row at rest (#268). Its de-emphasised twin is in
  // MIXED_RULES below — the pair is on the list together so the "reviewed"
  // step down the neutral ladder is always measured against the step it came
  // from, rather than one of them drifting on its own.
  ['.event-row', 4.5],
];

/**
 * FIND MARKS (#520) — the same measurement, a separate list for one reason:
 * nothing puts these on screen with a `className`.
 *
 * A mark is an ELEMENT the find code creates (`lib/text-marks.ts` writes
 * `<mark data-…-match>`), so the "is applied by a component" scan below — which
 * looks for the class inside a `className=` prop — would fail on a rule that is
 * perfectly live. The attribute IS the selector, and the thing that proves it
 * is applied is `feed-marks.test.ts` / `document-find.test.ts`, which assert on
 * the marked DOM.
 *
 * Held to AA rather than the banners' floor for the same reason they are: a
 * highlight nobody can read is not a subtler highlight, it is the bug #520 was
 * filed over with more colour in it. Both surfaces are on the list because they
 * deliberately share the two token pairs, and a list with one of them on it
 * would let the other drift.
 */
const MARK_RULES: Array<[string, number]> = [
  ['mark[data-feed-match]', 4.5],
  ['mark[data-feed-match-current]', 4.5],
  ['.doc-main mark[data-doc-match]', 4.5],
  ['.doc-main mark[data-doc-match-current]', 4.5],
];

/**
 * The rules whose background is a color-mix of a hue into a surface. Declared
 * up here with FILLED_RULES because the applied-by-a-component scan below
 * reads both — vitest collects describe() bodies lazily so a later const
 * happens to work, but a test file that only runs under one collector is a
 * trap rather than a test.
 *
 * `defaults` names the rule that declares the two placeholders, for the rules
 * that do not declare them themselves: the collapsed row's tint lives on a
 * `[data-needs-you]` variant while `--row-hue` / `--row-ink` are set once on
 * the base rule, which is where the ink-vs-hue roles have to be read from.
 */
interface TintedRule {
  /** the rule's own selector, exactly as tokens.css spells it */
  selector: string;
  /** the ratio it owes */
  min: number;
  /** where `--*-hue` / `--*-ink` are declared, if not in `selector` itself */
  defaults?: string;
}
const TINTED_RULES: TintedRule[] = [
  { selector: '.status-pill', min: 4.5 },
];

/**
 * Rules whose background is a color-mix of two SURFACE tokens (#268).
 *
 * A third shape, and it is here because it is what an `opacity` becomes when
 * you stop using one. TINTED_RULES measures a STATUS HUE washed over a
 * surface, so its reader insists the two placeholders be one ramp position's
 * hue and ink — a de-emphasis has neither, it is one surface pulled part of
 * the way toward the surface behind it, and the ink on top is a neutral.
 *
 * The events drawer's reviewed row is the whole list so far, and it is the
 * case worth writing the reader for: it used to be `opacity: 0.82` on the row,
 * which is not a de-emphasis but a contrast cut applied to every colour at
 * once, and NOTHING in this file could see it. A `color-mix` can be read, so
 * the fill the user actually sees is now a number, and the ink written on it
 * is measured against that number rather than against `--panel2`, which is a
 * surface the reviewed row does not have.
 */
const MIXED_RULES: Array<[selector: string, min: number]> = [
  [".event-row[data-reviewed='true']", 4.5],
];

/** the class a tinted/filled selector is applied by — `.a[data-b]:hover` → `a` */
function classOf(selector: string): string {
  const m = /^\.([a-z0-9-]+)/.exec(selector);
  expect(m, `${selector} must start with a class to be found in a component`).not.toBeNull();
  return m![1];
}

/**
 * The pair, read OUT OF THE STYLESHEET rather than named here.
 *
 * The rule in tokens.css is the thing that ships, so it is the thing measured:
 * swap either var() back for a token that fails — `--bar`, the original bug —
 * and this fails naming it, rather than passing because the tokens it was told
 * to check are still fine and no longer used. Resolved INSIDE the test, not at
 * module scope, so a renamed selector fails one case instead of taking the
 * whole file's collection down with it.
 *
 * `background` and `color` must each be one `var()` — a shorthand or a
 * `background-color:` is a legibility claim this cannot check, so it fails
 * loudly rather than silently measuring nothing.
 */
function pair(selector: string): [ink: string, fill: string] {
  // `${selector} {`, not `selector` — block() looks up by SUBSTRING, so a rule
  // renamed to `.preflight-bannerZ` would still answer to `.preflight-banner`
  // and this would happily measure a rule the component no longer matches
  const rule = block(`${selector} {`);
  const ref = (prop: string): string => {
    const m = new RegExp(`^\\s*${prop}:\\s*var\\((--[a-z0-9-]+)\\)`, 'm').exec(rule);
    expect(m, `${selector} must set ${prop} to one var() to be measured`).not.toBeNull();
    return m![1];
  };
  return [ref('color'), ref('background')];
}

describe('a filled rule is a rule something applies', () => {
  // The stylesheet half is measurable; the half that puts it on screen is a
  // className in a component, and a class nobody applies is a banner rendering
  // with no fill and `--text` ink — every assertion below still green. Scanned
  // across the renderer rather than pinned to App.tsx: which file owns the
  // banner is free to change, "somebody renders it" is not.
  // Components only: a `.test.tsx` asserting on the class is the test agreeing
  // with itself, and the matcher below is loose enough to be fooled by one.
  const tsx = (function read(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return read(p);
      return e.name.endsWith('.tsx') && !e.name.endsWith('.test.tsx')
        ? [fs.readFileSync(p, 'utf8')]
        : [];
    });
  })(path.join(__dirname, '..'));

  it.each([
    ...FILLED_RULES.map(([s]) => s),
    ...TINTED_RULES.map((r) => r.selector),
    ...MIXED_RULES.map(([s]) => s),
  ])('%s is applied by a component', (selector) => {
    // the class name inside a className prop, quoted either way, among other
    // classes, and whether or not it is behind a condition: #222 made the
    // preflight banner's class conditional (`className={spoken ?
    // 'preflight-banner' : undefined}`) so its live region could stay mounted
    // while the fill comes and goes, and a guard that only knew the literal
    // `className="…"` form would have called that "nobody renders it".
    // One line at a time — a className expression wrapped over several is not
    // matched, and would fail with the message below rather than silently.
    // the CLASS, not the whole selector: a tinted rule may be a variant
    // (`.collapsed-row[data-needs-you='true']:hover`) and what a component
    // writes in a className is only the stem (#246)
    const name = classOf(selector);
    const applied = new RegExp(`className=\\{?[^}\\n]*['"\`][^'"\`\\n]*\\b${name}\\b`);
    expect(
      tsx.some((s) => applied.test(s)),
      `nothing in the renderer puts ${name} in a className`
    ).toBe(true);
  });
});

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: words on a filled surface',
  (id, theme) => {
    const tokens = resolved(theme);

    it.each([...FILLED_RULES, ...MARK_RULES])('%s clears %s:1', (selector, min) => {
      const [ink, fill] = pair(selector);
      for (const token of [ink, fill]) {
        expect(tokens[token], `${id} ${token} must be #rrggbb to be measured`).toMatch(
          /^#[0-9a-f]{6}$/i
        );
      }
      expect(
        ratio(tokens[ink], tokens[fill]),
        `${id}: ${ink} on ${fill} (${tokens[ink]} on ${tokens[fill]})`
      ).toBeGreaterThanOrEqual(min);
    });
  }
);

// --- Text on a TINTED fill, in EVERY shipped theme (#221) -------------------
//
// The banner above fills opaquely, so its fill is a token and the pair is two
// lookups. The grid's status pill is the harder half of the same promise: it
// fills with 14% of a status hue over the card header, so the colour behind the
// word EXISTS NOWHERE as a token — it has to be computed the way the browser
// computes it, which is why #206 could report this defect but not measure it.
//
// It is the worst case in the app by size and by exposure: 9.5px, on every card
// header, permanently. Before this it measured 1.7-2.6:1 on daylight (raw hue
// on a tint of itself) and 3.0-4.5:1 on nordic.

/** srgb mix, rounded to 8 bits — what the compositor actually paints */
function mix(a: string, b: string, pct: number): string {
  const ch = (hex: string): number[] => [0, 2, 4].map((i) => parseInt(hex.slice(1 + i, 3 + i), 16));
  return (
    '#' +
    ch(a)
      .map((v, i) => Math.round(v * pct + ch(b)[i] * (1 - pct)))
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

/** a `<prop>: var(--x)` reference in a rule — the custom property, not a value */
function refIn(rule: string, selector: string, prop: string, pattern: string): RegExpExecArray {
  const m = new RegExp(`^\\s*${prop}:\\s*${pattern}`, 'm').exec(rule);
  expect(m, `${selector} must set ${prop} to ${pattern} to be measured`).not.toBeNull();
  return m!;
}

/**
 * What one status's pill actually paints, read OUT OF THE STYLESHEET — same
 * rule as `pair()` and for the same reason: the rule is what ships.
 *
 * The rule names two PLACEHOLDERS a component fills in, so which of them is the
 * ink and which is the hue cannot be assumed — assuming it is what let the
 * first cut of this test pass with `color: var(--pill-hue)`, i.e. with the
 * exact bug #221 is about. The roles come from the rule's own DEFAULTS instead:
 * they have to be ONE ramp position's ink and hue. Put the hue back in the
 * `color` and one declaration would have to be both `--status-idle` and
 * `--status-idle-ink`, so this fails before any ratio is computed. WHICH
 * position the default is stays the rule's business — the pill's is idle
 * because §4 says an unrecognised state reads as quiet rather than as an alarm,
 * and presentStatus asserts that where it is decided (rail-view.test.ts).
 *
 * The component's half — which pair those placeholders actually receive — is
 * the one thing this file cannot see, and is held by StatusPill.test.tsx.
 */
function tinted(
  { selector, defaults }: TintedRule,
  status: StatusToken
): { ink: string; hue: string; pct: number; surface: string } {
  const rule = block(`${selector} {`);
  const inkVar = refIn(rule, selector, 'color', String.raw`var\((--[a-z0-9-]+)\)`)[1];
  const bg = refIn(
    rule,
    selector,
    'background',
    String.raw`color-mix\(in srgb,\s*var\((--[a-z0-9-]+)\)\s*([\d.]+)%,\s*var\((--[a-z0-9-]+)\)\)`
  );
  // the defaults may live on the base rule the variant refines — but they are
  // still READ, never named here, so a swapped pair fails exactly as it does
  // for a rule that declares its own (#246)
  const decl = declaredValues(defaults ? block(`${defaults} {`) : rule);
  const stem = STATUS_TOKENS.find(
    (t) => decl[inkVar] === statusVars(t).ink && decl[bg[1]] === statusVars(t).hue
  );
  expect(
    stem,
    `${selector}: the color and the background must default to ONE ramp position's ink and ` +
      `hue — got ${decl[inkVar]} and ${decl[bg[1]]}, which is not a pair`
  ).toBeDefined();

  const v = statusVars(status);
  const name = (value: string): string => {
    const m = /^var\((--[a-z0-9-]+)\)$/.exec(value);
    expect(m, `statusVars must produce a bare var(), got ${value}`).not.toBeNull();
    return m![1];
  };
  return { ink: name(v.ink), hue: name(v.hue), pct: Number(bg[2]) / 100, surface: bg[3] };
}

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: words on a tinted fill',
  (id, theme) => {
    const tokens = resolved(theme);

    for (const spec of TINTED_RULES) {
      const { selector, min } = spec;
      it.each(STATUS_TOKENS)(`${selector} clears ${min}:1 for %s`, (status) => {
        const t = tinted(spec, status);
        for (const token of [t.hue, t.ink, t.surface]) {
          expect(tokens[token], `${id} ${token} must be #rrggbb to be measured`).toMatch(
            /^#[0-9a-f]{6}$/i
          );
        }
        const fill = mix(tokens[t.hue], tokens[t.surface], t.pct);
        expect(
          ratio(tokens[t.ink], fill),
          `${id}: ${t.ink} on ${t.pct * 100}% ${t.hue} over ${t.surface} ` +
            `(${tokens[t.ink]} on ${fill})`
        ).toBeGreaterThanOrEqual(min);
      });
    }
  }
);

// --- Words on a DE-EMPHASISED fill, in EVERY shipped theme (#268) -----------
//
// The events drawer's reviewed row receded with `opacity: 0.82` on the whole
// row. Group opacity is not a de-emphasis: it fades the text AND the fill
// toward whatever is behind BOTH, so it takes ratio off every colour on the
// row at once — the row's task label went from 4.55:1 to 3.61:1 on nordic —
// and no reader in this file could see it, because an opacity is not a token
// pair. Nor could it be rescued by a bigger number: `--muted` on `--panel2` is
// 4.55:1 at FULL strength on nordic, so the first legal opacity is 0.996.
//
// A `color-mix` of the two surfaces says the same thing and can be read. The
// fill below is byte-identical to what 0.82 composited (`#323846` on nordic),
// so the row does not move; what changed is that the ink on it is a token
// choice — one rung down the neutral ladder — instead of a faded `--text`.

/** what a de-emphasised rule paints: a mix of two SURFACES, and the ink on it */
function mixed(selector: string): { ink: string; top: string; pct: number; under: string } {
  const rule = block(`${selector} {`);
  const ink = refIn(rule, selector, 'color', String.raw`var\((--[a-z0-9-]+)\)`)[1];
  const bg = refIn(
    rule,
    selector,
    'background',
    String.raw`color-mix\(in srgb,\s*var\((--[a-z0-9-]+)\)\s*([\d.]+)%,\s*var\((--[a-z0-9-]+)\)\)`
  );
  return { ink, top: bg[1], pct: Number(bg[2]) / 100, under: bg[3] };
}

describe('a de-emphasised rule recedes from the rule it refines (issue 268)', () => {
  it.each(MIXED_RULES.map(([s]) => s))('%s mixes its OWN surface, not another', (selector) => {
    // The variant has to be the BASE rule's fill pulled toward something else.
    // Mixing a third surface in would make "reviewed" a different box rather
    // than a quieter one, and every ratio below would still pass — it would
    // just be measuring a row nobody recognises. The base rule is on
    // FILLED_RULES, so `pair()` reads its background out of the file too and
    // neither side is spelled here.
    const [baseInk, base] = pair(`.${classOf(selector)}`);
    const m = mixed(selector);
    expect(m.top, `${selector} must recede from ${base}`).toBe(base);
    expect(m.pct, `${selector}: a 100% mix is not a mix`).toBeLessThan(1);
    expect(m.pct, `${selector}: the base surface has to be most of the fill`).toBeGreaterThan(0.5);
    // ...and it has to be a DIFFERENT ink from the rule it refines. Without
    // this the whole file passes with `color: var(--text)` here — i.e. with
    // the de-emphasis gone entirely, which is not an AA failure (it is MORE
    // contrast) and is therefore the one regression no floor can object to.
    // The per-theme block below turns it into the stronger claim: less
    // contrast than the base rule, in every theme.
    expect(
      m.ink,
      `${selector} writes the same ink as the rule it is supposed to recede from`
    ).not.toBe(baseInk);
  });
});

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: words on a de-emphasised fill',
  (id, theme) => {
    const tokens = resolved(theme);

    it.each(MIXED_RULES)('%s clears %s:1', (selector, min) => {
      const m = mixed(selector);
      for (const token of [m.ink, m.top, m.under]) {
        expect(tokens[token], `${id} ${token} must be #rrggbb to be measured`).toMatch(
          /^#[0-9a-f]{6}$/i
        );
      }
      const fill = mix(tokens[m.top], tokens[m.under], m.pct);
      expect(
        ratio(tokens[m.ink], fill),
        `${id}: ${m.ink} on ${m.pct * 100}% ${m.top} over ${m.under} ` +
          `(${tokens[m.ink]} on ${fill})`
      ).toBeGreaterThanOrEqual(min);
      // BOTH DIRECTIONS. The floor above says the quiet row is readable; this
      // says it is still quiet. Measured against the rule it refines rather
      // than against a number, so retuning either ink keeps the relationship
      // honest and only an inversion fails. A "de-emphasis" that has drifted
      // into being the LOUDER of the two clears every floor in this file, and
      // it is the exact way a hand-tuned look dies.
      const [baseInk, base] = pair(`.${classOf(selector)}`);
      expect(
        ratio(tokens[m.ink], fill),
        `${id}: ${selector} is no quieter than ${base} — ${m.ink} on the mix vs ` +
          `${baseInk} on ${base}`
      ).toBeLessThan(ratio(tokens[baseInk], tokens[base]));
    });
  }
);

// --- Status ink as PLAIN text, in EVERY shipped theme (#221) ----------------
//
// The same defect without the tint: the grid wrote the raw hue as 9.5-11px text
// on the card header (--panel2, 1.8:1 for needs-input on daylight) and on the
// workspace behind the cards (--bg). Those sites are inline styles rather than
// a rule — the value they must NOT use again is the hue, and the floor below is
// what makes the -ink they use instead a promise rather than a preference.
// Not "every surface": every surface a status WORD lands on. --panel2 is the
// card header and the vtab bar, --bg the workspace behind the cards, --panel
// and --rail-row-hover the rail row at rest and under the pointer, --chip the
// collapsed row. It is also what keeps the tinted assertion above honest — that
// one has to be told which surface the pill sits on, and a floor that holds on
// all five means a pill that moved has not silently lost its promise.
const STATUS_TEXT_SURFACES = ['--panel2', '--bg', '--panel', '--rail-row-hover', '--chip'];

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: status ink as plain text',
  (id, theme) => {
    const tokens = resolved(theme);

    it.each(
      STATUS_TOKENS.flatMap((s) => STATUS_TEXT_SURFACES.map((f) => [`--status-${s}-ink`, f]))
    )('%s on %s clears 4.5:1', (ink, surface) => {
      for (const token of [ink, surface]) {
        expect(tokens[token], `${id} ${token} must be #rrggbb to be measured`).toMatch(
          /^#[0-9a-f]{6}$/i
        );
      }
      expect(
        ratio(tokens[ink], tokens[surface]),
        `${id}: ${ink} on ${surface} (${tokens[ink]} on ${tokens[surface]})`
      ).toBeGreaterThanOrEqual(4.5);
    });
  }
);

// --- The container frame, against every surface it borders (#648) -----------
//
// `--group-frame` is the app's ONE structural edge: the grid's session windows
// and the rail's group cards share it, because both are "a container holding
// sessions". It is a meaningful non-text object, so WCAG 1.4.11 asks 3:1 of it
// — and until now the only assertion on it was one line in PAIRS, against
// `--bg`, for the two contrast themes. That left the frame unaudited on the
// two presets people actually use, and on five of the six surfaces it touches:
// it was 2.55-2.91:1 against everything INSIDE the card on nordic, and 2.76:1
// against the workspace it is drawn ON on daylight.
//
// A 1px line lives between two colours and has to be seen against both, so the
// list is every surface either side of it: the workspace behind a card
// (`--bg`, `--rail-canvas`), the body inside one (`--panel` = `--card-bg`,
// `--rail-card`, and the auto-group's own tinted fill), the dockview tab strip
// that runs along the top edge inside a session group (`--panel2`), and the
// header strip along the top of an auto-group card (`--auto-head`). Those last
// two are the same shape and both are easy to miss, because "the surface
// inside the frame" sounds like one thing and is two: a card is a strip and a
// body, and the frame touches both.
//
// TWO THINGS ARE NOT ON THE LIST, and the reasons differ:
//
//   - the ACTIVE group's frame, which `.dv-groupview.dv-active-group` repaints
//     in `--link`. A different token making a different promise; folding it in
//     would measure a border this one never draws.
//   - a HAND-MADE group's header strip, which is `color-mix(<the group's
//     colour> 7%, transparent)` over `--rail-card` (`SessionsRail.tsx`). The
//     colour is a user's pick out of a palette the main process persists, so it
//     is runtime data and there is nothing in these files to read. An exemption
//     by necessity rather than by choice, written down because an unstated
//     omission from a list like this is exactly how the frame stayed unaudited
//     on five surfaces in the first place.

const FRAME = '--group-frame';
const FRAME_SURFACES = ['--bg', '--panel', '--panel2', '--rail-canvas', '--rail-card'];

/** the derived surfaces the frame borders — layer-3 `color-mix` tokens */
const FRAME_DERIVED = ['--auto-surface', '--auto-head'];

/**
 * A layer-3 surface whose value is a color-mix of two theme tokens, resolved
 * for one theme — read out of the file rather than spelled here, so a retuned
 * auto-group fill is measured at its new value instead of at this test's
 * memory of the old one.
 *
 * `block()` is called INSIDE rather than at module scope, for `pair()`'s stated
 * reason: a reordered layer-3 block would otherwise throw during COLLECTION and
 * take every case in this file down with it, instead of failing the ones that
 * read it.
 */
function derivedSurface(token: string, id: string, tokens: Record<string, string>): string {
  const layer3 = declaredValues(block(':root {\n  --card-bg'));
  const m =
    /^color-mix\(in srgb,\s*var\((--[a-z0-9-]+)\)\s*([\d.]+)%,\s*var\((--[a-z0-9-]+)\)\)$/.exec(
      layer3[token] ?? ''
    );
  expect(m, `${token} must be a color-mix of two tokens to be measured`).not.toBeNull();
  // the same guard every sibling case has. Without it an undefined token throws
  // inside mix(), and a non-hex one yields a colour of NaNs and a failure that
  // says "expected NaN" rather than naming the value that is wrong.
  for (const t of [m![1], m![3]]) {
    expect(tokens[t], `${id} ${t} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
  }
  return mix(tokens[m![1]], tokens[m![3]], Number(m![2]) / 100);
}

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: the container frame reads against every surface it borders',
  (id, theme) => {
    const tokens = resolved(theme);
    const frame = (): string => {
      expect(tokens[FRAME], `${id} ${FRAME} must be #rrggbb to be measured`).toMatch(
        /^#[0-9a-f]{6}$/i
      );
      return tokens[FRAME];
    };

    it.each(FRAME_SURFACES)(`${FRAME} on %s clears 3:1`, (surface) => {
      expect(tokens[surface], `${id} ${surface} must be #rrggbb to be measured`).toMatch(
        /^#[0-9a-f]{6}$/i
      );
      expect(
        ratio(frame(), tokens[surface]),
        `${id}: ${FRAME} on ${surface} (${tokens[FRAME]} on ${tokens[surface]})`
      ).toBeGreaterThanOrEqual(3);
    });

    it.each(FRAME_DERIVED)(`${FRAME} on %s clears 3:1`, (surface) => {
      const fill = derivedSurface(surface, id, tokens);
      expect(
        ratio(frame(), fill),
        `${id}: ${FRAME} on ${surface} (${tokens[FRAME]} on ${fill})`
      ).toBeGreaterThanOrEqual(3);
    });
  }
);

// --- A project card's outline (issue 2062) ------------------------------------
//
// Dan: the project cards' top, right and bottom edges were "so thin and faint
// that one project does not stand apart from the next". The card's edge is now
// `--project-frame`, a derived stronger version of `--group-frame`, at 2px. The
// promise is that it is STRONGER, in every theme: brighter on a dark one, darker
// on daylight. Measured against the two surfaces either side of the line: the
// card's own fill and the rail canvas the card sits on.
const PROJECT_FRAME_SURFACES = ['--rail-card', '--rail-canvas'];

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  "%s: a project card's outline is stronger than the container frame",
  (id, theme) => {
    const tokens = resolved(theme);

    it.each(PROJECT_FRAME_SURFACES)('--project-frame on %s clears 3:1 and is never fainter', (surface) => {
      expect(tokens[surface], `${id} ${surface} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
      const edge = derivedSurface('--project-frame', id, tokens);
      const was = ratio(tokens[FRAME], tokens[surface]);
      const now = ratio(edge, tokens[surface]);
      expect(now, `${id}: --project-frame on ${surface} (${edge} on ${tokens[surface]})`).toBeGreaterThanOrEqual(3);
      // high contrast's frame is already pure white and cannot get stronger
      expect(now, `${id}: --project-frame ${edge} vs ${FRAME} ${tokens[FRAME]} on ${surface}`).toBeGreaterThanOrEqual(was);
    });

    it('moves the edge toward the text colour, so it is visibly stronger where it can be', () => {
      const edge = derivedSurface('--project-frame', id, tokens);
      const was = ratio(tokens[FRAME], tokens['--rail-card']);
      const now = ratio(edge, tokens['--rail-card']);
      if (tokens[FRAME].toLowerCase() === tokens['--text'].toLowerCase()) {
        // high contrast: the frame is already the text colour, so the mix is it
        expect(edge.toLowerCase()).toBe(tokens[FRAME].toLowerCase());
      } else {
        // a visible step, not a rounding error
        expect(now, `${id}: ${edge} (${now.toFixed(2)}:1) vs ${tokens[FRAME]} (${was.toFixed(2)}:1)`).toBeGreaterThan(
          1.15 * was
        );
      }
    });
  }
);

// --- The composer's options-row chip, in EVERY shipped theme (#1009) --------
//
// Four controls — autonomy, model, Compact, Clear — sitting on the composer's
// `--panel2`. Dan, dogfooding: on nordic "they barely read as buttons". They
// were `background: transparent` + `1px solid var(--border)`, and `--border` on
// `--panel2` measures 1.13:1 on nordic and 1.21:1 on daylight. WCAG 1.4.11 asks
// 3:1 of the visual information that identifies a control, so the outline was
// carrying an affordance it could not see out of — the same failure #648 found
// in `--group-frame`, one layer up and on a bigger object.
//
// The fix is a filled chip with its own derived edge (`--control-edge`), and
// these are the promises that makes:
//
//   • the EDGE clears 3:1 against every surface it lives between — the chip's
//     own fill inside it, and both panels it can sit on outside. `--border`
//     itself is untouched and deliberately so: it is the app's hairline
//     everywhere, and retuning it to 3:1 to fix one row is #685's job, not
//     this one's.
//   • the enabled INK clears AA on the fill. It is `--text` rather than
//     `--muted` for the reason the --text-on-chip guard below gives:
//     `--muted` on `--chip` is 4.10:1 on nordic.
//   • the DISABLED ink visibly deadens — strictly less contrast than the
//     enabled one, on the same fill, in every theme. That is the #268 shape,
//     and it is asserted as a RELATION rather than a number because the value
//     is exempt from 1.4.3 and a floor here would be invented.
//   • HOVER actually responds: the fill moves, measurably, and the words stay
//     readable on the fill it moved to.
//
// The row's one exception is the autonomy chip in `full-auto`, which writes the
// crashed ink as a warning (#246). It used to sit on `--panel2` and now sits on
// the chip fill, so that pair is measured here too.

const CHIP_FILL = '--chip';
/** both panels a composer chip can be drawn on — its own row, and a card body */
const CHIP_OUTSIDE = ['--panel2', '--panel'];
/** the perceptible floor the hover fill owes against the resting fill */
const HOVER_STEP = 1.25;

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: the composer options row reads as buttons',
  (id, theme) => {
    const tokens = resolved(theme);
    const hex = (token: string): string => {
      expect(tokens[token], `${id} ${token} must be #rrggbb to be measured`).toMatch(
        /^#[0-9a-f]{6}$/i
      );
      return tokens[token];
    };

    it.each(['--chip', ...CHIP_OUTSIDE])('--control-edge on %s clears 3:1', (surface) => {
      const edge = derivedSurface('--control-edge', id, tokens);
      expect(
        ratio(edge, hex(surface)),
        `${id}: --control-edge on ${surface} (${edge} on ${tokens[surface]})`
      ).toBeGreaterThanOrEqual(3);
    });

    it('writes its enabled words at AA on its own fill', () => {
      expect(
        ratio(hex('--text'), hex(CHIP_FILL)),
        `${id}: --text on ${CHIP_FILL} (${tokens['--text']} on ${tokens[CHIP_FILL]})`
      ).toBeGreaterThanOrEqual(4.5);
    });

    it('says full-auto at AA on that same fill', () => {
      expect(
        ratio(hex('--status-crashed-ink'), hex(CHIP_FILL)),
        `${id}: --status-crashed-ink on ${CHIP_FILL}`
      ).toBeGreaterThanOrEqual(4.5);
    });

    it('deadens a disabled chip rather than merely recolouring it', () => {
      // The whole of complaint 1 in #1009, turned into a rule: the model chip
      // wore `--faint` — the DISABLED ink — while enabled, so its busy state
      // had nothing left to say. This reddens if the two inks ever converge
      // again, whichever direction they converge from.
      expect(
        ratio(hex('--faint'), hex(CHIP_FILL)),
        `${id}: disabled ink must recede from the enabled one on ${CHIP_FILL}`
      ).toBeLessThan(ratio(tokens['--text'], tokens[CHIP_FILL]));
    });

    it('answers a pointer with a fill it can see', () => {
      const hover = derivedSurface('--control-hover', id, tokens);
      expect(
        ratio(hover, hex(CHIP_FILL)),
        `${id}: --control-hover on ${CHIP_FILL} (${hover} on ${tokens[CHIP_FILL]})`
      ).toBeGreaterThanOrEqual(HOVER_STEP);
      expect(
        ratio(hex('--text'), hover),
        `${id}: --text on --control-hover (${tokens['--text']} on ${hover})`
      ).toBeGreaterThanOrEqual(4.5);
    });
  }
);

// --- Words on an ACCENT FIELD, in EVERY shipped theme (#269) ----------------
//
// (#1433 removed the §5.11 badge this section was written for; no word sits on
// a bare accent field today. The guard stays, for the next one that does.)
//
// The §5.11 identity badge is the one place a session's accent has words on it,
// and until #269 the accent WAS the words: 9px of `--accent-pink` on the card
// header measured 3.39:1 on nordic, and every one of the eight was 1.80-3.11:1
// on daylight. The status ramp's answer (#221/#243 — a second, per-theme shade
// tuned to be read) is not available here, because an accent is an IDENTITY: a
// second shade of it would be a second identity, and §5.20 already forbids a
// theme from repainting one.
//
// So the accent became the FIELD and the ink became neutral, and this is the
// assertion that makes that a promise rather than a preference.
//
// BOTH HALVES ARE THEME-INDEPENDENT, so these are eight distinct facts measured
// four times, not thirty-two: the numbers below do NOT differ per theme, and
// that identity is the claim. It is still run per theme because `resolved()`
// spreads a theme's own tokens last — so a JSON theme that found a way to set
// either side would fail here, in the theme that set it, rather than ship.
//
// The accents are READ OUT OF THE FILE, so a ninth needs no edit to this test.

/** every `--accent-<name>` the palette declares, minus the ink that sits on them */
const ACCENT_TOKENS = declaredTokens(block(':root {\n  /* status machine')).filter(
  (t) => t.startsWith('--accent-') && t !== ACCENT_INK
);

it('has an accent palette to measure', () => {
  // the guard's guard: a renamed prefix would leave this list empty and every
  // case below would pass by not existing. Once, at module scope — inside the
  // per-theme describe it was the same assertion four times.
  expect(ACCENT_TOKENS.length).toBeGreaterThan(4);
});

// #946: the palette has a SECOND home, and it always did — `shared/accents.ts`
// is what main assigns a new session from, and now what a §5.15 role template
// names its colour from. Two files holding eight hex values is a pair that can
// drift, and the way it drifts is invisible: a re-tuned `--accent-teal` leaves
// every existing session painted with the old one, because the old one is what
// was persisted. So the two are compared, here, where the CSS is already parsed.
it('agrees with the palette main assigns from (shared/accents.ts)', () => {
  const declared = declaredValues(block(':root {\n  /* status machine'));
  expect(
    ACCENTS.map((a) => [`--accent-${a.name}`, a.value]),
    'shared/accents.ts and tokens.css must hold the same eight colours — a session ' +
      'is painted with the value that was PERSISTED, so a token retuned on one side ' +
      'only changes new sessions and nothing on screen explains why'
  ).toEqual(ACCENTS.map((a) => [`--accent-${a.name}`, declared[`--accent-${a.name}`]]));
  // and the CSS declares no accent the palette has never heard of
  expect([...ACCENT_TOKENS].sort()).toEqual(ACCENTS.map((a) => `--accent-${a.name}`).sort());
});

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: words on an accent field',
  (id, theme) => {
    const tokens = resolved(theme);

    it.each(ACCENT_TOKENS)(`${ACCENT_INK} on %s clears 4.5:1`, (accent) => {
      for (const token of [ACCENT_INK, accent]) {
        expect(tokens[token], `${id} ${token} must be #rrggbb to be measured`).toMatch(
          /^#[0-9a-f]{6}$/i
        );
      }
      expect(
        ratio(tokens[ACCENT_INK], tokens[accent]),
        `${id}: ${ACCENT_INK} on ${accent} (${tokens[ACCENT_INK]} on ${tokens[accent]})`
      ).toBeGreaterThanOrEqual(4.5);
    });
  }
);

// `--text` on `--chip`: what a word on a FILLED neutral chip writes — 8.4:1 on
// nordic, where `--muted` is 4.10:1. It was written for the §5.11 badge's
// accent-less fallback (#269); that badge is gone (#1433), and the pair is
// still the one the urgency lamp's "you are here" state and the filled
// control chips below lean on. Held here because PAIRS above only covers the
// two contrast themes.
describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: --text on the neutral chip',
  (id, theme) => {
    const tokens = resolved(theme);
    it('clears 4.5:1 on the neutral chip it falls back to', () => {
      expect(
        ratio(tokens['--text'], tokens['--chip']),
        `${id}: --text on --chip (${tokens['--text']} on ${tokens['--chip']})`
      ).toBeGreaterThanOrEqual(4.5);
    });
  }
);

// --- Words on the IDENTITY WASH, in EVERY shipped theme (#905) -------------
//
// The open tab and its card header are washed in the session's accent
// (`identityWash()`), and the accent is a FIELD there, never an ink.
// The words on that wash are `--text` — the header's label and buttons, and the
// open tab's title in every group — so that is the pair measured here, for all
// eight accents in all four themes, at the strength tokens.css actually ships.
//
// `--muted` is deliberately NOT measured, because it is deliberately not
// written on the wash: it measures 2.87:1 on nordic at 24%, and no strength
// saves it (bare `--panel2` is already only 4.55:1). The header's secondary
// chips carry their own `--panel2` field instead, which e2e/tab-header.spec.ts
// measures as Chromium paints it.

/** the wash strength, READ from tokens.css — tuning it re-runs this guard */
const IDENTITY_WASH = (() => {
  const v = declaredValues(block(':root {\n  /* status machine'))['--identity-wash'];
  const m = /^([\d.]+)%$/.exec(v ?? '');
  return m ? Number(m[1]) / 100 : NaN;
})();

it('has an identity wash to measure', () => {
  // a renamed or reformatted token would make every ratio below NaN-and-pass
  expect(IDENTITY_WASH).toBeGreaterThan(0);
  expect(IDENTITY_WASH).toBeLessThan(1);
});

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: words on the identity wash',
  (id, theme) => {
    const tokens = resolved(theme);
    it.each(ACCENT_TOKENS)('--text on the %s wash clears 4.5:1', (accent) => {
      const wash = mix(tokens[accent], tokens['--panel2'], IDENTITY_WASH);
      expect(
        ratio(tokens['--text'], wash),
        `${id}: --text on ${accent} at ${IDENTITY_WASH * 100}% over --panel2 (${tokens['--text']} on ${wash})`
      ).toBeGreaterThanOrEqual(4.5);
    });
  }
);

// Every tab painted with the wash must be written in `--text`. The open tab in
// the focused group always was; #905 washed the open tab in the OTHER groups
// too, whose ink used to be `--muted`.
describe('the washed tabs are written in --text', () => {
  const dv = fs
    .readFileSync(path.join(__dirname, 'dockview-tokens.css'), 'utf8')
    .replace(/\r\n/g, '\n');
  it.each([
    '--dv-activegroup-visiblepanel-tab-color',
    '--dv-inactivegroup-visiblepanel-tab-color',
  ])('%s', (token) => {
    expect(new RegExp(`^\\s*${token}:\\s*var\\(--text\\);`, 'm').test(dv)).toBe(true);
  });
});

// --- The AI badge's ring, in EVERY shipped theme (#1293) -------------------
//
// The AI's icon REPLACED the status dot (design record §1), and the ring round
// it is now what carries the status a glance reads. A ring is a meaningful
// non-text object, so it owes 1.4.11's 3:1 against every surface the badge
// sits on: the rail card, the panel (the tab strip, the status bar's
// neighbours) and panel2 (the strip, the card header's field). In all four
// themes — not just the two that make a contrast claim — because a status
// nobody can see is not a subtler status, it is a missing one.
//
// The raw `--status-*` hues measure about 2:1 on the light surfaces, which is
// why the ring is painted in the per-theme INK. The second case reads that
// out of the component, so swapping the ring back to the raw hue fails here
// rather than passing on tokens nobody paints with any more.
const RING_SURFACES = ['--rail-card', '--panel', '--panel2'] as const;

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  "%s: the AI badge's status ring",
  (id, theme) => {
    const tokens = resolved(theme);
    const cases = STATUS_TOKENS.flatMap((token) =>
      RING_SURFACES.map((surface) => [token, surface] as const)
    );

    it.each(cases)('the %s ring clears 3:1 on %s', (token, surface) => {
      const ink = `--status-${token}-ink`;
      for (const t of [ink, surface]) {
        expect(tokens[t], `${id} ${t} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
      }
      expect(
        ratio(tokens[ink], tokens[surface]),
        `${id}: ${ink} on ${surface} (${tokens[ink]} on ${tokens[surface]})`
      ).toBeGreaterThanOrEqual(3);
    });
  }
);

it("paints the badge's ring in the status ink this measures (AiBadge.tsx)", () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'AiBadge.tsx'), 'utf8');
  // the one colour both ring shapes are drawn in
  expect(src).toContain('const ink = `var(--status-${paint.token}-ink)`;');
  // and no raw hue anywhere in it
  expect(src).not.toContain('var(--status-${paint.token})');
});

// --- Each AI's icon colour, in EVERY shipped theme (#1326) -----------------
//
// The icon is a mask painted in the AI's ink (`AiIcon.tsx`), and it is how a
// glance tells Claude from Codex from Gemini. A mark that carries meaning owes
// 1.4.11's 3:1 against every surface it sits on: the tab strip and the status
// bar (`--panel`, `--bar`), the strip and the card header (`--panel2`), the rail
// card, canvas and hovered row, Settings > AIs' tile (`--chip`), the workspace
// behind a card (`--bg`),
// and the OPEN tab and its header, which are washed in the session's accent —
// so that wash in all eight accents. In all four themes, for the ring's
// reason: an AI nobody can make out is not a subtler AI, it is a missing one.
// The brand hues do not clear this everywhere (Claude's #d97757 is under 3:1 on
// daylight's washes), which is why each theme carries its own value.
const AI_INKS = TOKEN_GROUPS.find((g) => g.id === 'ai-ink')?.tokens ?? [];
const AI_ICON_SURFACES = [
  '--panel',
  '--panel2',
  '--rail-card',
  '--rail-canvas',
  '--rail-row-hover',
  '--chip',
  '--bg',
  '--bar',
] as const;

describe('one AI ink per catalog AI with an icon', () => {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', '..', '..', 'main', 'ai-catalog', 'catalog.json'), 'utf8')
  ) as { entries: Array<{ id: string; icon?: string }> };
  const withIcon = catalog.entries.filter((e) => e.icon);

  it('has a catalog and inks to measure', () => {
    // the guard's guard: an empty list measures nothing and passes
    expect(withIcon.length).toBeGreaterThan(2);
    expect(AI_INKS.length).toBeGreaterThan(2);
  });

  it('names a token for every catalog AI with an icon, and no other', () => {
    // a new catalog AI with no ink is drawn in --text (the fallback); that is
    // safe, but it is a decision, so it is made here rather than by omission
    expect(withIcon.map((e) => aiInkToken(e.id)).sort()).toEqual([...AI_INKS].sort());
  });

  it("is the name ai-ink.ts builds, with --text as its fallback", () => {
    expect(aiInk('claude-code')).toBe('var(--ai-claude-code-ink, var(--text))');
    expect(aiInk(undefined)).toBe('var(--text)');
    // an id that is not a plain slug never becomes CSS
    expect(aiInk('x) red')).toBe('var(--text)');
  });
});

describe.each(builtinThemes.map((t) => [t.id, t] as const))("%s: each AI's icon colour", (id, theme) => {
  const tokens = resolved(theme);
  const surfaces: Array<[string, () => string]> = [
    ...AI_ICON_SURFACES.map((s) => [s, () => tokens[s]] as [string, () => string]),
    ...ACCENT_TOKENS.map(
      (a) => [`the ${a} wash`, () => mix(tokens[a], tokens['--panel2'], IDENTITY_WASH)] as [string, () => string]
    ),
  ];
  const cases = AI_INKS.flatMap((ink) => surfaces.map(([name, value]) => [ink, name, value] as const));

  it.each(cases)('%s clears 3:1 on %s', (ink, surface, value) => {
    const fill = value();
    expect(tokens[ink], `${id} ${ink} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(fill, `${id} ${surface} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(ratio(tokens[ink], fill), `${id}: ${ink} on ${surface} (${tokens[ink]} on ${fill})`).toBeGreaterThanOrEqual(3);
  });
});

it('paints the AI icon in the ink this measures, as a mask (AiIcon.tsx)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'AiIcon.tsx'), 'utf8');
  // the colour is the look's ink, and the shape comes from the file
  expect(src).toContain('backgroundColor: look.ink ?? NEUTRAL_AI_INK,');
  expect(src).toContain('maskImage: image,');
  // never an <img>: an SVG shown through one cannot inherit a colour, which is
  // what drew every icon black (#1326)
  // (a JSX element starts its own line; the comments only mention one)
  expect(src).not.toMatch(/^\s*<img\b/m);
});

// --- The Explorer's icons, in EVERY shipped theme (E43, §5.37) --------------
//
// A file symbol is one to three LETTERS at 10.5px, so it is text and owes
// 4.5:1, not the 3:1 of a picture. The folder is a picture and owes 3:1, on its
// EDGE: a light theme's fill is a pale yellow no white panel can hold a ratio
// against, and the edge is what draws the shape. Measured on every surface one
// can be drawn on: the panel, the selected row (--rail-row-selected is
// --panel2, also an editor tab strip's), quick-open's lit row (--chip), the
// lists' hover grey, and the workspace.
const TREE_SURFACES = ['--panel', '--panel2', '--chip', '--rail-row-hover', '--bg'] as const;
const FILE_INKS = TOKEN_GROUPS.find((g) => g.id === 'file-ink')?.tokens ?? [];

it('has one ink per file symbol, and no ink nothing wears', () => {
  const worn = new Set(
    [...YOUR_MIX.byExtension.values(), ...YOUR_MIX.byName.values(), YOUR_MIX.other].map((s) => s.ink)
  );
  expect(FILE_INKS.length).toBeGreaterThan(2);
  expect([...worn].sort()).toEqual([...FILE_INKS].sort());
});

describe.each(builtinThemes.map((t) => [t.id, t] as const))("%s: the Explorer's icons", (id, theme) => {
  const tokens = resolved(theme);
  /** a value, following one `var()`: the dark presets' folder edge IS --muted */
  const value = (token: string): string => {
    const ref = /^var\((--[a-z0-9-]+)\)$/.exec(tokens[token] ?? '');
    const v = ref ? tokens[ref[1]] : tokens[token];
    expect(v, `${id} ${token} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
    return v;
  };

  it.each(FILE_INKS.flatMap((ink) => TREE_SURFACES.map((s) => [ink, s] as const)))(
    '%s clears 4.5:1 on %s',
    (ink, surface) => {
      expect(
        ratio(value(ink), value(surface)),
        `${id}: ${value(ink)} on ${value(surface)}`
      ).toBeGreaterThanOrEqual(4.5);
    }
  );

  it.each(TREE_SURFACES)('the folder edge clears 3:1 on %s', (surface) => {
    expect(ratio(value('--tree-folder-edge'), value(surface)), id).toBeGreaterThanOrEqual(3);
  });

  it('draws an outlined folder on a dark theme and a filled one on a light theme', () => {
    const fill = tokens['--tree-folder-fill'];
    if (theme.colorScheme === 'dark') {
      expect(fill.endsWith(', 0)'), `${id}: ${fill} must be fully transparent`).toBe(true);
      expect(value('--tree-folder-edge'), id).toBe(value('--muted'));
    } else {
      // yellow, inside an edge that is darker than it
      const hue = hueOf(value('--tree-folder-fill'))!.hue;
      expect(hue, id).toBeGreaterThan(40);
      expect(hue, id).toBeLessThan(65);
      expect(luminance(value('--tree-folder-edge')), id).toBeLessThan(luminance(fill));
    }
  });
});

it('paints the folder with the two tokens this measures (TreeIcons.tsx)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'components', 'TreeIcons.tsx'), 'utf8');
  expect(src).toContain("fill: 'var(--tree-folder-fill)', stroke: 'var(--tree-folder-edge)'");
});

// --- No raw status hue is ever a TEXT colour, anywhere (#246) ---------------
//
// The floor above says the INK is readable. This says the ink is what gets
// used, and it is the assertion #221's hand-off asked for: it fixed one site
// and reported six more of exactly the same shape — a dirty-file count, an
// approval title, a stop glyph, a streaming caret, a tool name, a link in
// rendered prose — none of which any test could see, because they are inline
// styles and a lone CSS rule rather than a measurable pair. Two more of the
// same defect (the feed's todo markers and its autonomy chip) were found by
// writing this, which is the argument for it: six known sites are a list, and
// a list goes stale the next time somebody reaches for a status colour.
//
// The rule it encodes is the whole of §5.20's status vocabulary in one line:
// `--status-<x>` is for dots, rings, tints and edges; `--status-<x>-ink` is
// the only one of the pair tuned against what is BEHIND a word. Reaching for
// the hue in a `color` is the bug, in every theme at once, whatever the
// surface — so this needs no surface to check and cannot go stale.
describe('a status hue is never spent on words', () => {
  /** every file that can paint: the stylesheets and the renderer's own code */
  const sources = (function read(dir: string): Array<[string, string]> {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e): Array<[string, string]> => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return read(p);
      // tests are excluded: one of them names a status hue as a GROUP colour
      // (an identity, not a status) and would be a permanent false positive
      const src = /\.(css|tsx?)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name);
      return src ? [[path.relative(path.join(__dirname, '..'), p), fs.readFileSync(p, 'utf8')]] : [];
    });
  })(path.join(__dirname, '..'));

  /**
   * The value of every `color:` in a file — the CSS declaration and the React
   * inline-style property, which are the same three characters.
   *
   * `borderColor` / `background-color` / `caret-color` are NOT matched: the
   * capital C fails a case-sensitive match and the hyphen fails the boundary,
   * which is deliberate — an EDGE painted in a status hue is the design (the
   * pill's border, the collapsed row's, the stop button's), and folding those
   * in would make this test demand a redesign rather than guard a promise.
   *
   * The value ends at the first `,` or `;` AT PAREN DEPTH ZERO, so an object
   * property stops before the next one while a `color-mix(in srgb, …)` — whose
   * first comma is three characters in — is kept whole. A ternary contains
   * neither and is captured entire, which is how both arms of the feed's todo
   * marker are seen.
   *
   * KNOWN BLIND SPOT: a value wrapped onto the following line. `[^\n]*` stops
   * at the newline, and there is no formatter in this repo to produce one, so
   * it takes a human writing `color:\n  …` — but it would pass silently.
   */
  const colorValues = (src: string): string[] =>
    [...src.matchAll(/(?:^|[\s{(,;])color:\s*([^\n]*)/g)].map((m) => {
      let depth = 0;
      for (let i = 0; i < m[1].length; i++) {
        const c = m[1][i];
        if (c === '(') depth++;
        else if (c === ')') depth--;
        else if ((c === ',' || c === ';') && depth <= 0) return m[1].slice(0, i);
      }
      return m[1];
    });

  /**
   * The values of every `const NAME: … = { … }` map in a file, keyed by NAME.
   *
   * ONE HOP OF INDIRECTION, and it is here because a real site hid behind
   * exactly one: `EventsPanel.tsx` wrote `color: KIND_TOKEN[e.kind]` over a map
   * whose values were raw hues, so the scan above saw the literal text
   * `KIND_TOKEN[e.kind]` and passed — while the panel painted every event's
   * state in a colour measuring 1.80:1 on daylight. A table of colours is the
   * natural shape for this and the natural place for the bug to hide (it is
   * also how the grid's pill held its own drifted table until #221), so a
   * `color` that names an identifier is followed to that identifier's map.
   *
   * Deliberately one hop and same-file only: two would need a module graph,
   * and the point is to close the shape that has actually bitten twice, not to
   * write a type checker.
   */
  const mapValues = (src: string): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const m of src.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)[^=\n]*=\s*\{([^}]*)\}/g)) {
      out[m[1]] = m[2];
    }
    return out;
  };

  it.each(sources)('%s writes no word in a raw status hue', (_name, src) => {
    const maps = mapValues(src);
    const offenders = colorValues(src)
      .flatMap((v) => {
        const hop = /^([A-Za-z_$][\w$]*)\s*\[/.exec(v.trim());
        return hop && maps[hop[1]] !== undefined ? [v, `${v} -> ${maps[hop[1]]}`] : [v];
      })
      .filter((v) => STATUS_TOKENS.some((t) => v.includes(`var(--status-${t})`)))
      .map((v) => v.trim());
    expect(
      offenders,
      // no `#nnn` in the message: the no-raw-hex lint rule reads an issue
      // number as a three-digit colour, which is a funny way to fail a
      // contrast test and a real one
      'use var(--status-<x>-ink) for text — the hue is for dots, rings, tints and edges'
    ).toEqual([]);
  });

  /**
   * ...and the same rule for a §5.11 ACCENT (#269).
   *
   * Same shape, different vocabulary: `--status-<x>` has an ink to reach for
   * instead, an accent does not and never will, so the rule is simply that an
   * accent is a FIELD — a dot, a stripe, a ring, a badge's background — and
   * never a `color:`. That is what the card header's badge did (`color:
   * live.accent`), at 1.80-3.11:1 on daylight for all eight.
   *
   * Matched by NAME, not by value, and that is the whole reason this lives here
   * rather than in the painted e2e sweep: four of the eight accents are
   * byte-identical to a status hue, and a session's accent reaches the renderer
   * as a raw hex from the main process, so on screen there is nothing to tell
   * `--accent-blue` from `--status-working`. In the SOURCE there is — the
   * property is spelled `accent`.
   *
   * Both spellings count: `var(--accent-*)` for a stylesheet, and any value
   * naming an `accent` identifier for inline styles (the badge was written that
   * way until #1433 removed it; the card header's edge and wash still are).
   * The one exemption is the ink that sits ON a field, which has to be allowed
   * to be a `color:` because being one is its entire job.
   *
   * SAME BLIND SPOT as the hop above, and it is worth naming: `color: ink`,
   * where a local holds the token, reads as innocent here. The badge's style
   * was written that way on purpose, and held by its own unit and painted
   * tests, until #1433 removed the badge outright. What e2e/theme.spec.ts
   * paints now is the card header: the accent as its edge and its wash, and
   * the name on that wash never written in an accent, in all four themes.
   */
  const accented = (src: string): string[] =>
    colorValues(src)
      .map((v) => v.split(`var(${ACCENT_INK})`).join('').trim())
      .filter((v) => /\baccent\b/i.test(v));

  it.each(sources)('%s writes no word in an identity accent', (_name, src) => {
    expect(
      accented(src),
      'an accent is a field — a dot, a stripe, a badge background. Words on one ' +
        'take the neutral on-field ink instead'
    ).toEqual([]);
  });

  it('sees the defect it is named for', () => {
    // the guard's own guard: an empty scan (a regex that matches nothing, a
    // file walk that finds no files) passes every case above, silently
    expect(sources.length).toBeGreaterThan(20);
    expect(colorValues("  color: 'var(--status-crashed)',\n")).toEqual([
      "'var(--status-crashed)'",
    ]);
    // and does not flag the fix, an edge, or a nested property
    expect(colorValues('  color: var(--status-crashed-ink);\n')[0]).not.toContain(
      'var(--status-crashed)'
    );
    expect(colorValues('  border-color: var(--status-crashed);\n')).toEqual([]);
    expect(colorValues("  borderColor: 'var(--status-crashed)',\n")).toEqual([]);
    // a value whose own commas are inside parens survives the cut — before
    // this, `color: color-mix(in srgb, <hue> …)` was truncated at "in srgb"
    // and the hue behind it was never looked at
    expect(colorValues('  color: color-mix(in srgb, var(--status-done) 60%, transparent);\n')[0])
      .toContain('var(--status-done)');
    // and the hop the events panel hid behind is followed
    expect(
      mapValues("const T: Record<string, string> = {\n  a: 'var(--status-done)',\n};\n").T
    ).toContain('var(--status-done)');

    // The accent half (#269): the exact declaration the card header shipped,
    // the stylesheet spelling of the same mistake, and the two things that are
    // NOT the mistake — an accent as a FIELD, and the ink that sits on one.
    // Through the SHARED `accented`, not a copy of it: a private copy here would
    // report the scan healthy while the real filter had been loosened.
    expect(accented("  color: live.accent ?? 'var(--muted)',\n")).toHaveLength(1);
    expect(accented('  color: var(--accent-pink);\n')).toHaveLength(1);
    expect(accented('  background: var(--accent-pink);\n')).toEqual([]);
    expect(accented(`  color: 'var(${ACCENT_INK})',\n`)).toEqual([]);
  });
});

// --- The three readability stragglers (#685) ---------------------------------
//
// Three residues of the AA sweeps, each given a decision and each pinned here.
// The numbers in the comments were MEASURED from these files on 2026-10-10.

describe('the secondary ink is readable wherever words are written in it (#685)', () => {
  // DECISION 1: FIX, at the token. `--muted` on `--chip` was 4.10:1 on nordic,
  // so every filled chip that wrote in the secondary ink was under AA there.
  // Nordic's `--muted` was lifted until it cleared; the other three already
  // did. Held on the seven NEUTRAL surfaces text sits on and in EVERY shipped
  // theme, which is the claim the earlier lists could not make: `PAIRS` is the
  // two contrast themes only, and deliberately so.
  //
  // NOT A CLAIM ABOUT TINTED FILLS, and review caught the first draft making
  // it: a fill mixed from a group's or a session's colour is a different
  // surface for every colour. Those are measured where they are painted (the
  // group header below; the status pills in TINTED_RULES).
  const SURFACES = ['--bg', '--panel', '--panel2', '--chip', '--rail-card', '--rail-row-hover'];
  // the two auto-group fills are mixed from tokens, so they are resolved from
  // the file per theme; `--auto-head` is the tight one (4.67:1 on nordic since #1573)
  const DERIVED = ['--auto-surface', '--auto-head'];

  describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s', (id, theme) => {
    const tokens = resolved(theme);
    it.each(SURFACES)('--muted on %s clears 4.5:1', (surface) => {
      for (const token of ['--muted', surface]) {
        expect(tokens[token], `${token} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
      }
      expect(ratio(tokens['--muted'], tokens[surface])).toBeGreaterThanOrEqual(4.5);
    });
    it.each(DERIVED)('--muted on %s clears 4.5:1', (surface) => {
      expect(tokens['--muted'], '--muted must be #rrggbb to be measured').toMatch(/^#[0-9a-f]{6}$/i);
      expect(ratio(tokens['--muted'], derivedSurface(surface, id, tokens))).toBeGreaterThanOrEqual(4.5);
    });
    // #1573: an automatic group writes its NAME, folder icon and AUTO badge in
    // --auto-ink ON --auto-head, a tint of that same ink. A colour on a tint of
    // itself loses contrast, and nordic measured about 3.7:1. --muted was
    // measured here; the ink the header is actually written in never was.
    it.each(DERIVED)('--auto-ink on %s clears 4.5:1', (surface) => {
      expect(ratio(tokens['--auto-ink'], derivedSurface(surface, id, tokens))).toBeGreaterThanOrEqual(4.5);
    });
  });
});

describe('--faint is the disabled and decorative ink, and every use of it is counted (#685)', () => {
  // DECISION 2: STEP UP. `--faint` is 2.25 to 3.20:1 on nordic and 2.47 to
  // 2.91:1 on daylight, on purpose: it is what a DISABLED control wears, and a
  // disabled control that reads as enabled is its own defect. So the token was
  // not retuned. What moved is everything that was written in it and is meant
  // to be READ: the last timestamp (the Events row), and with it some ninety
  // hints, notes, counts, section labels and expander carets, all `--muted`.
  //
  // "Decorative" was not available for a timestamp, and it was not claimed for
  // anything else that says something either. What is left is the table below:
  // a control that is disabled, or a mark that is not text.
  //
  // A COUNT PER FILE, because "is this use informational?" is a judgement no
  // scan can make. What a scan CAN do is make the judgement happen: a new
  // `var(--faint)` anywhere in the renderer fails here, and the person adding
  // it has to come and say which of the two it is.
  //
  // WHAT THIS DOES NOT SEE, said so nobody reads it as more than it is: a
  // file that swaps one use for another keeps its count; and text can be
  // dimmed below AA with no `--faint` at all, by `opacity` on an ancestor. Five
  // places do that today (a folded pill, sidechain rows, a find hit that
  // cannot be jumped to, a rolled-up status letter, a group's policy button).
  // They are older than this item and are filed, not fixed here.
  const ALLOWED: Record<string, [count: number, why: string]> = {
    'components/BatchApprovalBar.tsx': [1, 'the swatch of a session with no colour of its own'],
    'components/CommandPalette.tsx': [1, "a disabled command's title"],
    'components/EventsPanel.tsx': [2, 'the OUTLINE hue of a dealt-with row; a swatch fallback'],
    'components/FeedView.tsx': [
      4,
      'two dashed rules, a swatch fallback, and the send button with nothing to send',
    ],
    // E43: a view that is not built yet, and the header buttons that are not
    'components/ActivityBar.tsx': [1, 'a greyed activity-bar icon'],
    'components/ExplorerView.tsx': [2, 'a greyed header button; the dot of a session with no colour of its own'],
    'components/FileTree.tsx': [1, 'an aria-hidden file glyph'],
    'components/FindBar.tsx': [1, 'a find button that cannot be pressed (nothing to step through)'],
    'components/IdentityChip.tsx': [1, 'a swatch fallback'],
    'components/McpManagerDialog.tsx': [2, 'the status DOT of a disabled or unknown server (the word is --muted)'],
    'components/QuestionPanel.tsx': [1, 'the dot for a question not answered yet'],
    'components/SearchResults.tsx': [1, 'the dot of a session with no colour of its own'],
    'components/SearchView.tsx': [1, 'the dot of a session with no colour of its own'],
    'components/SessionGrid.tsx': [
      4,
      'a disabled menu item, a disabled view tab, an accent fallback on an edge, an editor tab stripe whose session is gone',
    ],
    'components/SessionHistoryDialog.tsx': [2, 'an unarmed confirm button; a conversation another card holds'],
    // issue 1705: the mention chip's colour dot (aria-hidden; the name beside it is the text)
    'components/SessionLinkChip.tsx': [1, 'the swatch of a session with no colour of its own'],
    // #1294: the same unarmed confirm, in the AI switch menu
    'components/AiSwitchChip.tsx': [1, 'an unarmed confirm button'],
    'components/SessionRow.tsx': [2, 'an accent fallback; the dash where a task label would be'],
    'components/SessionsStrip.tsx': [1, 'a scroll arrow with nothing to scroll to'],
    'components/StripPill.tsx': [2, 'an accent fallback; the dash where a task label would be'],
    'components/ToolIcon.tsx': [1, 'the timeline DOT of a row with no picture (a picture is --muted)'],
    'theme/dockview-tokens.css': [2, 'the two scrollbar colours'],
    // issue 1693: a session link's colour dot in a reply (a CSS ::before, not text)
    'theme/tokens.css': [
      6,
      'a dashed rule, a disabled chip, a disabled tab, two accent fallbacks on edges, and the dot of a session link with no colour',
    ],
  };

  const SRC = path.join(__dirname, '..');
  /** every `var(--faint)` in the renderer that is CODE: comments and tests are prose about it */
  function usesByFile(): Record<string, number> {
    const out: Record<string, number> = {};
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(tsx?|css)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        const code = fs
          .readFileSync(full, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/^\s*\/\/.*$/gm, '');
        const n = code.split('var(--faint)').length - 1;
        if (n > 0) out[path.relative(SRC, full).split(path.sep).join('/')] = n;
      }
    };
    walk(SRC);
    return out;
  }

  it('is used only where the table says, and only that many times', () => {
    const found = usesByFile();
    const want = Object.fromEntries(Object.entries(ALLOWED).map(([f, [n]]) => [f, n]));
    expect(
      found,
      '`--faint` is the DISABLED and DECORATIVE ink (2.3 to 3.2:1): words meant to be read are ' +
        'written in `--muted`. If this new use is a disabled control or a mark that is not text, ' +
        'add it to ALLOWED with the reason; otherwise use `--muted`.'
    ).toEqual(want);
  });

  it('really is too faint to read, which is the reason for the table', () => {
    // If somebody retunes `--faint` up to AA, this whole block is the wrong
    // shape and should be deleted rather than left guarding nothing.
    for (const theme of builtinThemes.filter((t) => t.id === 'nordic' || t.id === 'daylight')) {
      const tokens = resolved(theme);
      expect(ratio(tokens['--faint'], tokens['--panel']), theme.id).toBeLessThan(4.5);
    }
  });

  it('gives every reason in the table something to say', () => {
    for (const [file, [n, why]] of Object.entries(ALLOWED)) {
      expect(n, file).toBeGreaterThan(0);
      expect(why.length, file).toBeGreaterThan(8);
    }
  });
});

describe("a hand-made group's name and count are readable in every colour it can have (#685)", () => {
  // DECISION 3: THE MECHANISM IS AN INK PAIRING PER THEME, not a clamp at
  // runtime. A group's colour is data, so no token can be pinned for it; but
  // the set it is drawn from is `GROUP_PALETTE` and nothing else (main refuses
  // any other), and `.rail-group-ink` blends whichever one it is toward the
  // theme's own extreme. So the whole space is eight colours by four themes
  // and can simply be measured. It was, and it failed: at the old 78% blend,
  // three names and seven of the eight counts were under AA on nordic.
  //
  // Read from the rules, never restated: change a percentage in tokens.css and
  // this measures the new one.
  // Called INSIDE each case, never at collection: a reworded rule should fail
  // the cases that read it, not take the whole file down (`derivedSurface`'s
  // stated reason, above).
  const blend = (selector: string): { pct: number; toward: string } => {
    const m = /color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*(#[0-9a-f]{6})\)/i.exec(block(selector));
    expect(m, `${selector} must blend var(--g) toward a #rrggbb`).not.toBeNull();
    return { pct: Number(m![1]) / 100, toward: m![2] };
  };
  const ruleFor = (scheme: string): { pct: number; toward: string } =>
    scheme === 'light'
      ? blend(":root[data-color-scheme='light'] .rail-group-ink {")
      : // the leading newline is what tells the base rule from the light one below it
        blend('\n.rail-group-ink {');

  // what SessionsRail paints: the header is the colour at 7% over the card,
  // and the count's backplate is the colour at 12% over that header
  const HEADER_PCT = 7;
  const COUNT_PCT = 12;
  const STRIP_COUNT_PCT = 18;
  const HEADER_TINT = HEADER_PCT / 100;
  const COUNT_TINT = COUNT_PCT / 100;

  it('paints the tints this measures (SessionsRail.tsx)', () => {
    const rail = fs.readFileSync(path.join(__dirname, '..', 'components', 'SessionsRail.tsx'), 'utf8');
    expect(rail).toContain(`tint(color, ${HEADER_PCT})`);
    expect(rail).toContain(`background: tint(color, ${COUNT_PCT})`);
    expect(rail).toContain("'rail-group-ink'");
  });

  describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s', (_id, theme) => {
    const tokens = resolved(theme);
    const card = tokens['--rail-card'];

    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the name clears 4.5:1 on its header', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      const rule = ruleFor(theme.colorScheme);
      const ink = mix(color, rule.toward, rule.pct);
      const header = mix(color, card, HEADER_TINT);
      expect(ratio(ink, header)).toBeGreaterThanOrEqual(4.5);
    });

    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the 9px count clears 4.5:1 on its backplate', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      const rule = ruleFor(theme.colorScheme);
      const ink = mix(color, rule.toward, rule.pct);
      const backplate = mix(color, mix(color, card, HEADER_TINT), COUNT_TINT);
      expect(ratio(ink, backplate)).toBeGreaterThanOrEqual(4.5);
    });

    // The SAME group, drawn on the strip across the top: its member count sits
    // on the colour at 18%, a heavier tint than the header's. `--muted` there
    // was 4.27:1 for the teal on nordic, so the count is written in `--text`.
    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the strip count clears 4.5:1 on its 18% tint', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      expect(ratio(tokens['--text'], mix(color, card, STRIP_COUNT_PCT / 100))).toBeGreaterThanOrEqual(4.5);
    });
  });

  it('paints the strip count the way this measures it (StripGroupEntry.tsx)', () => {
    const strip = fs
      .readFileSync(path.join(__dirname, '..', 'components', 'StripGroupEntry.tsx'), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/^\s*\/\/.*\n/gm, '');
    expect(strip).toMatch(
      new RegExp(`color: 'var\\(--text\\)',\\s*background: tint\\(props\\.color, ${STRIP_COUNT_PCT}\\)`)
    );
  });
});

// --- Group styles in the sessions list (#1556) -------------------------------
//
// Every style but Classic draws a group's frame in the GROUP'S colour, which is
// data. It is held the way `.rail-group-ink` is: the colour can only come from
// GROUP_PALETTE, and `--g-frame` blends it toward the theme's extreme, so the
// whole space is eight colours by four themes and is simply measured. The bar
// is the one `--group-frame` makes for Classic (WCAG 1.4.11, 3:1), against the
// canvas outside the frame and the card inside it.
describe('the group styles keep a group visible and its header readable in every colour (#1556)', () => {
  // Called INSIDE each case, for the reason the #685 block gives.
  const frameRule = (scheme: string): { pct: number; toward: string } => {
    const selector =
      scheme === 'light'
        ? ":root[data-color-scheme='light'] [data-group-style]:not([data-group-style='classic']) [data-group-card] {"
        : "\n[data-group-style]:not([data-group-style='classic']) [data-group-card] {";
    const m = /--g-frame:\s*color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*(#[0-9a-f]{6})\)/i.exec(
      block(selector)
    );
    expect(m, `${selector} must blend var(--g) toward a #rrggbb`).not.toBeNull();
    return { pct: Number(m![1]) / 100, toward: m![2] };
  };
  // the folder tab's fill, read from its rule: the colour at N% over the card
  const tabPct = (): number => {
    const m = /background:\s*color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*var\(--rail-card\)\)/.exec(
      block("[data-group-style='folder'] [data-group-card] > .rail-head {")
    );
    expect(m, 'the folder tab must fill with var(--g) over var(--rail-card)').not.toBeNull();
    return Number(m![1]) / 100;
  };
  // what the header's second line can be written in: quiet, or the roll-up
  // lead's ink (rail-view's ROLLUP_TOKEN, plus working)
  const SUMMARY_INKS = [
    '--muted',
    '--status-working-ink',
    '--status-waiting-ink',
    '--status-needs-input-ink',
    '--status-needs-permission-ink',
    '--status-crashed-ink',
  ];

  it('paints the waiting chip the way this measures it (SessionsRail.tsx)', () => {
    const rail = fs.readFileSync(path.join(__dirname, '..', 'components', 'SessionsRail.tsx'), 'utf8');
    expect(rail).toContain("background: 'color-mix(in srgb, var(--status-working) 14%, var(--rail-card))'");
  });

  it('writes a made group\'s name and count in the text colour on the tab', () => {
    expect(block("[data-group-style='folder'] [data-group-kind='group'] > .rail-head .rail-group-ink {")).toMatch(
      /color:\s*var\(--text\)/
    );
  });

  describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s', (_id, theme) => {
    const tokens = resolved(theme);
    const card = tokens['--rail-card'];
    const canvas = tokens['--rail-canvas'];

    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the frame clears 3:1 on the canvas and the card', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      const rule = frameRule(theme.colorScheme);
      const frame = mix(color, rule.toward, rule.pct);
      expect(ratio(frame, canvas), 'outside the frame').toBeGreaterThanOrEqual(3);
      expect(ratio(frame, card), 'inside the frame').toBeGreaterThanOrEqual(3);
    });

    it('an automatic group\'s frame clears 3:1 on the canvas and on its own head and body', () => {
      const rule = frameRule(theme.colorScheme);
      const autoInk = tokens['--auto-ink'];
      const frame = mix(autoInk, rule.toward, rule.pct);
      // `--auto-head` / `--auto-surface` are derived in tokens.css: the auto
      // ink at N% over the card. Read the N, never restate it.
      const pctOf = (name: string): number => {
        const m = new RegExp(`${name}:\\s*color-mix\\(in srgb,\\s*var\\(--auto-ink\\)\\s*([\\d.]+)%,\\s*var\\(--rail-card\\)\\)`).exec(css);
        expect(m, `${name} must be the auto ink over the card`).not.toBeNull();
        return Number(m![1]) / 100;
      };
      expect(ratio(frame, canvas), 'outside').toBeGreaterThanOrEqual(3);
      expect(ratio(frame, mix(autoInk, card, pctOf('--auto-head'))), 'the tab').toBeGreaterThanOrEqual(3);
      expect(ratio(frame, mix(autoInk, card, pctOf('--auto-surface'))), 'the body').toBeGreaterThanOrEqual(3);
    });

    // "Ungrouped" has no fill in the folder style, so its header sits straight
    // on the canvas, where Classic had it on a tinted card
    it("Ungrouped's dashed edge, name, count and summary read on the canvas", () => {
      const muted = tokens['--muted'];
      expect(ratio(muted, canvas), 'the dashed edge').toBeGreaterThanOrEqual(3);
      expect(ratio(muted, canvas), 'the name').toBeGreaterThanOrEqual(4.5);
      expect(ratio(muted, mix(muted, canvas, 0.12)), 'the count').toBeGreaterThanOrEqual(4.5);
      for (const ink of SUMMARY_INKS) expect(ratio(tokens[ink], canvas), ink).toBeGreaterThanOrEqual(4.5);
    });

    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the folder tab\'s name, count and summary clear 4.5:1', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      const tab = mix(color, card, tabPct());
      expect(ratio(tokens['--text'], tab), 'the name').toBeGreaterThanOrEqual(4.5);
      // the count's backplate is the colour at 12% over the tab (SessionsRail)
      expect(ratio(tokens['--text'], mix(color, tab, 0.12)), 'the count').toBeGreaterThanOrEqual(4.5);
      for (const ink of SUMMARY_INKS) {
        expect(ratio(tokens[ink], tab), ink).toBeGreaterThanOrEqual(4.5);
      }
      // the waiting chip paints its own opaque backplate, whatever header it is on
      expect(
        ratio(tokens['--status-working-ink'], mix(tokens['--status-working'], card, 0.14)),
        'the waiting chip'
      ).toBeGreaterThanOrEqual(4.5);
    });
  });
});

// Part 2 of #1556: options 1-3. Same space (8 colours by 4 themes), read from
// the rules, never restated.
describe('options 1-3 keep every group readable in every colour (#1556 part 2)', () => {
  const inkRule = (scheme: string): { pct: number; toward: string } => {
    const sel = scheme === 'light' ? ":root[data-color-scheme='light'] .rail-group-ink {" : '\n.rail-group-ink {';
    const m = /color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*(#[0-9a-f]{6})\)/i.exec(block(sel));
    expect(m).not.toBeNull();
    return { pct: Number(m![1]) / 100, toward: m![2] };
  };
  const solidRule = (): { pct: number; toward: string } => {
    const m = /--g-solid:\s*color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*(#[0-9a-f]{6})\)/i.exec(
      block("\n[data-group-style]:not([data-group-style='classic']) [data-group-card] {")
    );
    expect(m, '--g-solid must blend var(--g) toward a #rrggbb').not.toBeNull();
    return { pct: Number(m![1]) / 100, toward: m![2] };
  };
  // a header's light tint, read from its style's rule
  const headPct = (style: string): number => {
    const m = /background:\s*color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*var\(--rail-card\)\)/.exec(
      block(`[data-group-style='${style}'] [data-group-card] > .rail-head {`)
    );
    expect(m, `${style}: the header must tint var(--g) over var(--rail-card)`).not.toBeNull();
    return Number(m![1]) / 100;
  };
  const SUMMARY = [
    '--muted',
    '--status-working-ink',
    '--status-waiting-ink',
    '--status-needs-input-ink',
    '--status-needs-permission-ink',
    '--status-crashed-ink',
  ];

  // the solid header's words and the count's backplate, read from the rules
  const SOLID =
    "[data-group-style='solid'] [data-group-kind]:not([data-group-kind='ungrouped']) > .rail-head:not([data-session-status='working'])";
  const solidInk = (): string => {
    const at = css.indexOf(`${SOLID} :is(.rail-head-toggle,`);
    expect(at, 'the solid header must recolour its words').toBeGreaterThan(-1);
    const m = /color:\s*(#[0-9a-f]{6})\s*!important/i.exec(css.slice(at, css.indexOf('}', at)));
    expect(m, 'the solid header words must be a #rrggbb').not.toBeNull();
    return m![1];
  };
  const countPlate = (): { shade: string; pct: number } => {
    const m = /color-mix\(in srgb,\s*(#[0-9a-f]{6})\s*([\d.]+)%,\s*transparent\)/i.exec(
      block(`${SOLID} [data-rail-group-count] {`)
    );
    expect(m, "the count's backplate must be a #rrggbb over the header").not.toBeNull();
    return { shade: m![1], pct: Number(m![2]) / 100 };
  };

  // The focus ring, the closed group's state edge and the approval ring are
  // drawn in their own colours, which sink into the dark fill (the focus ring
  // was 1.09:1 on daylight's teal). Each is lined in the words' own white,
  // which the cases below hold at 4.5:1 on every fill.
  it('lines the focus ring, the state edge and the approval ring in the words\' white', () => {
    const white = solidInk().toLowerCase();
    const kinds = "[data-group-style='solid'] [data-group-kind]:not([data-group-kind='ungrouped'])";
    const rules = [
      `${SOLID} :is(.rail-head-toggle, .rail-dot, .rail-x):focus-visible {`,
      `${kinds}[data-collapsed='true'][data-flash='true'] {`,
      `${SOLID} [data-rail-group-edge] {`,
      `${kinds} > .rail-head[data-needs-approval='true']::after {`,
    ];
    for (const r of rules) expect(block(r).toLowerCase(), r).toContain(white);
  });

  it('fills the solid header with --g-solid', () => {
    expect(block(`${SOLID} {`)).toMatch(/background:\s*var\(--g-solid\)/);
  });

  describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s', (_id, theme) => {
    const tokens = resolved(theme);
    const card = tokens['--rail-card'];

    it.each([...GROUP_PALETTE, 'auto'])('%s: the words clear 4.5:1 on the solid header and its count', (c) => {
      const color = c === 'auto' ? tokens['--auto-ink'] : c;
      const r = solidRule();
      const fill = mix(color, r.toward, r.pct);
      const ink = solidInk();
      const plate = countPlate();
      expect(ratio(ink, fill), 'the header').toBeGreaterThanOrEqual(4.5);
      expect(ratio(ink, mix(plate.shade, fill, plate.pct)), 'the count').toBeGreaterThanOrEqual(4.5);
    });

    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the frame and the working solid header read at their tint', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      for (const style of ['frame', 'solid']) {
        const head = mix(color, card, headPct(style));
        // frame writes the name in --text; a working solid header keeps the ink
        const rule = inkRule(theme.colorScheme);
        const name = style === 'frame' ? tokens['--text'] : mix(color, rule.toward, rule.pct);
        expect(ratio(name, head), `${style}: the name`).toBeGreaterThanOrEqual(4.5);
        for (const ink of SUMMARY) expect(ratio(tokens[ink], head), `${style}: ${ink}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the spine\'s name reads on the plain card', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      const rule = inkRule(theme.colorScheme);
      expect(ratio(mix(color, rule.toward, rule.pct), card)).toBeGreaterThanOrEqual(4.5);
    });
  });
});

// Part 3 of #1556: options 5-8. Their headers sit on the canvas or on a
// surface mixed from it, not on the card, so every word is measured again on
// the surface really behind it. Read from the rules.
describe('options 5-8 keep every group readable in every colour (#1556 part 3)', () => {
  const pctOver = (selector: string, prop: string, under: string): number => {
    const m = new RegExp(
      `${prop}:\\s*color-mix\\(in srgb,\\s*var\\(--g\\)\\s*([\\d.]+)%,\\s*var\\(${under}\\)\\)`
    ).exec(block(selector));
    expect(m, `${selector} must mix var(--g) over var(${under})`).not.toBeNull();
    return Number(m![1]) / 100;
  };
  const wellRule = (scheme: string): { pct: number; toward: string } => {
    const sel =
      scheme === 'light'
        ? ":root[data-color-scheme='light'] [data-group-style]:not([data-group-style='classic']) {"
        : "\n[data-group-style]:not([data-group-style='classic']) {";
    const m = /--rail-well:\s*color-mix\(in srgb,\s*var\(--rail-canvas\)\s*([\d.]+)%,\s*(#[0-9a-f]{6})\)/i.exec(
      block(sel)
    );
    expect(m, '--rail-well must mix the canvas toward a #rrggbb').not.toBeNull();
    return { pct: Number(m![1]) / 100, toward: m![2] };
  };
  const inkRule = (scheme: string): { pct: number; toward: string } => {
    const sel = scheme === 'light' ? ":root[data-color-scheme='light'] .rail-group-ink {" : '\n.rail-group-ink {';
    const m = /color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*(#[0-9a-f]{6})\)/i.exec(block(sel));
    expect(m).not.toBeNull();
    return { pct: Number(m![1]) / 100, toward: m![2] };
  };
  const frameRule = (scheme: string): { pct: number; toward: string } => {
    const sel =
      scheme === 'light'
        ? ":root[data-color-scheme='light'] [data-group-style]:not([data-group-style='classic']) [data-group-card] {"
        : "\n[data-group-style]:not([data-group-style='classic']) [data-group-card] {";
    const m = /--g-frame:\s*color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*(#[0-9a-f]{6})\)/i.exec(block(sel));
    expect(m).not.toBeNull();
    return { pct: Number(m![1]) / 100, toward: m![2] };
  };
  const WORDS = [
    '--muted',
    '--status-working-ink',
    '--status-waiting-ink',
    '--status-needs-input-ink',
    '--status-needs-permission-ink',
    '--status-crashed-ink',
  ];

  describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s', (_id, theme) => {
    const tokens = resolved(theme);
    const canvas = tokens['--rail-canvas'];
    const well = (): string => {
      const r = wellRule(theme.colorScheme);
      return mix(canvas, r.toward, r.pct);
    };
    /** the surface behind each style's header, for one group colour */
    const heads = (color: string): Record<string, string> => ({
      tree: canvas,
      wells: well(),
      outlines: mix(
        color,
        canvas,
        pctOver("[data-group-style='outlines'] [data-group-card] {", '--rail-surface', '--rail-canvas')
      ),
      heading: mix(
        color,
        tokens['--rail-card'],
        pctOver("[data-group-style='heading'] [data-group-card] > .rail-head {", 'background', '--rail-card')
      ),
    });
    // a made group's name: the text colour where its style says so, else the ink
    const nameOn = (style: string, color: string): string => {
      if (style === 'outlines' || style === 'heading') return tokens['--text'];
      const r = inkRule(theme.colorScheme);
      return mix(color, r.toward, r.pct);
    };

    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the name, count and summary read on every style\'s header', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      for (const [style, head] of Object.entries(heads(color))) {
        expect(ratio(nameOn(style, color), head), `${style}: the name`).toBeGreaterThanOrEqual(4.5);
        // the count: the name's ink on the colour at 12% over the header
        expect(ratio(nameOn(style, color), mix(color, head, 0.12)), `${style}: the count`).toBeGreaterThanOrEqual(4.5);
        for (const w of WORDS) expect(ratio(tokens[w], head), `${style}: ${w}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    // Only the NAME: an automatic group's count is its own ink on a 12% tint
    // of itself, the same self-tint gap as its header in Classic, folder and
    // frame. That is #1573, which covers the count in every style.
    it("an automatic group's name reads on every style's header", () => {
      const auto = tokens['--auto-ink'];
      // the heading bar draws an automatic group's bar on the plain card
      expect(block("[data-group-style='heading'] [data-group-kind='auto'] > .rail-head {")).toMatch(
        /background:\s*var\(--rail-card\)/
      );
      const h = { ...heads(auto), heading: tokens['--rail-card'] };
      for (const [style, head] of Object.entries(h)) {
        expect(ratio(auto, head), style).toBeGreaterThanOrEqual(4.5);
      }
    });

    it.each([...GROUP_PALETTE, NEUTRAL])('%s: the frame clears 3:1 on the well and the outlines tray', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      const r = frameRule(theme.colorScheme);
      const frame = mix(color, r.toward, r.pct);
      const h = heads(color);
      expect(ratio(frame, h.wells), 'wells').toBeGreaterThanOrEqual(3);
      expect(ratio(frame, h.outlines), 'outlines').toBeGreaterThanOrEqual(3);
    });

    // the raised sessions: a row's card against the tray it sits in, so it
    // reads as a separate thing (its 1px edge is decoration on top)
    it.each([...GROUP_PALETTE, NEUTRAL])('%s: a session row stands apart from the well and the tray', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
      const h = heads(color);
      const card = tokens['--rail-card'];
      expect(ratio(card, h.wells), 'wells').toBeGreaterThan(1.05);
      expect(card, 'outlines').not.toBe(h.outlines);
    });
  });
});

// --- "A notice keeps its height" moved out (#274) ----------------------------
//
// #241 pinned `.preflight-banner`'s `flex-shrink: 0` here, because a rule in
// tokens.css is the only witness a CSS-styled notice has. That assertion now
// lives in `src/renderer/src/always-visible-notices.test.ts`, alongside the
// five other always-visible bars — whose guards are INLINE styles, so this
// file could never have held them. One roster for the whole class, plus a scan
// of App.tsx that fails when a new child of the shell column is added without
// being classified. Nothing about the mechanism changed; only where the list
// of them lives.

// ── #1209: A CONTROL'S ONLY EDGE IS NEVER THE HAIRLINE ────────────────────────
//
// `--border` is the hairline between regions and measures 1.13 to 1.31:1 on
// nordic and daylight. §5.32 (2026-10-10) lets it stay that: separation is not
// a control's boundary, and WCAG 1.4.11 does not ask 3:1 of it. What it may
// not be is the ONLY thing that says "this is a control". A text field with
// nothing typed in it is the plain case: its edge is how you find it.
//
// Two promises, and both are needed. The first is that `--control-edge` really
// does clear 3:1 on every surface a field or an outlined button is drawn on,
// not only the composer row it was made for. The second is that the fields and
// the fill-less buttons actually USE it: a scan, because a new input copied
// from an old one is how the hairline would come back.

/** every surface a field or an outlined button sits on today */
const CONTROL_SURFACES = ['--bg', '--panel', '--panel2', '--chip', '--rail-card', '--bar'];

describe.each(builtinThemes.map((t) => [t.id, t] as const))(
  '%s: a control’s edge can be seen wherever a control is drawn (#1209)',
  (id, theme) => {
    const tokens = resolved(theme);
    it.each(CONTROL_SURFACES)('--control-edge on %s clears 3:1', (surface) => {
      expect(tokens[surface], `${id} ${surface} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
      const edge = derivedSurface('--control-edge', id, tokens);
      expect(
        ratio(edge, tokens[surface]),
        `${id}: --control-edge on ${surface} (${edge} on ${tokens[surface]})`
      ).toBeGreaterThanOrEqual(3);
    });
  }
);

describe('fields and fill-less buttons do not wear the hairline (#1209)', () => {
  const SRC = path.join(__dirname, '..');
  const HAIRLINE = /\bborder:\s*['"`]?1px solid var\(--border\)/;
  const NL = String.fromCharCode(10);

  function sources(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) sources(full, out);
      else if (entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) out.push(full);
    }
    return out;
  }

  /**
   * Every full-box hairline border in a component, with the JSX element it is
   * written on (the nearest opening tag above it) and whether the same style
   * says the background is transparent.
   */
  function hairlines(): Array<{ where: string; tag: string; transparent: boolean }> {
    const found: Array<{ where: string; tag: string; transparent: boolean }> = [];
    for (const file of sources(SRC)) {
      const lines = fs.readFileSync(file, 'utf8').split(NL);
      lines.forEach((line, i) => {
        if (!HAIRLINE.test(line) || /^\s*(\/\/|\*)/.test(line)) return;
        let tag = '';
        for (let j = i; j >= Math.max(0, i - 40) && !tag; j -= 1) {
          if (/^\s*(\/\/|\*)/.test(lines[j])) continue;
          const opened = [...lines[j].matchAll(/<([a-z][a-z0-9]*)\b/g)].pop();
          if (opened) tag = opened[1];
        }
        const near = lines.slice(Math.max(0, i - 6), i + 7).join(NL);
        const transparent = /background:\s*(?:[^,\n]*\?\s*[^:\n]*:\s*)?'transparent'/.test(near);
        found.push({ where: `${path.relative(SRC, file).replace(/\\/g, '/')}:${i + 1}`, tag, transparent });
      });
    }
    return found;
  }

  it('no <input>, <textarea> or <select> has the hairline as its edge', () => {
    const fields = hairlines().filter((h) => ['input', 'textarea', 'select'].includes(h.tag));
    expect(fields.map((f) => f.where), 'a field’s edge is how an empty one is found: use --control-edge').toEqual([]);
  });

  it('no <button> with a transparent background has the hairline as its edge', () => {
    const bare = hairlines().filter((h) => h.tag === 'button' && h.transparent);
    expect(bare.map((b) => b.where), 'an outlined button with no fill: use --control-edge').toEqual([]);
  });

  it('the shared field styles use it too (a style object is not a tag the scan can see)', () => {
    // each of these is spread onto inputs and selects from a named constant
    const shared: Array<[string, string]> = [
      ['components/CardPolicyRows.tsx', 'selectStyle'],
      ['components/ComposeDialog.tsx', 'composeFieldStyle'],
      ['components/DispatchDialog.tsx', 'fieldStyle'],
      ['components/McpAddForm.tsx', 'field'],
      ['components/FindBar.tsx', 'chip'],
      ['components/SessionsStrip.tsx', 'lineButton'],
    ];
    for (const [file, name] of shared) {
      const text = fs.readFileSync(path.join(SRC, file), 'utf8');
      const at = text.search(new RegExp(`const ${name}\\b`));
      expect(at, `${file}: ${name}`).toBeGreaterThanOrEqual(0);
      // to the constant's own closing brace, at the start of a line
      const body = text.slice(at, text.indexOf(NL + '}', at));
      expect(body, `${file}: ${name}`).toContain('var(--control-edge)');
      expect(body, `${file}: ${name}`).not.toMatch(HAIRLINE);
    }
  });

  it('the stylesheet’s outlined buttons use it', () => {
    const css = fs.readFileSync(path.join(__dirname, 'tokens.css'), 'utf8');
    const at = css.indexOf('.doc-btn,' + NL + '.diff-btn {');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(css.slice(at, css.indexOf('}', at))).toContain('border: 1px solid var(--control-edge)');
  });
});

// ── WAITING ON YOU: THE WASH AND THE GOLD (#1351) ─────────────────────────────
//
// A session waiting on you — an approval, a question, its next prompt — washes
// its tab, its row and its pill in that state's colour at `WAIT_WASH` percent,
// and writes its word on the wash in the state's INK. The word is real text
// (9–9.5px), so AA; the ring on the wash is a meaningful mark, so 1.4.11's 3:1;
// and the session's name on it is `--text`, AA again. Measured over every
// surface a wash sits on, in all four themes: the rail card and canvas (a row
// in a group, a loose one), the panel and panel2 (the strip, the tab strip),
// and an automatic group's own surface.
//
// The gold is the new colour here, and it carries a second promise: it is
// OUTSIDE the 20-70 degree band `shared/reserved-hue.ts` keeps for "needs
// you", in every theme. A finished turn is waiting on you, but it is the calm
// one of the three, and the band is what tells the other two apart from it.
//
// The surfaces: a row's and a pill's (the rail card and canvas, the panels, an
// automatic group's surface). A CLOSED GROUP'S HEADER washes its summary
// OPAQUELY over the card rather than over the header's own fill — over an
// automatic group's darker `--auto-head` a see-through wash measured 4.07:1 —
// so it is the `--rail-card` case, and the last block below holds the
// component to that. The tokens: the three waiting states, and `crashed`,
// which a group's roll-up names in its own colour and a counted crashed row is
// washed in. The ring is drawn in the same ink as the word, so 4.5:1 here
// covers its 3:1 too.
const WASH_SURFACES = ['--rail-card', '--rail-canvas', '--panel', '--panel2', '--auto-surface'] as const;
const WASH_TOKENS = [...new Set(Object.values(ROLLUP_TOKEN))];

describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s: words on the waiting wash (#1351)', (id, theme) => {
  const tokens = resolved(theme);
  const surface = (name: string): string =>
    name === '--auto-surface' ? derivedSurface(name, id, tokens) : tokens[name];
  const fills: Array<[string, () => string]> = WASH_SURFACES.map(
    (f) => [f, () => surface(f)] as [string, () => string]
  );
  const cases = WASH_TOKENS.flatMap((token) => fills.map(([name, under]) => [token, name, under] as const));

  it.each(cases)('%s: its word and the name on its wash over %s', (token, name, underOf) => {
    const under = underOf();
    const hue = tokens[`--status-${token}`];
    const ink = tokens[`--status-${token}-ink`];
    for (const [t, v] of [['hue', hue], ['ink', ink], [name, under]] as const) {
      expect(v, `${id} ${token} ${t} must be #rrggbb to be measured`).toMatch(/^#[0-9a-f]{6}$/i);
    }
    const wash = mix(hue, under, WAIT_WASH / 100);
    expect(ratio(ink, wash), `${id}: --status-${token}-ink on ${WAIT_WASH}% over ${name} (${ink} on ${wash})`).toBeGreaterThanOrEqual(4.5);
    expect(ratio(tokens['--text'], wash), `${id}: --text on the ${token} wash over ${name}`).toBeGreaterThanOrEqual(4.5);
  });

  // A CLOSED GROUP with something working inside wears the working looks
  // (#1196), and three of them repaint its header's background in the group's
  // colour over the card. The name on it is `.rail-group-ink` (a hand-made
  // group) or `--auto-ink`; both must still read, at the heaviest of the
  // three (the default look's 20%).
  it.each([...GROUP_PALETTE, NEUTRAL])('a %s group: its name on the default working look', (c) => {
      const color = c === NEUTRAL ? tokens['--group-frame'] : c;
    const rule = /color-mix\(in srgb,\s*var\(--g\)\s*([\d.]+)%,\s*(#[0-9a-f]{6})\)/i.exec(
      theme.colorScheme === 'light'
        ? block(":root[data-color-scheme='light'] .rail-group-ink {")
        : block('\n.rail-group-ink {')
    );
    expect(rule).not.toBeNull();
    const ink = mix(color, rule![2], Number(rule![1]) / 100);
    const fill = mix(color, tokens['--rail-card'], 0.2);
    expect(ratio(ink, fill), `${id}: group ink ${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the waiting gold outside the band reserved for "needs you"', () => {
    for (const t of ['--status-waiting', '--status-waiting-ink']) {
      const c = hueOf(tokens[t]);
      expect(c, `${id} ${t}`).not.toBeNull();
      expect(isReservedColor(tokens[t]), `${id} ${t} ${tokens[t]} is at ${c!.hue.toFixed(1)} degrees`).toBe(false);
      // and on the far side of the band, not under it: a gold, not a red
      expect(c!.hue, `${id} ${t}`).toBeGreaterThan(RESERVED_HUE_TO);
    }
  });
});

// ── WAITING IS A WORD, NOT A FILL (#1405) ─────────────────────────────────────
//
// Two waiting tabs side by side were both washed gold, and the wash hid which
// one was open: the owner typed into the wrong session. A single session's
// tab, row and pill no longer wash for waiting; the state is its WORD (and the
// row's and pill's edge bar), and the fill belongs to selection. So the word
// now sits on whatever that surface is when it is NOT washed: the bare tab
// strip (`--panel2`) for an unselected tab, the identity wash for the open
// one, the bare list and strip surfaces for a row or pill, and a selected
// row's or pill's accent tint. Every one of those is measured here, in every
// theme, for every waiting state's ink — and for every accent where an accent
// is under it.
const WAIT_INK_TOKENS = [...new Set(Object.values(WAIT_TOKEN))];
describe.each(builtinThemes.map((t) => [t.id, t] as const))('%s: the waiting word without a wash (#1405)', (id, theme) => {
  const tokens = resolved(theme);
  const inkOf = (token: string): string => tokens[`--status-${token}-ink`];
  // On a tab the word ALWAYS sits on its own `--panel2` field: on an
  // unselected tab that is the strip's own colour, so it paints nothing; on the
  // open tab it lifts the word off the identity wash, where the state inks
  // measured 4.04:1 (nordic, indigo) to 4.40:1 (daylight) — under AA. One field
  // for both, so a tab is the same width whether it is open or not.
  it.each(WAIT_INK_TOKENS)('%s: on a tab, its own --panel2 field', (token) => {
    expect(ratio(inkOf(token), tokens['--panel2']), `${id} ${token} on --panel2`).toBeGreaterThanOrEqual(4.5);
  });
  it('the tab strip IS --panel2, so the field is invisible on an unselected tab', () => {
    const dv = fs.readFileSync(path.join(__dirname, 'dockview-tokens.css'), 'utf8');
    expect(dv).toMatch(/--dv-tabs-and-actions-container-background-color:\s*var\(--panel2\);/);
  });
  it.each(WAIT_INK_TOKENS)('%s: on a row or pill, bare or selected', (token) => {
    for (const under of ['--rail-card', '--rail-canvas', '--panel', '--panel2']) {
      expect(ratio(inkOf(token), tokens[under]), `${id} ${token} on ${under}`).toBeGreaterThanOrEqual(4.5);
      for (const accent of ACCENT_TOKENS) {
        // the row's 10% and the pill's 12%: the heavier is the harder case
        const sel = mix(tokens[accent], tokens[under], 0.12);
        expect(ratio(inkOf(token), sel), `${id} ${token} on ${accent} 12% over ${under}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('the waiting wash is painted at the strength this measures (#1351)', () => {
  const read = (rel: string): string => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
  it('the tab: no waiting fill at all (#1405) — the open tab owns the fill', () => {
    const dv = read('theme/dockview-tokens.css');
    expect(dv).not.toContain('--wait-hue');
    expect(dv).not.toMatch(/\[data-wait-state\][^{]*\{[^}]*background/);
  });
  it("the tab's state word sits on its own --panel2 field (#1405)", () => {
    const dv = read('theme/dockview-tokens.css').replace(/\r\n/g, '\n');
    expect(dv).toMatch(/\.identity-tab \[data-tab-state\] \{[^}]*background: var\(--panel2\);/);
  });
  it.each(['components/SessionRow.tsx', 'components/StripPill.tsx'])('%s no longer washes for waiting (#1405)', (rel) => {
    expect(read(rel)).not.toContain('tint(hue, WAIT_WASH)');
  });
  it("the strip's group box washes its summary at WAIT_WASH, over its own card", () => {
    expect(read('components/StripGroupEntry.tsx')).toContain('background: tint(`var(--status-${leadToken})`, WAIT_WASH)');
  });
  it("the left list's closed group washes its summary OPAQUELY over the card", () => {
    expect(read('components/SessionsRail.tsx')).toContain(
      'background: `color-mix(in srgb, var(--status-${leadToken}) ${WAIT_WASH}%, var(--rail-card))`'
    );
  });
});
