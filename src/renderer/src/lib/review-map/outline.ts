// The functions in one TypeScript or JavaScript file, for the Review map (issue
// 1116, DESIGN §5.36).
//
// ⚠️ **A PARSE, NOT A TYPE CHECK, AND NOT THE `typescript` PACKAGE.** The map
// only needs where each named function starts and ends, which is a syntax
// question. `typescript` answers it too, but it is a dev dependency (nothing in
// the shipped app carries it since #191 dropped Monaco's 13 MB TS worker) and
// minified it is 3.56 MB; `@babel/parser` parses TS and JSX in 0.31 MB, pure
// JavaScript, MIT. Measured on the spike's fixture at about the same speed. The
// numbers are in `spike/findings/1116-review-map.md`.
//
// ⚠️ **RUN IN A WORKER, NEVER ON THE UI THREAD.** The fixture's 26 file versions
// (59k lines, `SessionGrid.tsx` twice) took 170–500 ms to parse. `review-map.worker`
// is the only caller in the app; tests call it directly.
//
// WHAT COUNTS AS A FUNCTION here is deliberately shallow: what a reader would
// name when saying "I changed X". Top-level function declarations, top-level
// `const x = () => …` / `function` expressions (also when wrapped, as in
// `memo(() => …)` or `x as T`), and methods of top-level classes as
// `Class.method`, and in a test file its top-level `describe` / `test` blocks.
// Functions inside functions are part of the function they are
// in: a React component's handlers are the component's change, and a map that
// listed every closure would be the file list again, only longer.
import { parse, type ParserPlugin } from '@babel/parser';

/** One named function, 1-based lines, both ends inclusive. */
export interface OutlineItem {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}

/** Extensions read as code. Everything else stops at the file level. */
const SCRIPT_EXT = /\.(?:[cm]?[jt]sx?)$/i;

/** Is this path one the map draws functions for? */
export function isScriptPath(path: string): boolean {
  return SCRIPT_EXT.test(path);
}

function pluginsFor(path: string): ParserPlugin[] {
  const lower = path.toLowerCase();
  // `.ts` must NOT get `jsx`: `<T>(x: T) => x` is a generic arrow in a .ts file
  // and an unclosed tag to the JSX grammar.
  if (/\.d\.[cm]?ts$/.test(lower)) return [['typescript', { dts: true }], 'decorators-legacy'];
  if (/\.[cm]?ts$/.test(lower)) return ['typescript', 'decorators-legacy'];
  if (/\.tsx$/.test(lower)) return ['typescript', 'jsx', 'decorators-legacy'];
  return ['jsx'];
}

/**
 * The structural slice of a Babel node this file reads. Written out rather than
 * imported from `@babel/types`, which is only a transitive dependency: the walk
 * below is guarded at every step, so a looser type costs nothing.
 */
interface Loc {
  start: { line: number };
  end: { line: number };
}
interface AstNode {
  type: string;
  loc?: Loc | null;
  leadingComments?: ReadonlyArray<{ loc?: Loc | null }> | null;
  [key: string]: unknown;
}

function isNode(v: unknown): v is AstNode {
  return typeof v === 'object' && v !== null && typeof (v as AstNode).type === 'string';
}

function child(n: AstNode, key: string): AstNode | null {
  const v = n[key];
  return isNode(v) ? v : null;
}

function children(n: AstNode, key: string): AstNode[] {
  const v = n[key];
  return Array.isArray(v) ? v.filter(isNode) : [];
}

/** The node's lines, starting at its doc comment when it has one. */
function linesOf(n: AstNode): { start: number; end: number } | null {
  if (!n.loc) return null;
  let start = n.loc.start.line;
  const first = n.leadingComments?.[0]?.loc;
  if (first && first.start.line < start) start = first.start.line;
  return { start, end: n.loc.end.line };
}

function nameOf(key: AstNode | null): string | null {
  if (!key) return null;
  if (key.type === 'Identifier' && typeof key.name === 'string') return key.name;
  if (key.type === 'PrivateName') {
    const id = child(key, 'id');
    return id && typeof id.name === 'string' ? `#${id.name}` : null;
  }
  if (key.type === 'StringLiteral' && typeof key.value === 'string') return key.value;
  if (key.type === 'NumericLiteral' && typeof key.value === 'number') return String(key.value);
  return null;
}

const FUNCTION_VALUE = new Set(['ArrowFunctionExpression', 'FunctionExpression']);
const WRAPPERS = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'ParenthesizedExpression',
]);

/**
 * Is this initializer a function, possibly wrapped? One call deep — `memo(() =>
 * …)`, `forwardRef(function X() …)`, `useCallback(…)` at module level — because
 * the wrapper is how a reader would still call it "the function X".
 */
function isFunctionValue(v: AstNode | null): boolean {
  let n = v;
  while (n && WRAPPERS.has(n.type)) n = child(n, 'expression');
  if (!n) return false;
  if (FUNCTION_VALUE.has(n.type)) return true;
  if (n.type === 'CallExpression') return children(n, 'arguments').some((a) => FUNCTION_VALUE.has(a.type));
  return false;
}

/** Strip `export` / `export default` off a top-level statement. */
function declarationOf(s: AstNode): AstNode | null {
  if (s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') {
    return child(s, 'declaration');
  }
  return s;
}

function classMembers(cls: AstNode, className: string, push: (name: string, n: AstNode) => void): void {
  const body = child(cls, 'body');
  if (!body) return;
  for (const m of children(body, 'body')) {
    const isMethod = m.type === 'ClassMethod' || m.type === 'ClassPrivateMethod' || m.type === 'TSDeclareMethod';
    const isFnProp =
      (m.type === 'ClassProperty' || m.type === 'ClassPrivateProperty' || m.type === 'ClassAccessorProperty') &&
      isFunctionValue(child(m, 'value'));
    if (!isMethod && !isFnProp) continue;
    // an overload signature has no body and changes nothing that runs
    if (m.type === 'TSDeclareMethod') continue;
    const name = m.kind === 'constructor' ? 'constructor' : nameOf(child(m, 'key'));
    if (name) push(`${className}.${name}`, m);
  }
}

/**
 * The functions in `text`, in source order, or `null` when it could not be
 * parsed at all. `errorRecovery` is on, so a file mid-edit with a stray brace
 * still outlines everything the parser could make sense of.
 *
 * A name that occurs twice (a function redeclared, two classes with the same
 * method in one file cannot happen, but `default` can) gets `#2`, `#3`… so that
 * every item has a key the two sides of a change can be matched on.
 */
export function outlineOf(path: string, text: string): OutlineItem[] | null {
  let program: AstNode | null;
  try {
    const file = parse(text, {
      sourceType: 'unambiguous',
      errorRecovery: true,
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      allowImportExportEverywhere: true,
      plugins: pluginsFor(path),
    }) as unknown as AstNode;
    program = child(file, 'program');
  } catch {
    return null;
  }
  if (!program) return null;
  const out: OutlineItem[] = [];
  const seen = new Map<string, number>();
  const push = (raw: string, n: AstNode): void => {
    const lines = linesOf(n);
    if (!lines) return;
    const count = (seen.get(raw) ?? 0) + 1;
    seen.set(raw, count);
    out.push({ name: count === 1 ? raw : `${raw}#${count}`, ...lines });
  };
  for (const stmt of children(program, 'body')) {
    const d = declarationOf(stmt);
    if (!d) continue;
    // the export keyword and the doc comment above it belong to the function
    const whole: AstNode = { ...d, loc: stmt.loc, leadingComments: stmt.leadingComments ?? d.leadingComments };
    if (d.type === 'FunctionDeclaration') {
      push(nameOf(child(d, 'id')) ?? 'default', whole);
    } else if (d.type === 'ClassDeclaration') {
      classMembers(d, nameOf(child(d, 'id')) ?? 'default', push);
    } else if (d.type === 'VariableDeclaration') {
      const decls = children(d, 'declarations');
      for (const v of decls) {
        if (!isFunctionValue(child(v, 'init'))) continue;
        const name = nameOf(child(v, 'id'));
        // one declarator: the statement is the function. Several: each its own.
        if (name) push(name, decls.length === 1 ? whole : v);
      }
    } else if (stmt.type === 'ExportDefaultDeclaration' && isFunctionValue(d)) {
      push('default', whole);
    } else if (d.type === 'ExpressionStatement') {
      const block = testBlockName(child(d, 'expression'));
      if (block) push(block, whole);
    }
  }
  return out;
}

/** Callees whose top-level call is a unit of a test file, as a reader names it. */
const TEST_BLOCKS = new Set(['describe', 'it', 'test', 'suite', 'test.describe']);

/** `a.b.c` for an identifier or member chain, or null. */
function calleeName(n: AstNode | null): string | null {
  if (!n) return null;
  if (n.type === 'Identifier' && typeof n.name === 'string') return n.name;
  if (n.type === 'MemberExpression') {
    const obj = calleeName(child(n, 'object'));
    const prop = nameOf(child(n, 'property'));
    return obj && prop ? `${obj}.${prop}` : null;
  }
  return null;
}

/**
 * A top-level `describe('x', …)` / `test('x', …)` / `test.describe('x', …)`,
 * named as the reader would say it, or null.
 *
 * ⚠️ **FOUND ON THE SPIKE'S OWN FIXTURE.** A test file has almost no top-level
 * functions — it is a few `describe` calls — so without this every test file
 * in a change stopped at the file level, and in this repository that is about
 * half of every change. A modifier is kept in the name (`describe.skip`), so
 * skipping a block reads as removing one block and adding another: visible,
 * which is right for a change that turns a test off.
 */
function testBlockName(call: AstNode | null): string | null {
  if (!call || call.type !== 'CallExpression') return null;
  const callee = calleeName(child(call, 'callee'));
  if (!callee) return null;
  const base = callee.replace(/\.(only|skip|todo|concurrent|serial|parallel|fixme)$/, '');
  if (!TEST_BLOCKS.has(base)) return null;
  const title = children(call, 'arguments')[0];
  let text: string | null = null;
  if (title?.type === 'StringLiteral' && typeof title.value === 'string') text = title.value;
  if (title?.type === 'TemplateLiteral' && children(title, 'expressions').length === 0) {
    const q = children(title, 'quasis')[0];
    const v = q?.value as { cooked?: unknown } | undefined;
    if (typeof v?.cooked === 'string') text = v.cooked;
  }
  return text === null ? null : `${callee} '${text}'`;
}
