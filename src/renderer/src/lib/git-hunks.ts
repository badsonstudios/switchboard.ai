// Staging one hunk, from the renderer (E24 Git v2 item 14) — screen 8.
//
// ⚠️ **NO CONFIRM, AND THAT IS NOT AN OVERSIGHT — IT IS THE DIFFERENCE FROM ITEM
// 12.** Everything here applies to the **index only** (`git apply --cached`,
// measured: the file on disk is never written), so nothing reachable through this
// module can lose work. Item 12's discard needed a mandatory confirm because
// `clean` destroys an untracked file for good; staging a hunk is undoable by
// pressing the same button again.
//
// ⚠️ **LINE-LEVEL SELECTION (issue 1056) IS ONE ZERO-CONTEXT HUNK PER PICKED LINE,
// built by `shared/git-line-patch.ts`.** The obvious implementation — editing the
// hunk body — was built for item 14 and demonstrated to put the WRONG CONTENT in
// the index while `git apply` accepted the patch; `main/git/git-hunks.ts` carries
// that counter-example.
import { answered } from '../../../shared/ipc/refusal';
import { type LineSelection, selectedLinesPatch } from '../../../shared/git-line-patch';
import type { WriteOutcome } from './git-write';

/** One hunk, as main parsed it. The shape mirrors `Hunk` in the service. */
export interface HunkDto {
  header: string;
  lines: string[];
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

export interface HunksDto {
  unreadable?: string;
  /** the `diff --git` / `---` / `+++` lines — a patch is invalid without them */
  header?: string[];
  hunks: HunkDto[];
}

interface HunkBridge {
  hunks?: (folder: string, file: string) => Promise<unknown>;
  applyPatch?: (
    folder: string,
    patch: string,
    opts?: { reverse?: boolean; zeroContext?: boolean }
  ) => Promise<unknown>;
}

/** `globalThis`, not `window` — the note every module in this family carries. */
function bridge(): HunkBridge | undefined {
  return (globalThis as { switchboard?: { git?: HunkBridge } }).switchboard?.git;
}

/** Can this build stage part of a file? Both halves or neither. */
export function canStageHunks(): boolean {
  const g = bridge();
  return typeof g?.hunks === 'function' && typeof g?.applyPatch === 'function';
}

/**
 * Read one file's hunks.
 *
 * ⚠️ **`null` MEANS "WE LEARNED NOTHING", WHICH IS NOT THE SAME AS "NO HUNKS".**
 * A file with nothing unstaged really has an empty list, and a surface that drew
 * the same thing for both would tell a user their change had vanished.
 */
export async function readHunks(folder: string, file: string): Promise<HunksDto | null> {
  const fn = bridge()?.hunks;
  if (typeof fn !== 'function' || !folder || !file) return null;
  try {
    const out = answered(await fn(folder, file)) as HunksDto | undefined;
    if (!out || !Array.isArray(out.hunks)) return null;
    return out;
  } catch {
    return null;
  }
}

/**
 * The patch for one hunk of a file.
 *
 * ⚠️ **BUILT HERE RATHER THAN IN MAIN, AND THE TRAILING NEWLINE IS LOAD-BEARING.**
 * `git apply` reading a patch whose last line has no terminator reports *"corrupt
 * patch at line N"* — a failure that looks like a synthesis bug and is one missing
 * byte. Composed in the renderer because the renderer is what knows WHICH hunk the
 * user pointed at; main validates and applies.
 */
export function onePatch(dto: HunksDto, hunk: HunkDto): string {
  const lines = [...(dto.header ?? []), hunk.header, ...hunk.lines];
  return `${lines.join('\n')}\n`;
}

/** Stage (or, reversed, unstage) exactly one hunk. */
export async function applyOneHunk(
  folder: string,
  dto: HunksDto,
  hunk: HunkDto,
  opts: { reverse?: boolean } = {}
): Promise<WriteOutcome> {
  const fn = bridge()?.applyPatch;
  if (typeof fn !== 'function' || !folder) {
    return { ok: false, applied: 0, reason: 'this build of switchboard cannot stage part of a file' };
  }
  try {
    const out = answered(await fn(folder, onePatch(dto, hunk), opts)) as WriteOutcome | undefined;
    if (!out || typeof out.ok !== 'boolean') {
      return { ok: false, applied: 0, reason: 'switchboard was not allowed to do that' };
    }
    return out;
  } catch {
    return { ok: false, applied: 0, reason: 'switchboard could not reach git' };
  }
}

/**
 * Stage exactly the picked lines of one file, across any of its hunks, in ONE
 * apply (issue 1056).
 *
 * ⚠️ **ONE PATCH FOR THE WHOLE SELECTION, NOT ONE PER HUNK.** Each picked line
 * moves the line numbers of every pick after it in the file, and the synthesiser
 * tracks that across hunks; applying hunk by hunk would need a re-read between
 * each, and a failure half-way would leave half a selection staged.
 *
 * A selection the synthesiser refuses never reaches git, and comes back as a
 * `why` the caller words — so the index is untouched and the user is told.
 *
 * ⚠️ **AND THE DIFF IS READ AGAIN FIRST, because a zero-context patch cannot
 * notice that it is stale** (review). A whole-hunk patch carries context, so if
 * the index moved under it git refuses. These hunks carry none: if something
 * else staged part of the file — the row's ＋, an agent's `git add`, a terminal —
 * since the lines were drawn, every line number is off and git would put the
 * picks wherever those numbers now point. So the picks are only sent if the diff
 * is exactly the one they were made on; otherwise `why: 'changed'`.
 */
export async function applySelectedLines(
  folder: string,
  file: string,
  dto: HunksDto,
  selection: LineSelection
): Promise<WriteOutcome & { why?: 'nothing-picked' | 'no-newline' | 'changed' }> {
  const fn = bridge()?.applyPatch;
  if (typeof fn !== 'function' || !folder) {
    return { ok: false, applied: 0, reason: 'this build of switchboard cannot stage part of a file' };
  }
  const built = selectedLinesPatch({ header: dto.header ?? [], hunks: dto.hunks }, selection);
  if (!built.ok) return { ok: false, applied: 0, why: built.why };
  const fresh = await readHunks(folder, file);
  if (fresh === null || fresh.unreadable !== undefined || diffKey(fresh) !== diffKey(dto)) {
    return { ok: false, applied: 0, why: 'changed' };
  }
  try {
    const out = answered(await fn(folder, built.patch, { zeroContext: true })) as
      | WriteOutcome
      | undefined;
    if (!out || typeof out.ok !== 'boolean') {
      return { ok: false, applied: 0, reason: 'switchboard was not allowed to do that' };
    }
    return out;
  } catch {
    return { ok: false, applied: 0, reason: 'switchboard could not reach git' };
  }
}

/** Everything a pick's position depends on, as one comparable string. */
function diffKey(dto: HunksDto): string {
  return JSON.stringify([dto.header ?? [], dto.hunks.map((h) => [h.header, h.lines])]);
}

/**
 * A short human label for a hunk.
 *
 * ⚠️ **THE `@@ … @@` LINE IS NOT IT.** `@@ -160,12 +160,18 @@` is precise and
 * means nothing to most people; what a reader wants is *where* and *how much*.
 * Returned as a key plus values so the catalog owns the words.
 */
export function hunkLabel(hunk: HunkDto): { key: string; values: Record<string, number> } {
  const added = hunk.lines.filter((l) => l[0] === '+').length;
  const removed = hunk.lines.filter((l) => l[0] === '-').length;
  return { key: 'scm.hunkLabel', values: { line: hunk.newStart, added, removed } };
}
