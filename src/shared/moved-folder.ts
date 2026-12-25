// A card whose folder was renamed or moved (issue 2190): what the window and
// main say to each other about its new folder.
//
// Two calls. LOOK changes nothing: it says what the card would ask before it
// moves. MOVE checks everything again and does it. The user picks the folder;
// nothing here ever guesses one.

/** What both calls are asked with. `folder` counts only for a card main has no record of. */
export interface MovedFolderAsk {
  cardId: string;
  folder: string;
  /** the folder the user picked */
  to: string;
  /** the card was moved and has not started there yet: this pick takes the place of that one */
  again?: true;
}

export interface MovedFolderMove extends MovedFolderAsk {
  /** the other cards that go too: ids out of `MovedFolderLook.others` */
  others: string[];
  /** the projects the user said go too: ids out of `MovedFolderLook.projects` */
  projects?: string[];
}

export const MOVED_FOLDER_REFUSALS = [
  'bad-request',
  /** the old folder is there (again): Try again starts the card */
  'not-missing',
  'running',
  /** what was picked is not a folder that is there */
  'no-folder',
  'cannot-open',
  /** it went along with another card: its own record has it in `folder`, which is there */
  'moved-along',
  'failed',
] as const;
export type MovedFolderRefusal = (typeof MOVED_FOLDER_REFUSALS)[number];

/**
 * What happens to a card's conversation in the new folder.
 *
 * `none`: it has none that could be opened, so nothing is lost. `may-start-new`:
 * nobody has established that this AI can open one from another folder.
 * `starts-new`: this AI cannot reopen a conversation at all.
 */
export type MovedConversation = 'none' | 'goes-on' | 'may-start-new' | 'starts-new';

export interface MovedOther {
  cardId: string;
  title: string;
  conversation: MovedConversation;
}

/** The picked folder is plainly another repository than the card's was, or none at all. */
export type OtherProject = { by: 'origin'; was: string; now: string } | { by: 'history' } | { by: 'none' };

/** A project that would go to a new place, when nothing shows that it is the same repository. */
export interface UnsureProject {
  id: string;
  name: string;
  from: string;
  to: string;
}

export interface MovedFolderLook {
  ok: true;
  from: string;
  to: string;
  /** cards in the old folder that have their place under the new one */
  others: MovedOther[];
  /** titles of cards in a part of the old folder that is not under the new one: they stay */
  stay: string[];
  otherProject?: OtherProject;
  projects: UnsureProject[];
  conversation: MovedConversation;
  aiName: string;
}

/** Something the user has to know, or do, about a move that was made. */
export type MovedNote =
  /** git's links between the main folder and its worktrees pointed at the old place; the app had git mend them */
  | { kind: 'links-mended' }
  /** they could not be mended: `command`, run in `folder` (unknown: the repository's main folder) */
  | { kind: 'links-broken'; command: string; folder?: string }
  /** git's link names `original`, which is there: `folder` is a copy, and nothing was mended */
  | { kind: 'copy'; folder: string; original: string }
  /**
   * it has the history of the repository the card was in, and another remote: renamed, or a fork, or
   * another project from the same starter kit
   */
  | { kind: 'other-remote'; was: string; now: string }
  /** git could not read the new folder. `name`: a project that stayed for it; `command`: git's own advice */
  | { kind: 'git-unread'; folder: string; reason?: string; command?: string; name?: string }
  /** the new folder already belongs to another project in the list, so `name` stayed as it was */
  | { kind: 'project-taken'; name: string; other: string }
  /** `name` still points at the old folder: nothing at the new place is its repository, or the user said so */
  | { kind: 'project-stays'; name: string }
  /** sessions of the old folder that nobody asked about, because their part of it is not in the new one */
  | { kind: 'sessions-stay'; titles: string[] };

export interface MovedFolderDone {
  ok: true;
  moved: { cardId: string; folder: string }[];
  notes: MovedNote[];
  /** it is shown to be the folder the card was in. Else the card waits, and offers to choose again */
  sure: boolean;
}

export type MovedFolderRefused = { ok: false; reason: MovedFolderRefusal; folder?: string };

/** What came of looking on at a drive that did not answer. */
export type DriveAnswer = 'answers' | 'drive-gone' | 'no-answer';
export type MovedFolderLookResult = MovedFolderLook | MovedFolderRefused;
export type MovedFolderMoveResult = MovedFolderDone | MovedFolderRefused;

// ── which repository a folder was (kept on the card) ───────────────────────

/**
 * Enough to tell later that a folder is another repository. `origin` never
 * holds a user name, a password or a token.
 */
export interface RepoMark {
  origin?: string;
  /** the commits without a parent; none for a shallow clone, whose first commits are not the real ones */
  first?: string[];
}

const ORIGIN_MAX = 300;
const FIRST_MAX = 20;

/**
 * A remote's address without its scheme, its sign-in part and its `.git`, so
 * `git@github.com:a/b.git` and `https://token@github.com/a/b` are one place.
 */
export function plainOrigin(url: string): string | undefined {
  const raw = url.trim();
  if (!raw) return undefined;
  let out: string;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/(.*)$/i.exec(raw);
  // `host:path`, with two letters at least before the colon: `C:\repo` is a folder
  const scp = /^(?:[^@/\\]*@)?([^@:/\\]{2,}):(.+)$/.exec(raw);
  if (scheme) {
    const rest = scheme[1].replace(/[?#].*$/, '');
    const slash = rest.indexOf('/');
    const host = slash < 0 ? rest : rest.slice(0, slash);
    out = host.slice(host.lastIndexOf('@') + 1).replace(/:\d+$/, '') + (slash < 0 ? '' : rest.slice(slash));
  } else if (scp) out = `${scp[1]}/${scp[2].replace(/^\/+/, '')}`;
  else out = raw.replace(/\\/g, '/');
  out = out.replace(/\/+$/, '').replace(/\.git$/i, '').replace(/^\/(?=[A-Za-z]:)/, '');
  return out && out.length <= ORIGIN_MAX ? out : undefined;
}

/** A mark off the disk, or `undefined` when nothing in it is usable. */
export function repoMarkOf(v: unknown): RepoMark | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const r = v as Record<string, unknown>;
  const origin = typeof r.origin === 'string' && r.origin !== '' && r.origin.length <= ORIGIN_MAX ? r.origin : undefined;
  const first = Array.isArray(r.first)
    ? r.first.filter((x): x is string => typeof x === 'string' && /^[0-9a-f]{40,64}$/.test(x)).slice(0, FIRST_MAX)
    : [];
  if (!origin && first.length === 0) return undefined;
  return { ...(origin ? { origin } : {}), ...(first.length > 0 ? { first } : {}) };
}

/**
 * The same repository: the same origin, or a first commit in common. Either is
 * enough, because a remote can be renamed and a branch can have a history of
 * its own. With `otherRemote` it is likely and not certain.
 */
export function sameRepo(was: RepoMark | undefined, now: RepoMark | undefined): boolean {
  if (!was || !now) return false;
  if (was.origin && now.origin && was.origin.toLowerCase() === now.origin.toLowerCase()) return true;
  return was.first?.some((c) => now.first?.includes(c)) ?? false;
}

/**
 * Both have a remote, and not the same one. A first commit in common is then no
 * proof: a fork has it, and so has every project begun from one starter kit.
 */
export function otherRemote(was: RepoMark | undefined, now: RepoMark | undefined): { was: string; now: string } | undefined {
  if (!was?.origin || !now?.origin || was.origin.toLowerCase() === now.origin.toLowerCase()) return undefined;
  return { was: was.origin, now: now.origin };
}

/** Plainly another repository? Only what is known of BOTH counts. */
export function otherProjectOf(was: RepoMark | undefined, now: RepoMark | undefined): OtherProject | undefined {
  if (!was || !now || sameRepo(was, now)) return undefined;
  if (was.origin && now.origin) return { by: 'origin', was: was.origin, now: now.origin };
  if (was.first?.length && now.first?.length) return { by: 'history' };
  return undefined;
}
