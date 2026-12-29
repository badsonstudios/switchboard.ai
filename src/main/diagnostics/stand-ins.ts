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
// taught and what has a recognisable shape (a path, an address, something in
// quotes). So free text is only ever used where the words are worth the risk,
// which is error messages. Everything else is an allow-list.
import path from 'path';
import { slugsForCwd } from '../transcripts/paths';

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
  | 'name';

/** Who and where this is. Injected, so a test never depends on its machine. */
export interface MachineNames {
  users: string[];
  computers: string[];
  homes: string[];
}

/**
 * Ordinary words. A name made ONLY of these ("app", "main window") is replaced
 * where it is clearly the name (its own field, in quotes, in a path) and not
 * in every sentence, or a project called "app" would turn the log to mush.
 * The same list says which parts of a relative path or a command are safe to
 * keep.
 */
const ORDINARY = new Set(
  `a about access account active add address agent agents ai all allow already an and answer any api app
  application apps are args ask at auth auto back background backup bad bar base bash batch beta bin blocked board
  body box branch browser bug build bus busy button by bytes cache call can cannot card cards changes chat check checkout
  child claude cli client close closed cmd code codex column command commands commit common config connection console
  content context conversation copy core could count cpu crash create csv current custom data date debug default delete
  demo desktop dev develop diff dir disk display do docs document done down draft edit editor electron empty end engine entry
  env error errors event events exe exit expected external failed false feature feed fetch field file files find
  first fix fo folder folders for found free from frame front full get git github go google gpu group grid half head
  heads heartbeat help hidden high home hook hooks host hotfix html http https icon id idle image in index info inbox input install
  internal into invalid ipc is issue issues it item items job jobs js json keep key kill label language last layout left
  level lib light limit line lines link list live load local lock log login logs loop low machine main make manager manual
  master max mcp medium memory menu merge message min missing mode model module modules mouse move my name native need
  needs net network new next nh no node none normal not note notes now npm npx null number object of off old on one only open
  opus or orchestrator order origin other out output page panel parse path paused pdf permission phone picture pid pin plain plan
  play plugin plugins pm png pointer popup port post powershell pr preview process program project projects prompt provider proxy
  prune pty public pull push python qa queue queued quiet quit read ready refs refused release remote remove rename renderer repo report
  request reset restart restore result resume review right role root row rule run running save saved schema screen script
  scripts search send server service session sessions set settings setup share shell show side site size skill skills
  slot sound source spawn split src stage start started starting state status stop stopped store stream string stuck
  switch switchboard sync system tab table tag task tasklist tasks temp template terminal test tests text than the theme then this
  ticket time title to todo token tool tools top tree true try turn type ui undefined unknown untitled up update usage use
  user users utf utility value version video view wait waiting warn warning was watch web webhook week when why window
  windows with work worker workers working workspace worktree worktrees write yes you your zip fable haiku sonnet
  mythos opencode gemini sandbox example hello world utils util shared assets dist packages package renderers
  transcripts transcript diagnostics dispatch pinned collapsed focused visible smart focus block joining restore todos always never asked removed core contribution
  contributions registered adapter lens palette theme feedback usage strip meter`.split(/\s+/)
);

/** Path parts that say nothing about anybody. Compared in lower case. */
const KNOWN_PARTS = new Set(
  `.claude .codex .git .github .vscode .env .env.example .mcp.json .gitignore .config .local .cache claude.md claude.local.md
  agents.md memory memory.md settings.json settings.local.json .claude.json package.json package-lock.json tsconfig.json
  readme.md changelog.md progress.md workspace.json workspace.json.bak switchboard.log node_modules projects users home appdata
  roaming local locallow temp tmp programs program windows system32 bin lib usr etc opt var mnt private src test tests docs dist out
  build scripts assets public logs sessions pm-sessions subagents hooks commands skills agents plugins ide todos worktrees
  switchboard-worktrees switchboard desktop documents downloads library volumes application applications resources
  worktree config head index objects refs heads index.js index.ts index.html cmd.exe powershell.exe pwsh.exe bash.exe
  sh.exe git.exe node.exe claude.exe claude.cmd claude npm.cmd npx.cmd code.exe codex.exe electron.exe switchboard.exe rg.exe
  windowspowershell v1.0`
    .split(/\s+/)
    .concat(['program files', 'program files (x86)', 'application support', 'switchboard.ai.exe'])
);

/** File endings worth keeping: they say what kind of file it was. */
const KNOWN_ENDINGS = new Set(
  `ts tsx js jsx mjs cjs json jsonl md txt log html htm css scss py cs csproj sln cpp c h hpp rs go java kt swift rb php sql
  sh ps1 bat cmd exe dll node yml yaml toml xml ini cfg lock png jpg jpeg gif svg webp ico pdf doc docx xls xlsx ppt pptx csv
  zip gz tar bak tmp env map wasm vue svelte wav mp3 mp4 db sqlite`.split(/\s+/)
);

const MIME_HEADS = new Set(['text', 'image', 'application', 'audio', 'video', 'font', 'multipart']);
const BRANCH_HEADS = new Set(
  'origin upstream refs feature feat fix bugfix hotfix release chore docs worktree users dev heads remotes'.split(' ')
);
/** Branch names every repository has. */
export const COMMON_BRANCHES = new Set(['main', 'master', 'develop', 'dev', 'trunk', 'head', 'detached', 'unknown']);

const FORGES = 'github\\.com|gitlab\\.com|bitbucket\\.org|codeberg\\.org|dev\\.azure\\.com|ssh\\.dev\\.azure\\.com|[\\w-]+\\.visualstudio\\.com';
/** Address parts that say what kind of page it was. */
const FORGE_PARTS = new Set(
  'pull pulls issues commit commits tree blob compare actions runs job releases tag _git _workitems edit pullrequest merge_requests - wiki'.split(' ')
);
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

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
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
const isOrdinaryWord = (w: string): boolean => ORDINARY.has(w) || isNumber(w) || w === 'v' || w === 'x';
/** Only ordinary words and numbers, so nothing in it can be somebody's name. */
export const isOrdinary = (s: string): boolean => {
  const words = wordsOf(s);
  return words.length > 0 && words.every(isOrdinaryWord);
};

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

/** Where an absolute path can start. Sticky searches are built from it. */
const PATH_START = new RegExp(
  [
    'file:/{2,3}(?=[A-Za-z]:|[^/\\s])',
    '(?<![\\p{L}\\p{N}])(?:\\\\+[?.]\\\\+)?[A-Za-z]:[\\\\/]+(?=[^\\\\/\\s])',
    '(?<![\\p{L}\\p{N}\\\\/:])\\\\{2,}(?=[\\w.$-]+\\\\)',
    '(?<![\\p{L}\\p{N}~])~[\\\\/]+',
    '%[A-Za-z]{3,20}%[\\\\/]+',
    '\\$(?:HOME|env:[A-Z]+)[\\\\/]+',
    '(?<![\\p{L}\\p{N}\\p{M}\\p{Co}.:/\\\\\\]>)*~-])/(?=[^\\s/\\\\]+/[^\\s/\\\\])',
  ].join('|'),
  'gu'
);
const PATH_LONGEST = 1200;

export class StandIns {
  private readonly labels: string[] = [];
  private readonly counts = new Map<StandInKind, number>();
  /** squashed name → mark. One name has one stand-in, whatever it names. */
  private readonly names = new Map<string, string>();
  private readonly trie: TrieNode = { next: new Map() };
  /** folders the files themselves name (a session's, a project's) */
  private readonly known = new Map<string, string>();
  /** how far a spelling of one of them can reach: separators may be written four times */
  private longestKnown = 0;
  /** every other path met on the way */
  private readonly seen = new Map<string, string>();
  /** a worktree's folder and its branch are often one word; a field says which */
  private readonly branches = new Map<string, string>();
  private readonly slugs = new Map<string, string>();
  private readonly memo = new Map<string, string>();
  private readonly homes: string[];

  constructor(machine: MachineNames) {
    this.homes = machine.homes.filter((h) => h.trim() !== '').map((h) => normalPath(h, ''));
    for (const home of this.homes) {
      const mark = this.fixed('home folder');
      this.known.set(home, mark);
      this.teachSlug(home, mark);
    }
    for (const u of machine.users) this.teach(u, this.fixed('user'));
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
    const at = this.labels.indexOf(label);
    return at >= 0 ? String.fromCodePoint(MARK_BASE + at) : this.addLabel(label);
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

  /** Remember a name for the free-text search, unless it is an ordinary word. */
  private teach(name: string, mark: string): void {
    const key = squash(name);
    if (key === '' || this.names.has(key)) return;
    this.names.set(key, mark);
    const words = wordsOf(name);
    if (key.length < 3 || words.every(isNumber)) return;
    if (words.every(isOrdinaryWord) && words.length < 3) return;
    let node = this.trie;
    for (const c of key) {
      let next = node.next.get(c);
      if (!next) node.next.set(c, (next = { next: new Map() }));
      node = next;
    }
    node.mark ??= mark;
  }

  private nameMark(kind: StandInKind, text: string): string {
    const key = squash(text) || `raw:${text.trim()}`;
    const had = this.names.get(key);
    if (had !== undefined) return had;
    const mark = this.fresh(kind);
    if (key.startsWith('raw:')) this.names.set(key, mark);
    else this.teach(text, mark);
    return mark;
  }

  /** The stand-in for a whole field that IS a name. */
  name(kind: StandInKind, text: string): string {
    return text.trim() === '' ? text : this.finish(this.nameMark(kind, text));
  }

  branch(text: string): string {
    const bare = text.trim().replace(/^(?:refs\/)?(?:heads\/|remotes\/)?/, '');
    const m = /^(origin|upstream)\/(.+)$/.exec(bare);
    const own = m ? m[2] : bare;
    const lead = m ? `${m[1]}/` : '';
    if (own === '' || COMMON_BRANCHES.has(own.toLowerCase()) || /^v?\d+(\.\d+)+$/.test(own)) return text;
    return lead + this.finish(this.branchMark(own));
  }

  private branchMark(own: string): string {
    const key = squash(own) || own;
    let mark = this.branches.get(key);
    if (mark === undefined) {
      mark = this.fresh('branch');
      this.branches.set(key, mark);
      this.teach(own, mark);
    }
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
      if (part === '' || part === '.' || part === '..' || (i === 0 && /^[a-z]:$/.test(part))) {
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
    const text = clean(raw);
    if (isAbsolutePath(text)) return this.finish(this.pathMarks(text));
    return this.finish(this.relativeMarks(text));
  }

  private relativeMarks(text: string): string {
    const parts = text.split(/[\\/]+/);
    if (parts.every((p) => p === '' || KNOWN_PARTS.has(p.toLowerCase()) || isOpaquePart(p) || isOrdinaryFile(p))) {
      return text;
    }
    const head = parts[0].toLowerCase();
    if (parts.length > 1 && MIME_HEADS.has(head) && parts.length === 2 && isOrdinary(parts[1])) return text;
    if (parts.length > 1 && BRANCH_HEADS.has(head) && !endingOf(parts[parts.length - 1])) {
      const lead = /^(?:refs\/)?(?:heads\/|remotes\/)?(origin|upstream)\//i.exec(text);
      const own = lead ? text.slice(lead[0].length) : text.replace(/^refs\/(?:heads\/)?/i, '');
      if (COMMON_BRANCHES.has(own.toLowerCase())) return text;
      return (lead ? `${lead[1]}/` : '') + this.branchMark(own);
    }
    const key = `rel:${parts.join('/').toLowerCase()}`;
    const had = this.seen.get(key);
    if (had !== undefined) return had;
    const ending = endingOf(parts[parts.length - 1]);
    const mark = ending ? this.fresh('file', ending) : this.nameMark('name', text);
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

  private addresses(s: string): string {
    return s
      .replace(
        new RegExp(
          `(?:[a-z][a-z+]*://)?(?:[^\\s@/"'<>]+@)?(?<![\\w.-])(${FORGES})(?![\\w.-])((?::\\d+(?=/))?[:/][^\\s"'<>\`)\\]},;]*)?`,
          'gi'
        ),
        (all: string, host: string, rest: string | undefined) =>
          rest === undefined || /^[:/]+$/.test(rest) ? all.replace(/[^\s@/]+@/, '') : this.forgeMarks(host, rest)
      )
      .replace(/\b(?:https?|wss?|ssh|git|ftp|sftp):\/\/[^\s"'<>`)\]},;]+/gi, (url) => this.urlMarks(url))
      .replace(/(?<![\w.-])[\w.-]+@[\w-]+(?:\.[\w-]+)*:[\w~][\w./~-]*/g, (all) => this.keyed('address', all))
      .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, (all) => this.keyed('e-mail', all))
      .replace(/\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|ECONNRESET)( )([\w-]+(?:\.[\w-]+)+)/g, (all, code: string, gap: string, host: string) =>
        isLocalHost(host) || SERVICE_HOSTS.has(host.toLowerCase()) ? all : code + gap + this.keyed('address', host)
      )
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
        const words = wordsOf(inner);
        if (words.length === 0 || words.every(isOrdinaryWord)) return all;
        const rest = s.slice(at + all.length, at + all.length + 3);
        if (/^[A-Za-z_]\w*$/.test(inner)) {
          // `(reading 'cardId')` and a JSON key are the code's own words.
          if (/(?:reading|setting|property|key|field)\s*$/.test(s.slice(Math.max(0, at - 12), at))) return all;
          if (/^\s*:/.test(rest)) return all;
        }
        if (isUuid(inner)) return all;
        return q + this.nameMark('name', inner) + q;
      }
    );
  }

  /** A failed command's own words: the program and its switches, nothing it was given. */
  private commands(s: string): string {
    return s.replace(/(Command failed(?: with [^:\n]*)?: |spawn )([^\n]*)/g, (_all, lead: string, line: string) => {
      const kept = line.split(/( +)/).map((word) => {
        if (word.trim() === '' || HAS_MARK.test(word)) return word;
        const flag = /^(--?[\w-]+)(=.*)?$/.exec(word);
        if (flag) return flag[2] === undefined ? word : `${flag[1]}=[...]`;
        return isOrdinary(word) || /^E[A-Z]+$/.test(word) || KNOWN_PARTS.has(word.toLowerCase()) ? word : '[...]';
      });
      return lead + kept.join('').replace(/\[\.\.\.\](?: +\[\.\.\.\])+/g, '[...]');
    });
  }

  private relatives(s: string): string {
    return s.replace(/(?<![\p{L}\p{N}\p{M}_.\\/@-])[\p{L}\p{N}_.@+-]+(?:[\\/]+[\p{L}\p{N}_.@+-]+)+/gu, (all, at: number) => {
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
    let s = clean(raw);
    // an MCP tool is named after its server, and the user names the server
    s = s.replace(/\bmcp__(?!switchboard__)[\w-]+/g, (tool) => this.nameMark('name', tool));
    s = this.addresses(s);
    s = this.paths(s);
    s = s.replace(/(?<![\p{L}\p{N}])[A-Za-z]--[A-Za-z0-9][A-Za-z0-9-]*/gu, (slug) => {
      const whole = this.slugs.get(slug.toLowerCase());
      if (whole !== undefined) return whole;
      const found = this.taught(slug);
      return found === slug ? this.slugMark(slug) : found;
    });
    s = this.quoted(s);
    s = this.commands(s);
    s = this.relatives(s);
    s = this.finish(this.taught(s));
    if (this.memo.size < 20_000) this.memo.set(raw, s);
    return s;
  }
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
const isOpaquePart = (part: string): boolean =>
  new RegExp(`^(?:[a-z]+-)?(?:${UUID}|[0-9a-f]{12,64})(?:\\.[a-z]{2,5})?$`, 'i').test(part);

const isLocalHost = (host: string): boolean =>
  /^(?:localhost|0\.0\.0\.0|127(?:\.\d+){3}|\[?::1\]?)$/i.test(host);

export function isAbsolutePath(s: string): boolean {
  return /^(?:file:\/\/|(?:\\+[?.]\\+)?[A-Za-z]:[\\/]|\\\\+[\w.$-]+\\|~(?:[\\/]|$)|\/[^/\s][^/]*(?:\/|$)|%[A-Za-z]+%[\\/])/.test(s);
}

/** One spelling for a path: `/`, lower case, no doubled or trailing separators. */
function normalPath(raw: string, home: string, keepCase = false): string {
  let s = raw.normalize('NFC').trim();
  if (!keepCase) s = s.toLowerCase();
  s = s.replace(/^file:\/\/\/?(?=[a-z]:)|^file:\/\//i, '');
  s = s.replace(/[\\/]+/g, '/').replace(/^\/[?.]\//, '');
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
