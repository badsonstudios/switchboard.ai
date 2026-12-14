// Slash-command model + pure helpers (P2-E10-07, §5.10/§5.17). Shared between
// the main-process scanner (which discovers commands) and the renderer's
// composer popup (which filters and inserts them). The commands themselves are
// ALWAYS executed by the real CLI — we only help type them
// (host-don't-reimplement).

export type SlashCommandSource =
  | 'builtin'
  | 'project-command'
  | 'user-command'
  | 'project-skill'
  | 'user-skill'
  /** switchboard's own, answered by the app and never sent (#1782: `/remote-control`) */
  | 'app'
  /** served by one of the session's MCP servers (issue 1662); `server` names it */
  | 'mcp';

export interface SlashCommand {
  /** command name WITHOUT the leading slash, e.g. "clear" or "frontend:component" */
  name: string;
  description?: string;
  source: SlashCommandSource;
  /**
   * The MCP server this command comes from, by the name the user gave it
   * (`claude.ai Gmail`, `DeepWiki`). Set only on `source: 'mcp'` rows.
   */
  server?: string;
}

/**
 * Where a CLI-advertised command can have come from (issue 1662), off the
 * CLI's own `system:init`: the session's MCP servers (`mcp_servers[].name`)
 * and installed plugins (`plugins[].name`). Neither command list says which
 * command is whose, so this is what `mcpServerOf` reads to tell them apart.
 */
export interface CommandOrigins {
  mcpServers: string[];
  plugins: string[];
}

/**
 * The prefix Claude Code puts on a skill an MCP server serves: the server's
 * name with anything outside `[A-Za-z0-9_-]` turned into `_`, and for a
 * `claude.ai …` connector the runs of `_` collapsed and the ends trimmed.
 *
 * READ OFF THE PATH CLI 2.1.337, not guessed: its MCP skill loader names each
 * skill `${prefix}:${skill}`, and the prefix comes from the CLI's MCP name
 * normaliser, which is exactly this. It is the same normaliser that turns a
 * server's tools into `mcp__<prefix>__<tool>`.
 */
export function mcpNamePrefix(server: string): string {
  let r = server.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (server.startsWith('claude.ai ')) r = r.replace(/_+/g, '_').replace(/^_|_$/g, '');
  return r;
}

/**
 * Which MCP server a CLI-advertised command comes from, or `undefined` when
 * that cannot be said with confidence (issue 1662).
 *
 * The CLI marks an MCP skill internally (`source: "mcp"`) but neither list it
 * sends us carries that: `init.slash_commands` is bare names, and a
 * `commands_changed` row has no source field. What it does carry is the NAME,
 * `<prefix>:<skill>`, plus the session's server and plugin names on `init`.
 *
 * A plugin's command has the same `<plugin>:<command>` shape, so a colon alone
 * proves nothing. The rule, from what the CLI says:
 *  - the part before the first `:` is the prefix of EXACTLY ONE of the
 *    session's MCP servers (two servers sharing a prefix → no label), and
 *  - it is NOT the name of an installed plugin (a plugin called `github` and a
 *    server called `github` → no label).
 * An MCP prompt, `mcp__<prefix>__<prompt>` in `init` and `<prefix>:<prompt>
 * (MCP)` in `commands_changed`, comes from that server too and is matched the
 * same way. Anything else is no label: none beats a wrong one.
 */
export function mcpServerOf(name: string, origins: CommandOrigins | null | undefined): string | undefined {
  if (!origins || origins.mcpServers.length === 0) return undefined;
  const colon = name.indexOf(':');
  const prefix = colon > 0 ? name.slice(0, colon) : undefined;
  const hits = new Set<string>();
  for (const server of origins.mcpServers) {
    const p = mcpNamePrefix(server);
    if (prefix !== undefined ? prefix === p : name.startsWith(`mcp__${p}__`)) hits.add(server);
  }
  if (hits.size !== 1) return undefined;
  if (prefix !== undefined && origins.plugins.includes(prefix)) return undefined;
  return [...hits][0];
}

/**
 * Files in a skills folder that the AI will NOT load as skills (#1328).
 *
 * Claude Code loads a skill only as `skills/<name>/SKILL.md`. A loose
 * `skills/<name>.md` is silently ignored by the CLI, so the `/` popup showed
 * nothing and the owner took the app for broken. We never load these
 * (host-don't-reimplement: the CLI decides what a skill is); we only SAY why
 * they are missing.
 *
 * Only loose `.md` files count. A folder with no `SKILL.md` is deliberately
 * NOT reported: the owner's own `~/.claude/skills/synced` is exactly that, a
 * folder the CLI keeps for itself, and flagging it would be a false alarm on
 * every `/`.
 */
export interface MisplacedSkills {
  scope: 'project' | 'user';
  /** the folder as the user should read it: `.claude/skills` or `~/.claude/skills` */
  shownDir: string;
  /** the loose `.md` file names, sorted */
  files: string[];
}

/**
 * The list on screen is still the one switchboard built itself (issue 1662),
 * so it cannot hold the skills an MCP server serves: those are not files on
 * disk, and only the CLI's own list carries them. A Claude Code session sends
 * that list with its first turn, so this is the state before the first prompt.
 */
export interface McpSkillsLaterHint {
  kind: 'mcp-skills-later';
}

/** One line under the `/` popup's commands: why something is, or is not yet, in it. */
export type SlashHint = MisplacedSkills | McpSkillsLaterHint;

export function isMisplacedHint(h: SlashHint): h is MisplacedSkills {
  return !('kind' in h);
}

/**
 * The token the popup should complete, or null when no popup belongs on
 * screen. CLI semantics: a slash command is LINE-INITIAL — the draft's first
 * character must be '/' and the caret must still be inside that first token
 * ("no popup when '/' is mid-sentence", issue #68 done-when).
 */
export function slashToken(draft: string, caret: number): string | null {
  if (!draft.startsWith('/')) return null;
  if (caret < 1) return null; // caret before/at the '/' — nothing typed yet
  const head = draft.slice(0, caret);
  if (/\s/.test(head)) return null; // caret has left the first token
  return head.slice(1); // '' right after '/', else the partial name
}

/**
 * Filter + rank for the popup: case-insensitive substring match,
 * prefix matches first, then alphabetical.
 *
 * A row from an MCP server also matches on the SERVER'S OWN NAME (issue 1662):
 * the command reads `claude_ai_Gmail:…`, but the user knows the server as
 * `claude.ai Gmail`, so typing `claude.ai` finds its skills too.
 */
export function filterCommands(list: SlashCommand[], token: string): SlashCommand[] {
  const q = token.toLowerCase();
  const startsWith = (c: SlashCommand): boolean =>
    c.name.toLowerCase().startsWith(q) || (c.server?.toLowerCase().startsWith(q) ?? false);
  return list
    .filter((c) => c.name.toLowerCase().includes(q) || (c.server?.toLowerCase().includes(q) ?? false))
    .sort((a, b) => {
      const ap = startsWith(a) ? 0 : 1;
      const bp = startsWith(b) ? 0 : 1;
      return ap - bp || a.name.localeCompare(b.name);
    });
}

/**
 * Replace the slash token being completed with the picked command and a
 * trailing space, keeping whatever already follows the caret (without
 * doubling a space the draft already has there).
 */
export function insertCommand(draft: string, caret: number, name: string): string {
  const rest = draft.slice(caret);
  return `/${name}${/^\s/.test(rest) ? '' : ' '}${rest}`;
}

/**
 * Has the user finished typing this command, leaving nothing to complete?
 *
 * MEASURED BUG, #163 hand-test 2026-08-02. Dan: "`/usage` does not work, nor
 * does `/agents`, `/model`, etc. It seems like NONE of the slash commands
 * work." The CLI was innocent — every one of those returns renderable text over
 * stream-json (probe `spike/s11/probe-140-slash-flags.cjs`, run against the
 * PATH CLI with our exact argument list). The composer simply never sent them:
 * the autocomplete popup claims Enter to CONFIRM a completion, so typing a
 * command IN FULL and pressing Enter replaced `/usage` with `/usage ` and ran
 * nothing. A second Enter was needed, and the first one looked like a no-op
 * because the text it produced was the text already there.
 *
 * The rule: **when the token IS the command, there is nothing to complete and
 * Enter means run it.** Partial tokens keep completing on Enter, and an
 * explicit arrow-key choice still wins (the caller checks the highlighted entry
 * against this, not the whole list).
 *
 * Case-insensitively, because the popup matches that way and `/Usage` is the
 * same command a user meant to run.
 */
export function isCompleteCommand(token: string, name: string): boolean {
  return token.toLowerCase() === name.toLowerCase();
}

/**
 * Merge discovery sources into one list, deduped by name. Precedence mirrors
 * the CLI: builtins are never shadowed; a project command beats a user
 * command of the same name; commands beat skills.
 */
const SOURCE_RANK: Record<SlashCommandSource, number> = {
  builtin: 0,
  'project-command': 1,
  'user-command': 2,
  'project-skill': 3,
  'user-skill': 4,
  // only ever set by `commandsFromCli`, which does not merge; ranked after the
  // files so a scan that somehow listed the same name would keep its own tag
  mcp: 5,
  // the app's own never reach this merge (they are added in the window), and
  // would lose to anything the CLI or a folder listed under the same name
  app: 6,
};

export function mergeCommands(...lists: SlashCommand[][]): SlashCommand[] {
  const byName = new Map<string, SlashCommand>();
  for (const c of lists.flat()) {
    const key = c.name.toLowerCase();
    const prior = byName.get(key);
    if (!prior || SOURCE_RANK[c.source] < SOURCE_RANK[prior.source]) byName.set(key, c);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * One command as the CLI itself advertises it (P2-E18-09).
 *
 * `description` is optional because the two payloads that carry commands do not
 * agree on fidelity, and that difference is measured, not assumed:
 *
 * - `system:init.slash_commands` is an array of plain NAMES (S-10 probe C: 59
 *   entries, joined with a comma).
 * - `system:commands_changed.commands` is an array of OBJECTS carrying
 *   `description`, `argumentHint` and `aliases` (read out of the shipped VS Code
 *   extension, which does `latestCommands = e.commands` and then renders
 *   `.description` / `.argumentHint` off each entry).
 *
 * The extension's richer list comes from the `initialize` control-request
 * RESPONSE, which we do not send — so `init` is names-only for us by
 * construction, not by accident.
 */
export interface CliCommand {
  name: string;
  description?: string;
}

/**
 * What the composer should offer when the CLI has told us its real command set.
 *
 * The CLI's list is the SET — it knows about plugin commands, `--add-dir`
 * roots, and its own version's builtins, none of which we can enumerate. Our
 * own knowledge (the curated builtins + the `.claude/` scan) becomes a
 * DESCRIPTION AND PROVENANCE lookup over that set.
 *
 * Consequences, both wanted:
 * - a command we know but the CLI does not advertise DISAPPEARS. That is the
 *   point: a stale curated entry is exactly what this item deletes.
 * - a command the CLI advertises that we cannot classify still appears, tagged
 *   `builtin` — "came with Claude Code, not from a file in your project", which
 *   is what that badge means to a reader.
 *
 * A CLI-supplied description beats ours (it is ground truth for that version);
 * ours fills in when the CLI gave only a name, which is the `init` case and
 * therefore the common one.
 *
 * `origins` (issue 1662) labels a command an MCP server serves with that
 * server, when `mcpServerOf` can say so with confidence. A command our own
 * scan knows keeps the scan's tag: a file on disk is a fact, a name match is
 * an inference.
 */
export function commandsFromCli(
  cli: CliCommand[],
  known: SlashCommand[],
  origins?: CommandOrigins | null
): SlashCommand[] {
  const byName = new Map<string, SlashCommand>();
  for (const k of known) byName.set(k.name.toLowerCase(), k);

  const out = new Map<string, SlashCommand>();
  for (const c of cli) {
    const name = c.name.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    // First wins. Duplicate names are REAL — the shipped extension counts them
    // and, where a name occurs more than once, types the alias ending in
    // `:<name>` instead, so two plugins can both offer `/review`. We do not
    // carry `aliases`, so a duplicate collapses to one row here. Acceptable
    // because the popup only helps you TYPE: the CLI resolves what it receives,
    // exactly as it would if you had typed it yourself. Carrying aliases and
    // mirroring that rule is the fix if it ever bites.
    if (out.has(key)) continue;
    const k = byName.get(key);
    const server = k ? undefined : mcpServerOf(name, origins);
    out.set(key, {
      // the CLI's own spelling is what you type
      name,
      source: k?.source ?? (server !== undefined ? 'mcp' : 'builtin'),
      description: c.description ?? k?.description,
      ...(server !== undefined && { server }),
    });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
