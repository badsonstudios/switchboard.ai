// A file path the AI wrote becomes something you can click (#1611).
//
// Dan, 2026-11-14: "When you, in your session, print out a path ... I want to
// be able to click on that path: if it's a Markdown file, open it, or if it's
// any other kind of file, just click it and it opens in whatever external app
// is associated with it."
//
// THIS FILE DECIDES WHAT TO OFFER, AND NOTHING ELSE. It finds the paths in a
// reply (inline code, plain prose, and links whose href is a local path),
// resolves the relative ones against the session's folder, and marks the ones
// MAIN HAS ALREADY SAID ARE THERE (`link-path-cache.ts`). What a click does is
// main's decision, made again on the real path (`fs:openFromReply`): a program
// or a script is never run, only shown in its folder.
//
// CONSERVATIVE IN PROSE. A sentence is full of things with a dot or a slash in
// them ("e.g.", "and/or", "v0.8.142", "Node.js"). A word is only asked about
// when it has a separator, or a real extension (two characters at least, one
// of them a letter); and nothing is drawn as a link until main has found a
// file or a folder there, so a false guess costs one lookup and is never seen.
//
// NOT INSIDE A FENCE. A `<pre>` is code someone is reading; its paths are the
// code's, and a link in the middle of it would get in the way of selecting it.
import { classifyHref, resolveRelativePath } from './document-link';
import { classifyDocument } from './document-kind';
import type { KnownKind } from './link-path-cache';
import { linkCodeWebAddresses } from './markdown-links';
import { isMarkdownFile, isRunnableFile } from '../../../shared/runnable-file';
import { findMentions } from '../../../shared/mention-finder';
import { markerName } from '../../../shared/injected-context';
import { findSessionLink, sessionExited } from './session-link';
import type { RailSession } from '../model/types';

/** The absolute path a click opens. Ours: the feed's namespace is stripped first. */
export const FEED_PATH_ATTR = 'data-feed-path';
/** 'file' or 'dir', as main answered when the link was drawn. */
export const FEED_PATH_KIND_ATTR = 'data-feed-path-kind';
/** The line the reply named (`:42`, `(12,25)`), when it named one (#1795). */
export const FEED_PATH_LINE_ATTR = 'data-feed-path-line';
/** The column the reply named (`:42:7`, `(12,25)`), when it named one (#1795). */
export const FEED_PATH_COLUMN_ATTR = 'data-feed-path-column';

/** The most distinct paths one reply asks about. A file listing is a list, not links. */
export const MAX_PATHS_PER_REPLY = 100;

/** Longer than this, a code span is not a path somebody typed into a sentence. */
const MAX_PATH_CHARS = 1024;

export interface FeedPathLabels {
  /** "Open {name}" — an ordinary file */
  open: (name: string) => string;
  /** "Open {name} in the document viewer" — Markdown */
  openInViewer: (name: string) => string;
  /** "Open the folder {name}" */
  openFolder: (name: string) => string;
  /** "Show {name} in its folder…" — a program or a script */
  showInFolder: (name: string) => string;
  /** "Open {name} at line {line} in the document viewer" — a file named with a line (#1795) */
  openAtLine: (name: string, line: number) => string;
}

/** A path as a reply spelled it, cleaned for the lookup. */
export interface PathCandidate {
  /** the path, without quotes, trailing punctuation or a `:line` suffix */
  readonly path: string;
  /** the line a `:42` or `(42)` suffix named, when there was one */
  readonly line?: number;
  /** the column a `:42:7` or `(42,7)` suffix named, when there was one (#1795) */
  readonly column?: number;
}

// What no file name holds on Windows, and what no sentence-path holds anywhere.
const NEVER_IN_A_PATH = /[<>|*?"]/;
/** a control character: never in a path a reply means */
const hasControl = (s: string): boolean => [...s].some((c) => c.charCodeAt(0) < 32);
// `:42`, `:42:7`, `:42-50`, `#L42`, `#L42-L50`. Groups: 1 line, 2 column, 3 line.
const LINE_SUFFIX = /(?::(\d+)(?::(\d+)|-\d+)?|#L(\d+)(?:-L?\d+)?)$/;
// What MSVC, dotnet and msbuild print after a file in an error (#1795):
// `Program.cs(12)`, `Program.cs(12,25)`, and msbuild's range
// `Program.cs(12,25,12,30)`, which opens where the range starts. Straight after
// the name, never after a space: `docs/Copy (2)` is a folder Windows named.
// Groups: 1 line, 2 column.
const COMPILER_SUFFIX = /(?<=\S)\((\d+)(?:,(\d+)(?:,\d+,\d+)?)?\)$/;
// What a sentence puts after a path: `see foo.md.` `(in a/b.ts)` `"x.md",`
const TRAILING_PUNCT = /[.,;:!?)\]}>'"`\u2019\u201d]+$/;
// A compiler's `(12,25)` at the end of a word, with only sentence punctuation
// after it (`Program.cs(12,25):`). Its `)` is the path's, not the sentence's,
// so it is kept through the strip.
const COMPILER_SUFFIX_IN_WORD = /(?<=\S)\(\d+(?:,\d+(?:,\d+,\d+)?)?\)(?=[.,;:!?)\]}>'"`\u2019\u201d]*$)/;
const LEADING_PUNCT = /^[([{<'"`\u2018\u201c]+/;

/** Does the last segment of `p` carry an extension (or is it a dotfile)? */
function hasExtension(p: string, prose: boolean): boolean {
  const name = p.split(/[\\/]/).pop() ?? '';
  // a dotfile: `.env`, `.gitignore`
  if (/^\.[A-Za-z][\w.-]*$/.test(name)) return true;
  const m = /^[^.].*\.([\w-]{1,12})$/.exec(name);
  if (!m) return false;
  const ext = m[1];
  if (!/[A-Za-z]/.test(ext)) return false; // `v1.2`, `0.8.142`
  return prose ? ext.length >= 2 : true; // "e.g" in a sentence is not a file
}

/**
 * The path in `raw`, or null when it does not look like one.
 *
 * `prose` is the stricter reading, for a word in a sentence: no spaces, and
 * the punctuation a sentence wraps a word in is taken off. A code span may
 * hold spaces (`C:\Program Files\x.txt`) and is trimmed of quotes only.
 */
export function pathFromText(raw: string, prose: boolean): PathCandidate | null {
  let s = raw.trim();
  if (s.length === 0 || s.length > MAX_PATH_CHARS || /[\r\n]/.test(s)) return null;
  if (prose) {
    s = s.replace(LEADING_PUNCT, '');
    const compiler = COMPILER_SUFFIX_IN_WORD.exec(s);
    s = compiler ? s.slice(0, compiler.index + compiler[0].length) : s.replace(TRAILING_PUNCT, '');
  } else {
    // a code span of a QUOTED path: `"C:\My Docs\a.md"`
    const q = /^(["'])(.*)\1$/.exec(s);
    if (q) s = q[2].trim();
    s = s.replace(/[.,;:]+$/, '');
  }
  let line: number | undefined;
  let column: number | undefined;
  const suffix = LINE_SUFFIX.exec(s);
  const compiler = suffix ? null : COMPILER_SUFFIX.exec(s);
  if (suffix && suffix.index > 0) {
    line = Number(suffix[1] ?? suffix[3]);
    if (suffix[2] !== undefined) column = Number(suffix[2]);
    s = s.slice(0, suffix.index);
  } else if (compiler && hasExtension(s.slice(0, compiler.index), false)) {
    // only after a name with an extension: `report(2)` is a file Windows
    // named, `Program.cs(12)` is a compiler pointing at line 12
    line = Number(compiler[1]);
    if (compiler[2] !== undefined) column = Number(compiler[2]);
    s = s.slice(0, compiler.index);
  }
  // a folder named with its separator on the end: `.claude/work_files/`, `docs/`.
  // The separator still counts as one: it is what says "a folder".
  const separated = /[\\/]/.test(s);
  if (s.length > 1) s = s.replace(/(?<=[^\\/:])[\\/]+$/, '');
  if (s.length === 0 || NEVER_IN_A_PATH.test(s) || hasControl(s)) return null;
  if (prose && /\s/.test(s)) return null;
  // a web address, an email, a home-relative path (the renderer does not know
  // where home is), another machine's share
  if (/^[a-zA-Z][\w+.-]+:/.test(s) || s.includes('://')) return null;
  if (s.startsWith('~') || /^[\\/]{2}/.test(s)) return null;
  if (prose && /^[^\\/]*@/.test(s)) return null;
  // a drive or a root on its own is not something a reply hands over
  if (/^([a-zA-Z]:)?[\\/]?$/.test(s) || /^\.{1,2}[\\/]?$/.test(s)) return null;
  if (!separated && !hasExtension(s, prose)) return null;
  // `and/or`, `1/2`: a separator, but nothing that names a file or a folder
  if (separated && !/[A-Za-z]/.test(s)) return null;
  if (line === undefined) return { path: s };
  return column === undefined ? { path: s, line } : { path: s, line, column };
}

/** The part of a word after its path that named a line: `:42`, `#L12`, `(12,25)`. Kept in the link's text. */
const LINE_SUFFIX_AT_START = /^(?::\d+(?:[:-]\d+)?|#L\d+(?:-L?\d+)?|\(\d+(?:,\d+(?:,\d+,\d+)?)?\))/;

/** Where a link to `abs` with a line opens (#1795): a file the document viewer shows as text. */
export function opensAtLine(abs: string, kind: 'file' | 'dir', line: number | undefined): boolean {
  return kind === 'file' && line !== undefined && line >= 1 && classifyDocument(abs).kind !== 'external';
}

/** A file standing in for "somewhere in this folder", for the resolvers. */
function insideFolder(folder: string): string {
  const sep = folder.includes('\\') && !folder.startsWith('/') ? '\\' : '/';
  return `${folder.replace(/[\\/]+$/, '')}${sep}reply`;
}

/**
 * `p`, absolute, in the folder's own spelling: a relative path joined to the
 * session's folder, an absolute one only normalised (`C:/a/b` → `C:\a\b`).
 */
export function resolveFeedPath(p: string, folder: string): string {
  return resolveRelativePath(insideFolder(folder), p);
}

/** The name a link is called by: the last segment. */
function nameOf(abs: string): string {
  return abs.split(/[\\/]/).filter((s) => s.length > 0).pop() ?? abs;
}

/** The line and column a link was named with (#1795). */
type LinePosition = Pick<PathCandidate, 'line' | 'column'>;

/**
 * What a click on this path will do, in words: the link's title.
 *
 * A file named WITH a line opens in the document viewer at that line, when the
 * viewer can show it as text (#1795) — a program or a script included: the
 * viewer only reads it, so "never run" still holds, and the line is the point.
 */
export function pathLinkTitle(abs: string, kind: 'file' | 'dir', labels: FeedPathLabels, at: LinePosition = {}): string {
  const name = nameOf(abs);
  if (at.line !== undefined && opensAtLine(abs, kind, at.line)) return labels.openAtLine(name, at.line);
  if (isRunnableFile(abs)) return labels.showInFolder(name);
  if (kind === 'dir') return labels.openFolder(name);
  if (isMarkdownFile(abs)) return labels.openInViewer(name);
  return labels.open(name);
}

/** Mark `el` as a link to `abs`. THE CONVERSATION IS ONE TAB STOP: arrow keys reach it. */
function markLink(el: Element, abs: string, kind: 'file' | 'dir', labels: FeedPathLabels, at: LinePosition): void {
  el.setAttribute(FEED_PATH_ATTR, abs);
  el.setAttribute(FEED_PATH_KIND_ATTR, kind);
  if (at.line !== undefined && opensAtLine(abs, kind, at.line)) {
    el.setAttribute(FEED_PATH_LINE_ATTR, String(at.line));
    if (at.column !== undefined && at.column >= 1) el.setAttribute(FEED_PATH_COLUMN_ATTR, String(at.column));
  }
  el.setAttribute('title', pathLinkTitle(abs, kind, labels, at));
  el.setAttribute('tabindex', '-1');
}

function linkSpan(
  doc: Document,
  abs: string,
  kind: 'file' | 'dir',
  labels: FeedPathLabels,
  at: LinePosition
): HTMLElement {
  const span = doc.createElement('span');
  span.className = 'feed-path';
  span.setAttribute('role', 'link');
  markLink(span, abs, kind, labels, at);
  return span;
}

export interface DecorateFeedPathsOptions {
  /** the session's folder: what a relative path is relative to */
  readonly folder: string;
  readonly labels: FeedPathLabels;
  /** what main has said about an absolute path (the cache), synchronously */
  readonly known: (abs: string) => KnownKind | undefined;
}

// Where a word in a sentence is never a path to linkify: code (handled on its
// own), a link (the href decides), our controls, and the picture pass's work.
const NOT_PROSE = 'pre, code, a, button, [role="link"], .doc-image-chip, .feed-page-shot';

/**
 * Mark the paths in a reply that main says are files or folders, and answer
 * every path it NAMED (absolute, de-duplicated, capped), so the caller can ask
 * main about the ones it has not heard of. Runs on an inert tree.
 */
export function decorateFeedPaths(root: ParentNode, opts: DecorateFeedPathsOptions): string[] {
  const { folder, labels, known } = opts;
  const named: string[] = [];
  const seen = new Set<string>();
  /** the kind to draw `abs` as, or null; and it is recorded as named either way */
  const lookup = (abs: string): 'file' | 'dir' | null => {
    if (!seen.has(abs)) {
      if (seen.size >= MAX_PATHS_PER_REPLY) return null;
      seen.add(abs);
      named.push(abs);
    }
    const k = known(abs);
    return k === 'file' || k === 'dir' ? k : null;
  };
  const docOf = (n: Node): Document => n.ownerDocument ?? (n as Document);

  // ── a link whose href is a path on this machine ──────────────────────────
  const from = insideFolder(folder);
  for (const a of [...root.querySelectorAll('a[href]')]) {
    // a local web page the picture pass already answers (#1235)
    if (a.hasAttribute('data-feed-open-path') || a.closest('pre')) continue;
    const href = a.getAttribute('href') ?? '';
    if (/^\s*[\\/]{2}/.test(href)) continue; // another machine
    const where = classifyHref(href, from);
    if (where.kind !== 'relative') continue;
    const cand = pathFromText(where.target, false);
    if (!cand) continue;
    const abs = resolveRelativePath(from, cand.path);
    const kind = lookup(abs);
    if (kind) markLink(a, abs, kind, labels, cand);
  }

  // ── inline code ─────────────────────────────────────────────────────────
  for (const code of [...root.querySelectorAll('code')]) {
    if (code.parentElement?.nodeName === 'PRE' || code.closest('pre, a, button, [role="link"]')) continue;
    const cand = pathFromText(code.textContent ?? '', false);
    if (!cand) continue;
    const abs = resolveFeedPath(cand.path, folder);
    const kind = lookup(abs);
    if (!kind) continue;
    const span = linkSpan(docOf(code), abs, kind, labels, cand);
    code.replaceWith(span);
    span.append(code);
  }

  // ── plain prose ─────────────────────────────────────────────────────────
  const doc = docOf(root);
  // 4 = NodeFilter.SHOW_TEXT, spelled as the number so this runs where the
  // global is missing
  const walker = doc.createTreeWalker(root, 4);
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = (n as Text).parentElement;
    if (parent && !parent.closest(NOT_PROSE)) texts.push(n as Text);
  }
  for (const text of texts) {
    const value = text.data;
    if (!/[\\/.]/.test(value)) continue;
    const pieces: Array<{ start: number; end: number; abs: string; kind: 'file' | 'dir'; pos: LinePosition }> = [];
    for (const m of value.matchAll(/\S+/g)) {
      const word = m[0];
      const cand = pathFromText(word, true);
      if (!cand) continue;
      // where the cleaned path sits inside the word
      const lead = word.length - word.replace(LEADING_PUNCT, '').length;
      const at = word.indexOf(cand.path, lead);
      if (at < 0) continue;
      // the `:42` or `(12,25)` stays part of the link: it is what the reply said
      let end = at + cand.path.length;
      if (cand.line !== undefined) {
        const suffix = LINE_SUFFIX_AT_START.exec(word.slice(end));
        if (suffix) end += suffix[0].length;
      }
      const abs = resolveFeedPath(cand.path, folder);
      const kind = lookup(abs);
      if (kind) pieces.push({ start: (m.index ?? 0) + at, end: (m.index ?? 0) + end, abs, kind, pos: cand });
    }
    if (pieces.length === 0) continue;
    const frag = doc.createDocumentFragment();
    let last = 0;
    for (const p of pieces) {
      if (p.start > last) frag.append(doc.createTextNode(value.slice(last, p.start)));
      const span = linkSpan(doc, p.abs, p.kind, labels, p.pos);
      span.textContent = value.slice(p.start, p.end);
      frag.append(span);
      last = p.end;
    }
    if (last < value.length) frag.append(doc.createTextNode(value.slice(last)));
    text.replaceWith(frag);
  }
  return named;
}

/** Marks a web address in code type that this pass made a link (#1665). Ours: the guard strips a forged one. */
export const FEED_WEB_ADDRESS_ATTR = 'data-feed-web-address';

/**
 * A web address the AI wrote in code type becomes a link to it (#1665).
 *
 * The sibling of the inline-code branch above, and kept apart from it for one
 * reason: a path needs the session's folder and main's word that it is there,
 * an address needs neither, so it is not held back by a missing folder. WHAT
 * counts as an address, and why so strictly, is `linkCodeWebAddresses` in
 * `markdown-links.ts`, next to the click handler that will answer the link: it
 * is an ordinary `<a href>`, so a click, a middle-click and the context menu
 * all go exactly where any link in a reply goes. This only marks it as ours,
 * which is what makes it one of the arrow keys' stops (`FEED_STOP_SELECTOR`)
 * and what the block's Enter handler looks for.
 */
export function decorateFeedWebAddresses(root: ParentNode, title: (url: string) => string): void {
  for (const a of linkCodeWebAddresses(root)) {
    const href = a.getAttribute('href') ?? '';
    a.setAttribute(FEED_WEB_ADDRESS_ATTR, '');
    a.setAttribute('title', title(href));
    a.setAttribute('tabindex', '-1');
  }
}

// ── a session's name (issue 1693) ──────────────────────────────────────────
//
// Dan, 2026-12-14: "A session's name in a reply becomes a link that brings
// that session forward; only an exact, single match is linked."
//
// THE SAME KIND OF PASS AS THE PATHS ABOVE, and it decides only what to offer.
// WHICH card a name means is `findSessionLink` (`session-link.ts`, issue
// 1705's matcher, shared with the mention chip): a name that fits no open
// card, or more than one, is no answer, and the words stay plain text. What a
// click does is that module's `openSessionLink`, the Sessions list's own
// focus action, which raises a popped-out window.
//
// THREE SHAPES, and nothing looser. A session's name is often an ordinary
// word ("api", "docs"), so a name in a sentence is NOT linked on its own:
//  - `@TradingApp`, found the way the composer finds one at send
//    (`findMentions`: longest name, word boundary, `'s` ends it);
//  - `"TradingApp" (session)`, the form the composer sends a mention as;
//  - `TradingApp` alone in code type, spelled EXACTLY as the card spells it
//    (case included): code type is the AI quoting a name, and a code span
//    that only resembles one (`api` beside a card called API) is code.
//
// NOT THE SESSION THE REPLY IS IN: going to where you already are is noise.
//
// DISPLAY ONLY, AND NO TRUST IS NEEDED. Unlike the mention chip, which puts a
// chip IN PLACE OF what was sent and so only trusts what main verified (#830),
// this replaces nothing: the link's text is the reply's own text, and the
// worst a reply that names a session can do is offer to bring that session
// forward. So it works the same in a reply reloaded after a relaunch, matched
// against the sessions open NOW; the #830 guard is not involved either way.
//
// THE STATE IS READ AT HOVER. Whether a card is working or waiting changes
// many times a turn, and re-drawing the reply for each would cost a selection
// in progress. So the pass draws what changes rarely (which card, its colour,
// exited or not), and `refreshFeedSessionTitle` rewrites the hover from the
// live list when the pointer arrives. The exited hint and the colour dot are
// drawn by CSS from attributes, so find and copy see only the reply's words.

/** The card a click brings forward. Ours: the guard strips a forged one. */
export const FEED_SESSION_ATTR = 'data-feed-session';
/** `open` or `exited`, as the list said when the link was drawn. */
export const FEED_SESSION_STATE_ATTR = 'data-feed-session-state';
/** The word an exited link shows after it, drawn by CSS (`::after`), not text. */
export const FEED_SESSION_HINT_ATTR = 'data-feed-session-hint';

/** The most session links one reply carries. A list of every session is a list, not links. */
export const MAX_SESSION_LINKS_PER_REPLY = 100;

/** Longer than this, a code span is not a session's name. */
const MAX_SESSION_NAME_CHARS = 200;

/** What the pass reads off a card. */
export type FeedLinkableSession = Pick<RailSession, 'id' | 'title' | 'accent' | 'status' | 'liveId' | 'folder'>;

export interface FeedSessionLabels {
  /** the hover: the card's name, its folder (when it has one), and the state word */
  title: (name: string, folder: string | undefined, state: string) => string;
  /** the word for a running card's status: working, waiting for you, calm */
  state: (status: string | undefined) => string;
  /** the word for a card whose session has exited, as the `@` list says it */
  exited: string;
}

export interface DecorateFeedSessionsOptions {
  /** the open cards, as the session list has them now */
  readonly sessions: readonly FeedLinkableSession[];
  /** the card the reply is in: never linked */
  readonly self?: string;
  readonly labels: FeedSessionLabels;
}

/** The hover for a link to `s`. */
export function feedSessionTitle(s: FeedLinkableSession, labels: FeedSessionLabels): string {
  const state = sessionExited(s) ? labels.exited : labels.state(s.status);
  return labels.title(s.title, s.folder, state);
}

/** Rewrite a link's hover from the list as it is now. False when it names no open card. */
export function refreshFeedSessionTitle(
  el: Element,
  sessions: readonly FeedLinkableSession[],
  labels: FeedSessionLabels
): boolean {
  const card = sessions.find((s) => s.id === el.getAttribute(FEED_SESSION_ATTR));
  if (card === undefined) return false;
  el.setAttribute('title', feedSessionTitle(card, labels));
  return true;
}

/** A card's colour, only in the shapes a card's colour takes. It goes in a style attribute. */
const SAFE_ACCENT = /^(#[0-9a-fA-F]{3,8}|var\(--[\w-]+\)|[a-z]+)$/;

// `"TradingApp" (session)`, with straight or typographic quotes. The curly
// ones are built from their code points: an escape in this source is the
// kind of thing an editing tool has rewritten into the bytes themselves.
const OPEN_QUOTES = `"${String.fromCodePoint(0x201c)}`;
const CLOSE_QUOTES = `"${String.fromCodePoint(0x201d)}`;
const QUOTED_SESSION = new RegExp(
  `([${OPEN_QUOTES}])([^${OPEN_QUOTES}${CLOSE_QUOTES}\\r\\n]{1,${MAX_SESSION_NAME_CHARS}})[${CLOSE_QUOTES}] \\(session\\)`,
  'g'
);

interface SessionHit {
  readonly card: FeedLinkableSession;
  readonly exited: boolean;
}

/** The ONE open card `name` means, other than the reply's own; or null. */
function sessionFor(name: string, opts: DecorateFeedSessionsOptions): SessionHit | null {
  const target = findSessionLink(opts.sessions, { name });
  if (target === null || target.cardId === opts.self) return null;
  const card = opts.sessions.find((s) => s.id === target.cardId);
  return card === undefined ? null : { card, exited: target.exited };
}

function sessionLinkSpan(doc: Document, hit: SessionHit, labels: FeedSessionLabels): HTMLElement {
  const span = doc.createElement('span');
  span.className = 'feed-session-link';
  span.setAttribute('role', 'link');
  span.setAttribute(FEED_SESSION_ATTR, hit.card.id);
  span.setAttribute(FEED_SESSION_STATE_ATTR, hit.exited ? 'exited' : 'open');
  if (hit.exited) span.setAttribute(FEED_SESSION_HINT_ATTR, labels.exited);
  const accent = hit.card.accent?.trim();
  if (accent !== undefined && SAFE_ACCENT.test(accent)) span.style.setProperty('--feed-session-accent', accent);
  span.setAttribute('title', feedSessionTitle(hit.card, labels));
  // THE CONVERSATION IS ONE TAB STOP: the arrow keys reach it (`FEED_STOP_SELECTOR`)
  span.setAttribute('tabindex', '-1');
  return span;
}

/**
 * Mark the names of other open sessions in a reply as links to them. Runs on
 * an inert tree, AFTER the path pass: a code span that is a real path stays
 * the path's link.
 */
export function decorateFeedSessions(root: ParentNode, opts: DecorateFeedSessionsOptions): void {
  const { sessions, labels } = opts;
  if (sessions.length === 0) return;
  const docOf = (n: Node): Document => n.ownerDocument ?? (n as Document);
  let budget = MAX_SESSION_LINKS_PER_REPLY;

  // ── a name alone in code type ───────────────────────────────────────────
  for (const code of [...root.querySelectorAll('code')]) {
    if (budget <= 0) return;
    if (code.parentElement?.nodeName === 'PRE' || code.closest('pre, a, button, [role="link"]')) continue;
    const text = (code.textContent ?? '').trim();
    if (text === '' || text.length > MAX_SESSION_NAME_CHARS || /[\r\n]/.test(text)) continue;
    const hit = sessionFor(text, opts);
    // EXACT: the whole span, spelled the way the card spells it
    if (hit === null || hit.card.title.trim() !== text) continue;
    const span = sessionLinkSpan(docOf(code), hit, labels);
    code.replaceWith(span);
    span.append(code);
    budget -= 1;
  }

  // ── `@Name` and `"Name" (session)` in prose ─────────────────────────────
  const names = sessions.map((s) => s.title);
  const doc = docOf(root);
  const walker = doc.createTreeWalker(root, 4); // NodeFilter.SHOW_TEXT
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const parent = (n as Text).parentElement;
    if (parent && !parent.closest(NOT_PROSE)) texts.push(n as Text);
  }
  for (const text of texts) {
    if (budget <= 0) return;
    const value = text.data;
    if (!value.includes('@') && !value.includes('(session)')) continue;
    const pieces: Array<{ start: number; end: number; hit: SessionHit }> = [];
    for (const m of findMentions(value, names)) {
      const hit = sessionFor(m.typed, opts);
      if (hit) pieces.push({ start: m.start, end: m.end, hit });
    }
    for (const m of value.matchAll(QUOTED_SESSION)) {
      const start = (m.index ?? 0) + m[1].length;
      const hit = sessionFor(m[2], opts);
      if (hit) pieces.push({ start, end: start + m[2].length, hit });
    }
    if (pieces.length === 0) continue;
    pieces.sort((a, b) => a.start - b.start);
    const frag = doc.createDocumentFragment();
    let last = 0;
    for (const p of pieces) {
      if (p.start < last || budget <= 0) continue; // overlapping: the first one stands
      if (p.start > last) frag.append(doc.createTextNode(value.slice(last, p.start)));
      const span = sessionLinkSpan(doc, p.hit, labels);
      span.textContent = value.slice(p.start, p.end);
      frag.append(span);
      last = p.end;
      budget -= 1;
    }
    if (last < value.length) frag.append(doc.createTextNode(value.slice(last)));
    text.replaceWith(frag);
  }
}

/** Could `lower` (a reply, lowercased) name `name` in one of the three linked shapes? */
function spellsLinkShape(lower: string, name: string): boolean {
  return (
    lower.includes(`@${name}`) ||
    lower.includes(`\`${name}\``) ||
    lower.includes(`${name}" (session)`) ||
    lower.includes(`${name}${CLOSE_QUOTES[1]} (session)`)
  );
}

/**
 * The part of the session list that could change how THIS reply's names are
 * drawn: every card whose name the reply spells in one of the three linked
 * shapes, with what the link shows of it. A card opening, closing or exiting
 * re-draws only the replies that could link it; a card called `docs` does not
 * re-draw every reply that says "docs" in a sentence (review). Read off the
 * reply's MARKDOWN while the pass reads the rendered text, so a name written
 * with an escape in it (`@my\_app`) is missed here and stays plain: rare, and
 * on the fail-open side.
 */
export function feedSessionsKey(text: string, sessions: readonly FeedLinkableSession[]): string {
  const lower = text.toLowerCase();
  const named: string[][] = [];
  for (const s of sessions) {
    const title = s.title.trim().toLowerCase();
    if (title === '') continue;
    if (!spellsLinkShape(lower, title) && !spellsLinkShape(lower, markerName(title).toLowerCase())) continue;
    named.push([s.id, s.title, s.accent ?? '', sessionExited(s) ? 'x' : '']);
  }
  return named.length === 0 ? '' : JSON.stringify(named);
}
