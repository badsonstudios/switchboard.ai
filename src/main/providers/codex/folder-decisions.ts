// The user's answers about folders' own Codex settings (`folder-settings.ts`),
// in `codex-folders.json` under the app's data folder. The answers about Claude's that
// the app keeps itself (`claude-folder-settings.ts`) are in a file of their own.
//
// AN ANSWER IS FOR ONE REPOSITORY AND ONE TEXT. It holds in the repository's
// worktrees too, for as long as the settings there are the same; any other text is
// a new question.
//
// ONLY THE USER GIVES ONE, by a button in the app's own window. No tool of ours can,
// so no session can either.
//
// TAKING A YES BACK HAS TO REACH THE FILE. Until it does, `list` says of that folder
// that the yes `returns` with the next start of the app, and the window says so.
//
// The file is read once, at the start. One that is missing, broken or not ours holds
// no answers, and then every folder is asked about again.
import fs from 'fs';
import path from 'path';
import { errorText } from '../../../shared/error-text';
import type { FolderSettingsAsk, FolderSettingsDecision } from '../../../shared/folder-ai-settings';
import { writeFileDurable } from '../../fs/durable-write';
import type { FolderAnswers } from './folder-settings';

export const FOLDER_DECISIONS_FILE = 'codex-folders.json';
/** the oldest go; a folder whose answer went is asked about again */
const MAX_KEPT = 500;

interface Kept {
  key: string;
  folder: string;
  digest: string;
  use: boolean;
}

const isKept = (v: unknown): v is Kept => {
  const k = v as Partial<Kept> | null;
  return (
    typeof k === 'object' && k !== null && typeof k.key === 'string' && typeof k.folder === 'string' &&
    typeof k.digest === 'string' && k.digest !== '' && typeof k.use === 'boolean'
  );
};

export class FolderDecisions implements FolderAnswers {
  private kept: Kept[] = [];
  /** what the file has: other than `kept` only when saving failed */
  private saved: Kept[] = [];
  private file: string | undefined;
  private warn: (msg: string, data?: Record<string, unknown>) => void = () => {};

  constructor(private readonly of: { file: string; ai: string } = { file: FOLDER_DECISIONS_FILE, ai: 'Codex' }) {}

  /** Without this the answers last as long as the app runs. Never throws. */
  open(dir: string, log: { warn(msg: string, data?: Record<string, unknown>): void }): void {
    this.file = path.join(dir, this.of.file);
    this.warn = (msg, data) => log.warn(msg, data);
    this.kept = this.saved = [];
    try {
      if (!fs.existsSync(this.file)) return;
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { folders?: unknown } | null;
      if (Array.isArray(raw?.folders)) this.kept = this.saved = raw.folders.filter(isKept).map(({ key, folder, digest, use }) => ({ key, folder, digest, use }));
    } catch (err) {
      this.warn(`the answers about ${this.of.ai} folder settings could not be read; folders are asked about again`, { error: errorText(err) });
    }
  }

  answer(key: string, digest: string): 'use' | 'leave' | undefined {
    const k = this.kept.find((x) => x.key === key && x.digest === digest);
    return k && (k.use ? 'use' : 'leave');
  }

  decide(ask: Pick<FolderSettingsAsk, 'key' | 'folder' | 'digest' | 'unreadable'>, use: boolean): boolean {
    // what nobody could read has no text an answer could be for
    if (ask.unreadable || !ask.digest) return false;
    const rest = this.kept.filter((x) => x.key !== ask.key || x.digest !== ask.digest);
    this.kept = [...rest, { key: ask.key, folder: ask.folder, digest: ask.digest, use }].slice(-MAX_KEPT);
    this.save();
    return true;
  }

  /**
   * One line per repository, with the newest answer; the newest first. In front of them
   * each that has a yes in the file and no longer here.
   */
  list(): FolderSettingsDecision[] {
    const out = new Map<string, FolderSettingsDecision>();
    for (const { key, folder, digest, use } of this.saved) if (use && this.answer(key, digest) !== 'use') out.set(key, { key, ai: this.of.ai, folder, use, returns: true });
    for (const { key, folder, use } of [...this.kept].reverse()) if (!out.has(key)) out.set(key, { key, ai: this.of.ai, folder, use });
    return [...out.values()];
  }

  /** Every answer about a repository: it is asked about again. */
  forget(key: string): void {
    this.kept = this.kept.filter((x) => x.key !== key);
    this.save();
  }

  private save(): void {
    if (!this.file) return;
    try {
      writeFileDurable(this.file, `${this.file}.tmp`, JSON.stringify({ version: 1, folders: this.kept }, null, 2));
      this.saved = this.kept;
    } catch (err) {
      this.warn(`the answers about ${this.of.ai} folder settings could not be saved; they last until the app closes`, { error: errorText(err) });
    }
  }
}

/** The app's one. `index.ts` opens it before any session can start. */
export const folderDecisions = new FolderDecisions();
