// What quick-open's box means and which files answer it (issue 2093, §5.37). Pure.
//
// NOT `fuzzy.ts`. The palette's matcher reads a few dozen titles whose words are
// separated by spaces. A file name's words are humps (`PayoutHandler`), the name
// matters more than the folders in front of it, and there can be fifty thousand
// of them inside one keystroke.

/** One file, with what ranking needs worked out once. */
export interface IndexedFile {
  /** relative to the folder, `/` between folders */
  readonly path: string;
  readonly lower: string;
  /** where the file's own name starts in `path` */
  readonly nameAt: number;
}

export interface FileHit {
  readonly path: string;
  readonly name: string;
  /** the folder it is in, or '' at the top */
  readonly dir: string;
  /** matched characters, as positions in `name` and in `dir` */
  readonly nameHits: readonly number[];
  readonly dirHits: readonly number[];
  readonly recent: boolean;
}

export interface FileQuery {
  /** what to look for: no spaces, `/` for every separator */
  readonly text: string;
  readonly line?: number;
  readonly column?: number;
}

const SLASH = 47;
const MAX_QUERY = 100;

export function indexFiles(files: readonly string[]): IndexedFile[] {
  return [...files]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((path) => {
      const lower = path.toLowerCase();
      // a letter whose lower case is longer would shift every position after it
      return { path, lower: lower.length === path.length ? lower : path, nameAt: path.lastIndexOf('/') + 1 };
    });
}

// `name:20`, `name:20:5`, and a colon whose number is still being typed
const COLON_LINE = /^(.*?):(\d*)(?::(\d*))?$/;
// what a C# or MSBuild error prints: `Program.cs(12,25)`. Straight after the
// name: `Copy (2).txt` is a file Windows named
const PAREN_LINE = /^(.*\S)\((\d+)(?:,(\d+))?\)$/;

const position = (digits: string | undefined): number | undefined => {
  const n = Number(digits || NaN);
  return Number.isSafeInteger(n) && n >= 1 ? n : undefined;
};

/** `folder` is what a pasted absolute path is cut down to size with. */
export function parseFileQuery(raw: string, folder: string): FileQuery {
  let text = raw.trim();
  const at = COLON_LINE.exec(text) ?? PAREN_LINE.exec(text);
  if (at) text = at[1];
  text = text.replaceAll('\\', '/');
  const root = `${folder.replaceAll('\\', '/').replace(/\/+$/, '')}/`;
  if (root !== '/' && text.toLowerCase().startsWith(root.toLowerCase())) text = text.slice(root.length);
  text = text.replace(/^(\.?\/)+/, '').replace(/\s+/g, '');
  // a long pasted path is cut from the FRONT: the name is what tells files apart
  text = text.slice(-MAX_QUERY);
  const line = position(at?.[2]);
  const column = line === undefined ? undefined : position(at?.[3]);
  return { text, ...(line === undefined ? {} : { line }), ...(column === undefined ? {} : { column }) };
}

const START = 12;
const WORD = 8;
const NEXT = 8;
const SAME_CASE = 1;
/** a match in the file's name beats the same match spread over its folders */
const IN_NAME = 20;
const NAME_STARTS_SO = 10;
const NAME_IS_SO = 20;

const isLower = (c: number): boolean => c >= 97 && c <= 122;
const isUpper = (c: number): boolean => c >= 65 && c <= 90;
const isDigit = (c: number): boolean => c >= 48 && c <= 57;

/** Does a word start at `i`: after a separator, at a hump, at a number? */
function startsWord(text: string, i: number): boolean {
  const before = text.charCodeAt(i - 1);
  const here = text.charCodeAt(i);
  if (isUpper(here)) return !isUpper(before) || (i + 1 < text.length && isLower(text.charCodeAt(i + 1)));
  if (isDigit(here)) return !isDigit(before);
  if (isLower(here)) return !isLower(before) && !isUpper(before);
  return before === SLASH;
}

// The best alignment of the whole query, not the leftmost: `pyhand` must take the
// H of Handler. `grid[i * width + j]` is the best score with query[i] AT j.
// One buffer, reused, because this runs for every file on every keystroke.
let grid = new Float64Array(4096);
const NONE = -1;

function align(query: string, lowerQuery: string, file: IndexedFile, from: number): number {
  const { path, lower } = file;
  const n = lowerQuery.length;
  const width = lower.length - from;
  if (n > width) return NONE;
  // most files do not match at all, and this says so without the grid
  let at = from;
  for (let i = 0; i < n; i += 1) {
    at = lower.indexOf(lowerQuery[i], at) + 1;
    if (at === 0) return NONE;
  }
  if (grid.length < n * width) grid = new Float64Array(n * width * 2);
  let last = NONE;
  for (let i = 0; i < n; i += 1) {
    const want = lowerQuery.charCodeAt(i);
    const row = i * width;
    let before = NONE; // the best of the row above, anywhere left of j
    last = NONE;
    for (let j = 0; j < width; j += 1) {
      let score = NONE;
      if (lower.charCodeAt(from + j) === want && (i === 0 || before !== NONE)) {
        const p = from + j;
        score = 1 + (j === 0 ? START : startsWord(path, p) ? WORD : 0);
        if (path.charCodeAt(p) === query.charCodeAt(i)) score += SAME_CASE;
        if (i > 0) {
          const touching = grid[row - width + j - 1];
          score += Math.max(before, touching === NONE ? NONE : touching + NEXT);
        }
      }
      grid[row + j] = score;
      if (score > last) last = score;
      if (i > 0 && grid[row - width + j] > before) before = grid[row - width + j];
    }
  }
  return last;
}

/** Where the alignment `align` just scored put each character. */
function traced(n: number, width: number, from: number): number[] {
  const out: number[] = [];
  let limit = width;
  let touching = false; // did the character after this one score for touching it?
  for (let i = n - 1; i >= 0; i -= 1) {
    const row = i * width;
    let best = -1;
    for (let j = 0; j < limit; j += 1) if (grid[row + j] !== NONE && (best < 0 || grid[row + j] > grid[row + best])) best = j;
    const next = limit - 1;
    if (touching && grid[row + next] !== NONE && grid[row + next] + NEXT >= grid[row + best]) best = next;
    out.push(from + best);
    limit = best;
    touching = true;
  }
  return out.reverse();
}

interface Scored {
  readonly file: IndexedFile;
  readonly score: number;
  readonly from: number;
  /** its place among the recent files, or -1 */
  readonly recent: number;
  /** see `tierOf` */
  readonly tier: number;
}

/** Where a query is looked for first: a query with a folder in it means the path. */
function score(query: string, lowerQuery: string, inPath: boolean, file: IndexedFile): Pick<Scored, 'file' | 'score' | 'from'> | null {
  if (!inPath) {
    const s = align(query, lowerQuery, file, file.nameAt);
    if (s !== NONE) {
      let total = s + IN_NAME;
      if (file.lower.startsWith(lowerQuery, file.nameAt)) {
        const rest = file.lower.charAt(file.nameAt + lowerQuery.length);
        total += rest === '' || rest === '.' ? NAME_IS_SO : NAME_STARTS_SO;
      }
      return { file, score: total, from: file.nameAt };
    }
  }
  const s = align(query, lowerQuery, file, 0);
  return s === NONE ? null : { file, score: s, from: 0 };
}

/**
 * 2: named in full, extension and all. 1: opened lately, and what was typed is in
 * its NAME; letters scattered over its folders are no reason to put it first.
 */
function tierOf(s: Pick<Scored, 'file' | 'from'>, recent: number, lowerQuery: string, inPath: boolean): number {
  const { lower, nameAt } = s.file;
  if (lowerQuery.length === lower.length - nameAt && lower.endsWith(lowerQuery)) return 2;
  return recent >= 0 && (inPath || s.from === nameAt) ? 1 : 0;
}

const better = (a: Scored, b: Scored): number =>
  b.tier - a.tier ||
  b.score - a.score ||
  // of two as good, the one opened lately, and the latest of those
  (a.recent < 0 ? Infinity : a.recent) - (b.recent < 0 ? Infinity : b.recent) ||
  a.file.path.length - b.file.path.length ||
  (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : 0);

function hit(query: string, lowerQuery: string, s: Scored): FileHit {
  const { path, nameAt } = s.file;
  let at: number[] = [];
  if (query) {
    align(query, lowerQuery, s.file, s.from);
    at = traced(query.length, path.length - s.from, s.from);
  }
  return {
    path,
    name: path.slice(nameAt),
    dir: nameAt === 0 ? '' : path.slice(0, nameAt - 1),
    nameHits: at.filter((i) => i >= nameAt).map((i) => i - nameAt),
    // the slash between the two is drawn by neither
    dirHits: at.filter((i) => i < nameAt - 1),
    recent: s.recent >= 0,
  };
}

/**
 * The files that match, best first, with the recently opened ones before the
 * rest (`tierOf` has the exceptions). `recent` is newest first and spelled as in the list. An empty query is
 * the recent files and then the list in its own order.
 */
export function rankFiles(
  files: readonly IndexedFile[],
  query: string,
  recent: readonly string[],
  limit: number
): { hits: FileHit[]; total: number } {
  const lowerQuery = query.toLowerCase();
  // the same guard as in `indexFiles`
  const asked = lowerQuery.length === query.length ? query : lowerQuery;
  const inPath = asked.includes('/');
  const place = new Map(recent.map((p, i) => [p, i]));
  let found: Scored[] = [];
  for (const file of files) {
    const s = asked ? score(asked, lowerQuery, inPath, file) : { file, score: 0, from: 0 };
    if (!s) continue;
    const at = place.get(file.path) ?? -1;
    found.push({ ...s, recent: at, tier: asked ? tierOf(s, at, lowerQuery, inPath) : 0 });
  }
  if (asked) found.sort(better);
  else {
    const lately = found.filter((s) => s.recent >= 0).sort((a, b) => a.recent - b.recent);
    found = [...lately, ...found.filter((s) => s.recent < 0)];
  }
  return { hits: found.slice(0, limit).map((s) => hit(asked, lowerQuery, s)), total: found.length };
}
