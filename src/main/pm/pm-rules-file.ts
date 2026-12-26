// A project's rules file on disk (issue 2145): `.switchboard/pm-rules.md` in the
// project's main folder. What its text means is `shared/pm-rules.ts`'s.
//
// Read when it is USED, never cached, like the playbook (`pm-texts.ts`): the
// file changes with a pull or in an editor, and the next job must see it.
//
// THE FILE IS IN A REPOSITORY, which somebody else may have written. A link
// where the folder or the file would be could make this read or write anywhere
// on the disk, so neither goes through one.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import { samePmText } from '../../shared/pm';
import {
  NO_RULES,
  UNREAD_RULES,
  RULES_DIR,
  RULES_FILE,
  RULES_FILE_MAX,
  readRules,
  rulesOf,
  writeRules,
  type PmRulesFile,
  type PmRulesSave,
  type RulesLock,
} from '../../shared/pm-rules';
import { writeFileDurable } from '../fs/durable-write';
import type { Logger } from '../log/logger';

/** What this needs to know of a project. */
export interface RulesProject {
  id: string;
  name: string;
  primaryPath: string;
}

export class PmRulesFiles {
  constructor(
    private readonly projects: () => readonly RulesProject[],
    private readonly log: Logger
  ) {}

  /** The project's rules as its file has them now. Null when there is no such project. Never throws. */
  read(projectId: unknown): PmRulesFile | null {
    const project = this.projects().find((p) => p.id === projectId);
    if (!project) return null;
    const file = path.join(project.primaryPath, RULES_DIR, RULES_FILE);
    const base = { projectId: project.id, projectName: project.name, path: file };
    const locked = (lock: RulesLock, exists = true): PmRulesFile => {
      this.log.warn('pm: the project rules are not used', { file, lock });
      return { ...base, exists, text: '', rules: { ...UNREAD_RULES }, problems: [], lock };
    };
    try {
      if (linked(path.dirname(file)) || linked(file)) return locked('link');
      // by size first: a file of any length may be in a repository
      if (fs.statSync(file).size > RULES_FILE_MAX * 4) return locked('too-long');
      const text = fs.readFileSync(file, 'utf8');
      const got = readRules(text);
      if (got.lock || got.problems.length > 0) {
        this.log.warn('pm: not everything in the project rules could be used', { file, lock: got.lock, problems: got.problems });
      }
      return { ...base, exists: true, text, ...got };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return { ...base, exists: false, text: '', rules: { ...NO_RULES }, problems: [] };
      }
      this.log.warn('pm: the project rules could not be read', { file, error: errorText(err) });
      return locked('unreadable');
    }
  }

  /**
   * Save the rules for somebody who was looking at `seen`, the file's text. A
   * file that says something else by now is left alone and handed back.
   */
  change(projectId: unknown, raw: unknown, seen: unknown): PmRulesSave | null {
    const now = this.read(projectId);
    if (!now) return null;
    const asked = rulesOf(raw);
    if (!asked || typeof seen !== 'string' || now.lock) return { saved: false, file: now };
    if (!samePmText(now.text, seen)) return { saved: false, changed: true, file: now };
    if (asked.problems.length > 0) return { saved: false, refused: asked.problems, file: now };
    const next = writeRules(asked.rules, now.exists ? now.text : undefined);
    // what could not be read back could never be edited here again
    if (next.length > RULES_FILE_MAX) return { saved: false, refused: [{ what: 'text-too-long' }], file: now };
    try {
      const dir = path.dirname(now.path);
      fs.mkdirSync(dir, { recursive: true });
      if (linked(dir)) throw new Error('the folder is a link to somewhere else');
      const CRLF = String.fromCharCode(13, 10);
      const text = now.text.includes(CRLF) ? next.split(String.fromCharCode(10)).join(CRLF) : next;
      // A name nobody could have put in the repository: a link waiting under a
      // known one would be written through, to wherever it points.
      const tmp = `${now.path}.${crypto.randomUUID()}.tmp`;
      try {
        writeFileDurable(now.path, tmp, text);
      } catch (err) {
        fs.rmSync(tmp, { force: true });
        throw err;
      }
    } catch (err) {
      this.log.warn('pm: the project rules could not be written', { file: now.path, error: errorText(err) });
      return { saved: false, file: now };
    }
    return { saved: true, file: this.read(projectId) ?? now };
  }

  /** The file, for showing it outside the app; null when there is none. Never makes one. */
  fileFor(projectId: unknown): string | null {
    const now = this.read(projectId);
    return now?.exists && now.lock !== 'link' ? now.path : null;
  }
}

function linked(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false; // not there
  }
}
