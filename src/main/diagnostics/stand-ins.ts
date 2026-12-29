// Stand-ins for the private words in a problem report (issue 2378).
//
// The report's zip is dragged onto a PUBLIC ticket. This file owns the table
// that turns a name, a folder or an address into "project 1", "folder 3",
// "repository 2", and the search that finds them in free text such as an error
// message. WHICH fields of which file go through it is `report-files.ts`.
//
// ONE TABLE PER REPORT. The same folder has the same number in every file of
// one zip and in the ticket's text, so a log can still be followed; the next
// report starts again at 1, so two reports cannot be joined up by number.
//
// TWO PASSES, and the caller owns the order: first `learn*` every name and
// folder from every file, then rewrite. Without the first pass a name would be
// missed in every line above the one that explains it.
//
// THE FREE-TEXT SEARCH IS THE WEAK HALF, by nature: it can replace what it was
// taught, what has a recognisable shape (a path, an address, something in
// quotes) and what git or ssh says is a name. So free text is only ever used where the words are worth the risk,
// which is error messages. Everything else is an allow-list.
import { isIPv6 } from 'net';
import path from 'path';
import { slugsForCwd } from '../transcripts/paths';
import { BRANCH_HEADS, COMMON_BRANCHES, isErrorCode, isNodeFrame, isOurWord, KNOWN_ENDINGS, KNOWN_PARTS, MIME_HEADS, ORDINARY } from './known-words';

export type StandInKind =
  | 'session'
  | 'label'
  | 'project'
  | 'item'
  | 'template'
  | 'stage'
  | 'branch'
  | 'folder'
  | 'file'
  | 'repository'
  | 'account'
  | 'address'
  | 'e-mail'
  | 'program'
  | 'AI'
  | 'hash'
  | 'name';

/** Who and where this is. Injected, so a test never depends on its machine. */
export interface MachineNames {
  users: string[];
  computers: string[];
  homes: string[];
}

const FORGES = 'github\\.com|gitlab\\.com|bitbucket\\.org|codeberg\\.org|dev\\.azure\\.com|ssh\\.dev\\.azure\\.com|[\\w-]+\\.visualstudio\\.com';
/** Address parts that say what kind of page it was. */
const FORGE_PARTS = new Set(
  'pull pulls issues commit commits tree blob compare actions runs job releases tag _git _workitems edit pullrequest merge_requests - wiki'.split(' ')
);
const FORGE_AT = new RegExp(`(?<![\\w.-])(${FORGES})(?![\\w.-])((?::\\d+(?=/))?[:/].*)?`, 'i');
/**
 * What git, ssh and Node say just before they name a computer. The first half
 * always does. After the rest the sentence can go on ("reset by peer", "ETIMEDOUT
 * while reading"), so there it must look like a computer's name, have a port, or
 * end the sentence.
 */
const HOST_NAMED =
  /\b(?:((?:ENOTFOUND|EAI_AGAIN|could not resolve (?:host|hostname|proxy):?|connect to host) +)([A-Za-z\d][\w-]*(?:\.[\w-]+)*)|((?:ECONNREFUSED|ETIMEDOUT|ECONNRESET|EHOSTUNREACH|connect(?:ion)? to|connection (?:closed|reset|timed out|refused) by|failed to connect to|disconnected from) +)([A-Za-z\d][\w-]*(?:\.[\w-]+)+|[A-Za-z][\w-]*(?=:\d| port \d| closed\b|[.?:]?\s*$)))/gim;
/** A computer's name with nothing in front of it. Endings that code uses too (`.app`, `.map`) are not here. */
const HOST_SHAPE =
  /(?<![\w.@/\\-])(?:www\.[a-z\d-]+(?:\.[a-z\d-]+)+|(?:[a-z\d][a-z\d-]{0,62}\.){1,6}(?:com|org|lan|corp|intranet|example)|(?:[a-z\d][a-z\d-]{0,62}\.){2,6}(?:net|io|dev|co|edu|gov|local|internal|cloud|de|uk|ch|at|fr|nl|eu|us|ca|au))(?![\w-]|\.\w)/gi;
/** Public services the app itself talks to: the host is worth keeping. */
const SERVICE_HOSTS = new Set([
  'api.github.com',
  'api.anthropic.com',
  'claude.ai',
  'status.claude.com',
  'status.anthropic.com',
  'api.openai.com',
  'chatgpt.com',
  'status.openai.com',
  'ntfy.sh',
  'api.pushover.net',
]);

/**
 * A replaced word is one private-use character until the very end, so that a
 * later step cannot find a name inside an earlier step's answer.
 */
const MARK_BASE = 0xf0000;
const MARK_LIMIT = 0xfffd;
const MARK = /[\u{F0000}-\u{FFFFD}]/gu;
const HAS_MARK = /[\u{F0000}-\u{FFFFD}]/u;
const ONLY_MARK = /^[\u{F0000}-\u{FFFFD}]$/u;

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
/** Is there anything in it for `said`? Most messages have nothing. */
const SAID = /branch|refer|revision|remote ref|ambiguous|pathspec|valid|unable to delete|already|->|conflict|merg|\?\? | -[bBcC] |\t|MCP server|submodule|upstream/i;
/** ids and hashes: a short name must not be found inside one */
const OPAQUE = new RegExp(`${UUID}|(?<![0-9A-Za-z])(?=[a-f]*[0-9])(?=[0-9]*[a-f])[0-9a-f]{7,64}(?![0-9A-Za-z])`, 'g');
export const isUuid = (s: string): boolean => new RegExp(`^${UUID}$`).test(s);

const isWordChar = (c: string): boolean => {
  const code = c.charCodeAt(0);
  if (code < 128) {
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
  }
  return /[\p{L}\p{N}\p{M}]/u.test(c);
};
const lower = (c: string): string => c.toLowerCase()[0] ?? c;

/** The letters and digits of a name, lower case: "Fix-the Login" → "fixthelogin". */
function squash(s: string): string {
  let out = '';
  for (const c of s.normalize('NFC').split('')) if (isWordChar(c)) out += lower(c);
  return out;
}

/** "TulipApi-v2" → tulip, api, v, 2 */
const wordsOf = (s: string): string[] =>
  s
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2')
    .replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .filter((w) => w !== '');

const isNumber = (w: string): boolean => /^\d+$/.test(w);
const isOrdinaryWord = (w: string): boolean => ORDINARY.has(w) || isNumber(w) || /^[a-z]$/.test(w);
/** Only ordinary words and numbers, so nothing in it can be somebody's name. */
export const isOrdinary = (s: string): boolean => {
  const words = wordsOf(s);
  return words.length > 0 && words.every(isOrdinaryWord);
};
/** Only our own words, plain English and numbers: `fetch-failed`, `--mcp-config`. */
export const isOurs = (s: string): boolean => {
  const words = wordsOf(s);
  return words.length > 0 && words.every((w) => isOrdinaryWord(w) || isOurWord(w));
};
/** A commit, or an id that looks like one: letters and digits, so never a plain number. */
export const isHash = (s: string): boolean => /^(?=[a-f]*\d)(?=\d*[a-f])(?:[0-9a-f]{7,40}|[0-9a-f]{64})$/.test(s);

/** Something no English word has in it: `fix/login`, `nas_2`, `git.example.org`. A dash is not enough: "fast-forward". */
const isNameShaped = (s: string): boolean => /[\d_/]|[\p{L}\d]\.[\p{L}\d]/u.test(s) && !isOurs(s);

/** Text as the user would read it: `%20` and `%5C` are how a path hides. */
function decodePercent(s: string): string {
  if (!/%[0-9a-fA-F]{2}/.test(s)) return s;
  let out = s;
  // Encoded twice is ordinary (an address inside an address), three times is not.
  for (let round = 0; round < 3; round++) {
    const next = out.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

interface TrieNode {
  next: Map<string, TrieNode>;
  mark?: string;
}

/**
 * Where an absolute path can start. Sticky searches are built from it. Every
 * run of slashes has a limit and can start only once, so that a message made of
 * nothing but slashes is still read in one go.
 */
const PATH_START = new RegExp(
  [
    'file:/{2,3}(?=[A-Za-z]:|[^/\\s])',
    // \\?\UNC\server\share, \\?\C:\x, C:\x
    '(?<![\\p{L}\\p{N}\\\\/])[\\\\/]{2,8}[?.][\\\\/]{1,4}(?:UNC[\\\\/]{1,4}(?=[^\\\\/\\s])|(?=[A-Za-z]:[\\\\/]))',
    '(?<![\\p{L}\\p{N}])[A-Za-z]:[\\\\/]{1,8}(?=[^\\\\/\\s])',
    // \\server\share and //server/share
    '(?<![\\p{L}\\p{N}\\\\/:])\\\\{2,8}(?=[\\w.$-]{1,80}\\\\)',
    '(?<![\\p{L}\\p{N}\\\\/:])/{2,8}(?=[\\w.$-]{1,80}/[^\\s/])',
    '(?<![\\p{L}\\p{N}~])~[\\\\/]{1,8}',
    '%[A-Za-z]{3,20}%[\\\\/]{1,8}',
    '\\$(?:HOME|env:[A-Z]{1,20})[\\\\/]{1,8}',
    '(?<![\\p{L}\\p{N}\\p{M}\\p{Co}.:/\\\\\\]>)*~-])/(?=[^\\s/\\\\]+/[^\\s/\\\\])',
  ].join('|'),
  'gu'
);
const PATH_LONGEST = 1200;
const LONG_WORD = /\S{2001,}/g;
/** `Plan 2.docx`'s last word: endings that a line of code can have too (`.map`, `.env`) are not here. */
const FILE_SHAPE =
  /(?<![\p{L}\p{N}\p{M}\p{Co}_.\\/@+-])[\p{L}\p{N}_][\p{L}\p{N}\p{M}_.@+-]{0,120}\.(?:tsx?|jsx?|mjs|cjs|jsonl?|md|txt|html?|css|scss|py|csproj|sln|docx?|xlsx?|pptx?|pdf|csv|png|jpe?g|svg|sql|zip|ya?ml|toml|exe|ps1|sqlite)(?![\p{L}\p{N}_-]|\.\p{L})/giu;

export class StandIns {
  private readonly labels: string[] = [];
  private readonly counts = new Map<StandInKind, number>();
  /** squashed name → mark. One name has one stand-in, whatever it names. */
  private readonly names = new Map<string, string>();
  private readonly trie: TrieNode = { next: new Map() };
  private readonly taughtKeys = new Set<string>();
  /** folders the files themselves name (a session's, a project's) */
  private readonly known = new Map<string, string>();
  /** how far a spelling of one of them can reach: separators may be written four times */
  private longestKnown = 0;
  /** every other path met on the way */
  private readonly seen = new Map<string, string>();
  /** a worktree's folder and its branch are often one word; a field says which */
  private readonly branches = new Map<string, string>();
  private readonly slugs = new Map<string, string>();
  /** ids the app itself keeps in a field: not commits, though they look like them */
  private readonly ids = new Set<string>();
  private readonly fixedMarks = new Map<string, string>();
  private readonly memo = new Map<string, string>();
  private readonly homes: string[];

  constructor(machine: MachineNames) {
    this.homes = machine.homes.filter((h) => h.trim() !== '').map((h) => normalPath(h, ''));
    for (const home of this.homes) {
      const mark = this.fixed('home folder');
      this.known.set(home, mark);
      this.teachSlug(home, mark);
    }
    for (const u of machine.users) {
      this.teach(u, this.fixed('user'));
      for (const part of u.split(/\s+/)) if (part !== u) this.teach(part, this.fixed('user'));
    }
    for (const c of machine.computers) this.teach(c, this.fixed('computer'));
  }

  // ── the table ─────────────────────────────────────────────────────────

  private addLabel(label: string): string {
    // Past the end of the private-use plane every further word shares one mark:
    // the number is lost, the word is still gone.
    if (this.labels.length >= MARK_LIMIT) return String.fromCodePoint(MARK_BASE + MARK_LIMIT);
    this.labels.push(label);
    return String.fromCodePoint(MARK_BASE + this.labels.length - 1);
  }

  private fixed(label: string): string {
    let mark = this.fixedMarks.get(label);
    if (mark === undefined) this.fixedMarks.set(label, (mark = this.addLabel(label)));
    return mark;
  }

  private fresh(kind: StandInKind, tail = ''): string {
    const n = (this.counts.get(kind) ?? 0) + 1;
    this.counts.set(kind, n);
    return this.addLabel(`${kind} ${n}${tail}`);
  }

  private finish(s: string): string {
    if (!HAS_MARK.test(s)) return s;
    return s.replace(MARK, (m: string, at: number) => {
      const label = this.labels[(m.codePointAt(0) ?? MARK_BASE) - MARK_BASE] ?? 'name';
      // "project 1" beside a digit or a letter would read as another number
      const joins = (c: string | undefined): boolean => c !== undefined && c.charCodeAt(0) < 0x2e80 && isWordChar(c);
      const before = joins(s[at - 1]) ? '-' : '';
      const after = joins(s[at + m.length]) ? '-' : '';
      return before + label + after;
    });
  }

  /**
   * Remember a name for the free-text search, unless it is an ordinary word.
   * A branch or a folder made from the name has no accents, or a dash for them.
   */
  private teach(name: string, mark: string): void {
    const plain = name.normalize('NFD').replace(/\p{M}/gu, '');
    for (const spelling of plain === name ? [name] : [name, plain, name.normalize('NFC').replace(/[^A-Za-z0-9]/g, '')]) {
      const key = squash(spelling);
      if (key === '' || this.taughtKeys.has(key) || (spelling !== name && key.length < 4)) continue;
      this.taughtKeys.add(key);
      // it may have a stand-in already, from a place that did not teach it
      const known = this.names.get(key) ?? mark;
      this.names.set(key, known);
      if (this.isSearched(spelling, key)) this.search(key, known);
    }
  }

  private isSearched(name: string, key: string): boolean {
    const words = wordsOf(name);
    if (key.length < 3 || isErrorCode(name)) return false;
    // "2026" is in every line; a telephone number is somebody's
    if (words.every(isNumber)) return key.length >= 6;
    return words.length >= 3 || !words.every(isOrdinaryWord);
  }

  private search(key: string, mark: string): void {
    let node = this.trie;
    for (const c of key) {
      let next = node.next.get(c);
      if (!next) node.next.set(c, (next = { next: new Map() }));
      node = next;
    }
    node.mark ??= mark;
  }

  /**
   * `search`: also look for it in every sentence. Off for a word we only GUESS
   * is a name, because it stood in quotes: one `"syscall":"openat"` must not
   * turn every later "openat" into "name 1".
   */
  private nameMark(kind: StandInKind, text: string, search = true): string {
    const key = squash(text) || `raw:${text.trim()}`;
    let mark = this.names.get(key);
    if (mark === undefined) this.names.set(key, (mark = this.fresh(kind)));
    if (search && !key.startsWith('raw:')) this.teach(text, mark);
    return mark;
  }

  /** The stand-in for a whole field that IS a name. */
  name(kind: StandInKind, text: string): string {
    return text.trim() === '' ? text : this.finish(this.nameMark(kind, text));
  }

  /** The stand-in for a field that may be a name: replaced here, not looked for elsewhere. */
  guess(text: string): string {
    return this.finish(this.nameMark('name', text, false));
  }

  /** A word of a protocol, with any name we know in it replaced. */
  wordOf(text: string): string {
    return isOurs(text) ? text : this.finish(this.taught(text));
  }

  hash(text: string): string {
    return this.finish(this.keyed('hash', text));
  }

  keepId(id: string): void {
    this.ids.add(id);
  }

  branch(text: string): string {
    const bare = text.trim().replace(/^(?:refs\/)?(?:heads\/|remotes\/)?/, '');
    const m = /^(origin|upstream)\/(.+)$/.exec(bare);
    const own = m ? m[2] : bare;
    const lead = m ? `${m[1]}/` : '';
    if (own === '' || COMMON_BRANCHES.has(own.toLowerCase()) || /^v?\d+(\.\d+)+$/.test(own)) return text;
    return lead + this.finish(isHash(own) ? this.keyed('hash', own) : this.branchMark(own));
  }

  /** The same for a branch that a sentence names, quotes and all. */
  private branchIn(text: string): string {
    const m = /^(["'`]?)((?:refs\/)?(?:heads\/|remotes\/)?(?:(?:origin|upstream)\/)?)(.*?)(["'`]?[.,:;)]*)$/.exec(text);
    if (m === null || m[3] === '' || HAS_MARK.test(text) || isHash(m[3]) || isErrorCode(m[3])) return text;
    if (COMMON_BRANCHES.has(m[3].toLowerCase()) || /^[<>.=|+*-]+$/.test(m[3])) return text;
    const quoted = m[1] !== '' && m[4].startsWith(m[1]);
    // "a branch that does not exist": the sentence went on, and named nothing
    if (!quoted && isOurs(m[3])) return text;
    return m[1] + m[2] + this.branchMark(m[3], quoted || isNameShaped(m[3])) + m[4];
  }

  private branchMark(own: string, teach = true): string {
    const key = squash(own) || own;
    let mark = this.branches.get(key);
    if (mark === undefined) {
      mark = this.fresh('branch');
      this.branches.set(key, mark);
    }
    if (teach) this.teach(own, mark);
    return mark;
  }

  // ── folders and files ─────────────────────────────────────────────────

  private teachSlug(folder: string, mark: string): void {
    for (const slug of slugsForCwd(folder)) if (!this.slugs.has(slug)) this.slugs.set(slug, mark);
  }

  /** A folder one of the files names as such: a session's, a project's. */
  learnFolder(raw: string): void {
    if (!isAbsolutePath(raw)) return;
    const full = normalPath(decodePercent(raw), this.homes[0] ?? '');
    const parts = full.split('/');
    // Climb first, so that a client's folder above the project is known too.
    for (let i = 1; i <= parts.length; i++) {
      const at = parts.slice(0, i).join('/');
      const part = parts[i - 1];
      if (at === '' || /^[a-z]:$/.test(at) || this.known.has(at)) continue;
      const last = i === parts.length;
      if (!last && (KNOWN_PARTS.has(part) || this.homes.some((h) => h.startsWith(`${at}/`)))) continue;
      if (last && part === '.git') continue;
      if (last && parts.length <= 2 && KNOWN_PARTS.has(part)) continue;
      const mark = this.seen.get(at) ?? this.fresh('folder');
      if (last) {
        this.known.set(at, mark);
        this.longestKnown = Math.max(this.longestKnown, at.length + parts.length * 3 + 16);
        this.teachSlug(at, mark);
        // The dashes form, and whatever other spelling keeps the letters.
        if (parts.length > 3) this.teach(at, mark);
      } else this.seen.set(at, mark);
      if (!KNOWN_PARTS.has(part)) this.teach(part, mark);
    }
  }

  /**
   * A path that a field holds, in a project no file lists any more. The folders
   * down to the first one every project has ("src") are taught; what is below
   * it is replaced in a path, but its words are too common to look for alone.
   */
  learnPath(raw: string): void {
    const text = clean(raw);
    if (!isAbsolutePath(text)) return;
    const parts = normalPath(text, this.homes[0] ?? '').split('/');
    const home = this.homes.find((h) => parts.join('/').startsWith(`${h}/`));
    for (let i = home === undefined ? 0 : home.split('/').length; i < parts.length; i++) {
      const part = parts[i];
      const last = i === parts.length - 1;
      if (part === '' || /^[a-z]:$/.test(part)) continue;
      if (KNOWN_PARTS.has(part) || isOpaquePart(part)) {
        if (this.folderSeen(parts, i)) return;
        continue;
      }
      if (last && isOrdinaryFile(part)) return;
      const at = parts.slice(0, i + 1).join('/');
      const mark = this.known.get(at) ?? this.partMark(at, part, last);
      if (!isOurs(part)) this.teach(part, mark);
    }
  }

  /** Has the climb down `parts` passed a folder that has a stand-in? Then a project has begun. */
  private folderSeen(parts: string[], upTo: number): boolean {
    for (let i = upTo; i > 0; i--) {
      const at = parts.slice(0, i).join('/');
      if (this.known.has(at) || this.seen.has(at)) return true;
    }
    return false;
  }

  /** `raw` with every part that could say something replaced. Marks, not words. */
  private pathMarks(raw: string): string {
    const sep = raw.includes('\\') ? '\\' : '/';
    const full = normalPath(raw, this.homes[0] ?? '');
    const exact = this.known.get(full);
    if (exact !== undefined) return exact;
    const parts = full.split('/');
    // the same parts as they were written, for the ones that stay
    const written = normalPath(raw, this.homes[0] ?? '', true).split('/');

    // The app's own code: the one path a stack trace is for.
    const asar = parts.findIndex((p) => p === 'app.asar' || p === 'app.asar.unpacked');
    if (asar >= 0 && parts.slice(asar).every((p) => /^[\w.@-]+$/.test(p))) {
      return this.fixed(written.slice(asar).join(sep));
    }

    let from = 0;
    const out: string[] = [];
    for (let i = parts.length - 1; i >= 1; i--) {
      const mark = this.known.get(parts.slice(0, i).join('/'));
      if (mark !== undefined) {
        out.push(mark);
        from = i;
        break;
      }
    }
    for (let i = from; i < parts.length; i++) {
      const part = parts[i];
      const at = parts.slice(0, i + 1).join('/');
      if (ONLY_MARK.test(part)) {
        out.push(part);
      } else if (part === '' || part === '.' || part === '..' || (i === 0 && /^[a-z]:$/.test(part))) {
        out.push(i === 0 ? part.toUpperCase() : part);
      } else if (KNOWN_PARTS.has(part) || isOpaquePart(part)) {
        out.push(written[i] ?? part);
      } else if (parts[i - 1] === 'projects' && parts[i - 2] === '.claude') {
        out.push(this.slugMark(part));
      } else {
        out.push(this.partMark(at, part, i === parts.length - 1));
      }
    }
    return out.join(sep);
  }

  private partMark(at: string, part: string, last: boolean): string {
    const had = this.seen.get(at);
    if (had !== undefined) return had;
    const ending = last ? endingOf(part) : '';
    const mark = ending ? this.fresh('file', ending) : this.fresh('folder');
    this.seen.set(at, mark);
    return mark;
  }

  private slugMark(slug: string): string {
    const key = slug.toLowerCase();
    let mark = this.slugs.get(key);
    if (mark === undefined) {
      mark = this.fresh('folder');
      this.slugs.set(key, mark);
    }
    return mark;
  }

  /** The stand-in for a whole field that is a path, absolute or not. */
  path(raw: string): string {
    const text = this.objects(clean(raw));
    return this.finish(this.commits(isAbsolutePath(text) ? this.pathMarks(text) : this.relativeMarks(text, true)));
  }

  /** `.git/objects/3f/786850...`: git's file for a commit has the commit's name, cut after two letters. */
  private objects(s: string): string {
    return s.replace(/(?<![0-9A-Za-z])([0-9a-f]{2})[\\/]+([0-9a-f]{38}|[0-9a-f]{62})(?![0-9A-Za-z])/g, (_all, a: string, b: string) => this.keyed('hash', a + b));
  }

  /** Every commit, and what looks like one: not an id that the app itself keeps in a field. */
  private commits(s: string): string {
    return s.replace(OPAQUE, (id) => (isHash(id) && !this.ids.has(id) ? this.keyed('hash', id) : id));
  }

  /** `teach`: a field holds it. In a message, `either/or` has the same shape as a path. */
  private relativeMarks(text: string, teach = false): string {
    const parts = text.split(/[\\/]+/);
    if (parts.every((p) => p === '' || ONLY_MARK.test(p) || KNOWN_PARTS.has(p.toLowerCase()) || isOpaquePart(p) || isOrdinaryFile(p))) {
      return text;
    }
    const head = parts[0].toLowerCase();
    if (parts.length > 1 && MIME_HEADS.has(head) && parts.length === 2 && isOrdinary(parts[1])) return text;
    if (parts.length > 1 && BRANCH_HEADS.has(head) && !endingOf(parts[parts.length - 1])) {
      const lead = /^(?:refs\/)?(?:heads\/|remotes\/)?(origin|upstream)\//i.exec(text);
      const own = lead ? text.slice(lead[0].length) : text.replace(/^refs\/(?:heads\/)?/i, '');
      if (COMMON_BRANCHES.has(own.toLowerCase())) return text;
      return (lead ? `${lead[1]}/` : '') + this.branchMark(own, teach);
    }
    const key = `rel:${parts.join('/').toLowerCase()}`;
    const had = this.seen.get(key);
    if (had !== undefined) return had;
    const ending = endingOf(parts[parts.length - 1]);
    const mark = ending ? this.fresh('file', ending) : this.nameMark('name', text, teach);
    this.seen.set(key, mark);
    return mark;
  }

  // ── addresses ─────────────────────────────────────────────────────────

  private forgeMarks(host: string, rest: string): string {
    const parts = rest.split(/[?#]/)[0].split(/[/:]+/).filter((p) => p !== '');
    const azure = /azure\.com$|visualstudio\.com$/i.test(host);
    if (azure && /^v\d$/.test(parts[0] ?? '')) parts.shift();
    const owner = parts[0];
    if (owner === undefined) return `https://${host}`;
    const own = parts[1]?.replace(/\.git$/i, '');
    const account = this.nameMark('account', owner);
    if (own === undefined || own === '') return account;
    const key = `repo:${azure ? 'azure' : host.toLowerCase()}/${owner.toLowerCase()}/${own.toLowerCase()}`;
    let mark = this.seen.get(key);
    if (mark === undefined) {
      mark = this.fresh('repository');
      this.seen.set(key, mark);
      this.teach(own, mark);
    }
    const tail = parts.slice(2).filter((p) => FORGE_PARTS.has(p) || isNumber(p) || /^[0-9a-f]{7,40}$/.test(p));
    return [mark, ...tail].join('/');
  }

  private urlMarks(url: string): string {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return this.keyed('address', url);
    }
    const host = u.hostname.toLowerCase();
    const more = u.pathname.length > 1 || u.search !== '' ? '/[...]' : '';
    if (isLocalHost(host)) return `${u.protocol}//${u.host}${more}`;
    if (SERVICE_HOSTS.has(host)) return `${u.protocol}//${host}${more}`;
    this.teach(host, this.keyed('address', host));
    return this.keyed('address', url);
  }

  private keyed(kind: StandInKind, text: string): string {
    const key = `${kind}:${text.toLowerCase()}`;
    let mark = this.seen.get(key);
    if (mark === undefined) {
      mark = this.fresh(kind);
      this.seen.set(key, mark);
    }
    return mark;
  }

  /** One word of a text that has a public forge's address in it. */
  private forgeWord(word: string): string {
    const m = FORGE_AT.exec(word);
    if (m === null) return word;
    let from = m.index;
    if (word[from - 1] === '@') {
      // A token can hold any character, so with a scheme it all goes.
      const scheme = word.lastIndexOf('://', from);
      from = scheme >= 0 ? scheme + 3 : Math.max(word.lastIndexOf('/', from), word.lastIndexOf('=', from)) + 1;
    }
    const lead = word.slice(0, from).replace(/[a-z][a-z+]{0,10}:\/\/$/i, (scheme) => (m[2] === undefined ? scheme : ''));
    if (m[2] === undefined || /^[:/]+$/.test(m[2])) return lead + word.slice(m.index);
    return lead + this.forgeMarks(m[1], m[2]);
  }

  /** The stand-in for a computer on a network, known only by its name. */
  private hostMark(host: string, teach = true): string {
    const mark = this.keyed('address', host);
    if (teach) this.teach(host, mark);
    return mark;
  }

  /**
   * The address of the user's own repository, wherever it is hosted. A server of
   * their own has no shape to know it by, so its name, the group and the
   * repository are each taught: git's messages name them one at a time.
   */
  learnRemote(raw: string): void {
    const said = clean(raw).trim().replace(/^[a-z][a-z+]*:\/\//i, '');
    const m = /^(?:.*@)?([\w-]+(?:\.[\w-]+)*)(?::\d+(?=\/))?[:/]+(.+?)(?:\.git)?\/*$/.exec(said);
    if (m === null || FORGE_AT.test(m[1]) || isLocalHost(m[1]) || SERVICE_HOSTS.has(m[1].toLowerCase()) || /^[a-z]$/i.test(m[1])) return;
    const mark = this.hostMark(m[1]);
    const labels = m[1].split('.');
    const own = labels.length < 2 ? undefined : labels[labels.length - (/^(?:co|com|org|net|ac|gov)$/i.test(labels[labels.length - 2]) ? 3 : 2)];
    if (own !== undefined && own.length > 3) this.teach(own, mark);
    const parts = m[2].split(/[?#]/)[0].split(/[/:]+/).filter((p) => p !== '');
    parts.forEach((p, i) => this.teach(p, i === parts.length - 1 ? this.keyed('repository', m[1] + '/' + m[2]) : this.keyed('account', p)));
  }

  private ipv6(found: string): string {
    const bare = found.replace(/^\[|\].*$/g, '');
    // the last group may be a port, which leaves eight groups before it
    const host = isIPv6(bare) ? bare : bare.replace(/:\d+$/, '');
    if (!isIPv6(host) || isLocalHost(host) || host === '::') return found;
    return this.keyed('address', host) + found.slice(found.indexOf(host) + host.length).replace(/^\]/, '');
  }

  private addresses(raw: string): string {
    let s = raw;
    if (FORGE_AT.test(s)) s = s.replace(/[^\s"'<>`()[\]{},;]+/g, (word) => this.forgeWord(word));
    if (s.includes('://')) {
      s = s
        .replace(/\b(?:https?|wss?|ssh|git|ftp|sftp):\/\/[^\s"'<>`)\]},;]+/gi, (url) => {
          if (/^(?:ssh|git):|\.git\/*$/i.test(url)) this.learnRemote(url);
          return this.urlMarks(url);
        })
        // a link into another program: slack://channel?team=...
        .replace(/(?<![\w+.-])(?!https?:|wss?:|file:|node:|webpack:|app:)[a-z][a-z0-9+.-]{1,40}:\/\/[^\s"'<>`)\]},;]+/gi, (url) => this.keyed('address', url));
    }
    if (s.includes('@')) {
      s = s
        .replace(/(?<![\w.-])[\w.-]+@[\w-]+(?:\.[\w-]+)*:[\w~][\w./~-]*/g, (all) => {
          this.learnRemote(all);
          return this.keyed('address', all);
        })
        .replace(/(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, (all) => this.keyed('e-mail', all))
        // Author: First Last <mail>
        .replace(/\p{Lu}[\p{L}\p{M}.'-]{0,40}(?: \p{Lu}[\p{L}\p{M}.'-]{0,40}){0,3}(?= <\p{Co})/gu, (who) => (
          isOurs(who) ? who : this.nameMark('name', who, /\s/.test(who) && !who.split(/\s+/).some(isOurs))
        ));
    }
    return s
      .replace(/\bmailto:[^\s"'<>]+/gi, (all) => this.keyed('e-mail', all))
      .replace(/(?<![\w:.])\[?(?:[0-9a-fA-F]{0,4}:){2,8}[0-9a-fA-F.]{0,15}(?:%\w{1,20})?(?:\](?::\d+)?)?/g, (ip) => this.ipv6(ip))
      .replace(HOST_NAMED, (all, always: string | undefined, a: string, said: string, b: string) => {
        const host = a ?? b;
        if (isLocalHost(host) || SERVICE_HOSTS.has(host.toLowerCase()) || isOurs(host) || /^\d/.test(host)) return all;
        return (always ?? said) + this.hostMark(host, isNameShaped(host));
      })
      .replace(HOST_SHAPE, (host) => (SERVICE_HOSTS.has(host.toLowerCase()) ? host : this.hostMark(host)))
      .replace(/(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w.])/g, (ip) =>
        isLocalHost(ip) ? ip : this.keyed('address', ip)
      );
  }

  // ── free text ─────────────────────────────────────────────────────────

  /** How far the path at the start of `s` goes. `quote`: the mark around it. */
  private pathEnd(s: string, quote: string): number {
    if (quote !== '') {
      const close = s.indexOf(quote);
      const nl = s.search(/[\r\n]/);
      if (close > 0 && (nl < 0 || close < nl)) return close;
    }
    // A folder we know may have spaces in it, so it is tried whole first.
    // Nothing after the next colon is part of it (another path may start there).
    const lead = (/^(?:file:\/+)?(?:[\\/]+[?.][\\/]+)?(?:[A-Za-z]:|~|%\w+%|\$(?:env:)?\w+)?[\\/]*/.exec(s) ?? [''])[0].length;
    const stop = s.slice(lead).search(/[\r\n"<>|*?:]/);
    const reach = stop < 0 ? s : s.slice(0, lead + stop);
    let end = 0;
    const cut = /[\\/\s,;:)\]'`]|$/g;
    for (let m = cut.exec(reach); m !== null && m.index <= this.longestKnown; m = cut.exec(reach)) {
      if (m.index > 3 && this.known.has(normalPath(reach.slice(0, m.index), this.homes[0] ?? ''))) end = m.index;
      if (m[0] === '') break;
    }
    if (end === 0) end = lead;
    // Then part by part. Spaces are inside a part only when a separator follows.
    const part = /[\\/]*(?:[^\\/:\s,;)\]'`]+(?: +[^\\/:\s,;)\]'`]+){0,4}(?=[\\/])|[^\\/:\s,;)\]'`]+)/y;
    let last = '';
    for (;;) {
      part.lastIndex = end;
      const m = part.exec(reach);
      if (m === null || (last !== '' && !/^[\\/]/.test(m[0]))) break;
      if (last === '' && end > 0 && !/[\\/]$/.test(reach.slice(0, end)) && !/^[\\/]/.test(m[0])) break;
      last = m[0];
      end = part.lastIndex;
    }
    // "C:\Work\My Project failed": a capital straight after goes with it.
    if (last !== '' && !endingOf(last)) {
      const more = /^(?: [\p{Lu}\p{N}][\p{L}\p{N}_-]*(?![\p{L}\p{N}_-]*[:(]))+/u.exec(reach.slice(end));
      if (more) end += more[0].length;
    }
    while (end > 0 && s[end - 1] === '.') end--;
    return end;
  }

  private paths(s: string): string {
    let out = '';
    let at = 0;
    PATH_START.lastIndex = 0;
    for (let m = PATH_START.exec(s); m !== null; m = PATH_START.exec(s)) {
      const before = m.index > 0 ? s[m.index - 1] : '';
      const end = this.pathEnd(s.slice(m.index, m.index + PATH_LONGEST), /["'`]/.test(before) ? before : '');
      if (end < m[0].length) continue;
      out += s.slice(at, m.index) + this.pathMarks(s.slice(m.index, m.index + end));
      at = m.index + end;
      PATH_START.lastIndex = at;
    }
    return out + s.slice(at);
  }

  private quoted(s: string): string {
    return s.replace(
      /(?<![\p{L}\p{N}])(["'`])([^"'`\r\n]{1,300})\1(?![\p{L}\p{N}])/gu,
      (all: string, q: string, inner: string, at: number) => {
        if (HAS_MARK.test(inner)) return all;
        const own = this.names.get(squash(inner));
        if (own !== undefined) return q + own + q;
        // `{"code":"ENOENT"}`, `'--effort <value>'`, `unexpected token 'export'`
        if (wordsOf(inner).length === 0 || isErrorCode(inner) || isOurs(inner)) return all;
        if (/^[A-Za-z_]\w*$/.test(inner)) {
          // `(reading 'cardId')`: a word of the code. A JSON key may be data.
          if (/\((?:reading|setting)\s*$/.test(s.slice(Math.max(0, at - 12), at))) return all;
        }
        if (isUuid(inner)) return all;
        return q + this.nameMark('name', inner, false) + q;
      }
    );
  }

  /**
   * The sentences in which git, ssh or the app itself says "this is a name".
   *
   * ONLY TWO KINDS ARE TAUGHT, and so looked for in the whole zip: a name in
   * quotes, and one that no English word looks like (`fix/login`, `nas_2`).
   * Anything else is replaced where it stands and nowhere else, since the
   * sentence may have gone on: from "remote ref does not exist" we once learned
   * that a branch was called "does". `stand-ins.test.ts` holds what git and ssh
   * really say.
   */
  private said(s: string): string {
    if (!SAID.test(s)) return s;
    const named = (_all: string, lead: string, b: string): string => lead + this.branchIn(b);
    const file = (_all: string, lead: string, name: string): string => lead + this.fileIn(name);
    return s
      .replace(/((?:reference|valid (?:ref|branch|tag|object|commit|branch name|object name|reference name|remote name)|revision|remote ref|ambiguous argument|pathspec|refspec|unable to delete|branch|branch named|tag|tag named|upstream|ref) )(["'`][^\s"'`]+["'`])/gi, named)
      .replace(/((?:invalid reference(?: name)?|not a valid (?:ref|branch name|object name)|(?:bad|unknown|invalid) revision|invalid refspec|unknown branch): )([^\s"'`]+)/gi, named)
      .replace(/((?:find|such) remote ref |not a valid object name )([^\s"'`]+)/gi, named)
      .replace(/(\b(?:revision|remote ref|ambiguous argument|pathspec|refspec|branch) )([^\s"'`]+)/gi, (all, lead: string, b: string) => (isNameShaped(b) ? lead + this.branchIn(b) : all))
      .replace(/(\bbranch )([^\s"'`]+)(?= (?:is not fully merged|not found|already exists|is checked out|has no upstream))/gi, named)
      .replace(/(\bgit [^\r\n]*? -[bBcC] )([^\s"'`/\\-][^\s"'`\\]*)(?=\s|$)/g, named)
      .replace(/(--set-upstream(?:-to=| [\w.-]+ ))([^\s"'`]+)/g, named)
      .replace(/^(On branch )(\S+)$/gm, named)
      .replace(/(["'`][^\s"'`]+["'`])(?= is already (?:checked out|used by))/g, (b) => this.branchIn(b))
      .replace(/(\[[a-z ]{3,24}\] +|\* branch +|^ *[0-9a-f]{7,40}\.{2,3}[0-9a-f]{7,40} +)(\S+)( +-> +)(\S+)/gm, (_all, lead: string, a: string, arrow: string, b: string) => lead + this.branchIn(a) + arrow + this.branchIn(b))
      .replace(/(\bsubmodule (?:path )?)([^\s"'`]+)/g, (all, lead: string, name: string) => (isOurs(name) ? all : lead + this.fileIn(name)))
      .replace(/(\bMerge conflict in |^Auto-merging |^\?\? )([^\r\n]+)/gm, file)
      .replace(/(\bCONFLICT \([a-z/ ]+\): )([^\r\n]+?)(?= (?:deleted|renamed|added) in )/g, file)
      .replace(/\bCONFLICT \([a-z/ ]+\): [^\r\n]+/g, (line) =>
        line
          .replace(/( (?:added|deleted|modified|renamed) in )([^\s"'`]+?)(?=[.,;]?(?:\s|$))/g, named)
          .replace(/(\bVersion )(\S+)( of )(.+?)(?= left in tree)/, (_all, lead: string, b: string, of: string, name: string) => lead + this.branchIn(b) + of + this.fileIn(name))
      )
      .replace(/^(\t)(?!git |\()([^\r\n]+)/gm, file)
      .replace(/(\bMCP server )([\w.-]*\w)/g, (all, lead: string, name: string) =>
        isOurs(name) ? all : lead + this.nameMark('name', name, isNameShaped(name))
      );
  }

  /** A file or a folder that a sentence of git's names. */
  private fileIn(file: string): string {
    if (HAS_MARK.test(file) || isAbsolutePath(file)) return file;
    const known = this.names.get(squash(file));
    return known ?? this.relativeMarks(file.replace(/^"|"$/g, ''));
  }

  /** What a message says plainly is a name, for the messages before it. */
  learnText(raw: string): void {
    if (SAID.test(raw)) this.said(clean(raw));
  }

  /** A failed command's own words: the program and its switches, nothing it was given. */
  private commands(s: string): string {
    return s.replace(/(Command failed(?: with [^:\n]*)?: |spawn )([^\n]*)/g, (_all, lead: string, line: string) => {
      const kept = line.split(/( +)/).map((word) => {
        if (word.trim() === '' || HAS_MARK.test(word)) return word;
        if (/^-/.test(word)) return option(word);
        return isOrdinary(word) || isErrorCode(word) || KNOWN_PARTS.has(word.toLowerCase()) ? word : '[...]';
      });
      return lead + kept.join('').replace(/\[\.\.\.\](?: +\[\.\.\.\])+/g, '[...]');
    });
  }

  private relatives(s: string): string {
    return s.replace(/(?<![\p{L}\p{N}\p{M}_.\\/@+-])[\p{L}\p{N}_.@+-]+(?:[\\/]+[\p{L}\p{N}_.@+-]+)+/gu, (all, at: number) => {
      // what is left of a path that is already replaced
      if (at >= 2 && HAS_MARK.test(s.slice(at - 2, at))) return all;
      const tail = /\.+$/.exec(all)?.[0] ?? '';
      return this.relativeMarks(tail ? all.slice(0, -tail.length) : all) + tail;
    });
  }

  /**
   * Every taught name, however it is spelled: "Fix the login" is found in
   * `fix-the-login`, `fix_the_login` and `FixTheLogin`. The text is read as
   * letters and digits only, and a match must start and end where a word does.
   */
  private taught(s: string): string {
    const at: number[] = [];
    let blocked: { from: number; to: number }[] | null = null;
    for (let i = 0; i < s.length; i++) if (isWordChar(s[i])) at.push(i);
    if (at.length === 0) return s;
    const edge = (n: number): boolean => {
      if (n <= 0 || n >= at.length || at[n] !== at[n - 1] + 1) return true;
      const a = s[at[n - 1]];
      const b = s[at[n]];
      if (/\d/.test(a) !== /\d/.test(b)) return true;
      if (a.charCodeAt(0) >= 0x2e80 || b.charCodeAt(0) >= 0x2e80) return true;
      return a === a.toLowerCase() && b !== b.toLowerCase();
    };
    let out = '';
    let done = 0;
    for (let n = 0; n < at.length; n++) {
      let node = this.trie.next.get(lower(s[at[n]]));
      if (node === undefined || !edge(n)) continue;
      let hit = -1;
      let mark = '';
      for (let k = n; node !== undefined; ) {
        if (node.mark !== undefined && edge(k + 1)) {
          hit = k;
          mark = node.mark;
        }
        k++;
        if (k >= at.length) break;
        const gap = at[k] - at[k - 1] - 1;
        if (gap > 8 || (gap > 0 && /[\r\n\uDB80-\uDBBF]/.test(s.slice(at[k - 1] + 1, at[k])))) break;
        node = node.next.get(lower(s[at[k]]));
      }
      if (hit < 0) continue;
      blocked ??= [...s.matchAll(OPAQUE)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
      const from = at[n];
      const to = at[hit] + 1;
      if (blocked.some((b) => from < b.to && to > b.from && !(from <= b.from && to >= b.to))) continue;
      out += s.slice(done, from) + mark;
      done = to;
      n = hit;
    }
    return out + s.slice(done);
  }

  /** Free text with every private word we can find replaced. */
  text(raw: string): string {
    const had = this.memo.get(raw);
    if (had !== undefined) return had;
    // One word of this length is data (a picture, a key), and slow to search.
    let s = clean(raw).replace(LONG_WORD, (word) => `[left out: ${word.length} characters]`);
    s = s.replace(/\bnode:[a-z_0-9]+(?:\/[a-z_0-9]+)*(?::\d+)*/g, (at) => (isNodeFrame(at) ? this.fixed(at) : at));
    s = s.replace(/\\{2,8}[.?]\\{1,4}pipe\\{1,4}([\w-]+)/gi, (pipe, name: string) => (isOurs(name) ? this.fixed(pipe) : pipe));
    // an MCP tool is named after its server, and the user names the server
    s = s.replace(/\bmcp__(?!switchboard__)[\w-]+/g, (tool) => this.nameMark('name', tool));
    s = this.objects(s);
    s = this.addresses(s);
    s = this.paths(s);
    s = s.replace(/(?<![\p{L}\p{N}])[A-Za-z]--[A-Za-z0-9][A-Za-z0-9-]*/gu, (slug) => {
      const whole = this.slugs.get(slug.toLowerCase());
      if (whole !== undefined) return whole;
      const found = this.taught(slug);
      return found === slug ? this.slugMark(slug) : found;
    });
    s = this.said(s);
    s = this.quoted(s);
    s = this.commands(s);
    s = this.relatives(s);
    // a file by its name alone, and Windows' short form of a long name
    s = s.replace(FILE_SHAPE, (file) => (isOrdinaryFile(file) || KNOWN_PARTS.has(file.toLowerCase()) ? file : this.relativeMarks(file)));
    if (s.includes('~')) s = s.replace(/(?<![\p{L}\p{N}_~$-])[\p{L}\p{N}_$-]{1,6}~\d(?!\d)/gu, (short) => (isOurs(short) ? short : this.nameMark('name', short, false)));
    s = this.taught(s);
    // last, so that a branch with a commit in its name is found whole
    s = this.finish(this.commits(s));
    if (this.memo.size < 20_000) this.memo.set(raw, s);
    return s;
  }
}

/** An option for a command line: its name when it is a known one, never what it was given. */
export function option(raw: string): string {
  const m = /^(--?[A-Za-z][\w-]*)([\s\S]*)$/.exec(raw);
  if (m === null) return '[...]';
  const name = m[1].length === 2 || isOurs(m[1]) ? m[1] : '--[...]';
  return m[2] === '' ? name : `${name}=[...]`;
}

function clean(raw: string): string {
  return decodePercent(raw).replace(MARK, '').normalize('NFC');
}

const endingOf = (part: string): string => {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(part);
  return m && KNOWN_ENDINGS.has(m[1].toLowerCase()) ? m[0].toLowerCase() : '';
};
/** `schema.ts`, `2026-12-28.log`: a file name made of nothing but ordinary words */
const isOrdinaryFile = (part: string): boolean => {
  const ending = endingOf(part);
  return isOrdinary(ending ? part.slice(0, -ending.length) || 'file' : part);
};
/** an id, or a file named after one */
const OPAQUE_PART = new RegExp(`^(?:[a-z]+-)?(?:${UUID}|(?=[a-f]*\\d)[0-9a-f]{12,39})(?:\\.[a-z]{2,5})?$`, 'i');
const isOpaquePart = (part: string): boolean => OPAQUE_PART.test(part);

const isLocalHost = (host: string): boolean =>
  /^(?:localhost|0\.0\.0\.0|127(?:\.\d+){3}|\[?::1\]?)$/i.test(host);

export function isAbsolutePath(s: string): boolean {
  return /^(?:file:\/\/|(?:[\\/]{2,8}[?.][\\/]+)?(?:[A-Za-z]:|UNC(?=[\\/]+[\w.$-]+[\\/]))[\\/]|[\\/]{2,8}[\w.$-]+[\\/]|~(?:[\\/]|$)|\/[^/\s][^/]*(?:\/|$)|%[A-Za-z]+%[\\/])/.test(s);
}

/** One spelling for a path: `/`, lower case, no doubled or trailing separators. */
function normalPath(raw: string, home: string, keepCase = false): string {
  let s = raw.normalize('NFC').trim();
  if (!keepCase) s = s.toLowerCase();
  s = s.replace(/^file:\/\/\/?(?=[a-z]:)|^file:\/\//i, '');
  s = s.replace(/[\\/]+/g, '/').replace(/^\/[?.]\/(?:unc(?=\/))?/i, '');
  if (home !== '') {
    s = s
      .replace(/^(?:~|%userprofile%|\$home|\$env:userprofile)(?=\/|$)/i, () => home)
      .replace(/^(?:%appdata%|\$env:appdata)(?=\/|$)/i, () => `${home}/appdata/roaming`)
      .replace(/^(?:%localappdata%|\$env:localappdata)(?=\/|$)/i, () => `${home}/appdata/local`);
  }
  // Git Bash, WSL and Cygwin spell drive C as /c, /mnt/c and /cygdrive/c.
  s = s.replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?=\/|$)/i, '$1:');
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
}

/** The names of this computer and whoever uses it. */
export function machineNames(
  os: { hostname(): string; homedir(): string; userInfo(): { username: string } },
  env: NodeJS.ProcessEnv
): MachineNames {
  const ask = (get: () => string | undefined): string[] => {
    try {
      const v = get();
      return v ? [v] : [];
    } catch {
      return []; // a machine that will not say has one name fewer to replace
    }
  };
  const homes = [...ask(() => os.homedir()), ...ask(() => env.USERPROFILE), ...ask(() => env.HOME)].filter(isAbsolutePath);
  const lastPart = (p: string): string => path.win32.basename(p);
  return {
    homes: [...new Set(homes)],
    users: [...new Set([...ask(() => os.userInfo().username), ...ask(() => env.USERNAME), ...ask(() => env.USER), ...homes.map(lastPart)])],
    computers: [...new Set([...ask(() => os.hostname()), ...ask(() => env.COMPUTERNAME), ...ask(() => env.USERDOMAIN)])],
  };
}
