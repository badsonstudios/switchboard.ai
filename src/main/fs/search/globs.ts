// The Search view's include and exclude boxes (issue 2094, §5.37).
//
// WHY INCLUDES ARE MATCHED HERE AND NOT BY RIPGREP. Measured on 15.0.0: a file an
// include glob names is searched EVEN IF GIT IGNORES IT, because a glob on the
// command line outranks every ignore rule. `*.log` would search the logs a
// repository ignores, and `*` everything. An exclude can only ever take files
// away, so those do go to ripgrep, which then never opens the folders they name.
//
// ONE MEANING FOR BOTH BOXES, git's own: without a slash a name matches at any
// depth (`*.md`, `node_modules`), with one it is a path from the session's folder
// (`src/main`), and naming a folder names everything in it. Case does not matter.
//
// NO REGULAR EXPRESSION is built from what was typed. The matcher keeps the set of
// places it could be in the pattern, so its cost is the pattern times the path,
// whatever the pattern is.

type Token =
  | { readonly t: 'char'; readonly c: string }
  /** `?` */
  | { readonly t: 'one' }
  /** `*` */
  | { readonly t: 'many' }
  /** two stars and a slash: any number of whole folders, or none */
  | { readonly t: 'folders' }
  /** two stars at the end: everything below */
  | { readonly t: 'all' }
  | { readonly t: 'set'; readonly not: boolean; readonly ranges: ReadonlyArray<readonly [string, string]> };

/** More alternatives than this in one box is a mistake, or somebody trying something. */
const MAX_PATTERNS = 100;
/**
 * Nor more pieces in all of them together. Every path is held against every piece,
 * on main's own thread. The longest box without braces has half as many.
 */
const MAX_TOKENS = 2_000;
const BACKSLASH = String.fromCharCode(92);

export interface Globs {
  /** no patterns at all: everything passes, and nothing is taken away */
  readonly empty: boolean;
  /** one pattern each, with no braces left, anchored the way ripgrep reads them */
  readonly patterns: readonly string[];
  /** does this path, relative and with `/`, match any of them? */
  matches(rel: string): boolean;
}

/** Split on the commas that are not inside braces or brackets. Null when those do not pair up. */
function splitTop(text: string): string[] | null {
  const parts: string[] = [];
  let depth = 0;
  let set = false;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === BACKSLASH) i += 1;
    else if (set) set = c !== ']';
    else if (c === '[') set = true;
    else if (c === '{') depth += 1;
    else if (c === '}') depth -= 1;
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
    if (depth < 0) return null;
  }
  if (depth !== 0 || set) return null;
  parts.push(text.slice(from));
  return parts;
}

/** `a{b,c}d` as `abd` and `acd`. Null when there would be too many. */
function expand(pattern: string): string[] | null {
  let open = -1;
  let depth = 0;
  let set = false;
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === BACKSLASH) i += 1;
    else if (set) set = c !== ']';
    else if (c === '[') set = true;
    else if (c === '{') {
      if (depth === 0) open = i;
      depth += 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth !== 0) continue;
      const out: string[] = [];
      for (const choice of splitTop(pattern.slice(open + 1, i)) ?? []) {
        const rest = expand(pattern.slice(0, open) + choice + pattern.slice(i + 1));
        if (!rest || out.length + rest.length > MAX_PATTERNS) return null;
        out.push(...rest);
      }
      return out;
    }
  }
  return [pattern];
}

/** Null when a bracket is not closed or a backslash escapes nothing. */
function tokensOf(pattern: string): Token[] | null {
  const out: Token[] = [];
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i];
    if (c === BACKSLASH) {
      i += 1;
      if (i >= pattern.length) return null;
      out.push({ t: 'char', c: pattern[i] });
    } else if (c === '?') out.push({ t: 'one' });
    else if (c === '*') {
      let end = i;
      while (pattern[end + 1] === '*') end += 1;
      const whole = end > i && (i === 0 || pattern[i - 1] === '/');
      if (whole && pattern[end + 1] === '/') {
        out.push({ t: 'folders' });
        end += 1;
      } else out.push({ t: whole && end + 1 === pattern.length ? 'all' : 'many' });
      i = end;
    } else if (c === '[') {
      const not = pattern[i + 1] === '!' || pattern[i + 1] === '^';
      const from = i + (not ? 2 : 1);
      const close = pattern.indexOf(']', from + 1);
      if (close === -1) return null;
      const ranges: Array<readonly [string, string]> = [];
      for (let k = from; k < close; k += 1) {
        if (pattern[k + 1] === '-' && k + 2 < close) {
          ranges.push([pattern[k], pattern[k + 2]]);
          k += 2;
        } else ranges.push([pattern[k], pattern[k]]);
      }
      out.push({ t: 'set', not, ranges });
      i = close;
    } else out.push({ t: 'char', c });
  }
  return out;
}

function takes(token: Token, c: string): boolean {
  if (token.t === 'char') return token.c === c;
  if (c === '/') return false;
  if (token.t === 'one') return true;
  if (token.t !== 'set') return false;
  return token.ranges.some(([a, b]) => c >= a && c <= b) !== token.not;
}

/** Does the pattern match all of `path`, or a folder `path` is in? */
function matchesPath(tokens: readonly Token[], path: string): boolean {
  let at = new Set<number>([0]);
  /** a token that can match nothing is also already past */
  const settle = (states: Set<number>): Set<number> => {
    for (const s of states) {
      const t = tokens[s]?.t;
      if (t === 'many' || t === 'folders' || t === 'all') states.add(s + 1);
    }
    return states;
  };
  settle(at);
  for (let i = 0; i < path.length; i += 1) {
    const c = path[i];
    // the pattern is used up at the end of a folder's name: everything in it matches
    if (c === '/' && at.has(tokens.length)) return true;
    const next = new Set<number>();
    for (const s of at) {
      const token = tokens[s];
      if (!token) continue;
      if (token.t === 'all') next.add(s);
      else if (token.t === 'many') {
        if (c !== '/') next.add(s);
      } else if (token.t === 'folders') {
        // still in the middle of a folder's name, or just past one
        next.add(s);
      } else if (takes(token, c)) next.add(s + 1);
    }
    // `folders` may only be left at a slash, so it settles there and not before
    if (c === '/') settle(next);
    else {
      for (const s of next) {
        const t = tokens[s]?.t;
        if (t === 'many' || t === 'all') next.add(s + 1);
      }
    }
    at = next;
    if (at.size === 0) return false;
  }
  return at.has(tokens.length);
}

/**
 * One box, read. Null when it does not make sense: brackets or braces that do not
 * pair up, or more alternatives than anybody means.
 *
 * `windows`: a backslash is the other way to write a slash. Elsewhere it takes away
 * the next character's meaning, as it does in a shell.
 */
export function readGlobs(text: string, windows: boolean): Globs | null {
  const parts = splitTop(windows ? text.split(BACKSLASH).join('/') : text);
  if (!parts) return null;
  const patterns: string[] = [];
  for (const part of parts) {
    const alternatives = expand(part.trim());
    if (!alternatives) return null;
    for (const alternative of alternatives) {
      let p = alternative.trim();
      while (p.startsWith('./')) p = p.slice(2);
      while (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
      if (p === '' || p === '.' || p === '/') continue;
      // `**/` in front is also what keeps a leading `!` or `#` an ordinary character
      if (!p.includes('/')) p = `**/${p}`;
      else if (!p.startsWith('/')) p = `/${p}`;
      if (!patterns.includes(p)) patterns.push(p);
      if (patterns.length > MAX_PATTERNS) return null;
    }
  }
  const compiled: Token[][] = [];
  let pieces = 0;
  for (const p of patterns) {
    const tokens = tokensOf((p.startsWith('/') ? p.slice(1) : p).toLowerCase());
    if (!tokens) return null;
    compiled.push(tokens);
    pieces += tokens.length;
    if (pieces > MAX_TOKENS) return null;
  }
  return {
    empty: patterns.length === 0,
    patterns,
    matches: (rel) => {
      const path = rel.toLowerCase();
      return compiled.some((tokens) => matchesPath(tokens, path));
    },
  };
}

/** A real folder name as a glob that matches that name and nothing else. */
export function literalGlob(rel: string): string {
  return `/${[...rel].map((c) => ('*?[]{}'.includes(c) ? `[${c}]` : c === BACKSLASH ? BACKSLASH + c : c)).join('')}`;
}
