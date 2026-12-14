// Claude's command and skill FILES (#1288: the `commandFiles` capability, moved
// here from `main/capabilities/slash-commands.ts` — `.claude/` is Claude's, so an
// AI without the capability never has it scanned on its behalf).
//
// Slash-command discovery (P2-E10-07, §5.17/§5.19 seed): what can the user
// type after '/' in this session? Merges the provider's builtin catalog with
// the project's and user's own commands and skills — plain files under
// `.claude/`, so this is a directory scan + light frontmatter parse (the
// §5.19 Capability Inspector will grow from the same scan).
//
// Fail-open (hard constraint): a scan error yields whatever was gathered —
// worst case the builtins — and NEVER rejects. Fully async: the scan runs on
// the main process, and a slow disk (network home dir) must never stall IPC
// for every window. No cache: the scan runs only when the popup opens and
// reads a handful of tiny files, and always-fresh means a just-added command
// shows up immediately.
import { errorText } from '../../shared/error-text';
import { promises as fsp } from 'fs';
import os from 'os';
import path from 'path';
import {
  mergeCommands,
  MisplacedSkills,
  SlashCommand,
  SlashCommandSource,
} from '../../shared/slash-commands';
import type { CommandFilesCapability } from '../extensibility/contributions';

const MAX_COMMAND_DEPTH = 3; // subdirs namespace commands: sub/cmd.md -> /sub:cmd
const FRONTMATTER_BYTES = 4096; // descriptions live in the first few lines

/**
 * "There are no commands to read here", which for every scan below is the normal
 * case rather than a failure — so it stays silent.
 *
 * ENOENT is the obvious one. ENOTDIR means a path component is a file (a
 * `.claude` file, or a `commands` file): still not a folder of commands, still
 * not our breakage, and not something to shout about on every popup opening.
 */
function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

export interface ScanRoots {
  /** the session's folder — project-scope `.claude/` lives here */
  cwd: string;
  /** the user's `~/.claude` (injectable for tests) */
  userClaudeDir: string;
}

export async function scanSlashCommands(
  roots: ScanRoots,
  builtins: SlashCommand[],
  log?: (msg: string) => void
): Promise<SlashCommand[]> {
  const projectClaude = path.join(roots.cwd, '.claude');
  const scanned = await Promise.all([
    scanCommandsDir(path.join(projectClaude, 'commands'), 'project-command', log),
    scanCommandsDir(path.join(roots.userClaudeDir, 'commands'), 'user-command', log),
    scanSkillsDir(path.join(projectClaude, 'skills'), 'project-skill', log),
    scanSkillsDir(path.join(roots.userClaudeDir, 'skills'), 'user-skill', log),
  ]);
  return mergeCommands(builtins, ...scanned);
}

/**
 * The `commandFiles` capability (#1288): Claude's commands and skills live
 * under `.claude/` in the project and in the user's home. Builtins are not
 * this capability's business — the host merges them in — so none are passed.
 * `mergeCommands` ranks by source and keeps the first of a tie, so merging the
 * builtins in afterwards picks the same winner as merging them in here.
 */
export const claudeCommandFiles: CommandFilesCapability = {
  scan: (folder, log) =>
    scanSlashCommands({ cwd: folder, userClaudeDir: path.join(os.homedir(), '.claude') }, [], log),
  misplaced: (folder, log) =>
    findMisplacedSkills({ cwd: folder, userClaudeDir: path.join(os.homedir(), '.claude') }, log),
  // Claude Code 2.1.332+ serves skills from MCP servers as `<server>:<skill>`
  // (issue 1662); they reach us only on the CLI's own list.
  mcpSkillsInLiveList: true,
};

/**
 * Loose `.md` files directly inside `.claude/skills/`, project and user (#1328).
 *
 * The owner's Trading project keeps 13 skills as `skills/<name>.md`. Claude
 * Code ignores every one of them — a skill is `skills/<name>/SKILL.md` — so
 * the `/` popup showed none and nothing said why. This finds them so the popup
 * can say so; it never turns them into commands (the CLI decides what a skill
 * is). Folders without a `SKILL.md` are NOT reported: see `MisplacedSkills`.
 *
 * Same failure rules as the scan above: a missing folder is silence, any other
 * read failure is one log line and an empty answer. Never rejects.
 */
export async function findMisplacedSkills(
  roots: ScanRoots,
  log?: (msg: string) => void
): Promise<MisplacedSkills[]> {
  const places: Array<Pick<MisplacedSkills, 'scope' | 'shownDir'> & { dir: string }> = [
    { scope: 'project', shownDir: '.claude/skills', dir: path.join(roots.cwd, '.claude', 'skills') },
    { scope: 'user', shownDir: '~/.claude/skills', dir: path.join(roots.userClaudeDir, 'skills') },
  ];
  const found = await Promise.all(
    places.map(async ({ dir, ...where }): Promise<MisplacedSkills | null> => {
      let entries;
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
      } catch (err) {
        if (!isMissing(err)) log?.(`skill layout check failed for ${dir}: ${errorText(err)}`);
        return null;
      }
      const files = entries
        // a README is documentation for the folder, not a skill someone lost
        .filter((e) => e.isFile() && /\.md$/i.test(e.name) && !/^readme\.md$/i.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
      return files.length > 0 ? { ...where, files } : null;
    })
  );
  return found.filter((m): m is MisplacedSkills => m !== null);
}

/** `<dir>/**\/*.md` -> one command per file; subdirectories namespace with ':'. */
async function scanCommandsDir(
  dir: string,
  source: SlashCommandSource,
  log?: (msg: string) => void,
  prefix = '',
  depth = 0
): Promise<SlashCommand[]> {
  const out: SlashCommand[] = [];
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    // A MISSING directory is the common case, not an error — most projects have
    // no `.claude/commands`. Anything else (permissions, EMFILE under load, a
    // network home dir hiccup) still fails open, but must not do it SILENTLY:
    // a short list with no log line is indistinguishable from "this project
    // genuinely has no commands", which is how a transient scan failure becomes
    // an unexplainable "my commands vanished" (#145 had to rule this out by
    // hand, for want of exactly this line).
    if (!isMissing(err)) log?.(`slash-command scan failed for ${dir}: ${errorText(err)}`);
    return out;
  }
  for (const e of entries) {
    try {
      if (e.isDirectory()) {
        if (depth < MAX_COMMAND_DEPTH) {
          out.push(...(await scanCommandsDir(path.join(dir, e.name), source, log, `${prefix}${e.name}:`, depth + 1)));
        }
      } else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        const name = prefix + e.name.slice(0, -3);
        out.push({
          name,
          source,
          description: (await readFrontmatter(path.join(dir, e.name), log))?.description,
        });
      }
    } catch (err) {
      log?.(`slash-command scan skipped ${path.join(dir, e.name)}: ${errorText(err)}`);
    }
  }
  return out;
}

/** `<dir>/<name>/SKILL.md` -> one command per skill directory. */
async function scanSkillsDir(
  dir: string,
  source: SlashCommandSource,
  log?: (msg: string) => void
): Promise<SlashCommand[]> {
  const out: SlashCommand[] = [];
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (!isMissing(err)) log?.(`skill scan failed for ${dir}: ${errorText(err)}`);
    return out;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try {
      const fm = await readFrontmatter(path.join(dir, e.name, 'SKILL.md'), log);
      if (fm === null) continue; // no SKILL.md -> not a skill
      out.push({ name: fm.name ?? e.name, source, description: fm.description });
    } catch (err) {
      log?.(`skill scan skipped ${path.join(dir, e.name)}: ${errorText(err)}`);
    }
  }
  return out;
}

/**
 * Light YAML-frontmatter parse: top-level `key: value` lines between the
 * opening and closing `---`. Enough for name/description — a real YAML
 * dependency isn't warranted for two fields. Block-scalar values
 * (`description: |`, `>-` …) read as "no description" rather than a literal
 * indicator character. Returns null when the file can't be read (missing);
 * malformed content just yields empty fields — fail-open.
 */
async function readFrontmatter(
  file: string,
  log?: (msg: string) => void
): Promise<{ name?: string; description?: string } | null> {
  let head = '';
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const buf = Buffer.alloc(FRONTMATTER_BYTES);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    head = buf.toString('utf8', 0, bytesRead);
  } catch (err) {
    // absent is meaningful here ("not a skill"), anything else is a real read
    // failure that would otherwise silently cost a command — see scanCommandsDir
    if (!isMissing(err)) log?.(`slash-command read failed for ${file}: ${errorText(err)}`);
    return null;
  } finally {
    await fh?.close();
  }
  const lines = head.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return {};
  const out: { name?: string; description?: string } = {};
  for (const line of lines.slice(1)) {
    if (line.trim() === '---') break;
    const m = /^(name|description):\s*(.+)$/.exec(line);
    if (!m) continue;
    const value = m[2].trim().replace(/^['"]|['"]$/g, '');
    // a YAML block-scalar indicator means the value lives on later indented
    // lines — beyond this parser; better no description than garbage
    if (!value || /^[|>][+-]?$/.test(value)) continue;
    out[m[1] as 'name' | 'description'] = value;
  }
  return out;
}
