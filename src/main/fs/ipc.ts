// The `fs:read` channel (P2-E16-01, §5.30 + §5.23 + §5.29).
//
// The whole channel is: check the scope, read the cap, log anything refused.
// It is its own family rather than another `sessions:*` method because the
// capability is its own — `fs.read`, not `fs.probe`, and not `sessions.read`.
// §5.30: "The existing `fs.probe` reveals only a path's existence and type;
// reading arbitrary file CONTENTS is strictly more power and must not ride in
// on it."
//
// EVERY REFUSAL IS LOGGED, in the wording `main/sessions/ipc.ts` established
// (`<channel> refused: <reason>`), so one log filter finds every refused call
// in the app. That matters more here than for a mutation: a refused read is
// either a link pointing somewhere it should not, or a scope that is wrong —
// and both are things you only find out about if they are written down.
import { errorText } from '../../shared/error-text';
import fs from 'fs';
import path from 'path';
import { BrowserWindow, dialog, shell, IpcMainInvokeEvent } from 'electron';
import { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import {
  MANUAL_ENTRY_PAGE,
  MAX_FILE_READ_BYTES,
  DirListResult,
  FileListResult,
  FileReadOk,
  FileReadResult,
  FileWatchResult,
  FileKnower,
  FileWriteRequest,
  FileWriteResult,
  FileWriter,
  LinkPathKind,
  MAX_LINK_STATS,
} from '../../shared/ipc/fs';
import { isRunnableFile } from '../../shared/runnable-file';
import { isAllowedLinkUrl } from '../../shared/link-schemes';
import { isOfferedTextEncoding } from '../../shared/text-encodings';
import { readCappedText, type WholeRead } from './read-file';
import { readPdf } from './read-pdf';
import type { PdfReadResult } from '../../shared/pdf';
import { ReadScope, isWithinRoot } from './read-scope';
import { isNetworkPath, readWholeFile } from './doc-image';
import { isViewableFile } from '../../shared/doc-image';
import { listDirectory } from './list-dir';
import { MAX_ATTACHMENT_PAYLOAD_BYTES } from '../../shared/prompt-attachments';
import type {
  FileAttachmentResult,
  FileCreateRequest,
  FileCreateResult,
  FileRenameRequest,
  FileRenameResult,
  FileTrashResult,
} from '../../shared/ipc/file-ops';
import { createEntry, renameEntry, trashEntries, type FileOpsDeps } from './file-ops';
import { forbidden } from './write-place';
import { createFileLister, type ListFilesGit } from './list-files';
import { describeEdit, isStream } from './edit-state';
import { writeDocument, WriteFileDeps } from './write-file';
import { FileWatchDeps, FileWatchService } from './file-watch';
import { FileWriters, type ToolWrite } from './file-writers';
import { FileHolders, type SessionEditing } from './file-holders';

/**
 * Schemes a link inside a rendered document may be opened with (§5.30).
 *
 * THE LIST MOVED TO `shared/link-schemes.ts` (#527) and is re-exported here
 * under the name this module's callers and its own log lines already use. It
 * moved because the renderer's two markdown surfaces need the same answer to
 * decide what to OFFER, and three copies of a security list are three lists.
 *
 * WHAT DID NOT MOVE IS THE GUARD. This side re-checks every string it is
 * handed and always will: the renderer's copy exists so a link that looks
 * clickable is one main will actually open, not so this handler can trust it.
 */
export { ALLOWED_LINK_SCHEMES } from '../../shared/link-schemes';

/** Is this a link a document may hand to the user's browser? */
export function isAllowedDocumentLink(url: unknown): boolean {
  return isAllowedLinkUrl(url);
}

/** The bits of electron these handlers touch, injectable so tests need no app. */
export interface FsShell {
  openExternal(url: string): Promise<void>;
  openPath(p: string): Promise<string>;
  showItemInFolder(p: string): void;
  pickFile(win: BrowserWindow | null, defaultPath?: string): Promise<string | null>;
  /** the Recycle Bin. Rejects when it cannot go there, and has then left it (E43 step 8) */
  trashItem(p: string): Promise<void>;
}

/** The real one. */
export const electronFsShell: FsShell = {
  openExternal: (url) => shell.openExternal(url),
  openPath: (p) => shell.openPath(p),
  showItemInFolder: (p) => shell.showItemInFolder(p),
  trashItem: (p) => shell.trashItem(p),
  pickFile: async (win, defaultPath) => {
    // `defaultPath` is WHERE THE DIALOG OPENS and nothing else (#569): it grants
    // no access, it is not validated against the read scope, and the scope is
    // still widened only by what the user actually picks (`addPicked`, below).
    // An unreadable or deleted hint costs nothing — every OS falls back to its
    // own last-used folder rather than failing the dialog.
    const opts = {
      properties: ['openFile' as const],
      ...(defaultPath ? { defaultPath } : {}),
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
  },
};

/**
 * Does this path start with two separators — `\hostshare` or `//host/share`?
 *
 * Written with character codes rather than a regex or an escaped literal: the
 * pattern is two characters long and every escaped form of it is harder to read
 * than the thing it matches.
 */
function isUncPath(candidate: string): boolean {
  const BACKSLASH = String.fromCharCode(92);
  const isSep = (c: string): boolean => c === '/' || c === BACKSLASH;
  return candidate.length > 1 && isSep(candidate[0]) && isSep(candidate[1]);
}

/**
 * Must a click on a path from a reply SHOW this in its folder rather than open
 * it (#1611)? Pure, so it can be tested as a table on any machine.
 *
 *  - a runnable type by name (`shared/runnable-file.ts`), on the spelling the
 *    reply used OR on the real path;
 *  - on Linux and macOS, any FILE with an execute bit, whatever its name: a
 *    script called `notes` with a shebang runs when opened there;
 *  - a FOLDER whose name is a runnable type: a macOS `.app` is a folder that
 *    launches when opened.
 */
export function revealsInsteadOfOpening(
  asked: string,
  real: string,
  kind: 'file' | 'dir',
  mode: number,
  platform: NodeJS.Platform
): boolean {
  if (isRunnableFile(asked) || isRunnableFile(real)) return true;
  // 0o111: the owner, group and other execute bits of a POSIX mode
  if (kind === 'file' && platform !== 'win32' && (mode & 0o111) !== 0) return true;
  return false;
}

export interface FsIpcDeps {
  broker: IpcBroker;
  log: Logger;
  scope: ReadScope;
  /** the cap, overridable for tests; production uses `MAX_FILE_READ_BYTES` */
  cap?: number;
  /** the same for a PDF; production uses `MAX_PDF_BYTES` */
  pdfCap?: number;
  /** the window a modal dialog belongs to; null while there isn't one */
  getWindow?: () => BrowserWindow | null;
  /** electron's shell + dialog, swapped out in tests */
  shell?: FsShell;
  /**
   * Where the bundled user manual lives on THIS install — the installer's
   * resources folder when packaged, `docs/manual` in the repo otherwise. A
   * thunk the composition root supplies, because knowing which of those it is
   * means asking `app`, and this module is tested without one. Absent, Help ▸
   * User manual answers null.
   */
  manualDir?: () => string | null;
  /** what quick-open asks about repositories (issue 2093); absent, it walks */
  git?: ListFilesGit;
  /** the Explorer's entry cap, overridable for tests (#521 layer 2) */
  dirCap?: number;
  /**
   * May files be edited (`shared/edit-files.ts`)? Asked on every read and every
   * write. Absent means no: a composition root that forgot to wire it must not
   * be one that writes.
   */
  editingAllowed?: () => boolean;
  /** the running sessions that know a file (`file-knowers.ts`), for the note after a save */
  knownBy?: (real: string) => FileKnower[];
  /** the app's own data folder: read, and never changed, from here (issue 2130) */
  appData?: () => string | undefined;
  /** the bytes of a file dragged onto a prompt; production uses `MAX_ENCODED_FILE_BYTES` */
  attachmentCap?: number;
  /** knobs for the save, for tests (E43 step 5) */
  write?: Pick<WriteFileDeps, 'rename' | 'retryMs'>;
  /** …and for making, renaming and throwing away (E43 step 8) */
  ops?: Pick<FileOpsDeps, 'retryMs' | 'answerMs' | 'link' | 'platform'>;
  /** the OS `fs:openFromReply` decides "runnable" for; tests pin both (#1611) */
  platform?: NodeJS.Platform;
  /** timing + injection knobs for the live-re-render watch (P2-E16-04) */
  watch?: Pick<
    FileWatchDeps,
    'debounceMs' | 'maxWaitMs' | 'pollMs' | 'watchFactory' | 'probe'
  >;
}

/** What the caller keeps hold of after registration (P2-E16-04). */
export interface FsIpcHandle {
  /** release every open file watch — quit, and the teardown assertion */
  stop(): void;
  /** a session's tool call has just written this file (E43 step 6a) */
  sessionWrote(writer: FileWriter, write: ToolWrite): Promise<void>;
  /** every file a session is writing at this moment, or none (E43 step 6c) */
  sessionEditing(now: SessionEditing): void;
  /** what is being watched right now, for tests and diagnostics */
  watchStats(): { files: number; dirs: number; viewers: number; watched: string[] };
}

export function registerFsIpc(deps: FsIpcDeps): FsIpcHandle {
  const cap = deps.cap ?? MAX_FILE_READ_BYTES;
  const editingAllowed = deps.editingAllowed ?? (() => false);
  const place = { scope: deps.scope, appData: deps.appData };
  const writers = new FileWriters();
  const holders = new FileHolders();
  const describe = (real: string, read: WholeRead): Pick<FileReadOk, 'edit' | 'editRefusal'> => {
    const said = describeEdit(real, read, deps.scope.sessionRoots(), undefined, (file) =>
      forbidden(file, 'write', place)
    );
    const writer = said.edit && writers.writerOf(real, read.stat);
    return said.edit && writer ? { edit: { ...said.edit, writer } } : said;
  };

  deps.broker.handle('fs:read', async (_e, target: unknown, opts?: unknown): Promise<FileReadResult> => {
    const decision = deps.scope.resolve(target);
    if (!decision.ok) {
      deps.log.warn(`fs:read refused: ${decision.reason}`, {
        // The path the CALLER asked for, not the resolved one — when the answer
        // is "out of scope" the interesting string is the one that was
        // requested. Stringified because an untyped caller can send anything,
        // and a log line is not the place to find that out.
        path: typeof target === 'string' ? target : String(target),
      });
      return decision;
    }
    // The reader's encoding choice (issue 2022), only if it is one the menu
    // offers: an untyped caller can send any string, and `TextDecoder` would
    // take any WHATWG label, `replacement` included. Anything else is ignored
    // rather than refused: the read is still a read, with the guess.
    const asked = (opts as { encoding?: unknown } | null | undefined)?.encoding;
    const choice = isOfferedTextEncoding(asked) ? asked : undefined;
    const before = watches.glance(decision.path);
    const result = await readCappedText(
      decision.path,
      cap,
      choice,
      editingAllowed() ? (read) => describe(decision.path, read) : undefined
    );
    if (!result.ok) {
      deps.log.warn(`fs:read refused: ${result.reason}`, { path: decision.path });
      if (result.reason === 'unreadable') watches.readFailed(decision.path);
      return result;
    }
    const unfinished = watches.unfinished(decision.path, before);
    if (result.truncated) {
      // Not a refusal — the caller got bytes. Worth a line anyway: "the file
      // looked wrong in the viewer" and "the file is 900 MB" are the same
      // report from the user's side.
      deps.log.info('fs:read truncated at the cap', {
        path: decision.path,
        size: result.size,
        cap,
      });
    }
    return unfinished ? { ...result, unfinished } : result;
  });

  /** For a log line. The type of anything else: an object can throw as it is made into a string. */
  const clip = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 200) : `(${typeof v})`);

  /** A PDF's bytes for the page view (issue 2088); the rules are `read-pdf.ts`'s. */
  deps.broker.handle('fs:readPdf', async (_e, target: unknown): Promise<PdfReadResult> => {
    const result = await readPdf(target, { scope: deps.scope, cap: deps.pdfCap });
    if (!result.ok) {
      deps.log.warn(`fs:readPdf refused: ${result.reason}`, {
        path: (typeof target === 'string' ? target : String(target)).slice(0, 500),
      });
    }
    return result;
  });

  /**
   * `fs:listDir` — one level of one directory, for the Explorer (#521 layer 2).
   *
   * The guard is `list-dir.ts`'s and the whole argument is written there. What
   * belongs HERE is the log line, in the same wording every other refusal on
   * this bridge uses, so one filter still finds them all: a refused listing is
   * either a link pointing somewhere it should not, a caller declaring a root it
   * was never granted, or a scope that is wrong — and all three are things you
   * only find out about if they are written down.
   */
  deps.broker.handle('fs:listDir', async (_e, req: unknown): Promise<DirListResult> => {
    const result = await listDirectory(req, { scope: deps.scope, log: deps.log, cap: deps.dirCap });
    if (!result.ok) {
      const asked = (req ?? {}) as { root?: unknown; path?: unknown };
      // CAPPED, like `fs:openExternal`'s url: these are caller-supplied strings
      // going to a file on disk, and a refuse-by-design loop with a 10 MB `root`
      // is otherwise a way to write the log full. `path` is OMITTED rather than
      // stringified when it is absent — a root-only listing is the common case,
      // and `path: "undefined"` on every one of those lines is noise in exactly
      // the filter this line exists for.
      deps.log.warn(`fs:listDir refused: ${result.reason}`, {
        // BOTH strings when both were sent, because either one can be the
        // reason: a bad `path` under a good root and a good `path` under an
        // invented root are different bugs that land on the same word.
        root: clip(asked.root),
        ...(asked.path === undefined || asked.path === null ? {} : { path: clip(asked.path) }),
      });
    }
    return result;
  });

  /**
   * `fs:listFiles` — every file under a session folder, for quick-open (issue
   * 2093). The guards and the bounds are `list-files.ts`'s; the log line is here
   * for `fs:listDir`'s reason.
   */
  const listFiles = createFileLister({ scope: deps.scope, log: deps.log, git: deps.git });
  deps.broker.handle('fs:listFiles', async (_e, root: unknown): Promise<FileListResult> => {
    const result = await listFiles(root);
    if (!result.ok) {
      deps.log.warn(`fs:listFiles refused: ${result.reason}`, {
        root: (typeof root === 'string' ? root : typeof root).slice(0, 200),
      });
    }
    return result;
  });

  /**
   * `fs:write`: save a file edited in the app (E43 step 5, §5.37). Every check
   * is `write-file.ts`'s; a refusal is logged here like every other one, and
   * never with the text.
   */
  deps.broker.handle('fs:write', async (_e, req: unknown): Promise<FileWriteResult> => {
    const result = await writeDocument(req, {
      ...place,
      log: deps.log,
      cap,
      allowed: editingAllowed,
      ...deps.write,
    });
    const asked = (req ?? {}) as Partial<FileWriteRequest>;
    if (result.ok) deps.log.info('fs:write saved a file', { path: clip(asked.path), size: result.version.size });
    else {
      deps.log.warn(`fs:write refused: ${result.reason}`, { root: clip(asked.root), path: clip(asked.path) });
    }
    return result;
  });

  /**
   * `fs:create`, `fs:rename`, `fs:trash` (E43 step 8, §5.37). The rules are
   * `write-place.ts`'s and the doing is `file-ops.ts`'s. What was asked for is
   * logged whatever came of it: these are the channels that move a user's files.
   */
  const ops: FileOpsDeps = {
    ...place,
    log: deps.log,
    allowed: editingAllowed,
    trashItem: (real) => (deps.shell ?? electronFsShell).trashItem(real),
    holdersIn: (real) => holders.within(real),
    release: (real) => watches.release(real),
    moved: (from, to) => {
      writers.moved(from, to);
      watches.moved(from, to);
    },
    ...deps.ops,
  };
  deps.broker.handle('fs:create', (_e, req: unknown): FileCreateResult => {
    const result = createEntry(req, ops);
    const { root, dir, name } = (req ?? {}) as Partial<FileCreateRequest>;
    if (result.ok) deps.log.info('fs:create made something', { path: result.path });
    else deps.log.warn(`fs:create refused: ${result.reason}`, { root: clip(root), dir: clip(dir), name: clip(name) });
    return result;
  });
  deps.broker.handle('fs:rename', async (_e, req: unknown): Promise<FileRenameResult> => {
    const result = await renameEntry(req, ops);
    const { root, path: target, name } = (req ?? {}) as Partial<FileRenameRequest>;
    if (result.ok) deps.log.info('fs:rename renamed something', { from: result.from, path: result.path });
    else deps.log.warn(`fs:rename refused: ${result.reason}`, { root: clip(root), path: clip(target), name: clip(name) });
    return result;
  });
  deps.broker.handle('fs:trash', async (_e, req: unknown): Promise<FileTrashResult> => {
    const result = await trashEntries(req, ops);
    if (!result.ok) deps.log.warn(`fs:trash refused: ${result.reason}`);
    else {
      for (const one of result.results) {
        if (one.ok) deps.log.info('fs:trash put something in the bin', { path: one.real });
        else deps.log.warn(`fs:trash refused: ${one.reason}`, { path: clip(one.path) });
      }
    }
    return result;
  });

  /**
   * The bytes of a file from the tree, to attach to a prompt (the file half of
   * issue 1519). `fs:read` answers text, and a picture is not text. The same
   * scope, an ordinary file only, and no more than a prompt can carry.
   */
  deps.broker.handle('fs:readAttachment', async (_e, target: unknown): Promise<FileAttachmentResult> => {
    const at = deps.scope.resolve(target);
    const no = (reason: Extract<FileAttachmentResult, { ok: false }>['reason']): FileAttachmentResult => {
      deps.log.warn(`fs:readAttachment refused: ${reason}`, { path: clip(target) });
      return { ok: false, reason };
    };
    if (!at.ok) return no(at.reason);
    if (isStream(at.path)) return no('invalid-path');
    const file = await readWholeFile(at.path, deps.attachmentCap ?? MAX_ATTACHMENT_PAYLOAD_BYTES);
    return file.ok ? { ok: true, name: path.basename(at.path), bytes: file.body } : no(file.reason === 'not-an-image' ? 'not-a-file' : file.reason);
  });

  deps.broker.handle('fs:knownBy', (_e, target: unknown): FileKnower[] => {
    const at = deps.scope.resolve(target);
    return at.ok ? (deps.knownBy?.(at.path) ?? []) : [];
  });

  // --- P2-E16-02: the viewer's three doors out of the app ------------------
  const sh = deps.shell ?? electronFsShell;
  const platform = deps.platform ?? process.platform;

  /**
   * `Open file…` — the ONE thing that widens the read scope, and it widens it
   * by asking the user.
   *
   * The grant is recorded BEFORE the path is handed back, so the `fs:read` that
   * follows cannot lose the race with it. `addPicked` resolves and stores the
   * real path; a file that vanished between the dialog and here is simply not
   * granted, and the read that follows answers `out-of-scope` — which is the
   * honest answer, because by then it is.
   */
  deps.broker.handle('fs:pickFile', async (_e, defaultPath?: unknown): Promise<string | null> => {
    // ABSOLUTE, AND NOT A UNC SHARE (#569 review). The hint grants nothing —
    // scope still only grows through `addPicked` below — but it is a renderer
    // string the OS dialog ACTS on when it opens, and a UNC hint makes Windows
    // reach out to SMB before the user has chosen anything. A relative hint is
    // meaningless here for the same reason (main's cwd is not the user's).
    // Falling through to undefined costs nothing: every OS then picks its own
    // last-used folder, which is what happened before this parameter existed.
    const hint =
      typeof defaultPath === 'string' &&
      defaultPath &&
      path.isAbsolute(defaultPath) &&
      !isUncPath(defaultPath)
        ? defaultPath
        : undefined;
    const picked = await sh.pickFile(deps.getWindow?.() ?? null, hint);
    if (!picked) return null;
    deps.scope.addPicked(picked);
    return picked;
  });

  /**
   * Help ▸ User manual — where the manual's first page is, having granted the
   * folder it sits in.
   *
   * THE FOLDER, not the page: every manual page links to its neighbours, and a
   * one-file grant would make each of those links a refusal. `addBundled` has
   * the argument for why that is not the widening `fs:pickFile` declines to
   * make. The renderer sends NOTHING here — it cannot name a folder to be
   * granted, only ask where the manual is.
   *
   * Answers the RESOLVED path, so the `fs:read` that follows is asking for the
   * same string the scope holds. Null — and a log line — when the folder or
   * the page is not on disk: a build that forgot to ship it should say so in
   * the one place someone will look, rather than open a "file isn't there"
   * page with no explanation.
   *
   * THE PAGE IS LOOKED FOR BEFORE THE FOLDER IS GRANTED (found in review). The
   * other order leaves a root behind when the answer is null — a folder that is
   * not a manual, readable for the rest of the run, with nothing on screen to
   * show for it. A grant is only made for a folder that has the page in it.
   */
  deps.broker.handle('fs:manual', (): string | null => {
    const dir = deps.manualDir?.() ?? null;
    let hasPage = false;
    try {
      hasPage = !!dir && fs.statSync(path.join(dir, MANUAL_ENTRY_PAGE)).isFile();
    } catch {
      hasPage = false; // not there, or not ours to look at — the same answer
    }
    if (!dir || !hasPage || !deps.scope.addBundled(dir)) {
      deps.log.warn('fs:manual refused: the bundled manual is not on disk', {
        dir,
        page: MANUAL_ENTRY_PAGE,
      });
      return null;
    }
    const decision = deps.scope.resolve(path.join(dir, MANUAL_ENTRY_PAGE));
    if (!decision.ok) {
      deps.log.warn(`fs:manual refused: ${decision.reason}`, { dir, page: MANUAL_ENTRY_PAGE });
      return null;
    }
    return decision.path;
  });

  /** A link out of a rendered document. Scheme-checked, and refused loudly. */
  deps.broker.handle('fs:openExternal', (_e, url: unknown): boolean => {
    if (!isAllowedDocumentLink(url)) {
      deps.log.warn('fs:openExternal refused: scheme', { url: String(url).slice(0, 200) });
      return false;
    }
    // `openExternal` REJECTS when the OS has no handler for the scheme, and an
    // unhandled rejection in main is an "A JavaScript error occurred" modal —
    // the opposite of fail-open, from a click whose worst case should be
    // "nothing happened". Same guard as `update:openExternal`.
    void sh
      .openExternal(url as string)
      .catch((err: unknown) => deps.log.warn('fs:openExternal failed', { error: errorText(err) }));
    return true;
  });

  /**
   * The §5.30 escape hatch, in two flavours: open the file in whatever the OS
   * has registered for it, or show it in the file manager.
   *
   * BOTH RE-CHECK THE READ SCOPE, which is the point. `shell.openPath` on a
   * `.exe` is execution, so "the renderer sent a path" is not a good enough
   * reason to run one; going through `ReadScope.resolve` means these buttons
   * can only ever be aimed at a file the caller could already have read, and
   * the resolved path — not the caller's spelling — is what is handed to the
   * OS.
   */
  const scoped = (
    channel: 'fs:openPath' | 'fs:reveal',
    act: (real: string) => void
  ): void => {
    deps.broker.handle(channel, (_e, target: unknown): boolean => {
      const decision = deps.scope.resolve(target);
      if (!decision.ok) {
        deps.log.warn(`${channel} refused: ${decision.reason}`, {
          path: typeof target === 'string' ? target : String(target),
        });
        return false;
      }
      act(decision.path);
      return true;
    });
  };
  scoped('fs:openPath', (real) => {
    void sh.openPath(real).then((err) => {
      // `openPath` RESOLVES with an error string rather than rejecting — an
      // empty string is success. A file type with no registered handler is the
      // common case, and it must read as "nothing happened", not as a crash.
      if (err) deps.log.warn('fs:openPath could not open the file', { path: real, error: err });
    });
  });
  scoped('fs:reveal', (real) => sh.showItemInFolder(real));

  /**
   * Open a PICTURE or a WEB PAGE that a reply in the conversation offered
   * (#1235). `fs:openPath`'s narrow sibling, and deliberately not the same
   * channel.
   *
   * `fs:openPath` is reached from the document viewer's own "Open externally"
   * button: app chrome, on a file the user had already opened and can see the
   * type of. THIS is reached from one click on markup an agent wrote, and the
   * agent may be relaying text from a web page or a file it read. The renderer
   * only offers it for a path that is spelled like a picture or a page, and
   * that is a convenience, not a boundary:
   *
   *   - `docs/report.html` can be a symlink to `tools/setup.bat`, and what
   *     `shell.openPath` runs is what the path RESOLVES to. So the type is
   *     checked on the asked spelling AND on the resolved path, as the picture
   *     handler checks it (`doc-image.ts`).
   *   - It must be a FILE. A directory named `x.html` opens a file manager.
   *   - No alternate data stream (`page.html:payload`): a colon after the
   *     drive's own.
   *   - A network path is refused as a STRING, before `resolve` asks the host
   *     for its real path (an outbound login handshake to a machine the reply
   *     chose), unless its spelling already sits under a granted root.
   */
  deps.broker.handle('fs:openViewable', (_e, target: unknown): boolean => {
    const refuse = (reason: string): boolean => {
      deps.log.warn(`fs:openViewable refused: ${reason}`, {
        path: (typeof target === 'string' ? target : String(target)).slice(0, 500),
      });
      return false;
    };
    if (typeof target !== 'string' || target.length === 0) return refuse('invalid-path');
    if (!isViewableFile(target)) return refuse('not-viewable');
    if (isNetworkPath(target)) {
      const lexical = path.resolve(target);
      if (!deps.scope.roots().some((root) => isWithinRoot(root, lexical))) return refuse('out-of-scope');
    }
    const decision = deps.scope.resolve(target);
    if (!decision.ok) return refuse(decision.reason);
    const real = decision.path;
    if (!isViewableFile(real)) return refuse('not-viewable');
    if (real.slice(2).includes(':')) return refuse('not-viewable');
    try {
      if (!fs.statSync(real).isFile()) return refuse('not-a-file');
    } catch {
      return refuse('not-found');
    }
    void sh.openPath(real).then((err) => {
      if (err) deps.log.warn('fs:openViewable could not open the file', { path: real, error: err });
    });
    return true;
  });

  /**
   * Where a reply's path really is, and what it is, or undefined when it is not
   * one a click may act on. The checks `fs:openViewable` makes, in its order,
   * minus the type allow-list: the type decides what a click DOES, not whether.
   */
  const linkTarget = (
    target: unknown,
    refuse?: (reason: string) => void
  ): { real: string; kind: 'file' | 'dir'; stat: fs.Stats } | undefined => {
    const no = (reason: string): undefined => {
      refuse?.(reason);
      return undefined;
    };
    if (typeof target !== 'string' || target.length === 0) return no('invalid-path');
    if (isNetworkPath(target)) {
      const lexical = path.resolve(target);
      if (!deps.scope.roots().some((root) => isWithinRoot(root, lexical))) return no('out-of-scope');
    }
    const decision = deps.scope.resolve(target);
    if (!decision.ok) return no(decision.reason);
    const real = decision.path;
    // a colon after the drive's own: `notes.txt:payload.exe`, a stream
    if (real.slice(2).includes(':') || target.slice(2).includes(':')) return no('alternate-data-stream');
    let stat: fs.Stats;
    try {
      stat = fs.statSync(real);
    } catch {
      return no('not-found');
    }
    if (stat.isFile()) return { real, kind: 'file', stat };
    if (stat.isDirectory()) return { real, kind: 'dir', stat };
    return no('not-a-file');
  };

  /**
   * Is a reply's path something to OFFER as a link (#1611)? One answer per
   * path: 'file', 'dir', or null.
   *
   * The renderer decorates synchronously, so it keeps a cache and asks this in
   * batches for the paths it has not seen. Every path goes through the same
   * three checks the open does (a network path refused as a string, the read
   * scope, no alternate data stream), so a link is only ever drawn for a path
   * `fs:openFromReply` would act on.
   *
   * NOT LOGGED PER PATH: a reply that names twenty files that are not there is
   * the ordinary case, and twenty warn lines per reply would bury the refusals
   * that mean something. A malformed CALL is logged.
   */
  deps.broker.handle('fs:statForLinks', (_e, paths: unknown): LinkPathKind[] => {
    if (!Array.isArray(paths)) {
      deps.log.warn('fs:statForLinks refused: invalid-path', { type: typeof paths });
      return [];
    }
    return paths.slice(0, MAX_LINK_STATS).map((p) => linkTarget(p)?.kind ?? null);
  });

  /**
   * Open a path a reply in the conversation named (#1611), the way Dan asked:
   * a folder opens in the file manager, a file opens in its associated app,
   * and ANYTHING THAT CAN BE RUN IS NEVER RUN. For those the click opens the
   * folder with the file selected, and there is no "run it anyway" (Dan,
   * 2026-11-17).
   *
   * `fs:openPath`'s third sibling, for `fs:openViewable`'s reason: this is one
   * click on text an agent wrote, and the agent may be relaying a web page or
   * a file it read. So everything `fs:openViewable` checks is checked here
   * (`linkTarget`), and the runnable test (`revealsInsteadOfOpening`) is asked
   * of the spelling the reply used AND of the real path: `notes.txt` can be a
   * symlink to `setup.bat`, and `shell.openPath` runs what a path resolves to.
   *
   * Answers what it did: 'opened', 'folder' or 'revealed', or false when it
   * refused (and logged why).
   */
  deps.broker.handle('fs:openFromReply', (_e, target: unknown): 'opened' | 'folder' | 'revealed' | false => {
    const found = linkTarget(target, (reason) => {
      deps.log.warn(`fs:openFromReply refused: ${reason}`, {
        path: (typeof target === 'string' ? target : String(target)).slice(0, 500),
      });
    });
    if (!found) return false;
    const asked = target as string;
    if (revealsInsteadOfOpening(asked, found.real, found.kind, found.stat.mode, platform)) {
      deps.log.info('fs:openFromReply showed a runnable file in its folder instead of opening it', {
        path: found.real,
      });
      sh.showItemInFolder(found.real);
      return 'revealed';
    }
    void sh.openPath(found.real).then((err) => {
      if (err) deps.log.warn('fs:openFromReply could not open it', { path: found.real, error: err });
    });
    return found.kind === 'dir' ? 'folder' : 'opened';
  });

  // --- P2-E16-04: following the open file ----------------------------------
  //
  // Pushed to `getWindow()`, like every other outbound channel in the app, and
  // that is correct for a POPPED-OUT viewer too: dockview's popout is a window
  // whose DOM was adopted from the opener, and the panel's JavaScript — this
  // bridge, these listeners — still runs in the main window's context. There is
  // no second renderer to route to. `callerId` is carried anyway so the service
  // can drop a dead window's watches without knowing what a window is.
  const watches = new FileWatchService({
    log: deps.log,
    scope: deps.scope,
    push: (_callerId, notice) => deps.broker.send(deps.getWindow?.() ?? null, 'fs:changed', notice),
    ...deps.watch,
  });

  // Callers we have already hooked, so one window's `destroyed` listener is not
  // stacked once per `fs:watch` call — a viewer per glance would otherwise add
  // one every time a file is opened.
  const hooked = new Set<number>();
  const callerOf = (e: unknown): number => {
    const sender = (e as IpcMainInvokeEvent | undefined)?.sender;
    const id = sender?.id ?? 0;
    if (sender && typeof sender.once === 'function' && !hooked.has(id)) {
      hooked.add(id);
      sender.once('destroyed', () => {
        hooked.delete(id);
        watches.releaseCaller(id);
      });
    }
    return id;
  };

  /**
   * Follow a file, on behalf of one viewer.
   *
   * The TOKEN is the renderer's, not ours: a viewer mints one when it mounts and
   * hands the same string back to `fs:unwatch`. Main never has to know what a
   * panel is, and two panels reading the same file are two tokens rather than
   * one shared subscription that the first one to close would cancel.
   */
  deps.broker.handle('fs:watch', (e, req: unknown): FileWatchResult => {
    const { token, path: target } = (req ?? {}) as { token?: unknown; path?: unknown };
    const followed = watches.watch(callerOf(e), token, target);
    // opened while a session is in the middle of writing it (E43 step 6c)
    if (followed.ok && holders.of(followed.path).length > 0) {
      watches.editing(followed.path, holders.of(followed.path));
    }
    return followed;
  });

  /**
   * Stop following. Answers nothing useful on purpose — the renderer calls this
   * from an effect's cleanup, where there is nobody left to read a reply, and
   * unwatching a token that was never registered is an ordinary outcome of a
   * viewer that unmounted before its watch call landed.
   */
  deps.broker.handle('fs:unwatch', (e, req: unknown): boolean => {
    const { token } = (req ?? {}) as { token?: unknown };
    watches.unwatch(callerOf(e), token);
    return true;
  });

  return {
    stop: () => watches.stop(),
    sessionWrote: async (writer, write) => {
      try {
        const at = deps.scope.resolve(write.file);
        if (!at.ok) return;
        writers.record(at.path, writer, write.at, await fs.promises.stat(at.path));
        watches.written(at.path);
      } catch (err) {
        // gone again already, most likely, and the watch says that
        deps.log.debug('could not look at a file a session wrote', { error: errorText(err) });
      }
    },
    sessionEditing: ({ liveId, writer, files }) => {
      const reals = files.flatMap((file) => {
        const at = deps.scope.resolve(file);
        return at.ok ? [at.path] : []; // not there yet, or not ours: nobody has it open
      });
      for (const real of holders.set(liveId, writer, reals)) watches.editing(real, holders.of(real));
    },
    watchStats: () => watches.stats(),
  };
}
