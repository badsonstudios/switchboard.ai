// `git status --porcelain=v2 --branch`, read (issue 1780).
//
// A PURE PARSER, split out for the reason `git-numstat.ts` is: the framing is
// the hard part, and it is testable against fixture bytes — which matters here
// more than usual, because the file names this exists for cannot be created on
// Windows at all.
//
// ⚠️ **A FILE NAME CAN ARRIVE IN A FORM THAT IS NOT ITS NAME, AND IS UNQUOTED
// HERE (issue 1780).** git C-quotes any path holding a double quote, a
// backslash, a tab, a newline or another control character: `say "hi".txt`
// arrives as `"say \"hi\".txt"`. `core.quotePath=off` does NOT stop that — it
// only stops the quoting of non-ASCII bytes. Every other read the service makes
// about a file (`diff --numstat -z`, `ls-files -z`) gets the real name, so the
// quoted row matched nothing: no `+/−` for that file, ever, and a diff, a stage
// or a discard aimed at a path that does not exist.
//
// ⚠️ **NOT `-z`, WHICH IS THE OBVIOUS FIX AND BREAKS SOMETHING ELSE (measured).**
// `status -z` reports paths relative to the REPOSITORY ROOT whatever
// `status.relativePaths` says, so a session rooted below the top level gets
// `sub/g.txt` where every other surface — and `--numstat --relative` — says
// `g.txt`. That is the mismatch `numstatArgs`' header table records, back again
// from the other side; `git-service.test.ts`' subdirectory cases caught it.
// Unquoting keeps the cwd-relative paths and gets the real name.
//
// The shapes, one per line:
//
//     header      `# branch.head main`
//     ordinary    `1 .M N... 100644 100644 100644 <hH> <hI> <path>`
//     RENAME      `2 R. N... 100644 100644 100644 <hH> <hI> R100 <path>\t<origPath>`
//     unmerged    `u UU N... <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path>`
//     untracked   `? <path>`
//
// A path may contain spaces, so it is the REST of the line after a fixed number
// of space-separated fields, never one field. A rename's two paths are
// separated by a raw TAB, and that is safe to split on BECAUSE of the quoting: a
// tab inside a name always arrives as `\t`.
import type { GitFileStatus } from './git-service';

/** What the status read says, before the stats are put beside it. */
export interface ParsedStatus {
  branch?: string;
  ahead?: number;
  behind?: number;
  files: GitFileStatus[];
}

/** git's `quote_c_style` escapes, reversed (`quote.c`'s `unquote_c_style`). */
const ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  '\\': 92,
};

/**
 * A path as git printed it, back to the name on disk.
 *
 * Anything not wrapped in double quotes is already the name and is returned
 * as it is. Inside the quotes, every escape git writes is undone, octal ones
 * (`\303\251`) included: they are BYTES, collected and decoded as UTF-8 at the
 * end, so a name git chose to octal-escape comes back as the characters it is.
 * A quoted form that does not parse — an unknown escape, no closing quote — is
 * returned untouched: a row with the odd name it already had beats a row with
 * an invented one.
 */
export function unquoteGitPath(raw: string): string {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) return raw;
  const bytes: number[] = [];
  const body = raw.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') return raw; // an unescaped quote inside: not git's quoting
    if (ch !== '\\') {
      // the code point, not the UTF-16 unit, so a character outside the BMP
      // is encoded whole
      const cp = body.codePointAt(i) ?? 0;
      if (cp > 0xffff) i += 1;
      bytes.push(...Buffer.from(String.fromCodePoint(cp), 'utf8'));
      continue;
    }
    const next = body[i + 1];
    if (next === undefined) return raw;
    if (next >= '0' && next <= '3') {
      const oct = body.slice(i + 1, i + 4);
      if (!/^[0-3][0-7][0-7]$/.test(oct)) return raw;
      bytes.push(parseInt(oct, 8));
      i += 3;
      continue;
    }
    const code = ESCAPES[next];
    if (code === undefined) return raw;
    bytes.push(code);
    i += 1;
  }
  return Buffer.from(bytes).toString('utf8');
}

/** The text after the first `count` single-space-separated fields, or `''`. */
function restAfter(line: string, count: number): string {
  let at = 0;
  for (let i = 0; i < count; i++) {
    const next = line.indexOf(' ', at);
    if (next === -1) return '';
    at = next + 1;
  }
  return line.slice(at);
}

/**
 * porcelain v2's `<sub>` field (issue 1615): `N...` for an ordinary entry,
 * `S<c><m><u>` for a submodule — `C` its checked-out commit moved, `M` it has
 * tracked changes, `U` it has untracked files, `.` for each that is not so.
 *
 * Measured on git 2.51: a submodule with an edited file and a new one reads
 * `S.MU`; after committing inside it, `SC.U`; a submodule that is not checked
 * out but whose pointer was staged reads `S...` (git cannot look inside it).
 * Anything that is not exactly that shape is not a submodule to us.
 */
function submoduleField(
  field: string
): { commitChanged: boolean; modified: boolean; untracked: boolean } | null {
  if (!/^S[C.][M.][U.]$/.test(field)) return null;
  return { commitChanged: field[1] === 'C', modified: field[2] === 'M', untracked: field[3] === 'U' };
}

/**
 * The commits the two sides of a conflicted submodule record (issue 2000):
 * fields 9 and 10 of a `u` line counting from 1, git's `<h2>` (ours) and `<h3>` (theirs). A
 * side that removed the submodule records git's all-zero id, which is no
 * commit, so it reads `null`; so does a side whose mode (`<m2>`, `<m3>`) is
 * not a gitlink's `160000` — that side made it a FILE, and its id is a blob
 * (found in review) — and anything that is not a commit id.
 */
function conflictSides(line: string): { ours: string | null; theirs: string | null } {
  const fields = line.split(' ');
  const commit = (mode: string | undefined, s: string | undefined): string | null =>
    mode === '160000' && s !== undefined && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(s) && !/^0+$/.test(s)
      ? s
      : null;
  return { ours: commit(fields[4], fields[8]), theirs: commit(fields[5], fields[9]) };
}

export function parseStatusV2(out: string): ParsedStatus {
  const status: ParsedStatus = { files: [] };
  for (const line of out.split('\n')) {
    if (line.startsWith('# branch.head ')) {
      status.branch = line.slice('# branch.head '.length).trim();
    } else if (line.startsWith('# branch.ab ')) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) {
        status.ahead = Number(m[1]);
        status.behind = Number(m[2]);
      }
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      // "1 XY sub mH mI mW hH hI path" — eight fields before the path; a rename
      // has a ninth (`R100`), and `\t<origPath>` after it
      const rename = line.startsWith('2 ');
      const xy = line.slice(2, 4);
      const rest = restAfter(line, rename ? 9 : 8);
      const p = unquoteGitPath(rename ? rest.split('\t')[0] : rest);
      if (!p) continue;
      const submodule = submoduleField(line.slice(5, 9));
      status.files.push({
        path: p,
        xy,
        staged: xy[0] !== '.',
        unstaged: xy[1] !== '.',
        untracked: false,
        ...(submodule ? { submodule } : {}),
      });
    } else if (line.startsWith('u ')) {
      // ⚠️ **AN UNMERGED ENTRY, AND IT WAS ONCE DROPPED ON THE FLOOR (E24 Git v2
      // item 6).** porcelain v2 reports a conflict on its own `u ` line, not as
      // a `1 ` or `2 `, so a file in a merge conflict used to be invisible in the
      // Changes tab — the one moment a user most needs to see it. Ten fields
      // before the path, where an ordinary entry has eight.
      const xy = line.slice(2, 4);
      const p = unquoteGitPath(restAfter(line, 10));
      if (!p) continue;
      // ⚠️ **A SUBMODULE CAN BE IN A CONFLICT TOO, AND ITS `u` LINE CARRIES THE
      // SAME `<sub>` FIELD (issue 2000).** Measured on git 2.51, two branches that
      // each moved the pointer: `u UU S... 160000 160000 160000 160000 <base>
      // <ours> <theirs> sub`. Read only on `1`/`2` lines, this row used to lose
      // its submodule identity and draw as a plain file — ⧉ and ↗ offered on a
      // folder, an empty diff on a click. The two sides' commits are fields 9
      // and 10 (git's `<h2>` and `<h3>`), and they ARE the conflict: the
      // superproject cannot record both.
      const submodule = submoduleField(line.slice(5, 9));
      status.files.push({
        path: p,
        xy,
        // ⚠️ **BOTH SIDES TRUE, AND NEITHER IS A GUESS.** A conflicted file has
        // content in the index AND differs from it in the worktree — that is what
        // a conflict IS. `conflicted` is what tells the sidebar to put it in the
        // Merge group rather than in both of the others.
        staged: true,
        unstaged: true,
        untracked: false,
        conflicted: true,
        ...(submodule ? { submodule: { ...submodule, conflict: conflictSides(line) } } : {}),
      });
    } else if (line.startsWith('? ')) {
      const p = unquoteGitPath(line.slice(2));
      if (p) status.files.push({ path: p, xy: '??', staged: false, unstaged: true, untracked: true });
    }
  }
  return status;
}
