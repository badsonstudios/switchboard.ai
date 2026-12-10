// Where a conversation is FILED, found by its id alone (#1664, #1647).
//
// Claude files each conversation under `<root>/<slug of the folder it ran
// in>/<id>.jsonl`, and MOVES the file when its agent enters or leaves a
// worktree (measured, `spike/findings/1616-enter-worktree.md`). Its own
// `--resume <id>` finds a conversation from ANY folder (measured,
// `spike/findings/1638-transcripts-after-removal.md`). The app's resume check
// asks about the folders a card knows, and a conversation filed anywhere else
// used to be treated as gone: the card then resumed the conversation before
// it, which after a `/clear` is the older ticket (#1664).
//
// Split out of `history.ts`, which keeps using `filedFolder` for its rows, so
// the resume path and History cannot disagree about where a file is filed.
import fs from 'fs';
import path from 'path';
import { readTranscriptHead, readTranscriptTail } from '../feed/history';
import { isConversationId, slugsForCwd } from './paths';

/** How much of a moved transcript's END is read to find where it went (#1647). */
export const FILED_TAIL_BYTES = 256 * 1024;
const FILED_TAIL_LINES = 2_000;
/** How much of a transcript's start is read for the folder it began in. */
const HEAD_BYTES = 64 * 1024;
const HEAD_LINES = 50;

/**
 * Past this many directories under the root, `locateFiledConversation`
 * declines to look. It runs synchronously at session start, one `stat` per
 * directory; a root this big is not one anybody's resume should wait on.
 */
export const MAX_LOCATE_DIRS = 2_000;

/**
 * The folder a transcript is FILED under, when it is not the folder its head
 * names (#1647). Undefined when the head's folder is where it is filed (nearly
 * every conversation: one slug comparison, no read) or when no later line
 * names a folder whose directory this is.
 *
 * Claude files a conversation under a slug of the folder it runs in and MOVES
 * the file when the agent enters or leaves a worktree, stamping a
 * `{"type":"relocated","relocatedCwd":…}` line; later lines carry the new
 * `cwd` (measured, `spike/findings/1616-enter-worktree.md`). The head still
 * says where it STARTED. So when the file's directory is not the head folder's
 * slug, the newest folder in a bounded tail whose slug IS that directory is
 * where it is filed now. Self-checking: a candidate counts only if the
 * directory the file actually sits in is its slug, so a slug collision or an
 * unreadable tail falls back to the head's answer.
 */
export function filedFolder(file: string, headFolder: string): string | undefined {
  const dir = path.basename(path.dirname(file)).toLowerCase();
  if (headFolder && slugsForCwd(headFolder).includes(dir)) return undefined;
  let tail: Record<string, unknown>[];
  try {
    tail = readTranscriptTail(file, FILED_TAIL_BYTES, FILED_TAIL_LINES);
  } catch {
    return undefined;
  }
  for (let i = tail.length - 1; i >= 0; i--) {
    const e = tail[i];
    // `worktree-state` names the worktree itself: still right when the agent
    // has since `cd`'d into a subfolder of it (review)
    for (const candidate of [e.relocatedCwd, e.worktreePath, e.cwd]) {
      if (typeof candidate === 'string' && candidate && slugsForCwd(candidate).includes(dir)) return candidate;
    }
  }
  return undefined;
}

/** The first `cwd` a transcript names, read off a bounded head. */
function headCwd(file: string): string | undefined {
  let entries: Record<string, unknown>[];
  try {
    entries = readTranscriptHead(file, HEAD_BYTES, HEAD_LINES).entries;
  } catch {
    return undefined;
  }
  for (const e of entries) {
    if (typeof e.cwd === 'string' && e.cwd) return e.cwd;
  }
  return undefined;
}

/**
 * Find `<id>.jsonl` in ANY directory under `projectsRoot`, and the folder it
 * is filed under. `null` when it is nowhere, when the root will not list or is
 * past `MAX_LOCATE_DIRS`, or when no line of the file names a folder whose
 * directory it sits in.
 *
 * The folder, not only the file, because everything downstream of a resume
 * addresses a conversation as (folder, id): the replay, the watch, and the
 * card's `filedUnder`. The self-check is the same as `filedFolder`'s: a folder
 * is only returned when its slug IS the directory the file was found in, so
 * the answer always round-trips through `conversationFile`.
 *
 * Read-only, and fail-open throughout: a directory or file it cannot read is
 * simply not where the conversation is, and the caller falls back to what it
 * did before this existed.
 */
export function locateFiledConversation(
  projectsRoot: string,
  nativeId: string,
  maxDirs = MAX_LOCATE_DIRS
): { file: string; folder: string } | null {
  // same gate as `locateConversation`: the id is interpolated into a path
  if (!projectsRoot || !isConversationId(nativeId)) return null;
  let dirs: fs.Dirent[];
  try {
    dirs = fs.readdirSync(projectsRoot, { withFileTypes: true });
  } catch {
    return null;
  }
  if (dirs.length > maxDirs) return null;
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const file = path.join(projectsRoot, d.name, `${nativeId}.jsonl`);
    try {
      if (!fs.statSync(file).isFile()) continue;
    } catch {
      continue;
    }
    const dir = d.name.toLowerCase();
    const head = headCwd(file);
    const folder = head && slugsForCwd(head).includes(dir) ? head : filedFolder(file, head ?? '');
    if (folder) return { file, folder };
  }
  return null;
}

/**
 * Which of these conversations are gone from disk: no `<id>.jsonl` in ANY
 * project directory under the root (issue 1657, for dropping a pin whose
 * transcript no longer exists).
 *
 * ⚠️ ONLY A CERTAIN "GONE" IS ANSWERED, because the caller forgets the pin on
 * it. A root that will not list, one past `maxDirs`, or a stat that fails for
 * any reason but "no such file" keeps the id OUT of the answer: a pin is lost
 * for good, and a share between reconnects is not a deleted conversation.
 * Every directory is checked, not only the folder's own: the CLI re-files a
 * conversation when its agent enters a worktree, and a moved one is not gone.
 *
 * Async, and called after the history answer is on its way: the list never
 * waits on it.
 */
export async function goneConversations(
  projectsRoot: string,
  nativeIds: readonly string[],
  maxDirs = MAX_LOCATE_DIRS
): Promise<string[]> {
  return (await findConversations(projectsRoot, nativeIds, { maxDirs })).gone;
}

/** How many stats `findConversations` has in flight at once. */
const FIND_BATCH = 32;

/** One conversation's transcript, where `findConversations` found it. */
export interface FoundConversation {
  nativeId: string;
  file: string;
  mtimeMs: number;
}

/**
 * Where these conversations' transcripts are, by id alone, in ANY project
 * directory under the root, and which of them are certainly gone. ONE sweep
 * answers both (issue 1748): History looks up the pins its folder list did not
 * find, shows the ones the CLI re-filed under a worktree, and forgets the ones
 * that are gone (`goneConversations`' rules, unchanged).
 *
 * `found` holds the first directory, in listing order, where the id is a
 * non-empty file. `gone` holds only a CERTAIN "no such file anywhere": a root
 * that will not list, one past `maxDirs`, or a stat that failed for any reason
 * but ENOENT puts the id in neither.
 *
 * BOUNDED IN FLIGHT: the stats for one id run `FIND_BATCH` at a time and stop
 * at the first hit, the ids one after another, so a sweep never queues
 * thousands of stats ahead of every other file operation in the process.
 *
 * `hints`: where an id was found last time. A hinted file that is still a
 * non-empty transcript under this root answers that id with one stat; anything
 * else falls back to the sweep. Never rejects.
 */
export async function findConversations(
  projectsRoot: string,
  nativeIds: readonly string[],
  opts: { maxDirs?: number; hints?: ReadonlyMap<string, string> } = {}
): Promise<{ found: FoundConversation[]; gone: string[] }> {
  const maxDirs = opts.maxDirs ?? MAX_LOCATE_DIRS;
  const found: FoundConversation[] = [];
  const gone: string[] = [];
  // the id is interpolated into a path: anything else is not ours to answer about
  const ids = [...new Set(nativeIds.filter(isConversationId))];
  if (!projectsRoot || ids.length === 0) return { found, gone };
  const statOf = (file: string): Promise<{ file: string; st?: fs.Stats; err?: NodeJS.ErrnoException }> =>
    fs.promises.stat(file).then(
      (st) => ({ file, st }),
      (err: unknown) => ({ file, err: err as NodeJS.ErrnoException | undefined })
    );
  const isTranscript = (st: fs.Stats | undefined): st is fs.Stats => !!st && st.isFile() && st.size > 0;
  const rest: string[] = [];
  for (const nativeId of ids) {
    const hint = opts.hints?.get(nativeId);
    // only a file named for this id, one directory under this root
    const usable =
      hint !== undefined &&
      path.basename(hint) === `${nativeId}.jsonl` &&
      path.resolve(path.dirname(path.dirname(hint))) === path.resolve(projectsRoot);
    const hit = usable ? await statOf(hint) : undefined;
    if (hit && isTranscript(hit.st)) found.push({ nativeId, file: hit.file, mtimeMs: hit.st.mtimeMs });
    else rest.push(nativeId);
  }
  if (rest.length === 0) return { found, gone };
  let dirs: fs.Dirent[];
  try {
    dirs = await fs.promises.readdir(projectsRoot, { withFileTypes: true });
  } catch {
    return { found, gone };
  }
  if (dirs.length > maxDirs) return { found, gone };
  const names = dirs.filter((d) => d.isDirectory()).map((d) => d.name);
  for (const nativeId of rest) {
    let hit: { file: string; st: fs.Stats } | undefined;
    // anything there at all, even an empty file, is not "gone"; nor is a stat
    // that failed for any reason but "no such file"
    let certainlyGone = true;
    for (let i = 0; i < names.length && !hit; i += FIND_BATCH) {
      const batch = await Promise.all(
        names.slice(i, i + FIND_BATCH).map((name) => statOf(path.join(projectsRoot, name, `${nativeId}.jsonl`)))
      );
      for (const s of batch) {
        if (s.st || s.err?.code !== 'ENOENT') certainlyGone = false;
        if (!hit && isTranscript(s.st)) hit = { file: s.file, st: s.st };
      }
    }
    if (hit) found.push({ nativeId, file: hit.file, mtimeMs: hit.st.mtimeMs });
    else if (certainlyGone) gone.push(nativeId);
  }
  return { found, gone };
}
