// The Review map's tree (issue 1116, DESIGN §5.36): the change, then groups,
// then files, then functions — derived with NO model call.
//
// Pure, and the only place the rules live. The worker feeds it hunks and
// outlines; the pane draws what it returns; the tests call it with hand-written
// inputs. Nothing here knows about git, Monaco or React.
//
// ⚠️ **GROUPS ARE BY LOCATION ONLY.** §5.36 has two groupings, by purpose
// (written by Claude) and by location (folders, "needing no model"). This spike
// may not spend subscription tokens, so it builds the second. A group is a
// file's folder, as git spells it; files at the root are their own group.
//
// ⚠️ **A HUNK IS A HUNK OF MONACO'S LINE DIFF**, the one the Changes tab draws,
// so a box's line is a place the diff viewer can actually show. See
// `review-map.worker.ts` for where they come from.
import type { LineHunk } from '../comment-only';
import type { OutlineItem } from './outline';

export type ChangeKind = 'added' | 'modified' | 'removed';

/**
 * Why a file has no function level. `not-script`: §5.36's spike is TS/JS only,
 * so a Markdown or JSON file stops at the file. `unread`: the app would not load
 * it (too large, not text). `unparsed`: it is a script and the parser gave up.
 * `late`: the map ran out of time before it reached this file.
 */
export type NoFunctions = 'not-script' | 'unread' | 'unparsed' | 'late';

/** One changed file, as the worker hands it over. */
export interface FileFacts {
  /** repo-relative, forward slashes, as git spells it */
  path: string;
  kind: ChangeKind;
  hunks: readonly LineHunk[];
  /** functions before and after; null on a side that does not exist or was not outlined */
  before: readonly OutlineItem[] | null;
  after: readonly OutlineItem[] | null;
  /** set when the file has no function level, and why */
  noFunctions?: NoFunctions;
}

export type NodeLevel = 'change' | 'group' | 'file' | 'function' | 'other';

export interface MapNode {
  /** stable across rebuilds of the same change, for the pane's collapsed set */
  id: string;
  level: NodeLevel;
  label: string;
  kind: ChangeKind;
  /** the file a click opens; absent on the change and on groups */
  path?: string;
  /** the MODIFIED-side line a click opens at (1-based) */
  line?: number;
  /** changed lines, files and functions only: added / removed */
  adds?: number;
  dels?: number;
  /** `other` boxes: how many hunks fall outside every function */
  hunks?: number;
  noFunctions?: NoFunctions;
  children: MapNode[];
}

/** Is a 1-based, end-exclusive range non-empty and overlapping [start, end]? */
function overlaps(from: number, toExclusive: number, start: number, end: number): boolean {
  return toExclusive > from && from <= end && toExclusive - 1 >= start;
}

function sizes(hunks: readonly LineHunk[]): { adds: number; dels: number } {
  let adds = 0;
  let dels = 0;
  for (const h of hunks) {
    adds += h.modifiedEnd - h.modifiedStart;
    dels += h.originalEnd - h.originalStart;
  }
  return { adds, dels };
}

/** Where a click on a hunk opens: its first modified line, never below 1. */
function lineFor(h: LineHunk | undefined, fallback = 1): number {
  return Math.max(1, h ? h.modifiedStart : fallback);
}

/**
 * The function boxes of one file, in reading order, plus the box for whatever
 * changed outside every function.
 *
 * A function is MODIFIED when a hunk touches it on either side: its new lines on
 * the modified side, or its old lines on the original side (a deletion inside it
 * leaves nothing on the modified side to find). ADDED when only the new side has
 * the name, REMOVED when only the old side does. A function renamed reads as one
 * removed and one added: there is nothing here that could tell a rename from a
 * replacement, and guessing would be the kind of inference §5.36 says must be
 * marked "not verified".
 */
export function functionNodes(f: FileFacts): MapNode[] {
  const before = f.before ?? [];
  const after = f.after ?? [];
  const beforeByName = new Map(before.map((b) => [b.name, b]));
  const afterNames = new Set(after.map((a) => a.name));
  const claimed = new Set<LineHunk>();
  const out: MapNode[] = [];
  const node = (name: string, kind: ChangeKind, line: number, touched: LineHunk[]): MapNode => ({
    id: `fn:${f.path}#${name}`,
    level: 'function',
    label: name,
    kind,
    path: f.path,
    line,
    ...sizes(touched),
    children: [],
  });

  for (const a of after) {
    const b = beforeByName.get(a.name);
    const touched = f.hunks.filter(
      (h) =>
        overlaps(h.modifiedStart, h.modifiedEnd, a.start, a.end) ||
        (b !== undefined && overlaps(h.originalStart, h.originalEnd, b.start, b.end))
    );
    for (const h of touched) claimed.add(h);
    if (!b) {
      // new on this side: the whole function is the change, and it opens at its
      // own first line rather than the first hunk's (an added file is ONE hunk)
      out.push({ ...node(a.name, 'added', a.start, touched), adds: a.end - a.start + 1, dels: 0 });
    } else if (touched.length > 0) {
      out.push(node(a.name, 'modified', lineFor(touched[0]), touched));
    }
  }
  for (const b of before) {
    if (afterNames.has(b.name)) continue;
    const touched = f.hunks.filter((h) => overlaps(h.originalStart, h.originalEnd, b.start, b.end));
    for (const h of touched) claimed.add(h);
    out.push({ ...node(b.name, 'removed', lineFor(touched[0]), touched), adds: 0, dels: b.end - b.start + 1 });
  }
  out.sort((x, y) => (x.line ?? 0) - (y.line ?? 0));

  const rest = f.hunks.filter((h) => !claimed.has(h));
  if (rest.length > 0 && out.length > 0) {
    out.push({
      id: `other:${f.path}`,
      level: 'other',
      label: '',
      kind: f.kind === 'removed' ? 'removed' : f.kind === 'added' ? 'added' : 'modified',
      path: f.path,
      line: lineFor(rest[0]),
      hunks: rest.length,
      ...sizes(rest),
      children: [],
    });
  }
  return out;
}

function baseName(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? path : path.slice(i + 1);
}

/** The folder a file is grouped under; '' for the repository's root. */
export function folderOf(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

export function fileNode(f: FileFacts): MapNode {
  const fns = f.noFunctions ? [] : functionNodes(f);
  return {
    id: `file:${f.path}`,
    level: 'file',
    label: baseName(f.path),
    kind: f.kind,
    path: f.path,
    line: lineFor(f.hunks[0]),
    ...sizes(f.hunks),
    ...(f.noFunctions ? { noFunctions: f.noFunctions } : {}),
    children: fns,
  };
}

/** A group's kind: its files' kind when they all agree, otherwise modified. */
function kindOfAll(nodes: readonly MapNode[]): ChangeKind {
  const first = nodes[0]?.kind ?? 'modified';
  return nodes.every((n) => n.kind === first) ? first : 'modified';
}

/**
 * The whole map: one root for the change, a group per folder (sorted by path,
 * root first), the files in each by name.
 */
export function buildReviewMap(files: readonly FileFacts[]): MapNode {
  const byFolder = new Map<string, FileFacts[]>();
  for (const f of files) {
    const k = folderOf(f.path);
    const list = byFolder.get(k);
    if (list) list.push(f);
    else byFolder.set(k, [f]);
  }
  const groups: MapNode[] = [...byFolder.keys()]
    .sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)))
    .map((folder) => {
      const fileNodes = byFolder
        .get(folder)!
        .slice()
        .sort((a, b) => baseName(a.path).localeCompare(baseName(b.path)))
        .map(fileNode);
      return {
        id: `group:${folder}`,
        level: 'group' as const,
        label: folder,
        kind: kindOfAll(fileNodes),
        ...sumOf(fileNodes),
        children: fileNodes,
      };
    });
  return {
    id: 'change',
    level: 'change',
    label: '',
    kind: kindOfAll(groups),
    ...sumOf(groups),
    children: groups,
  };
}

function sumOf(nodes: readonly MapNode[]): { adds: number; dels: number } {
  return {
    adds: nodes.reduce((n, c) => n + (c.adds ?? 0), 0),
    dels: nodes.reduce((n, c) => n + (c.dels ?? 0), 0),
  };
}

/** How many nodes of a level are under `root` — for the summary line and tests. */
export function countLevel(root: MapNode, level: NodeLevel): number {
  let n = root.level === level ? 1 : 0;
  for (const c of root.children) n += countLevel(c, level);
  return n;
}

/**
 * The kind git's porcelain XY says a file's change is. Untracked or added is
 * added, deleted is removed, everything else — modified, renamed, copied, a type
 * change, a conflict — is modified.
 */
export function kindFromStatus(f: { xy?: string; untracked?: boolean; conflicted?: boolean }): ChangeKind {
  // a conflict is modified whatever its letters say: `DU` is still on disk and
  // `AA` still has a HEAD side to compare (found in review)
  if (f.conflicted) return 'modified';
  const xy = f.xy ?? '';
  if (f.untracked || xy === '??' || xy.includes('A')) return 'added';
  if (xy.includes('D')) return 'removed';
  return 'modified';
}
