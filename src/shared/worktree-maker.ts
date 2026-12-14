// Who made an EMPTY worktree, and how long it has stood empty (issue 1884).
//
// An empty box in a project card used to read "No sessions here yet" whether
// it was forgotten weeks ago or made a minute ago by a session about to use
// it. Two facts tell them apart, and both are cheap:
//
// - WHO MADE IT. A session's own tool calls say so: a shell command that ran
//   `git worktree add <path>` and did not fail, or switchboard's own
//   `start_session` with a `branch` whose answer says a worktree is being
//   built. Main reads the first off the stream (`providers/claude-worktree-made`)
//   and hears the second from its own start path, which takes it back when the
//   build fails or is discarded (issue 1901, `StartedSessions.onBuildClaim`).
//   It keeps them per card as CLAIMS (`sessions:worktreeClaims`); the window
//   matches a claim to a worktree here, against git's own list. A claim that
//   names no worktree, or names it ambiguously, says nothing: never a guess.
// - HOW OLD IT IS. When it was last worked in (the clean-up list's measure:
//   the folder and git's own HEAD and index), carried on the worktree numbers
//   the card already fetches.
//
// Pure: the card draws what `emptyWorktreeLine` decides.
import { pathKey, type WorktreeInfo } from './projects';

/** One worktree a session said it made, as main keeps it. */
export interface WorktreeClaim {
  /** epoch ms: when main saw the make succeed */
  at: number;
  /** the folder the command named, as written (may be relative) */
  path?: string;
  /** the session's folder when it ran the command: what a relative path is read against */
  cwd?: string;
  /** the branch a `start_session` built a worktree for */
  branch?: string;
}

/** `sessions:worktreeClaims`: a card's claims changed. Empty = it has none. */
export interface WorktreeClaimsChange {
  cardId: string;
  claims: WorktreeClaim[];
}

/** The most claims one card keeps; the oldest go first. A run makes a handful. */
export const CLAIMS_PER_CARD_MAX = 32;
/** How much of one command is read for `git worktree add`. */
export const CLAIM_COMMAND_MAX = 8_000;
/** The longest path or branch a claim keeps. */
export const CLAIM_FIELD_MAX = 1_000;

// ── reading `git worktree add` out of a shell command ──────────────────────

/** git's own options that take a value as the NEXT word (`git -C dir worktree add …`). */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path']);
/** `git worktree add` options that take a value as the next word. */
const ADD_VALUE_OPTIONS = new Set(['-b', '-B', '--reason']);

/**
 * A command line as its commands, each a list of words. Quotes are honoured
 * (a separator or a newline inside a quoted commit message is text, not the
 * start of another command), and an escaped double quote inside double quotes
 * is a quote. A backslash outside quotes is kept: PowerShell paths use them.
 */
function commandsOf(text: string): string[][] {
  const out: string[][] = [];
  let cmd: string[] = [];
  let cur = '';
  let any = false;
  let quote: '"' | "'" | null = null;
  const word = (): void => {
    if (any || cur) cmd.push(cur);
    cur = '';
    any = false;
  };
  const end = (): void => {
    word();
    if (cmd.length > 0) out.push(cmd);
    cmd = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) {
        cur += text[i + 1];
        i += 1;
      } else if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      any = true;
      continue;
    }
    // `2>&1` is a redirection, not a separator
    if (ch === '&' && (text[i - 1] === '>' || text[i - 1] === '<')) {
      cur += ch;
      any = true;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '&' || ch === '(' || ch === ')' || ch === '\n' || ch === '\r') {
      end();
      continue;
    }
    if (/\s/.test(ch)) {
      word();
      continue;
    }
    cur += ch;
    any = true;
  }
  end();
  return out;
}

const isGit = (w: string): boolean => /(^|[\\/])git(\.exe)?$/i.test(w);
/** Words that may stand before the command itself: `VAR=x git …`, `command git …`. */
const isPrefix = (w: string): boolean =>
  /^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || ['command', 'exec', 'env', 'time'].includes(w);

/** A path written as absolute: `C:\…`, `C:/…`, `/…`, `\\server\…`. */
function isAbsolute(p: string): boolean {
  return /^[a-z]:[\\/]/i.test(p) || p.startsWith('/') || p.startsWith('\\\\');
}

/**
 * The folders a shell command made with `git worktree add`, as written (a
 * relative one is joined onto the `-C` folder when the command gave one).
 * Empty when the command makes none. Only a command whose own first word is
 * git counts: text that merely mentions it (a commit message, an `echo`)
 * makes nothing.
 */
export function worktreeAddPaths(command: string): string[] {
  const out: string[] = [];
  const text = command.slice(0, CLAIM_COMMAND_MAX);
  if (!/worktree/.test(text)) return out;
  for (const w of commandsOf(text)) {
    let at = 0;
    while (at < w.length && isPrefix(w[at])) at += 1;
    if (!isGit(w[at] ?? '')) continue;
    let i = at + 1;
    let dir: string | undefined;
    // git's own options, up to the subcommand
    while (i < w.length && w[i].startsWith('-')) {
      if (w[i] === '-C') dir = w[i + 1];
      i += GIT_VALUE_OPTIONS.has(w[i]) ? 2 : 1;
    }
    if (w[i] !== 'worktree' || w[i + 1] !== 'add') continue;
    i += 2;
    let path: string | undefined;
    while (i < w.length) {
      const word = w[i];
      if (word === '--') {
        path = w[i + 1];
        break;
      }
      if (word.startsWith('-') && word.length > 1) {
        i += ADD_VALUE_OPTIONS.has(word) ? 2 : 1;
        continue;
      }
      path = word;
      break;
    }
    if (!path) continue;
    const joined = dir && !isAbsolute(path) ? `${dir.replace(/[\\/]+$/, '')}/${path}` : path;
    out.push(joined.slice(0, CLAIM_FIELD_MAX));
  }
  return out;
}

// ── which worktree a claim names ────────────────────────────────────────────

/** `pathKey` form, with Git Bash's `/c/…` read as `c:/…`. */
function key(p: string): string {
  return pathKey(p.replace(/^[\\/]([a-z])(?=[\\/]|$)/i, '$1:')).replace(/\/{2,}/g, '/');
}

/** `base` + `rel`, with `.` and `..` worked out. Both in any slash style. */
function resolveOnto(base: string, rel: string): string {
  if (isAbsolute(rel)) return key(rel);
  const parts = key(base).split('/');
  for (const seg of rel.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length > 1) parts.pop();
      continue;
    }
    parts.push(seg.toLowerCase());
  }
  return parts.join('/');
}

function leafOf(p: string): string {
  return key(p).split('/').pop() ?? '';
}

/**
 * Does this claim name `target`? `all` is the project's whole worktree list.
 *
 * A path that resolves to a worktree names that one and no other. One that
 * resolves to none (a relative path read against the wrong folder: the command
 * did a `cd` first) names a worktree by its folder name, only when exactly one
 * linked worktree of the project has that name. A branch names the worktree
 * checked out on it. The primary checkout is never made.
 */
export function claimNames(claim: WorktreeClaim, target: WorktreeInfo, all: readonly WorktreeInfo[]): boolean {
  if (target.primary) return false;
  const linked = all.filter((w) => !w.primary);
  if (claim.branch !== undefined) {
    return target.branch !== null && target.branch === claim.branch;
  }
  if (!claim.path) return false;
  const exact =
    isAbsolute(claim.path) || claim.cwd
      ? resolveOnto(claim.cwd ?? '', claim.path)
      : null;
  if (exact !== null) {
    const hit = all.find((w) => key(w.path) === exact);
    if (hit) return key(hit.path) === key(target.path);
  }
  const leaf = leafOf(claim.path);
  if (!leaf || leaf === '.' || leaf === '..') return false;
  const named = linked.filter((w) => leafOf(w.path) === leaf);
  return named.length === 1 && key(named[0].path) === key(target.path);
}

/** One card's claims, with what the window knows about the card. */
export interface CardClaims {
  cardId: string;
  /** the card's repo (git common dir, `pathKey` form): a claim only counts in its own project */
  repoKey?: string;
  claims: readonly WorktreeClaim[];
}

/**
 * Which open card made `target`, and when: the newest claim that names it,
 * from a card in the same repo. Null when none does.
 */
export function makerOf(
  target: WorktreeInfo,
  all: readonly WorktreeInfo[],
  cards: readonly CardClaims[],
  projectRepoKey: string
): { cardId: string; at: number } | null {
  let best: { cardId: string; at: number } | null = null;
  for (const card of cards) {
    if (!card.repoKey || card.repoKey !== projectRepoKey) continue;
    for (const c of card.claims) {
      if (!claimNames(c, target, all)) continue;
      if (!best || c.at > best.at) best = { cardId: card.cardId, at: c.at };
    }
  }
  return best;
}

// ── what the empty box says ─────────────────────────────────────────────────

/** How long ago, in the units the box words. */
export type Ago =
  | { unit: 'now' }
  | { unit: 'minutes' | 'hours' | 'days'; count: number }
  /** a month or more: the date itself */
  | { unit: 'date'; at: number };

/** `at` against `now`, both epoch ms. Null for a time that is not one. A future time reads as now. */
export function agoOf(at: number, now: number): Ago | null {
  if (!Number.isFinite(at) || at <= 0) return null;
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return { unit: 'now' };
  if (minutes < 60) return { unit: 'minutes', count: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { unit: 'hours', count: hours };
  const days = Math.floor(hours / 24);
  if (days < 30) return { unit: 'days', count: days };
  return { unit: 'date', at };
}

export type EmptyWorktreeLine =
  /** an open session made it: name it (a link to it) and say when */
  | { kind: 'maker'; cardId: string; name: string; when: Ago }
  /** nobody in the app is known to have made it: how long since it was worked in */
  | { kind: 'idle'; found: boolean; when: Ago }
  /** nothing known: the old words */
  | { kind: 'empty' };

/**
 * The wording rule for a box with nothing in it (issue 1884).
 *
 * - The maker, when an open session in the app made it: "Made by X, 4 min ago".
 * - Otherwise how long since it was last worked in, saying FOUND for one made
 *   outside the app.
 * - Otherwise nothing new: "No sessions here yet".
 */
export function emptyWorktreeLine(opts: {
  maker: { cardId: string; name: string; at: number } | null;
  /** when it was last worked in (epoch ms); null or absent when unknown */
  lastTouched?: number | null;
  /** made outside the app (the FOUND tag) */
  found: boolean;
  now: number;
}): EmptyWorktreeLine {
  const { maker } = opts;
  if (maker && maker.name.trim() !== '') {
    const when = agoOf(maker.at, opts.now);
    if (when) return { kind: 'maker', cardId: maker.cardId, name: maker.name.trim(), when };
  }
  if (typeof opts.lastTouched === 'number') {
    const when = agoOf(opts.lastTouched, opts.now);
    if (when) return { kind: 'idle', found: opts.found, when };
  }
  return { kind: 'empty' };
}
