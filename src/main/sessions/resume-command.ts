// "Copy conversation ID" and "Copy resume command" (#1694): which conversation
// a card would reopen, and the one line that reopens it in a plain terminal.
//
// P6's "recovery is resume", handed to the user: if the app misbehaves, the
// same conversation carries on in a bare terminal. So the line must be RIGHT,
// and above all it must never run something other than what it says when it is
// pasted. Everything here is about those two.
//
// WHICH CONVERSATION. Not a second derivation: the card's own chain
// (`resumeCandidates`: the head id, then its ancestors), each asked of the
// provider's own `resume.canResume` across the card's folder and the folders
// its conversation may be filed under (`otherConversationFolders`), then where
// else the provider says it is filed (`resume.locate`) — the checks
// `planSessionStart` makes before it resumes. A head id the CLI announced
// before any turn has no transcript yet, so a session that has not been talked
// to has no conversation, and the menu says so instead of handing over an id
// the CLI would refuse. (Only as good as the provider's check: an ACP agent's,
// Codex's included, answers yes for any id, so a Codex session has an id to
// copy from its start.)
//
// WHICH FOLDER. The card's start folder: the folder `sessions:create` spawns a
// resume in. Measured (spike/findings/1616-enter-worktree.md, 1638-transcripts-
// after-removal.md): `claude --resume <id>` finds the conversation by id from
// there and moves itself back into the worktree it was working in.
//
// WHOSE SYNTAX. The AI catalog's (E40): an entry's `resume.args`, run with its
// `detectCommand`. An AI with no confirmed form gets no command at all.
//
// WHICH SHELL. By OS, the simplest rule that can be stated in a tooltip:
//   - Windows: PowerShell, the shell Windows Terminal opens, 5.1 and 7 alike.
//     `&&` is a parse error in Windows PowerShell 5.1, so the second step is
//     `; if ($?) { … }`: a folder that has gone must not start the AI wherever
//     the terminal happens to be. The `if ($?) {` is also what makes the line
//     SAFE IN THE WRONG SHELL: pasted into Git Bash it is a syntax error, and
//     bash runs nothing of a line it cannot parse (a plain `;` would run the
//     AI in the wrong folder after `Set-Location: command not found`).
//     `-LiteralPath`, because `-Path` reads `[` and `]` as a wildcard and could
//     land in a different folder that matches.
//   - Everything else: POSIX `cd … && …`, which bash, zsh, dash and fish all
//     read the same way with the quoting below.
// cmd.exe reads neither quoting, so the Windows line is made safe to paste
// THERE too by withholding it for the folder names cmd would split or expand
// into something that runs (`CMD_UNSAFE` below, measured). Pasted into cmd,
// any line we do offer is one unknown command (`Set-Location`) and nothing
// else.
import { resumeCandidates, type NativeLineage } from './lineage';
import { otherConversationFolders, type WorkPlaceCard } from './work-folder';
import type { CatalogEntry } from '../../shared/ais';
import type { ConversationHandle } from '../../shared/sessions';

/** The shell a copied resume command is written for. */
export type ResumeShell = 'powershell' | 'posix';

/** Windows gets PowerShell; every other OS gets POSIX sh. */
export function resumeShellFor(platform: string): ResumeShell {
  return platform === 'win32' ? 'powershell' : 'posix';
}

/** The placeholder a catalog entry's `resume.args` puts where the id goes. */
export const RESUME_ID_PLACEHOLDER = '{id}';

/**
 * Characters no single-line command can carry: C0 and C1 controls, DEL, and
 * the Unicode line and paragraph separators. A newline inside a folder name
 * would split the "one line" into two commands at the paste.
 */
function uncarriable(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029) return true;
  }
  return false;
}

/** A program name both shells run bare, with nothing to quote. */
const PROGRAM = /^[a-z][a-z0-9-]*$/;

/**
 * A word every shell here passes through untouched, unquoted: a flag, a plain
 * word starting with a letter, or letters and digits in hyphen-joined groups —
 * the shape of a UUID, which Claude's and Codex's ids are.
 *
 * Digits-only and other number-like words (`1e5`, `0x10`, `1kb`) are left out:
 * PowerShell passes them to a native program as typed (measured, 5.1), but
 * reads them as NUMBERS for anything else, and the rule should not depend on
 * which the program is. A hyphen inside a word makes it no number anywhere.
 *
 * The arguments are NEVER quoted: one that is not a bare word means no command
 * at all. Windows PowerShell 5.1 re-quotes an argument for a native program by
 * its own rules and drops embedded double quotes, so a quoted argument there
 * is not guaranteed to arrive as written — and the only argument that comes
 * from outside the catalog is the CLI's own id.
 */
export const BARE_WORD = /^(?:--?[A-Za-z][A-Za-z0-9-]*|[A-Za-z][A-Za-z0-9._-]*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+)$/;

/**
 * POSIX single quotes, with the two characters that are not plain inside
 * them written OUTSIDE:
 *   - `'` ends a single-quoted string in every POSIX shell: `'"'"'`.
 *   - `\` is plain in sh/bash/zsh, but fish reads `\'` and `\\` as escapes
 *     inside single quotes, so a folder named `a\'; rm …` would break out
 *     there. `"\\"` is one backslash in all of them.
 * Nothing else is special between single quotes: `$`, backtick, `&`, `;`,
 * `!` (bash does no history expansion inside single quotes), spaces, non-ASCII.
 */
export function quotePosix(s: string): string {
  return `'${s.replace(/['\\]/g, (c) => (c === "'" ? `'"'"'` : `'"\\\\"'`))}'`;
}

/**
 * PowerShell single quotes: nothing expands inside them, and a quote is
 * written by doubling it. PowerShell treats the curly and low single quotes as
 * quote marks too (‘ ’ ‚ ‛), so a folder named with one of those would end
 * the string early if only `'` were doubled; each is doubled as itself, which
 * PowerShell reads back as that character.
 */
export function quotePowerShell(s: string): string {
  return `'${s.replace(/['\u2018\u2019\u201a\u201b]/g, (c) => c + c)}'`;
}

/** Absolute on this shell's OS: a drive or UNC path on Windows, `/…` elsewhere. */
function isAbsoluteFor(shell: ResumeShell, folder: string): boolean {
  if (shell === 'posix') return folder.startsWith('/');
  return /^[A-Za-z]:[\\/]/.test(folder) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(folder);
}

/**
 * Characters that make the Windows line UNSAFE TO PASTE INTO cmd.exe, where
 * single quotes are not quotes. Measured on Windows 11 (cmd.exe 10.0.26300),
 * pasting the real line for scratch folders, with and without `/v:on`:
 *   - `&` splits the line: `a & mkdir x & rem` ran `mkdir x`.
 *   - `^&` too: the caret escapes the character before the `&`, not the `&`.
 *     `^` on its own ran nothing, but it is cmd's escape character and it
 *     changes how the rest of the line is read, so it is withheld as well.
 *   - `%NAME%` is expanded BEFORE cmd splits the line, so a variable whose
 *     value holds an `&` runs what follows it (`%SB%` with SB=`v & mkdir x`
 *     ran `mkdir x`). `%TEMP%` itself ran nothing; any `%` is withheld.
 *   - `|`, `<`, `>`, `"` are pipe, redirects and quote to cmd; Windows does not
 *     allow them in a folder name at all, and they are withheld in case a path
 *     ever carries one.
 *   - NOT withheld, each measured to run nothing: `!` (even with delayed
 *     expansion on, `!SB!` is expanded after the split), `(`, `)`, `;`, `,`,
 *     `=`, `'`, `$`, backtick.
 */
export const CMD_UNSAFE = /[&|<>^%"]/;

/** Why a card with a conversation has no resume command. */
export type NoResumeCommand = 'ai' | 'folder' | 'id' | 'cmd';

/**
 * The one line that runs `argv` (program first, the id already in place) in
 * `folder`, or why there is none. Only the folder is quoted; see `BARE_WORD`.
 */
export function buildResumeCommand(
  shell: ResumeShell,
  folder: string,
  argv: readonly string[]
): { command: string } | { missing: NoResumeCommand } {
  const [program, ...args] = argv;
  if (!program || !PROGRAM.test(program)) return { missing: 'ai' };
  if (!args.every((a) => BARE_WORD.test(a))) return { missing: 'ai' };
  if (!folder || uncarriable(folder) || !isAbsoluteFor(shell, folder)) return { missing: 'folder' };
  // Windows: a line that is safe in PowerShell but would run something if it
  // were pasted into cmd.exe is not offered at all
  if (shell === 'powershell' && CMD_UNSAFE.test(folder)) return { missing: 'cmd' };
  const line = [program, ...args].join(' ');
  const command =
    shell === 'powershell'
      ? `Set-Location -LiteralPath ${quotePowerShell(folder)}; if ($?) { ${line} }`
      : `cd ${quotePosix(folder)} && ${line}`;
  return { command };
}

/**
 * The catalog's resume form for this AI, with the id put in: program first.
 * `null` when the AI has no catalog entry, or its entry no confirmed form.
 */
export function resumeArgv(entry: CatalogEntry | undefined, id: string): string[] | null {
  const args = entry?.resume?.args;
  if (!entry || !args || args.length === 0 || !args.includes(RESUME_ID_PLACEHOLDER)) return null;
  return [entry.detectCommand, ...args.map((a) => (a === RESUME_ID_PLACEHOLDER ? id : a))];
}

/** What `resolveConversation` reads off a persisted card. */
export interface ConversationCard extends NativeLineage, WorkPlaceCard {
  identity: { folder: string; providerId: string };
}

/** The provider's resume check, as `planSessionStart` asks it. */
export type CanResume = (query: { projectsRoot: string; folder: string; nativeSessionId: string }) => boolean;

/** The provider's "where is this one filed?" (#1664), as `planSessionStart` asks it. */
export type Locate = (query: { projectsRoot: string; nativeSessionId: string }) => string | null;

/** What the resume check is asked with: the provider's capabilities and root. */
export interface ResumeCheck {
  canResume?: CanResume;
  locate?: Locate;
  projectsRoot?: string;
}

/**
 * The conversation this card would reopen: the first id of its chain the
 * provider says is really there, in its folder or one it may be filed under —
 * and, before passing over one of its ids, wherever else the provider says it
 * is filed (`locate`, #1664: without it, a conversation the CLI moved into a
 * worktree nobody told the card about would be passed over for the one before
 * it, which after a `/clear` is the older conversation).
 *
 * `mayLocate` lets the caller ration `locate`, which can list the whole
 * transcript root. `undefined` for no conversation — or for a check that cannot
 * be asked or throws, which greys the items rather than offering an id that
 * may be wrong (P6: never throws into `sessions:cards`).
 */
export function resolveConversation(
  card: ConversationCard,
  check: ResumeCheck,
  mayLocate: (id: string) => boolean = () => true
): string | undefined {
  return findConversation(card, check, mayLocate)?.id;
}

/** `resolveConversation`, with the folder the conversation is filed under. */
export function findConversation(
  card: ConversationCard,
  check: ResumeCheck,
  mayLocate: (id: string) => boolean = () => true
): { id: string; folder: string } | undefined {
  const canResume = check.canResume;
  if (!canResume) return undefined;
  const root = check.projectsRoot ?? '';
  const folders = [card.identity.folder, ...otherConversationFolders(card, card.identity.folder)];
  try {
    for (const id of resumeCandidates(card)) {
      for (const folder of folders) {
        if (canResume({ projectsRoot: root, folder, nativeSessionId: id }) === true) return { id, folder };
      }
      if (check.locate && mayLocate(id)) {
        const where = check.locate({ projectsRoot: root, nativeSessionId: id });
        if (where && !folders.includes(where) && canResume({ projectsRoot: root, folder: where, nativeSessionId: id }) === true) {
          return { id, folder: where };
        }
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * `resolveConversation`, remembering what it FOUND for a while.
 *
 * `sessions:cards` is re-read on every status change of every session, and
 * Claude's check lists its whole transcript root for each question it is
 * asked, on the main process. A found conversation does not go away between
 * two status changes, so it is remembered per card — for as long as the card's
 * chain, folders and AI are unchanged, and at most `ttlMs`, so one deleted by
 * hand is noticed soon. A conversation NOT found is not remembered: the first
 * turn writes it where the card looks, and the menu must offer it at the next
 * refresh.
 *
 * `locate` is the expensive question (a `stat` per directory under the root),
 * and it is the one a card with no conversation yet would ask on every
 * refresh. So it is asked about one id at most once per `locateEveryMs`. Only
 * a conversation filed somewhere the card does not know is found later for it,
 * which is rare and costs a few seconds at worst.
 */
export class FoundConversations {
  private readonly found = new Map<string, { key: string; id: string; at: number }>();
  private readonly located = new Map<string, number>();

  constructor(
    private readonly ttlMs = 30_000,
    private readonly now: () => number = Date.now,
    private readonly locateEveryMs = 10_000
  ) {}

  resolve(cardId: string, card: ConversationCard, check: ResumeCheck): string | undefined {
    const key = JSON.stringify([
      card.identity.providerId,
      card.identity.folder,
      card.workFolder ?? null,
      card.filedUnder ?? null,
      check.projectsRoot ?? null,
      resumeCandidates(card),
    ]);
    const hit = this.found.get(cardId);
    if (hit && hit.key === key && this.now() - hit.at < this.ttlMs) return hit.id;
    const id = resolveConversation(card, check, (asked) => {
      const k = `${cardId}\u0000${asked}`;
      const last = this.located.get(k);
      if (last !== undefined && this.now() - last < this.locateEveryMs) return false;
      this.located.set(k, this.now());
      return true;
    });
    if (id) this.found.set(cardId, { key, id, at: this.now() });
    else this.found.delete(cardId);
    return id;
  }
}

/**
 * Everything the menu needs about a card's conversation `id` (as resolved
 * above), or `undefined` when it has none yet.
 */
export function conversationHandle(
  card: ConversationCard,
  id: string | undefined,
  entry: CatalogEntry | undefined,
  platform: string
): ConversationHandle | undefined {
  if (!id) return undefined;
  const argv = resumeArgv(entry, id);
  if (!argv) return { id, noCommand: 'ai' };
  // the one argument from outside the catalog: copied as an id, but never put
  // on a command line unless it needs no quoting
  if (!BARE_WORD.test(id)) return { id, noCommand: 'id' };
  const built = buildResumeCommand(resumeShellFor(platform), card.identity.folder, argv);
  return 'command' in built
    ? { id, resumeCommand: built.command, shell: resumeShellFor(platform) }
    : { id, noCommand: built.missing };
}
