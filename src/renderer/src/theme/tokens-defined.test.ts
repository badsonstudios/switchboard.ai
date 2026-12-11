// Every custom property the renderer reads is one something defines (issue 1761).
//
// A `var(--name)` that nothing defines does not fail loudly: the browser falls
// back to the second argument, or to the property's initial value, and the
// thing simply draws in the wrong colour. The project card's "N need you" asked
// for `--status-needs-ink`, a name that never existed, and drew grey for as
// long as it was there. This test is the loud failure that bug never had.
//
// "Defined" means declared where the app can declare a custom property:
//   - a stylesheet (`--name: value;` in any .css under the renderer);
//   - a built-in theme file (a `"--name": "value"` key);
//   - code that sets one: a style-object key (`'--name': value`, or
//     `['--name' as string]: value`) or a `setProperty('--name', …)`.
// A name built at run time (`var(--ai-ink-${id})`) reads here as its prefix,
// and is defined when some definition is written with that same prefix. That
// is a weak check for a broad prefix: every `var(--status-${…})` passes on any
// `--status-*` name. The status family is checked name by name in
// tokens.drift.test.ts (STATUS_TOKENS), not here. Neither is a token name kept
// as a plain string and read later through `var(${name})` (LaneGutter's lane
// list, which has its own test): a bare '--x' string is also how CLI flags
// are written, so it cannot be read as a use.
// Comments are not code: a note that names a missing token is not a use.
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const RENDERER = path.join(__dirname, '..', '..');

/**
 * Names known to be undefined, each drawing in a fallback today, and each
 * waiting on a decision about what it SHOULD draw in. The list is exact: a
 * new missing name fails the test, and so does fixing one of these without
 * taking it off the list.
 */
const KNOWN_UNDEFINED: Record<string, string[]> = {
  // `--accent` was once a per-session identity hue set on a session card;
  // nothing sets it now. The composer's file-drop hint (FeedView) and the
  // waiting sibling-message box (SiblingMessages) lose their colour: the
  // border falls back to the text colour and the wash to nothing. Waiting on:
  // which hue a drop hint and a sibling message should wear.
  '--accent': ['src/components/FeedView.tsx', 'src/components/SiblingMessages.tsx'],
  // the composer's file-drop hint again: no radius token by this name, so
  // its corners are square. Waiting on: which radius it should have.
  '--radius': ['src/components/FeedView.tsx'],
};

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) filesUnder(p, out);
    else if (/\.(tsx?|css|json|html)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

const NAME = '--[A-Za-z0-9_-]+';

/** the text with its comments blanked: block comments, and line comments
 *  that start a line or follow a space (so `https://` in a string survives) */
function code(file: string, text: string): string {
  const noBlocks = text.replace(/\/\*[\s\S]*?\*\//g, ' ');
  if (file.endsWith('.css') || file.endsWith('.json')) return noBlocks;
  return noBlocks.replace(/(^|\s)\/\/.*$/gm, '$1');
}

/** the custom properties some code reads with `var()`, by name */
function usedIn(text: string): string[] {
  return [...text.matchAll(new RegExp(`var\\(\\s*(${NAME})`, 'g'))].map((m) => m[1]);
}

/** the custom properties a file declares, by name */
function definedIn(file: string, text: string): string[] {
  const out: string[] = [];
  if (file.endsWith('.css') || file.endsWith('.html')) {
    // a declaration, not a use: `--a: x` follows `{`, `;`, a space or a line start
    for (const m of text.matchAll(new RegExp(`(?:^|[{;\\s])(${NAME})\\s*:`, 'gm'))) out.push(m[1]);
  } else if (file.endsWith('.json')) {
    for (const m of text.matchAll(new RegExp(`"(${NAME})"\\s*:`, 'g'))) out.push(m[1]);
  } else {
    // a style-object key: '--a': …, "--a": …, ['--a' as string]: …, [`--a-${x}`]: …
    const key = new RegExp(
      `\\[?['"\`](${NAME})(?:\\$\\{[^}]*\\}[^'"\`]*)?['"\`](?:\\s+as\\s+[\\w.]+)?\\]?\\s*:`,
      'g'
    );
    for (const m of text.matchAll(key)) out.push(m[1]);
    for (const m of text.matchAll(new RegExp(`setProperty\\(\\s*['"\`](${NAME})`, 'g'))) out.push(m[1]);
  }
  return out;
}

function scan(): { used: Map<string, Set<string>>; defined: Set<string> } {
  const used = new Map<string, Set<string>>();
  const defined = new Set<string>();
  for (const file of filesUnder(RENDERER)) {
    const text = code(file, fs.readFileSync(file, 'utf8'));
    const rel = path.relative(RENDERER, file).split(path.sep).join('/');
    for (const name of usedIn(text)) {
      if (!used.has(name)) used.set(name, new Set());
      used.get(name)!.add(rel);
    }
    for (const name of definedIn(file, text)) defined.add(name);
  }
  return { used, defined };
}

/** a name that ends in `-` was cut short by a `${…}`: it is a prefix */
function isDefined(name: string, defined: Set<string>): boolean {
  if (defined.has(name)) return true;
  if (!name.endsWith('-')) return false;
  return [...defined].some((d) => d.startsWith(name));
}

describe('every var(--token) the renderer reads is defined (issue 1761)', () => {
  const { used, defined } = scan();

  it('has something to check', () => {
    // a scan that silently found nothing would pass everything below
    expect(used.size).toBeGreaterThan(50);
    expect(defined.has('--status-needs-input-ink')).toBe(true);
    expect(defined.has('--text')).toBe(true);
    // a definition written as an inline style key (ProjectCard's `--p`)
    expect(defined.has('--p')).toBe(true);
  });

  it('names no token that nothing defines, beyond the known list', () => {
    const missing = [...used]
      .filter(([name]) => !isDefined(name, defined))
      .map(([name, where]) => `${name} (${[...where].sort().join(', ')})`)
      .sort();
    // exact, files and all: a NEW use of a known-missing name in another file
    // fails too, and so does fixing one without taking it off the list
    const known = Object.entries(KNOWN_UNDEFINED)
      .map(([name, where]) => `${name} (${[...where].sort().join(', ')})`)
      .sort();
    expect(missing).toEqual(known);
  });

  it("draws the project card's \"need you\" in the waiting ink (ProjectCard.tsx)", () => {
    const card = fs.readFileSync(path.join(RENDERER, 'src', 'components', 'ProjectCard.tsx'), 'utf8');
    const needs = [...card.matchAll(/data-(?:project|worktree)-need style=\{\{ color: '([^']+)' \}\}/g)];
    expect(needs.map((m) => m[1])).toEqual(['var(--status-needs-input-ink)', 'var(--status-needs-input-ink)']);
  });

  it('sees the defect it is named for', () => {
    // the shape of the bug that started this: a plausible name nobody declared
    expect(isDefined('--status-needs-ink', defined)).toBe(false);
    // and the fallback inside it, which is what drew instead, is a use too
    expect(usedIn("color: 'var(--status-needs-ink, var(--muted))'")).toEqual(['--status-needs-ink', '--muted']);
  });

  it('reads a definition in each of the places one can be written', () => {
    expect(definedIn('a.css', ':root {\n  --a: 1px;\n}\n.x{--b:2px}')).toEqual(['--a', '--b']);
    expect(definedIn('a.css', '.x { color: var(--c); }')).toEqual([]);
    expect(definedIn('t.json', '{ "--d": "4px" }')).toEqual(['--d']);
    expect(definedIn('c.tsx', "style={{ '--e': 1, \"--f\": 2 }}")).toEqual(['--e', '--f']);
    expect(definedIn('c.tsx', "{ ['--g' as string]: color }")).toEqual(['--g']);
    expect(definedIn('c.ts', 'el.style.setProperty("--h", v)')).toEqual(['--h']);
    expect(definedIn('c.ts', 'const s = { [`--i-${id}`]: v };')).toEqual(['--i-']);
  });

  it('does not read a comment as a use', () => {
    const text = "// `var(--x, y)` is gone\n/* var(--z) */\nconst u = 'https://e'; const s = 'var(--w)';";
    expect(usedIn(code('c.tsx', text))).toEqual(['--w']);
  });
});
