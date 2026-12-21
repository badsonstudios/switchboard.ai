// "Which function am I in?" for the editor's breadcrumb (E43 step 2, §5.37).
//
// NOT MONACO'S OUTLINE, because there is none to ask: the symbol providers live
// in the four rich language services this app leaves out of the bundle on
// purpose (#191, `monaco-languages.ts`), and the colouring grammars have no
// idea of a declaration. So this reads lines: a declaration is a line that
// looks like one, and its body is everything indented under it.
//
// That is right for code a formatter has been near and merely unhelpful for the
// rest: a missed declaration shows the one around it, or nothing. A language
// with no rule here shows no symbol. Pure.

export interface CodeSymbol {
  readonly name: string;
  /** 1-based, both ends included */
  readonly line: number;
  readonly endLine: number;
}

/** Lines longer than this are data or minified code, never a declaration. */
const MAX_LINE = 400;

const C_LIKE = [
  // a type
  /^\s*(?:(?:public|private|protected|internal|static|sealed|abstract|final|partial|readonly|ref|unsafe|file|data)\s+)*(?:class|struct|interface|enum|record(?:\s+(?:class|struct))?)\s+(\w+)/,
  // a method: at least one modifier, so a call or a `return x(` cannot match
  /^\s*(?:(?:public|private|protected|internal|static|virtual|override|abstract|async|sealed|final|synchronized|extern|partial|unsafe)\s+)+(?:[\w<>[\],.?]+\s+)*(\w+)\s*(?:<[^>()]*>)?\s*\(/,
];

const SCRIPT = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:class|interface|enum|namespace)\s+([\w$]+)/,
  /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([\w$]+)/,
  // const name = (a) => ...   const name = async function
  /^\s*(?:export\s+)?(?:const|let|var)\s+([\w$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[\w$]+\s*=>)/,
  // a class method: `name(args) {` with the brace on the line, and not a keyword
  /^\s+(?:(?:public|private|protected|static|async|get|set|override)\s+)*(?!(?:if|for|while|switch|catch|with|function|return)\b)([\w$#]+)\s*\([^;]*\)\s*(?::\s*[^{;]+)?\{\s*$/,
];

const RULES: Readonly<Record<string, readonly RegExp[]>> = {
  csharp: C_LIKE,
  java: C_LIKE,
  python: [/^\s*(?:async\s+)?(?:def|class)\s+(\w+)/],
  powershell: [/^\s*(?:function|filter|class|enum)\s+([\w:-]+)/i],
  typescript: SCRIPT,
  javascript: SCRIPT,
  go: [/^func\s+(?:\([^)]*\)\s*)?(\w+)/, /^type\s+(\w+)/],
  rust: [
    /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:const|async|unsafe)\s+)*(?:fn|struct|enum|trait|mod)\s+(\w+)/,
  ],
  shell: [/^\s*function\s+([\w:-]+)/, /^\s*([\w:-]+)\s*\(\)\s*(?:\{.*)?$/],
};

/** How far a line is indented, a tab counting as four. */
function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n += 1;
    else if (ch === '\t') n += 4;
    else break;
  }
  return n;
}

function declaredName(line: string, rules: readonly RegExp[]): string | undefined {
  if (line.length > MAX_LINE) return undefined;
  for (const rule of rules) {
    const name = rule.exec(line)?.[1];
    if (name) return name;
  }
  return undefined;
}

interface Open {
  name: string;
  line: number;
  depth: number;
}

function byIndentation(lines: readonly string[], rules: readonly RegExp[]): CodeSymbol[] {
  const found: CodeSymbol[] = [];
  const open: Open[] = [];
  let last = 0; // the last line with anything on it
  const closeTo = (keep: (o: Open) => boolean): void => {
    while (open.length > 0 && !keep(open[open.length - 1])) {
      const o = open.pop()!;
      found.push({ name: o.name, line: o.line, endLine: Math.max(o.line, last) });
    }
  };
  lines.forEach((text, i) => {
    const body = text.trim();
    // `#` is a comment (Python, shell, PowerShell) or a directive (C#), and both
    // sit in column 0 inside a function without ending it
    if (body === '' || body.startsWith('#')) return;
    const depth = indentOf(text);
    // a brace or a bracket at the declaration's own depth belongs to it
    const bracket = /^[{})\]]/.test(body);
    closeTo((o) => (bracket ? o.depth <= depth : o.depth < depth));
    const name = bracket ? undefined : declaredName(text, rules);
    if (name) open.push({ name, line: i + 1, depth });
    last = i + 1;
  });
  closeTo(() => false);
  return found.sort((a, b) => a.line - b.line);
}

/** Markdown: a heading runs to the next one at its level or above. */
function byHeading(lines: readonly string[]): CodeSymbol[] {
  const found: CodeSymbol[] = [];
  const open: Open[] = [];
  let fence: string | null = null;
  // front matter is not prose: a `# comment` in it is YAML's
  const start = lines[0]?.trimEnd() === '---' ? lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---') + 1 : 0;
  const closeTo = (level: number, before: number): void => {
    while (open.length > 0 && open[open.length - 1].depth >= level) {
      const o = open.pop()!;
      found.push({ name: o.name, line: o.line, endLine: before });
    }
  };
  lines.forEach((text, i) => {
    if (i < start || text.length > MAX_LINE) return;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (mark && fence === null) {
      fence = mark;
      return;
    }
    if (fence !== null) {
      // closed by the same marker, at least as long
      if (mark?.startsWith(fence)) fence = null;
      return;
    }
    const heading = /^ {0,3}(#{1,6})\s+(\S.*)$/.exec(text);
    if (!heading) return;
    closeTo(heading[1].length, i);
    open.push({
      name: heading[2].replace(/\s+#+\s*$/, '').trim(),
      line: i + 1,
      depth: heading[1].length,
    });
  });
  closeTo(0, lines.length);
  return found.sort((a, b) => a.line - b.line);
}

/** The declarations in `text`, in line order; empty for a language with no rule. */
export function codeOutline(text: string, language: string): CodeSymbol[] {
  const rules = RULES[language];
  if (!rules && language !== 'markdown' && language !== 'mdx') return [];
  const lines = text.split(/\r\n|\r|\n/);
  return rules ? byIndentation(lines, rules) : byHeading(lines);
}

/** The innermost symbol `line` is inside, or undefined. */
export function symbolAt(symbols: readonly CodeSymbol[], line: number): CodeSymbol | undefined {
  let best: CodeSymbol | undefined;
  for (const s of symbols) {
    if (s.line > line) break;
    // in line order, so a later match is a deeper one
    if (s.endLine >= line) best = s;
  }
  return best;
}
