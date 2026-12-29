// Which files may be read at all (P2-E16-01, §5.30 + §5.29).
//
// THE CHECK LIVES IN MAIN. §5.23 says the main process is the sole enforcer,
// and for this channel that is not a style preference: a renderer-side scope
// check protects nobody, because the thing it would protect against is a
// renderer that has been talked into asking for `~/.ssh/id_rsa` — and a
// compromised or hostile caller simply does not run the check. Main is the only
// place that both knows the roots and cannot be argued out of them.
//
// THE SCOPE, from §5.30, and no wider: anything under an open session's folder,
// plus paths the user picked through the native dialog. That is it. The reason
// it is that and not "the user's home directory" is the threat model — an agent
// writes a document, the document contains a link, a viewer follows it. The
// blast radius of a followed link should be the folders the user already
// pointed this app at.
//
// HOW IT REFUSES A LIE. Every decision is made on the REAL path:
// `path.resolve` collapses `..` before anything looks at it, and `realpath`
// resolves symlinks, junctions and drive-relative spellings to the file the OS
// will actually open. A check on the string the caller typed would pass
// `root/link-to-etc/passwd` — the string starts with the root, and the bytes
// come from somewhere else entirely. That is the whole bug class, and resolving
// first is the whole fix.
import { errorText } from '../../shared/error-text';
import fs from 'fs';
import path from 'path';
import type { Logger } from '../log/logger';
import type { FileReadRefusal } from '../../shared/ipc/fs';

/**
 * How paths compare on the filesystem we are checking against.
 *
 * A parameter rather than a `process.platform` read inside the comparison, so
 * the rule can be tested against BOTH conventions on one machine — the Windows
 * table and the POSIX table run on the Linux CI runner and on Dan's box alike.
 * A test that can only assert its own platform's half is half a test for a
 * security check.
 */
export interface PathStyle {
  /** the separator these paths are written with */
  readonly sep: string;
  /**
   * Does this filesystem treat `Root` and `root` as the same directory?
   *
   * The direction of the risk decides this, and it points one way: comparing
   * case-INSENSITIVELY on a case-SENSITIVE filesystem would accept `/ROOT/x` as
   * being inside `/root/x`, which are two different directories on Linux — it
   * widens the scope. Comparing case-sensitively on a case-insensitive one only
   * ever REFUSES a path that would have been allowed, which is the safe way to
   * be wrong. So: true only where the OS itself says so.
   */
  readonly caseInsensitive: boolean;
}

export const WIN32_STYLE: PathStyle = { sep: '\\', caseInsensitive: true };
export const POSIX_STYLE: PathStyle = { sep: '/', caseInsensitive: false };

/** The style of the machine we are running on. */
export const HOST_STYLE: PathStyle = {
  sep: path.sep,
  // macOS is case-insensitive by default (APFS, and HFS+ before it). Linux is
  // not. Windows is not either, except in a folder that is set to be: reading
  // takes that risk, and writing does not (`EXACT` in `edit-state.ts`).
  caseInsensitive: process.platform === 'win32' || process.platform === 'darwin',
};

const fold = (p: string, style: PathStyle): string => (style.caseInsensitive ? p.toLowerCase() : p);

/** `p` without its trailing separators — but never emptied (`/` stays `/`). */
function trimTrailingSep(p: string, sep: string): string {
  let end = p.length;
  while (end > 1 && p[end - 1] === sep) end -= 1;
  return p.slice(0, end);
}

/**
 * Is `target` the root itself, or something underneath it?
 *
 * PURE, and takes both paths already resolved — the IO (realpath) is the
 * caller's, so this half is a table of strings and can be tested as one.
 *
 * The separator on the end of the root is the load-bearing detail: without it,
 * `/home/dan/project-secrets` compares as "inside" `/home/dan/project`, because
 * one string does start with the other. Prefix matching without a boundary is
 * the second-most-common way a check like this is wrong, after not resolving at
 * all.
 */
export function isWithinRoot(root: string, target: string, style: PathStyle = HOST_STYLE): boolean {
  if (!root || !target) return false;
  const r = fold(trimTrailingSep(root, style.sep), style);
  const t = fold(trimTrailingSep(target, style.sep), style);
  if (r === t) return true;
  // A root that already ENDS in a separator is a filesystem root — `/` on
  // POSIX, and `C:` after the trim on Windows. Appending a second one would
  // make `//etc` the boundary and refuse everything under it. Rare as a session
  // folder and absurd as a pick, but "the check silently refuses everything"
  // is a bad way for that to show up.
  const boundary = r.endsWith(style.sep) ? r : r + style.sep;
  return t.startsWith(boundary);
}

/**
 * Why `resolve` said no.
 *
 * NARROWER THAN `FileReadRefusal`, and narrowed deliberately (#521 layer 2):
 * `not-a-file` is `read-file.ts`'s word, decided after the scope check by
 * looking at what the path turned out to BE, and this module never returns it.
 * Saying so in the type means a second consumer of the scope — the Explorer's
 * `listDir`, whose mirror-image refusal is `not-a-directory` — does not have to
 * carry a dead branch for a case that cannot happen.
 */
export type ScopeRefusal = Exclude<FileReadRefusal, 'not-a-file'>;

/** What `ReadScope.resolve` answers. */
export type ScopeDecision =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: ScopeRefusal };

export interface ReadScopeDeps {
  /**
   * The folders of the sessions that are OPEN — every card in the workspace,
   * live or suspended. Read on every call rather than captured: a session
   * opened a second ago is in scope, and a card closed a second ago is not.
   */
  sessionFolders: () => readonly string[];
  log: Logger;
  /**
   * Symlink resolution, injectable for tests. Defaults to `realpathSync.native`
   * where the platform has it — on Windows it is the variant that also
   * canonicalises the CASE of every segment, so the comparison above is
   * comparing what the OS thinks the path is rather than what the caller typed.
   */
  realpath?: (p: string) => string;
  /**
   * Describe a path WITHOUT following it, and read where a link points. Used
   * on a path that did not resolve, to find the link that led nowhere
   * (#1028), and on a path that resolved through a link on Linux and macOS,
   * to walk its route (#1261). Injectable for the same reason `realpath` is.
   */
  lstat?: (p: string) => { isSymbolicLink(): boolean };
  readlink?: (p: string) => string;
  /**
   * Does this OS work out a `..` in a link's text from where the link REALLY
   * leads (Linux, macOS), rather than on the string (Windows)? (#1261)
   *
   * Defaults to "not Windows". A parameter so the in-memory filesystem in the
   * tests, which resolves the POSIX way, runs the same rule on a Windows box.
   */
  physicalDotDot?: boolean;
  /**
   * Is this RESOLVED path a regular file? Asked only by `addReported` (#1739),
   * which grants single files and never a folder. Injectable for the tests'
   * in-memory filesystem; defaults to `statSync(p).isFile()`.
   */
  isFile?: (p: string) => boolean;
}

/** at most this many reported instruction files are granted in one run (#1739) */
export const MAX_REPORTED_FILES = 500;

/** at most this many sent files are open at once (issue 2358); the oldest leaves */
export const MAX_SENT_GRANTS = 500;

/**
 * The longest path `resolve` will look at, in characters (#1028).
 *
 * `resolve` is synchronous and runs on the main process, the one every
 * session's plumbing goes through, and a caller chooses the string. Linux
 * cannot open a path longer than this at all; nothing real on Windows comes
 * near it. Past it the answer is `invalid-path`, before the filesystem is
 * asked anything.
 */
export const MAX_SCOPE_PATH_CHARS = 4096;

/**
 * How many links that lead nowhere `resolve` will follow, one into the next,
 * before it gives up (#1028).
 *
 * SMALL ON PURPOSE. An honest broken link is one hop, occasionally two. And
 * the number CANNOT be made to agree with the operating system's own limit,
 * which is the trap the first version fell into: it used 40, "about what the
 * OS allows", and Windows follows 63. A chain of 41 links to a target outside
 * the scope then RESOLVED when the target existed (the OS followed all of it:
 * `out-of-scope`) and ran out of hops here when it did not, which answered
 * something else. Found by review, reproduced on Windows and Linux.
 *
 * So running out is not an answer of its own. It is "could not work out where
 * this leads", which is `out-of-scope`, the same thing a link out of the
 * scope answers when its target is there. Whatever the limit, present and
 * absent then agree.
 */
export const MAX_DANGLING_HOPS = 8;

/**
 * The most times one `resolve` may ask the filesystem to resolve something
 * while deciding about a path that did not resolve (#1028).
 *
 * THE BOUND ON MAIN'S TIME, and the only one that holds against a caller who
 * can also plant links. The binary search makes one miss cheap, but each hop
 * through a planted chain searches again over everything beneath it: measured
 * in review at 576 calls and 126 ms for a 41-link chain under a 4,096-
 * character path, which is WORSE than the 106 ms walk this change set out to
 * remove. With this budget the worst case is this many calls and no more,
 * whatever is planted. Running out answers `out-of-scope`, for the reason
 * above.
 */
export const MAX_MISSING_LOOKUPS = 64;

/**
 * The most links one route walk follows (#1261). Linux stops at 40 and macOS
 * at 32, so a path the OS resolved never needs more; more means the
 * filesystem changed under us, and the answer is `out-of-scope`.
 */
export const MAX_ROUTE_LINKS = 40;

/**
 * The most names, in all, that the route walks of one `resolve` may look at
 * (#1261). Each is one `lstat` on the main process, and an `lstat` costs the
 * kernel one lookup per folder above the name, so a walk costs about the
 * square of its length: review measured 1,024 names, 1,000 folders deep, at
 * ~41 ms of held main process. A real path is a few dozen names. Past this
 * the answer is `out-of-scope`, which is what the walk answers for a route
 * it does not like, so running out tells nobody anything. The price is that
 * a path more than ~250 names deep, reached through a link, is refused.
 */
export const MAX_ROUTE_STEPS = 256;

/**
 * Where Linux keeps procfs. Its links are not text: `/proc/<pid>/root` and
 * `/proc/<pid>/cwd` lead to what that process sees, whatever `readlink`
 * says, and there is one for every process the user runs. A route walk never
 * follows one (#1261 review): see `routeEscapes`.
 */
const PROCFS = path.resolve('/proc');

/**
 * A link's text, split into names on the separators this platform reads in
 * one: `/` everywhere, and the backslash as well on Windows. By character
 * code rather than a pattern, for `list-dir.ts`'s reason.
 */
function splitLinkText(text: string): string[] {
  const BACKSLASH = String.fromCharCode(92);
  return (path.sep === BACKSLASH ? text.split(BACKSLASH).join('/') : text).split('/');
}

/** Does this path begin with two separators: another machine, or a device? */
function isNetworkOrDevice(p: string): boolean {
  const isSep = (c: string | undefined): boolean => c === '/' || c === String.fromCharCode(92);
  return isSep(p[0]) && isSep(p[1]);
}

/** Thrown-shaped errors from `fs` carry a string `code`. */
function errorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : undefined;
}

/**
 * The read scope: open session folders, plus what the user picked.
 *
 * ONE object, held by main, consulted by the `fs:read` handler. The picked set
 * is the seam P2-E16-02's `Open file…` calls when the native dialog returns —
 * it is empty until something adds to it, and that is the correct starting
 * state rather than a stub with a TODO: a scope nobody has widened is a scope
 * of exactly the open sessions, which is a real and enforceable answer today.
 *
 * Nothing REMOVES a picked path. The set lives for the run of the app, because
 * the user's grant was "show me this file" and re-picking the same file after a
 * viewer closed should not be a second dialog. It does not survive a restart:
 * a persisted allow-list is a security decision with a much longer tail, and
 * §5.30 does not ask for one.
 *
 * A PICKED FILE GRANTS THAT FILE, NOT ITS FOLDER (noted P2-E16-02). `roots()`
 * puts the picked path in the same list as a session folder, and `isWithinRoot`
 * answers true only for the root itself or something under it — so a root that
 * IS a file grants exactly one file, and a relative link out of a picked
 * document ("[b](./b.md)") is refused. That is the literal reading of §5.30's
 * "paths the user picks through the native dialog", and it is deliberately not
 * widened here: granting the containing directory would mean one dialog click
 * opening a whole tree, which is a security decision for an owner and not a
 * side effect of a convenience. The cost is written down in
 * `docs/manual/15-document-viewer.md` so a user is not left guessing why one
 * link works inside a session folder and not outside it.
 */
export class ReadScope {
  private readonly picked = new Set<string>();
  /** folders the APP ships and granted itself — see `addBundled` */
  private readonly bundled = new Set<string>();
  /** single files a session's CLI reported loading (#1739) — see `addReported` */
  private readonly reported = new Set<string>();
  /** single files a session sent the user, once opened (issue 2358): see `addSent` */
  private readonly sent = new Set<string>();
  private readonly isFile: (p: string) => boolean;
  private readonly realpath: (p: string) => string;
  private readonly lstat: (p: string) => { isSymbolicLink(): boolean };
  private readonly readlink: (p: string) => string;
  private readonly physicalDotDot: boolean;
  /** what `once` has worked out, while a `steady` look is going on */
  private seen: Map<string, unknown> | null = null;

  constructor(private readonly deps: ReadScopeDeps) {
    this.realpath = deps.realpath ?? ((p: string) => fs.realpathSync.native(p));
    this.isFile = deps.isFile ?? ((p: string) => fs.statSync(p).isFile());
    this.lstat = deps.lstat ?? ((p: string) => fs.lstatSync(p));
    this.readlink = deps.readlink ?? ((p: string) => fs.readlinkSync(p));
    this.physicalDotDot = deps.physicalDotDot ?? process.platform !== 'win32';
  }

  /**
   * One look at the disk, in which nothing is asked twice. `look` must be
   * synchronous and change nothing: then what it learns stays true as long as any
   * answer from the disk does. For a delete of a thousand files, which would
   * resolve every session's folder a thousand times (E43 step 8).
   */
  steady<T>(look: () => T): T {
    if (this.seen) return look();
    this.seen = new Map();
    try {
      return look();
    } finally {
      this.seen = null;
    }
  }

  /** `make()`, or what it said before in this `steady` look. */
  once<T>(key: string, make: () => T): T {
    if (!this.seen) return make();
    if (!this.seen.has(key)) this.seen.set(key, make());
    return this.seen.get(key) as T;
  }

  /**
   * Add a path the user chose in the native dialog.
   *
   * Stored RESOLVED, so the set holds the same kind of string the check
   * compares against. A path that cannot be resolved (it vanished between the
   * dialog and here) is dropped rather than stored unresolved — an
   * unresolvable entry would be dead weight the check has to skip anyway.
   */
  addPicked(target: string): void {
    if (typeof target !== 'string' || target.length === 0) return;
    const real = this.tryRealpath(path.resolve(target));
    if (!real) return;
    this.picked.add(real);
    this.deps.log.info('fs read scope widened by the user', { path: real });
  }

  /** The picked set, for tests and for anything that wants to show the user. */
  pickedPaths(): string[] {
    return [...this.picked];
  }

  /**
   * Add a folder the APP ITSELF ships — today exactly one, the bundled user
   * manual behind Help ▸ User manual.
   *
   * A FOLDER, where a pick is a file, and that is the point: the manual's
   * pages link to each other, and a one-file grant refuses every one of those
   * links (the "picked file grants that file" note above). It is not the
   * widening that note declines to make, because nothing here is the user's:
   * the folder is the installer's own, its contents are ours, and the caller
   * is main — the renderer cannot name a folder to this method, it can only
   * ask for the manual and be told where it is.
   *
   * A SEPARATE SET from `picked`, so `pickedPaths()` and the "widened by the
   * user" log line stay true statements about what the user did.
   *
   * Answers whether the grant was made, because unlike a pick the caller has
   * something to do about a no — a manual that is not on disk is a menu item
   * that must say so rather than open an error page.
   */
  addBundled(dir: string): boolean {
    if (typeof dir !== 'string' || dir.length === 0) return false;
    const real = this.tryRealpath(path.resolve(dir));
    if (!real) return false;
    if (!this.bundled.has(real)) {
      this.bundled.add(real);
      this.deps.log.info('fs read scope includes a bundled folder', { path: real });
    }
    return true;
  }

  /**
   * Add the instruction files a session's OWN CLI said it loaded (#1739):
   * the user and project `CLAUDE.md`, what they import, auto-memory.
   *
   * Why this widening is not the one the "picked file" note declines: Dan's
   * decision (2026-12-14) is "the context meter lists the instruction files
   * the session loaded; a click opens one", and the user's `CLAUDE.md` and
   * auto-memory live under `~/.claude`, outside every session folder. Each is
   * a file the CLI has ALREADY read and put in the agent's context, so showing
   * it to the user is not a new way out.
   *
   * THE RENDERER CANNOT NAME A PATH HERE. The only caller is main's
   * `sessions:contextUsage` handler, with the list out of the CLI's own answer.
   * Each grant is ONE REGULAR FILE, stored resolved, exactly as a pick is:
   * never its folder, so a relative link out of a granted `CLAUDE.md` is still
   * refused. A path that does not resolve, or resolves to anything but a file,
   * is not granted. Bounded: at most `MAX_REPORTED_FILES` grants for the run.
   * A SEPARATE SET, so `pickedPaths()` stays a true statement about the user.
   */
  addReported(targets: readonly string[]): void {
    if (!Array.isArray(targets)) return;
    for (const target of targets) {
      if (this.reported.size >= MAX_REPORTED_FILES) return;
      if (typeof target !== 'string' || target.length === 0) continue;
      const real = this.tryRealpath(path.resolve(target));
      if (!real || this.reported.has(real)) continue;
      let isFile = false;
      try {
        isFile = this.isFile(real);
      } catch {
        isFile = false;
      }
      if (!isFile) continue;
      this.reported.add(real);
      this.deps.log.info('fs read scope includes an instruction file the session loaded', { path: real });
    }
  }

  /**
   * Add a file a session SENT the user, when the user opens it (issue 2358).
   *
   * THE RENDERER CANNOT NAME A PATH HERE. The only caller is main's
   * `feed:openSentFile`, which is handed a handle and finds the path in the
   * list main wrote from the CLI's own call (`feed/sent-files.ts`). One regular
   * file, stored resolved, never its folder, and only on a press: being sent
   * draws a card, it does not open the file up.
   *
   * Readable and not writable: `sessionRoots` is where a file may be written.
   */
  addSent(target: string): boolean {
    const real = this.tryRealpath(path.resolve(target));
    if (!real) return false;
    try {
      if (!this.isFile(real)) return false;
    } catch {
      return false;
    }
    if (this.sent.has(real)) return true;
    if (this.sent.size >= MAX_SENT_GRANTS) this.sent.delete(this.sent.values().next().value as string);
    this.sent.add(real);
    this.deps.log.info('fs read scope includes a file a session sent', { path: real });
    return true;
  }

  /**
   * Every root, RESOLVED — realpath'd session folders plus the picked and
   * bundled sets, which are stored resolved already.
   *
   * One reading of the session list, and deduplicated, because the list
   * `index.ts` supplies is the union of the live sessions and the persisted
   * cards: every live session appears in both, and realpathing the same folder
   * twice per read is IO on main's event loop for nothing.
   *
   * An unresolvable root is dropped silently — a card whose folder is on an
   * unplugged drive is an ordinary state, not an error, and it simply contains
   * nothing readable right now.
   */
  roots(): string[] {
    return [...this.grantedRoots(), ...this.sent];
  }

  /** Every root that holds what is inside it: all of them but the sent files. */
  private grantedRoots(): string[] {
    return [...this.sessionRoots(), ...this.picked, ...this.bundled, ...this.reported];
  }

  /**
   * Is this real path a file a session sent, and still a file?
   *
   * NOT A ROOT, unlike a picked file: a sent file is often in a temporary
   * folder, where its name can come back as a FOLDER, and a root would then
   * open everything in it. So the path itself has to match, and be a file now.
   */
  private isSentFile(real: string): boolean {
    if (![...this.sent].some((file) => isWithinRoot(file, real) && isWithinRoot(real, file))) return false;
    try {
      return this.isFile(real);
    } catch {
      return false;
    }
  }

  /**
   * The open sessions' folders only, resolved: where a file may be WRITTEN
   * (E43 step 5, §5.37). A file the user picked, the bundled manual and an
   * instruction file the CLI reported are readable and not in here.
   */
  sessionRoots(): string[] {
    return this.once('session roots', () => this.resolveSessionRoots());
  }

  private resolveSessionRoots(): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const folder of this.sessionFolders()) {
      if (typeof folder !== 'string' || folder.length === 0) continue;
      const resolved = path.resolve(folder);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      const real = this.tryRealpath(resolved);
      if (real) out.push(real);
    }
    return out;
  }

  /** The open sessions' folders as they were opened: a link on the way counts too. */
  sessionFolderNames(): string[] {
    const spelled = this.sessionFolders()
      .filter((folder) => typeof folder === 'string' && folder.length > 0)
      .map((folder) => path.resolve(folder));
    return [...new Set(spelled)];
  }

  /**
   * The session folders, or none if asking for them throws.
   *
   * Fail-open is the app's hard constraint, but there is only one direction to
   * fail in for a scope: a list we could not read is a list we cannot check
   * against, so it becomes the empty scope and every read is refused. Refusing
   * is recoverable; the alternative is `fs:read` REJECTING, which is the one
   * thing this channel promises never to do.
   */
  private sessionFolders(): readonly string[] {
    try {
      return this.deps.sessionFolders();
    } catch (err) {
      this.deps.log.warn('fs read scope could not list session folders — refusing everything', {
        error: errorText(err),
      });
      return [];
    }
  }

  /**
   * The longest leading part of `p`, short of `p` itself, that resolves, and
   * what comes after it.
   *
   * `real` is that part as the OS sees it; `segment` is the next component of
   * `p`, the one resolution stopped at; `rest` is everything after that.
   * Undefined altogether when not even the filesystem root resolves (an
   * unplugged drive).
   *
   * A BINARY SEARCH, not a walk (#1028). On a POSIX filesystem, whether a
   * leading part resolves can only go from yes to no as it gets longer: to
   * resolve `a/b/c` the kernel has to get through `a` and `a/b` first. So the
   * longest one that resolves is found in about log2(depth) attempts. The walk
   * this replaces went up one segment at a time, each a blocking call on the
   * main process: measured at ~106 ms for a 2,000-segment path, which a
   * renderer can ask for a thousand times without waiting. The same path is
   * now about a dozen calls.
   *
   * (Windows can open `a\b\c` while refusing `a\b`, so the search may settle
   * on a shorter part than the longest there. That costs accuracy about WHICH
   * refusal a caller gets and never the refusal itself: whatever it settles on
   * is still checked against the scope.)
   *
   * THE CALLER KNOWS `p` ITSELF DOES NOT RESOLVE, and it is never tried
   * (#1261). The first `p` is the path `resolve` just failed on; every later
   * one is where a link that did not resolve leads, on paper, which the
   * kernel just failed to resolve too. (If the filesystem changed in
   * between, the worst that follows is "not found" for something in the
   * scope.) So `segment` is always a name.
   *
   * THE PARENT FIRST (#1261). Before the search, `p`'s parent is tried. The
   * usual miss is one missing last name, and a link out of the scope whose
   * target is gone usually leads into a folder that is there, so most misses
   * are settled in one attempt instead of a dozen. That is also most of the
   * time difference between a link out of the scope whose target is there
   * and one whose target is not (see `whyMissing`).
   *
   * `spelled` is the leading part as it was WRITTEN, which `whyMissing` needs
   * to walk the route to `real` (#1261).
   *
   * `budget.left` is spent one per attempt and shared across a whole
   * `resolve`; when it is gone this answers undefined. See
   * `MAX_MISSING_LOOKUPS`.
   */
  private deepestReal(
    p: string,
    budget: { left: number }
  ): { real: string; spelled: string; segment: string; rest: string[] } | undefined {
    const root = path.parse(p).root;
    const segs = p
      .slice(root.length)
      .split(path.sep)
      .filter((seg) => seg.length > 0);
    const leading = (n: number): string => (n === 0 ? root : root + segs.slice(0, n).join(path.sep));
    let spent = false;
    const attemptAt = (n: number): string | undefined => {
      if (budget.left <= 0) {
        spent = true;
        return undefined;
      }
      budget.left -= 1;
      return this.tryRealpath(leading(n));
    };
    const at = (real: string, n: number) => ({ real, spelled: leading(n), segment: segs[n], rest: segs.slice(n + 1) });

    // the filesystem root itself did not resolve: an unplugged drive
    if (segs.length === 0) return undefined;
    let hi = segs.length - 1;
    if (hi >= 1) {
      const parent = attemptAt(hi);
      if (parent !== undefined) return at(parent, hi);
      hi -= 1;
    }
    if (spent) return undefined;

    let real = attemptAt(0);
    if (real === undefined) return undefined;
    let best = 0;
    let lo = 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const attempt = attemptAt(mid);
      if (spent) return undefined;
      if (attempt === undefined) {
        hi = mid - 1;
      } else {
        real = attempt;
        best = mid;
        lo = mid + 1;
      }
    }
    return at(real, best);
  }

  /**
   * Did the route to a path that resolved pass through a `..` that only a
   * folder OUTSIDE the scope could have let through? (#1261, Linux and macOS)
   *
   * THE CONSTRUCTION. `root/viaX` with the text
   * `/outside/X/../../project/README.md`. The kernel works the `..` out from
   * wherever `X` really is, so the path resolves, into the scope, exactly
   * when `X` is a folder: `ok` when it is, a refusal when it is a file or
   * absent. An existence check for any folder on the machine, on the SUCCESS
   * path, where `whyMissing` never looks.
   *
   * THE WALK resolves `spelled` the way the kernel does: one name at a time,
   * a link's text read and followed from the real folder the link sits in, a
   * `..` climbing from wherever the walk really is. Every folder it stands in
   * is real (nothing in it is a link), so climbing one is the same on the
   * string and on the disk, and the walk can tell what each `..` climbed out
   * of.
   *
   * THE RULE: a `..` from the text of a link that sits INSIDE the scope may
   * only be applied in a folder that is inside the scope, or above a root (an
   * ancestor of a session folder, which exists if the folder does). Anywhere
   * else the walk stepped into a name outside the scope and is about to step
   * back out of it, which gets past only if that name is a folder: the thing
   * being leaked. This refuses the construction, and the same one written as
   * `sub/../..` with `sub` a link out, or `../sibling/../project`; it lets
   * through a `..` that stays inside (`docs/../README.md`), the ordinary climb
   * to above the root and back in by name (`../../project/README.md`), and a
   * session folder reached through a symlinked prefix.
   *
   * LINKS OUTSIDE THE SCOPE ARE NOT HELD TO IT. They are the machine's own,
   * not the caller's text: the link a symlinked prefix is made of may well
   * be `../../mnt/data`, and refusing it would refuse every read under that
   * session folder. A caller who could PLANT a link outside the scope is
   * outside this model anyway: such a link with this text, asked for
   * directly, needs no link inside the scope at all.
   *
   * EXCEPT PROCFS, which is never followed. Its links are planted by the
   * system for every process: `root/v` aimed at `/proc/<pid>/root/<root>/x`
   * reads exactly when that process is alive (found by review, and just as
   * open before this walk existed). No session folder is reached through
   * `/proc`, so refusing every route through it costs nothing real.
   *
   * Answers true (refuse) as well for every way of not finishing: more than
   * `MAX_ROUTE_LINKS` links, the shared step budget spent, a name that
   * cannot be described (the filesystem changed under us), a link to another
   * machine (Windows only: a POSIX path that starts `//` is just a path).
   */
  private routeEscapes(spelled: string, roots: readonly string[], budget: { steps: number }): boolean {
    const inScope = (p: string): boolean => roots.some((root) => isWithinRoot(root, p));
    const aboveRoot = (p: string): boolean => roots.some((root) => isWithinRoot(p, root));
    const top = path.parse(spelled).root;
    // names still to resolve, the NEXT one last; `fromScope` marks a name that
    // came out of the text of a link inside the scope
    const pending: Array<{ name: string; fromScope: boolean }> = [];
    const push = (names: readonly string[], fromScope: boolean): void => {
      for (let i = names.length - 1; i >= 0; i -= 1) {
        const name = names[i];
        if (name.length > 0 && name !== '.') pending.push({ name, fromScope });
      }
    };
    push(spelled.slice(top.length).split(path.sep), false);
    let cur = top;
    let links = 0;
    for (let step = pending.pop(); step !== undefined; step = pending.pop()) {
      budget.steps -= 1;
      if (budget.steps < 0) return true;
      if (step.name === '..') {
        if (step.fromScope && !inScope(cur) && !aboveRoot(cur)) return true;
        cur = path.dirname(cur);
        continue;
      }
      const next = path.join(cur, step.name);
      let text: string | undefined;
      try {
        if (this.lstat(next).isSymbolicLink()) text = this.readlink(next);
      } catch {
        return true;
      }
      if (text === undefined) {
        cur = next;
        continue;
      }
      links += 1;
      if (links > MAX_ROUTE_LINKS) return true;
      if (isWithinRoot(PROCFS, next)) return true;
      const fromScope = inScope(next);
      if (path.isAbsolute(text)) {
        if (path.sep !== '/' && isNetworkOrDevice(text)) return true;
        cur = path.parse(text).root;
        push(splitLinkText(text.slice(cur.length)), fromScope);
      } else {
        push(splitLinkText(text), fromScope);
      }
    }
    return false;
  }

  /**
   * Where a link that leads nowhere POINTS, as a path to carry on from: the
   * link's own text applied to the real folder it sits in, then whatever was
   * asked for beneath it. Undefined when that cannot be worked out safely.
   *
   * ⚠️ A `..` AFTER A NAME IS NOT FOLLOWED, AND THAT IS THE SAFETY OF THIS
   * FUNCTION. `sub/other/../x` means "x beside wherever `other` REALLY is" to
   * a POSIX kernel, and `other` may itself be a link out of the scope; worked
   * out on the string it means `sub/x`. A link written that way would read as
   * staying inside while leading out, which is the whole class of mistake this
   * file exists to refuse. LEADING `..`s are different: they are applied to
   * `realDir`, which has no links left in it, so climbing it as a string and
   * climbing it for real are the same thing. That covers the ordinary relative
   * link (`../README.md`); anything stranger gets the cautious answer.
   */
  private leadsTo(realDir: string, link: string, rest: readonly string[]): string | undefined {
    let base: string;
    let names: string[];
    if (path.isAbsolute(link)) {
      // NOT ANOTHER MACHINE, AND NOT A DEVICE. Working out where
      // `\\host\share\x` leads means asking that host, a login handshake to a
      // machine a planted link chose; the first attempt to resolve the path
      // already made one, and this must not make more.
      if (isNetworkOrDevice(link)) return undefined;
      base = path.parse(link).root;
      names = splitLinkText(link.slice(base.length));
    } else {
      base = realDir;
      names = splitLinkText(link).filter((n) => n.length > 0);
      while (names[0] === '..' || names[0] === '.') {
        if (names[0] === '..') base = path.dirname(base);
        names = names.slice(1);
      }
    }
    names = names.filter((n) => n.length > 0 && n !== '.');
    if (names.includes('..')) return undefined;
    const led = path.join(base, ...names, ...rest);
    // a link's text plus what was asked beneath it can be longer than either
    return led.length > MAX_SCOPE_PATH_CHARS ? undefined : led;
  }

  /**
   * A path did not resolve. What may the caller be told?
   *
   * THE RULE (#1028): THE ANSWER IS DECIDED BY WHERE THE PATH LEADS, NOT BY
   * WHETHER ANYTHING IS THERE. A caller may be told "that is not there" about
   * a place inside the scope, and about nowhere else.
   *
   * The first version of this asked one question: is the nearest thing that
   * DOES resolve in scope? That closed the oracle for any path spelled outside
   * the scope, and left it open for one spelled inside. Plant `root/probe`, a
   * link to anywhere on the machine. If the target exists the path resolves,
   * out of scope, and the answer is `out-of-scope`. If it does not, the
   * nearest thing that resolves is `root`, in scope, and the answer was
   * `not-found`. Two answers for one link, differing only in whether a path
   * the caller may not read exists: an existence check for the whole disk,
   * spelled from inside a folder the user did grant. (The same held for
   * `unreadable`, and for a link in the middle of a path.)
   *
   * So a link that leads nowhere is FOLLOWED ON PAPER: read where it points,
   * and ask the question again about that place. The answer is `not-found`
   * only if the place it leads to is itself inside the scope, which is the
   * honest broken link in somebody's project, and the viewer can still say so.
   * A link out of the scope answers `out-of-scope` whether or not its target
   * exists.
   *
   * EVERY WAY OF NOT KNOWING IS `out-of-scope`: a link whose text cannot be
   * worked out safely, a chain longer than `MAX_DANGLING_HOPS`, a search that
   * spent `MAX_MISSING_LOOKUPS`. Those are the answer a link out of the scope
   * gets when its target IS there, so none of them can be told apart from it.
   *
   * The part of a path that DID resolve is held to `routeEscapes` as well
   * (#1261), on Linux and macOS: it may have got into the scope by going out
   * and back.
   *
   * `lstat` and `readlink` are only ever asked here about the direct child of
   * a folder that is in scope. (`realpath` is asked about places outside it,
   * as it always was: that is how a place is found to BE outside. The route
   * walk describes the names on a route the OS has just resolved, nothing it
   * did not already go through.)
   *
   * A LINK THAT GOES OUT AND COMES BACK is closed since #1261 on Linux and
   * macOS, by `routeEscapes` on both the success path and this one. (Windows
   * works the `..` in a link's text out on the string, so present and absent
   * already answered the same there.) What it leaves, said here so nobody
   * reads more into "closed":
   *
   *  - A LINK OUTSIDE THE SCOPE THAT LEADS INTO IT. `root/v` aimed at
   *    `/elsewhere/L/README.md` reads when `/elsewhere/L` is a link back into
   *    the scope, and does not when it is not. That says whether such a link
   *    exists, which takes one the caller did not plant (or write access
   *    outside the scope, which is outside this model). Not held to the rule
   *    on purpose: the link a symlinked prefix is made of is exactly such a
   *    link. The one family the system plants everywhere, procfs
   *    (`/proc/<pid>/root`, which said whether a process was alive), is
   *    refused outright.
   *  - CASE, ON A CASE-SENSITIVE MAC VOLUME. The walk compares the way
   *    `HOST_STYLE` does, which on macOS ignores case; on a volume formatted
   *    case-sensitive, a differently-cased spelling of a session folder or
   *    one of its ancestors passes the rule. Not reproduced (no Mac).
   *  - RACES. A caller who can swap links between `resolve`'s lookups can make
   *    them disagree; every check-then-use of a path by name has that, and
   *    `list-dir.ts`'s one-level race is the same kind of thing.
   *  - TIMING, NARROWED AND ACCEPTED (#1261). The reason is the same for
   *    present and absent; the work is not. A link out of the scope whose
   *    target is there costs one lookup after the root list; one whose target
   *    is gone costs that, plus its folder, an `lstat`, a `readlink` and the
   *    target's folder. #1028 left it at about a dozen; trying the parent
   *    first (`deepestReal`) took it to that, which is roughly constant
   *    however deep either path is. Measured on a 10-deep path, before and
   *    after alternated three times, medians: Linux 6 µs against 18 µs (was
   *    6 against 33), Windows about 130 µs against 320 µs (was about 130
   *    against 680). A caller who can time
   *    many repeats of the question can still tell the two apart. Equalising
   *    it would mean doing the miss's work on the present case too, a few
   *    more blocking lookups on main for every link out of the scope, to
   *    blur a difference that is now a few lookups wide; not done.
   */
  private whyMissing(
    unresolved: string,
    roots: readonly string[],
    code: string | undefined,
    walkBudget: { steps: number }
  ): ScopeRefusal {
    const inScope = (real: string): boolean => roots.some((root) => isWithinRoot(root, real));
    const missing: ScopeRefusal =
      // ENOENT (gone) and ENOTDIR (a segment in the middle is a file) are both
      // "that path is not there"
      code === 'ENOENT' || code === 'ENOTDIR' ? 'not-found' : 'unreadable';
    const budget = { left: MAX_MISSING_LOOKUPS };
    let at = unresolved;
    for (let hop = 0; hop <= MAX_DANGLING_HOPS; hop += 1) {
      const found = this.deepestReal(at, budget);
      if (!found || !inScope(found.real)) return 'out-of-scope';
      // The part that DID resolve may have got into the scope by going out
      // and back (#1261): `root/d/missing.md`, with `d` such a link, would say
      // "not found" only when the outside folder is there.
      if (this.physicalDotDot && found.spelled !== found.real && this.routeEscapes(found.spelled, roots, walkBudget)) {
        return 'out-of-scope';
      }
      const stopped = path.join(found.real, found.segment);
      let link: string | undefined;
      try {
        if (this.lstat(stopped).isSymbolicLink()) link = this.readlink(stopped);
      } catch (err) {
        const why = errorCode(err);
        if (why !== 'ENOENT' && why !== 'ENOTDIR') return 'unreadable';
      }
      // Nothing there, or a plain file in the way: a miss inside the scope.
      if (link === undefined) return missing;
      const next = this.leadsTo(found.real, link, found.rest);
      if (next === undefined) return 'out-of-scope';
      at = next;
    }
    // More links than we follow. NOT a reason of its own: see
    // `MAX_DANGLING_HOPS` for the oracle that made of one.
    return 'out-of-scope';
  }

  /**
   * Resolve `target` and decide whether it may be read.
   *
   * Returns the REAL path on success, and the handler reads that one — not the
   * caller's string. Resolving twice (once to check, once to open) would be a
   * time-of-check/time-of-use gap wide enough to swap a symlink through.
   */
  resolve(target: unknown): ScopeDecision {
    if (typeof target !== 'string' || target.trim().length === 0 || target.includes('\0')) {
      return { ok: false, reason: 'invalid-path' };
    }
    if (!path.isAbsolute(target)) {
      // A relative path would resolve against MAIN's working directory, which
      // is wherever the app was launched from — a root nobody granted and the
      // caller cannot see. There is no correct answer to give it.
      return { ok: false, reason: 'invalid-path' };
    }
    // Before the filesystem is asked anything: see `MAX_SCOPE_PATH_CHARS`.
    if (target.length > MAX_SCOPE_PATH_CHARS) return { ok: false, reason: 'invalid-path' };
    const resolved = path.resolve(target);
    // without the sent files, which hold nothing: see `isSentFile`
    const roots = this.grantedRoots();

    // EVERY DECISION IS MADE ON THE RESOLVED PATH, and there is deliberately no
    // cheap "does the spelling look like it is under a root" pre-check in front
    // of it. That pre-check was written, and CI killed it: GitHub's Windows
    // runners hand out `C:\Users\RUNNER~1\AppData\Local\Temp`, an 8.3 SHORT
    // NAME, which `realpath.native` expands to `runneradmin` — so a legitimate
    // read of a granted file was refused because the string it was spelled with
    // did not start with the string the root was spelled with. A symlinked
    // prefix anywhere above a session folder does the same thing. A path has
    // many true spellings and exactly one resolution; only the resolution can
    // be compared.
    //
    // Which leaves the disclosure question the pre-check was there to answer:
    // if resolving comes first, does the difference between `not-found` and
    // `out-of-scope` become an existence oracle for the whole filesystem —
    // `fs.probe` smuggled inside `fs.read`, the one conflation this capability
    // exists to prevent? No, and `whyMissing` is why: a path that does not
    // resolve is only reported as missing when the place it LEADS TO is itself
    // in scope (#1028). `whyMissing` says exactly what that covers, and what
    // it does not.
    const walkBudget = { steps: MAX_ROUTE_STEPS };
    let real: string;
    try {
      real = this.realpath(resolved);
    } catch (err) {
      return { ok: false, reason: this.whyMissing(resolved, roots, errorCode(err), walkBudget) };
    }

    // The check, on what the OS says the path really is. This is what catches
    // the symlink, the junction and the `..` that climbed out: all three are
    // spellings that look like one place and open another.
    if (!roots.some((root) => isWithinRoot(root, real)) && !this.isSentFile(real)) {
      return { ok: false, reason: 'out-of-scope' };
    }
    // ...and on HOW it got there, where a link's `..` is worked out on the
    // disk (#1261): see `routeEscapes`. Skipped when the path is its own real
    // path, which is most reads: then no name on the route is a link, no
    // link's text was followed, and nothing outside the scope was asked.
    if (this.physicalDotDot && real !== resolved && this.routeEscapes(resolved, roots, walkBudget)) {
      return { ok: false, reason: 'out-of-scope' };
    }
    return { ok: true, path: real };
  }

  private tryRealpath(p: string): string | undefined {
    try {
      return this.realpath(p);
    } catch {
      return undefined;
    }
  }
}
