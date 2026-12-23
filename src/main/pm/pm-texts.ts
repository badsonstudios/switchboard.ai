// The playbook and the worker brief as Markdown files (issue 2143).
//
// FILES, so they can be edited in any editor. That raises one question a
// setting does not: when a new version of the app ships better text, whose
// text wins? The file's, once the user has touched it; the app's, until then.
// `shipped.json` beside them holds a hash of what the app last wrote to each
// file, so "untouched" is a fact and not a guess, and an untouched file is
// brought up to date the next time it is read.
//
// Read when it is USED, never cached: an edit made outside the app reaches the
// next job without a restart. Fail-open: a file that cannot be read, or is
// blank, is the built-in text, because a PM session with no playbook is worse
// than one with the shipped one.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import { clipCodeUnits } from '../../shared/clip-text';
import { PM_TEXTS, PM_TEXT_MAX, type PmText, type PmTextKey } from '../../shared/pm';
import { normalizeNewlines } from '../../shared/sibling-message';
import { writeFileDurable } from '../fs/durable-write';
import type { Logger } from '../log/logger';
import { BUILT_IN_PLAYBOOK, BUILT_IN_WORKER_BRIEF } from './built-in-texts';

const FILE_NAMES: Record<PmTextKey, string> = { playbook: 'playbook.md', workerBrief: 'worker-brief.md' };
const SHIPPED: Record<PmTextKey, string> = { playbook: BUILT_IN_PLAYBOOK, workerBrief: BUILT_IN_WORKER_BRIEF };

/** Line endings and a last newline are an editor's business, not an edit. */
const plain = (text: string): string =>
  normalizeNewlines(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).trimEnd();
const hashOf = (text: string): string => crypto.createHash('sha256').update(plain(text)).digest('hex');

export class PmTexts {
  /** what each file ships as; a seam, so a test can play a newer version of the app */
  constructor(
    private readonly dir: string,
    private readonly log: Logger,
    private readonly shipped: Record<PmTextKey, string> = SHIPPED
  ) {}

  pathOf(key: PmTextKey): string {
    return path.join(this.dir, FILE_NAMES[key]);
  }

  /** Both files on disk, so they can be found and edited before the first job. Never throws. */
  ensure(): void {
    for (const key of PM_TEXTS) this.read(key);
  }

  read(key: PmTextKey): PmText {
    const shipped = this.shipped[key];
    const file = this.pathOf(key);
    let held: string | undefined;
    try {
      held = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        // there and unreadable: used as shipped, and NOT written over
        this.log.warn('a PM text could not be read; using the built-in one', { file, error: errorText(err) });
        return { key, path: file, text: shipped, builtIn: true };
      }
    }
    const untouched = held === undefined || hashOf(held) === this.marks()[key];
    if (untouched && (held === undefined || plain(held) !== plain(shipped))) {
      this.put(key, shipped);
      held = shipped;
    }
    const text = held === undefined || held.trim() === '' ? shipped : held;
    if (text.length > PM_TEXT_MAX) this.log.warn('a PM text is over the limit; only its start is used', { file });
    return { key, path: file, text: clipCodeUnits(text, PM_TEXT_MAX), builtIn: plain(text) === plain(shipped) };
  }

  /** Save the user's text. False, and nothing written, when it is not usable or the disk refused. */
  write(key: PmTextKey, text: unknown): boolean {
    if (typeof text !== 'string' || text.length > PM_TEXT_MAX) return false;
    return this.save(this.pathOf(key), text);
  }

  /** The shipped text back, over whatever is there. */
  reset(key: PmTextKey): boolean {
    return this.put(key, this.shipped[key]);
  }

  /** Write shipped text, and remember that it is ours. */
  private put(key: PmTextKey, text: string): boolean {
    if (!this.save(this.pathOf(key), text)) return false;
    return this.save(path.join(this.dir, 'shipped.json'), JSON.stringify({ ...this.marks(), [key]: hashOf(text) }, null, 2));
  }

  private marks(): Partial<Record<PmTextKey, string>> {
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(path.join(this.dir, 'shipped.json'), 'utf8'));
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch {
      return {}; // none yet, or unreadable: every file then counts as the user's
    }
  }

  private save(file: string, data: string): boolean {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      writeFileDurable(file, `${file}.tmp`, data);
      return true;
    } catch (err) {
      this.log.warn('a PM text could not be written', { file, error: errorText(err) });
      return false;
    }
  }
}
