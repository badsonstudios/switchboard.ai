// Claude Code provider adapter v1 (P1-E2-02) — registered via the
// contribution registry (§5.23); nothing outside bootstrap imports this
// directly. Implements the spike verdicts:
//   S-01: absolute CLI path (PATH-relative .cmd with cwd=user project is a
//         planted-binary footgun) + env landmine scrubs
//   S-02: settings injection via `--settings <abs path>` — generated
//         per-session file, VALIDATED before spawn (invalid settings files
//         are silently ignored by the CLI — our hooks would vanish quietly)
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ProviderAdapter, SpawnOptions, SpawnRecipe } from '../extensibility/contributions';
import { BUS_SERVER_NAME } from '../bus/bus-paths';
import { NO_ASK_JOB_TOOLS } from '../../shared/pm-tools';
import { OLD_REPORT_TOOL, REPORT_TOOL } from '../../shared/started-sessions';

/**
 * The bus tools the CLI may run without asking. The two note tools (#1544)
 * only write the caller's own note. `report_to_pm` (#1844) is a
 * started session's one report: it changes nothing on disk, switchboard itself
 * refuses it for a session nobody started, and a prompt for it is a report
 * that never arrives when the user is away (a started session begins in ask,
 * and an unanswered request is declined after five minutes). The job tools
 * (issue 2172) keep the job record, and main refuses them for a session
 * they are not meant for. Every Claude session gets the whole list: a session
 * can become a PM session while it runs, and this is read when it starts.
 */
const NO_ASK_TOOLS = ['set_session_note', 'set_waiting_note', REPORT_TOOL, OLD_REPORT_TOOL, ...NO_ASK_JOB_TOOLS] as const;
import type { BusLaunch } from '../bus/launch';
import { SlashCommand } from '../../shared/slash-commands';
// The transcript LOCATION is Claude's, so the check for "is this conversation
// really there" belongs to this adapter; the tolerant reader it shares with
// every other provider stays host-side (see ProviderCapabilities.transcripts).
import {
  belongsToOtherFolder,
  conversationExists,
  listConversations,
  locateConversation,
} from '../transcripts/paths';
import { locateFiledConversation } from '../transcripts/locate';
import { ensureFolderTrusted } from '../sessions/trust';
import { claudeEvents } from './claude-events';
import { readClaudeTranscriptEntry } from './claude-transcript';
import { AUTONOMY_PERMISSION_MODE } from './claude-modes';
import { claudeControls } from './claude-controls';
import { claudeSurfaces } from './claude-surfaces';
import { claudeDetect } from './claude-detect';
import { checkExtraArgs } from '../../shared/claude-extra-args';

// S-01's absolute-path lookup. Its own module since #1288 (see there); re-exported
// so every importer of the adapter module keeps working.
export { resolveCliPath, scanPath, resetCliPathCache } from './claude-cli-path';
import { resetCliPathCache, resolveCliPath } from './claude-cli-path';

/**
 * Write + validate the per-session settings file. Throws rather than letting
 * the CLI silently ignore a malformed file (S-02 caveat).
 */
export function writeSessionSettings(
  stateDir: string,
  sessionId: string,
  settings: Record<string, unknown>
): string {
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw new Error('session settings must be a plain object');
  }
  if ('hooks' in settings) {
    validateHooksShape(settings.hooks);
  }
  const dir = path.join(stateDir, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'settings.json');
  const json = JSON.stringify(settings, null, 2);
  JSON.parse(json); // round-trip: what we hand the CLI must parse
  fs.writeFileSync(file, json);
  return file;
}

/**
 * Write the per-session `--mcp-config` file (P2-E11-03).
 *
 * Beside `settings.json`, in the same per-session directory, for the same
 * reason: `SessionManager.abandonStart` and #290's sweep already reclaim that
 * directory, so an MCP config for a session that never started dies with
 * everything else it left behind rather than needing its own cleanup.
 *
 * Same round-trip check as `writeSessionSettings`, and the same reasoning —
 * S-02 measured that the CLI SILENTLY IGNORES a config file it cannot parse, so
 * a malformed one would present as "the bus tools simply are not there", with
 * nothing in any log. Throwing is the loud version of that.
 */
export function writeSessionMcpConfig(
  stateDir: string,
  sessionId: string,
  config: Record<string, unknown>
): string {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new Error('session mcp config must be a plain object');
  }
  const dir = path.join(stateDir, sessionId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'mcp.json');
  const json = JSON.stringify(config, null, 2);
  JSON.parse(json); // round-trip: what we hand the CLI must parse
  fs.writeFileSync(file, json);
  return file;
}

const APPEND_FILE_FLAG = '--append-system-prompt-file';

/**
 * Words for the session's system prompt, as the flag that adds them (issue
 * 2145). Measured on 2.1.356 (`spike/findings/2145-slash-command-args.md`):
 *
 *  - A FILE, not `--append-system-prompt`: on Windows a value with a line break
 *    or a quote in it cannot be passed through the `.cmd` launcher at all.
 *  - A file that is not there makes the CLI exit, so the flag goes in only once
 *    the file is written, and a write that fails costs the words and not the
 *    session (P6).
 *  - The flag may be given once: a second one silently replaces the first. So a
 *    file the person's own options name is read and put in front of ours, and
 *    their flag is taken out of `extra` (changed in place). Their file was
 *    going to be used, and ours has to be; this is the only way to have both.
 */
export function appendSystemPrompt(options: SpawnOptions, words: string, extra: string[]): string[] {
  const texts: string[] = [];
  for (let i = extra.length - 1; i >= 0; i--) {
    if (!extra[i].startsWith(`${APPEND_FILE_FLAG}=`)) continue;
    const theirs = path.resolve(options.cwd, extra[i].slice(APPEND_FILE_FLAG.length + 1));
    try {
      if (texts.length === 0) texts.push(fs.readFileSync(theirs, 'utf8').trim());
    } catch {
      return []; // theirs stands as it is, and the CLI says what is wrong with it
    }
    extra.splice(i, 1);
  }
  texts.push(words);
  try {
    const dir = path.join(options.stateDir, options.sessionId);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'system-prompt.md');
    fs.writeFileSync(file, texts.filter((t) => t !== '').join('\n\n'));
    return [APPEND_FILE_FLAG, file];
  } catch {
    return [];
  }
}

/**
 * Claude's MCP config schema, built from the host's launch recipe (P2-E11-03).
 *
 * The SHAPE half of the `mcp` capability — `{ mcpServers: { <name>: {...} } }`
 * with `type: 'stdio'`. Not read off `--help`: this is the exact object
 * `spike/probes/760/probe-attach.mjs` wrote when it measured the CLI answering
 * `mcp_status` with our server `connected`, our `serverInfo`, and our tools
 * listed. The standing rule is never to guess a CLI contract, and this one was
 * not guessed.
 *
 * `env` carries `ELECTRON_RUN_AS_NODE=1`, which is load-bearing and looks like
 * a mistake next to `buildSpawn` STRIPPING that same variable a few lines down.
 * Both are right: the CLI must not re-exec as bare node (an S-01 landmine),
 * while the bus server is a rollup entry that in a packaged build lives inside
 * `app.asar` and can only be run by Electron-as-node (#762 measured plain node
 * failing with MODULE_NOT_FOUND on that path). #760 measured that an `env` block
 * in an MCP config reaches the child intact, which is what makes the second one
 * reachable at all.
 */
export function claudeMcpConfig(launch: BusLaunch): Record<string, unknown> {
  return {
    mcpServers: {
      [BUS_SERVER_NAME]: {
        type: 'stdio',
        command: launch.command,
        args: launch.args,
        env: launch.env,
      },
    },
  };
}

function validateHooksShape(hooks: unknown): void {
  if (typeof hooks !== 'object' || hooks === null) {
    throw new Error('settings.hooks must be an object of event -> matcher groups');
  }
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) throw new Error(`hooks.${event} must be an array`);
    for (const g of groups) {
      const inner = (g as { hooks?: unknown }).hooks;
      if (!Array.isArray(inner) || inner.length === 0) {
        throw new Error(`hooks.${event}[] needs a non-empty "hooks" array`);
      }
      for (const h of inner) {
        const cmd = (h as { command?: unknown }).command;
        if (typeof cmd !== 'string' || cmd.trim() === '') {
          throw new Error(`hooks.${event}[] entries need a "command" string`);
        }
      }
    }
  }
}

/**
 * The CLI's builtin slash commands (P2-E10-07). CURATED DATA, not behavior:
 * the descriptions are the CLI's own wording, and the set is version-volatile
 * by nature (like tool-name coverage — see the 2026-07-22 PowerShell probe
 * note). A stale entry is harmless — the CLI itself rejects or ignores it —
 * so keeping this list fresh is a maintenance chore, not a correctness risk.
 * Verified against claude 2.1.x.
 *
 * ⚠️ **SIX ENTRIES BELOW NO LONGER EXIST, MEASURED (#633 close-out,
 * 2026-08-30).** `initialize.commands` on PATH CLI 2.1.245 lists 69 commands,
 * and `hooks`, `output-style`, `permissions`, `resume`, `rewind` and `status`
 * are not among them; `agents` is there but its own description begins
 * `(removed)`. So the "harmless" claim above is true of CORRECTNESS and not of
 * the SUGGESTION — autocomplete offers six things the CLI will not do.
 *
 * LEFT IN ON PURPOSE, twice over: #633 scoped catalogue drift out by name
 * ("mitigated by Direct mode's live list"), and this list is only ever shown in
 * TERMINAL mode — Direct mode, the default and the mode that is staying,
 * replaces it wholesale with the CLI's own live list. Deleting the six is a
 * six-line change if that trade ever stops holding; the measurement is here so
 * whoever makes it does not have to re-run the probe. Disposition table:
 * DESIGN.md §5.17.
 */
const CLAUDE_BUILTIN_COMMANDS: SlashCommand[] = [
  { name: 'add-dir', description: 'Add a new working directory' },
  { name: 'agents', description: 'Manage agent configurations' },
  { name: 'bug', description: 'Submit feedback about Claude Code' },
  { name: 'clear', description: 'Clear conversation history and free up context' },
  { name: 'compact', description: 'Summarize the conversation to free up context' },
  { name: 'config', description: 'Open the settings panel' },
  { name: 'context', description: 'Visualize current context usage' },
  { name: 'cost', description: 'Show token usage and cost for this session' },
  { name: 'doctor', description: 'Diagnose and verify your installation' },
  { name: 'exit', description: 'Exit the REPL' },
  { name: 'export', description: 'Export the conversation to a file or clipboard' },
  { name: 'help', description: 'Show help and available commands' },
  { name: 'hooks', description: 'Manage hook configurations' },
  { name: 'ide', description: 'Manage IDE integrations' },
  { name: 'init', description: 'Initialize a CLAUDE.md file for this project' },
  { name: 'login', description: 'Sign in with your Anthropic account' },
  { name: 'logout', description: 'Sign out of your Anthropic account' },
  { name: 'mcp', description: 'Manage MCP server connections' },
  { name: 'memory', description: 'Edit memory files' },
  { name: 'model', description: 'Set the model for this session' },
  { name: 'output-style', description: 'Set the output style' },
  { name: 'permissions', description: 'Manage tool permission rules' },
  { name: 'plugin', description: 'Manage plugins and marketplaces' },
  { name: 'pr-comments', description: 'Get comments from a GitHub pull request' },
  { name: 'release-notes', description: 'View release notes' },
  { name: 'resume', description: 'Resume a previous conversation' },
  { name: 'review', description: 'Review a pull request' },
  { name: 'rewind', description: 'Rewind the conversation and/or code changes' },
  { name: 'security-review', description: 'Review pending changes for security issues' },
  { name: 'status', description: 'Show version, model, account and connectivity' },
  { name: 'statusline', description: 'Configure the status line' },
  { name: 'terminal-setup', description: 'Configure terminal Shift+Enter binding' },
  { name: 'todos', description: 'List current todo items' },
  { name: 'usage', description: 'Show plan usage limits' },
  { name: 'vim', description: 'Toggle vim editing mode' },
].map((c) => ({ ...c, source: 'builtin' as const }));

/**
 * Where the CLI writes conversation transcripts. Read per call rather than
 * captured at module load: cheap, and it removes a startup-order dependency on
 * when `HOME` is resolved.
 */
export function claudeProjectsRoot(): string {
  return path.join(os.homedir(), '.claude', 'projects');
}

/**
 * The conversation title Claude Code writes into its own transcript (§5.11,
 * P2-E7-06) — the `titles` capability's whole implementation, and the ONE place
 * in the tree that knows this spelling:
 *
 * ```jsonl
 * {"type":"ai-title","sessionId":"bd2517c3-…","aiTitle":"Add markdown and file preview feature"}
 * ```
 *
 * Verified 2026-07-30 across 27 real transcripts in `~/.claude/projects/`, and
 * again while building this item: the two keys appear in either order on the
 * line, so nothing here may depend on their position.
 *
 * UNDOCUMENTED. No Claude Code contract promises the key exists or keeps its
 * name, which makes it a §5.26 version-drift item: the day a release renames or
 * drops it, every line simply stops carrying a title, this returns undefined
 * for all of them, and the app reads exactly as it did before the feature
 * existed. That is the reason it is a capability and not a branch — the failure
 * is contained to one function that one adapter owns.
 *
 * Blank and whitespace-only titles are rejected here rather than downstream: a
 * label that renders as empty is indistinguishable from no label, and letting
 * one through would blank a label the CLI had already filled.
 */
export function readAiTitle(line: Record<string, unknown>): string | undefined {
  if (line.type !== 'ai-title') return undefined;
  const title = typeof line.aiTitle === 'string' ? line.aiTitle.trim() : '';
  return title || undefined;
}

/**
 * How recently a transcript must have been written to be presumed IN USE, and
 * therefore never offered as a repair target (#484).
 *
 * The repair's `claimed` list only knows about switchboard's own cards. A
 * `claude` session the user is running in a terminal right now is invisible to
 * it, and is also — by definition — the newest file in the folder, which is
 * precisely what the repair would otherwise reach for. Five minutes is far
 * longer than the gap between a session's turns and far shorter than the age of
 * anything a card actually lost.
 */
export const RECENTLY_ACTIVE_MS = 5 * 60 * 1000;

// The autonomy -> `--permission-mode` map moved to `claude-modes.ts` (#1287)
// so the translator can read the CLI's announced mode back without importing
// this module (which imports the translator). Re-exported: callers unchanged.
export { AUTONOMY_PERMISSION_MODE };

/**
 * What the CLI accepts for `--session-id`.
 *
 * Its own validator, read out of the binary (2.1.272) rather than guessed at
 * from the word "uuid" in the help text, which says *"must be a valid UUID"*
 * without saying which dialect:
 *
 *     /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
 *
 * Note it is NOT RFC-4122-strict — no version or variant nibble is pinned — so
 * this deliberately matches the CLI's leniency rather than being stricter than
 * the thing it is protecting. Being stricter would refuse ids the CLI would
 * have taken, which is our bug wearing the CLI's clothes.
 *
 * HERE AND NOT IN `transcripts/paths.ts`, because it is a fact about one CLI's
 * flag, not about a transcript layout. `isConversationId` answers a different
 * question (is this safe to interpolate into a path) and is deliberately looser
 * — conversation ids on disk are not all UUIDs.
 */
const CLI_SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const claudeAdapter: ProviderAdapter = {
  manifest: {
    id: 'claude-code',
    displayName: 'Claude Code',
    version: '0.3.0',
    capabilities: ['sessions.spawn', 'sessions.resume', 'settings.inject', 'slash-commands.list'],
  },

  // §5.3: Claude Code implements everything. This is the adapter the contract
  // was derived FROM, so if any of it cannot be expressed here, the contract is
  // wrong (§5.23's own test).
  capabilities: {
    // #1303: what one line of Claude's JSONL means for the Feed — the replay's
    // reader, behind the seam
    transcripts: { projectsRoot: claudeProjectsRoot, readEntry: readClaudeTranscriptEntry },
    // E40 item 12 (#1295): Claude Code's own convention, for the switch briefing
    instructionFiles: ['CLAUDE.md'],
    // E40 item 03 (#1286): stream-json -> the neutral session events the Feed,
    // status and health read. The only reader of Claude frames on that path.
    events: claudeEvents,
    // E40 item 04 (#1287): every control frame this app writes, and the
    // declaration of which controls Claude has (all of them).
    controls: claudeControls,
    // E40 item 08 (#1291): installed / version / signed in, each the CLI's own
    // answer (`--version`, `auth status --json`). Asked after first paint.
    detect: claudeDetect({
      resolve: () => {
        resetCliPathCache();
        return resolveCliPath();
      },
    }),
    // §5.11: the CLI already computed a description of the conversation, so we
    // display it rather than deriving one of our own — which would spend the
    // user's subscription tokens on chrome (P7).
    titles: { titleFrom: readAiTitle },
    // pass the host's wiring straight through — the CLI's `settings.hooks`
    // schema IS the shape HookListener builds
    hooks: { settingsFor: (sessionId, host) => host.buildHookSettings(sessionId) },
    // Resume eligibility (§5.3's `resume`; the feature it serves is §5.25's
    // resume-on-relaunch): only the layout knows whether the conversation is
    // really on disk.
    // The ROOT is the host's — the one it resolved from `transcripts` above and
    // will hand the watcher and the resumed-history replay — so this answer and
    // the file that gets read back cannot be about two different directories
    // (#432; the coupling #395 found and only documented).
    resume: {
      // `--resume <id>` looks through every project directory
      // (`spike/findings/1638-transcripts-after-removal.md`, `2190-moved-folder.md`)
      fromAnyFolder: true,
      canResume: ({ projectsRoot, folder, nativeSessionId }) =>
        conversationExists(projectsRoot, folder, nativeSessionId),
      // The card's own conversation, filed under a folder the card does not
      // know (#1664): moved with its agent into a worktree, say. The CLI's own
      // `--resume` finds it from anywhere (`spike/findings/1638-…`), so we look
      // everywhere too before the host falls back to an older conversation.
      locate: ({ projectsRoot, nativeSessionId }) =>
        locateFiledConversation(projectsRoot, nativeSessionId)?.folder ?? null,
      // The repair half (#484). Claude's layout puts every conversation for a
      // folder in one directory, so "the one this card lost" is answerable: the
      // newest unclaimed transcript there, since the CLI appends to a
      // conversation right up to the moment it is left.
      //
      // It is still a GUESS, and everything below is about the cost of a wrong
      // one. That cost went up once we measured that plain `--resume` APPENDS to
      // the file rather than forking it (2026-08-15, claude 2.1.226): adopting
      // the wrong conversation does not just mislabel the card, it writes into
      // somebody's transcript. So four refusals, in order:
      findOrphaned: ({ projectsRoot, folder, claimed, ownIds }) => {
        // 1. ONLY IF THE CARD'S OWN IDS ARE REALLY GONE. `canResume` is a
        //    boolean and answers no to both "not there" and "could not look",
        //    so the host cannot establish this and we must. A lock that cleared
        //    between that call and this one would otherwise move a card with a
        //    perfectly good transcript into a different conversation — this
        //    issue's own defect, committed by its own repair.
        for (const id of ownIds) {
          if (locateConversation(projectsRoot, folder, id).status !== 'absent') return null;
        }
        const listing = listConversations(projectsRoot, folder);
        // 2. NEVER FROM A DIRECTORY WE COULD NOT READ, and never from one so
        //    large the answer would be meaningless — `listConversations` says
        //    `unknown` for both. A folder with thousands of conversations in it
        //    is exactly where "the newest one" is least likely to be this
        //    card's, and declining to guess is the honest answer.
        if (listing.status !== 'ok') return null;
        const taken = new Set([...claimed, ...ownIds]);
        const now = Date.now();
        return (
          listing.conversations.find(
            (c) =>
              // 3. NOT ONE ANOTHER CARD HOLDS, and not one of ours (which are
              //    all absent by the check above, but say it rather than rely
              //    on it).
              !taken.has(c.nativeId) &&
              // 4. NOT ONE SOMEBODY IS PROBABLY IN RIGHT NOW. A transcript
              //    written to seconds ago is far more likely to be a `claude`
              //    session running in a terminal — which `claimed` cannot see,
              //    because it only knows about switchboard's cards — than a
              //    conversation this card walked away from and lost.
              now - c.mtimeMs > RECENTLY_ACTIVE_MS &&
              // 5. NOT ONE FROM A SIBLING FOLDER THAT SHARES THIS DIRECTORY
              //    (#1487). `my_app` and `my-app` slug alike, so "newest in the
              //    directory" can be the other project's conversation, and
              //    `--resume` would append to it. Read last: it opens the file.
              !belongsToOtherFolder(c.file, folder)
          )?.nativeId ?? null
        );
      },
    },
    // §5.5 Level 3 (P2-E11-12): this CLI can start a NEW conversation carrying
    // an existing one's whole history. Declared here and NOWHERE ELSE — neither
    // fake declares it, which is what makes the surface unreachable outside the
    // real adapter by construction rather than by an id check (all three
    // adapters register under `claude-code`, so a provider-id branch would not
    // have told them apart).
    //
    // Asked about the SOURCE folder, not the target: Claude's layout derives the
    // transcript directory from the folder path, and the case this feature
    // exists for is precisely the one where those differ.
    fork: {
      canFork: ({ projectsRoot, sourceFolder, sourceSessionId }) =>
        conversationExists(projectsRoot, sourceFolder, sourceSessionId),
    },
    // §5.9: the CLI refuses to work in a folder the user has not accepted, and
    // it asks with a modal we cannot answer from here. Writing the acceptance
    // is Claude-specific — a provider that has never heard of `~/.claude.json`
    // must not have it written on its behalf.
    trust: { ensureTrusted: (folder) => ensureFolderTrusted(folder) },
    // §5.4's Session Bus, attached at spawn (P2-E11-03). The host says HOW to
    // launch the server; this says what Claude's config file looks like.
    //
    // `null` when the host has no bus for this session — it failed to open, or
    // no `BusHost` is wired — rather than a config naming a server that cannot
    // answer. The session then spawns exactly as it did before this existed,
    // which is the fail-open direction (P6): being alone beats not starting.
    mcp: {
      configFor: (sessionId, host) => {
        const launch = host.attachSession(sessionId);
        return launch ? claudeMcpConfig(launch) : null;
      },
    },
    // E40 item 05 (#1288): price list, status page, preflight, labeler, MCP
    // list and command files — `claude-surfaces.ts`, shared with the e2e fake.
    ...claudeSurfaces,
  },

  slashCommands(): SlashCommand[] {
    return CLAUDE_BUILTIN_COMMANDS;
  },

  buildSpawn(options: SpawnOptions): SpawnRecipe {
    const cli = resolveCliPath();
    if (!cli) {
      throw new Error(
        'claude CLI not found on PATH — first-run preflight (P1-E6-03) should have caught this'
      );
    }
    const args: string[] = [];
    if (options.settings && Object.keys(options.settings).length > 0) {
      const settingsPath = writeSessionSettings(
        options.stateDir,
        options.sessionId,
        options.settings
      );
      args.push('--settings', settingsPath);
    }
    // The Session Bus (P2-E11-03). Written and flagged only when the host
    // actually supplied one, so a provider or a session without a bus produces
    // a BYTE-IDENTICAL recipe to the pre-E11 one.
    //
    // ⚠️ **`--strict-mcp-config` IS NEVER PASSED, AND THAT IS NOT A STYLE
    // CHOICE.** It means "use ONLY the servers in --mcp-config, ignoring every
    // other MCP configuration", so passing it would silently EVICT every server
    // the user set up. Measured, not read off `--help` (#760, three runs):
    // baseline `DeepWiki`; with `--mcp-config` `DeepWiki` + ours; with both
    // flags, **ours only — `DeepWiki` gone**. The default merges, which is the
    // whole reason attaching a bus is acceptable at all. A test asserts the
    // flag's ABSENCE across the option matrix, and a second one asserts the
    // string appears in no non-test source file, because "we just won't add it"
    // is not a mechanism.
    //
    // ⚠️ **THE WRITE IS FAIL-OPEN, UNLIKE `--settings` A FEW LINES UP**, and the
    // asymmetry is the point. `writeSessionSettings` throwing aborts the start
    // deliberately: hooks are how the app learns what a session is doing, and a
    // session running without them is worse than one that did not start. The bus
    // is the opposite — three separate contracts in this diff promise it can
    // never shape a session — so an EACCES or ENOSPC here must cost the session
    // its siblings, not its existence (P6). Found in review of #763: the first
    // version let this throw straight out through `create`, which made a
    // read-only state directory a session that will not start.
    //
    // The consequence is visible where it should be: no `--mcp-config`, so no
    // bus tools, so an agent asked about its siblings says it has no way to
    // look. A malformed-config throw from `writeSessionMcpConfig` lands here
    // too, which is right — the CLI silently ignores a config it cannot parse,
    // so shipping one buys nothing over shipping none.
    if (options.mcpConfig) {
      try {
        const mcpPath = writeSessionMcpConfig(options.stateDir, options.sessionId, options.mcpConfig);
        args.push('--mcp-config', mcpPath);
        // THE TWO NOTE TOOLS ARE PRE-ALLOWED (#1544): all either can touch is
        // the caller's own on-screen note, so a permission prompt for them would
        // be friction with nothing to protect, and for the automatic waiting
        // note it would turn every waiting turn into an approval request. So is
        // a started session's one report (#1844), and so are the job tools that
        // keep the job record (issue 2172; see `NO_ASK_TOOLS`). The
        // CLI decides with this, as the Agent SDK's own argument builder passes
        // it (`--allowedTools a,b`); every other bus tool still asks.
        args.push('--allowedTools', NO_ASK_TOOLS.map((t) => `mcp__${BUS_SERVER_NAME}__${t}`).join(','));
      } catch {
        /* no bus for this session; it still starts */
      }
    }
    // Duplex stream-json (P2-E18-08a). The flag list is S-10 §1, read out of the
    // SDK's own argument builder inside the VS Code extension bundle — NOT
    // reconstructed from `--help`, whose claim that these "only work with
    // --print" is stale (S-10 probe A ran without it).
    //
    // `--permission-prompt-tool stdio` is the one that matters: it is what makes
    // the CLI delegate `can_use_tool` instead of drawing its own prompt, and
    // S-09 proved it is silently IGNORED by an interactive TUI session — so it
    // belongs here, on the stream branch, and nowhere else.
    // UNCONDITIONAL SINCE #952, and that is a HARDENING rather than a tidy-up.
    //
    // It was `if (options.transport === 'stream')`. With the PTY deleted,
    // `DEFAULT_TRANSPORT` flipped to `'stream'` — so a recipe that declared no
    // transport would now be spawned on the stream service. If this branch were
    // still conditional and the condition ever went false, the host would hand a
    // plain interactive CLI to a protocol reader and the session would hang with
    // no error. Building the flags unconditionally and declaring `'stream'` below
    // makes the recipe and the host agree by construction.
    args.push(
        '--output-format', 'stream-json',
        '--verbose',
        '--input-format', 'stream-json',
        '--permission-prompt-tool', 'stdio',
        // echo our own user messages back, so a send is ACKNOWLEDGED rather
        // than assumed (P2-E18-06's criterion, which landed here with the
        // recipe because the flag had nowhere else to live)
        '--replay-user-messages',
        // Token-level `stream_event` deltas (P2-E18-10) — without it the CLI
        // sends only the finished `assistant` message and a reply appears all
        // at once, which is the file-poll experience with extra steps. Both
        // S-10 and S-11 spawned with it; the SDK's own argument builder in the
        // extension bundle emits exactly this flag for its
        // `includePartialMessages` option.
      '--include-partial-messages'
    );
    if (options.resumeSessionId) args.push('--resume', options.resumeSessionId);
    // §5.5 Level 3 — fork adoption (P2-E11-12).
    //
    // MEASURED against claude 2.1.272, not read off `--help`
    // (`spike/findings/e11-801-fork-adoption.md`): this pair starts a new
    // conversation carrying the resumed one's whole history, leaves the SOURCE
    // transcript byte-identical (sha256, size and mtime), and writes the new
    // transcript into the project directory of THIS spawn's cwd — which is what
    // makes the cross-folder case work with nothing copied and nothing written
    // into a directory the CLI owns.
    //
    // GUARDED ON `resumeSessionId` because there is nothing to fork from
    // otherwise, and the CLI says so itself: `--fork-session` is documented as
    // "use with --resume or --continue". A fork intent with no source is a bug
    // upstream, and passing a lone `--fork-session` would hide it.
    if (options.forkSession && options.resumeSessionId) {
      args.push('--fork-session');
      // ⚠️ THROWS RATHER THAN DROPPING THE FLAG, and that asymmetry is
      // deliberate — it is the `--settings` posture, not the `--mcp-config`
      // one. An unpinned fork still RUNS; it just mints an id we only learn
      // afterwards, and until it arrives the card's sole candidate is the
      // SOURCE id. That binds two cards to one transcript, which is the #484 /
      // #539 failure this whole item is written around. A session that does not
      // start is recoverable; two cards silently sharing a conversation is not.
      if (!CLI_SESSION_ID.test(options.forkSessionId ?? '')) {
        throw new Error(
          'fork requires a valid UUID for --session-id; the CLI refuses anything else'
        );
      }
      args.push('--session-id', options.forkSessionId!);
    }
    // §5.9 autonomy profiles -> CLI permission modes. EVERY profile names its
    // mode explicitly, including `ask`; see the note on AUTONOMY_PERMISSION_MODE.
    args.push('--permission-mode', AUTONOMY_PERMISSION_MODE[options.autonomy ?? 'ask']);
    const extra = checkExtraArgs(options.extraArgs ?? []).argv;
    if (options.appendSystemPrompt) args.push(...appendSystemPrompt(options, options.appendSystemPrompt, extra));
    // THE PERSON'S OWN OPTIONS (issue 1651), LAST, the way the Agent SDK's own
    // argument builder appends its `extraArgs`. Checked AGAIN here, whoever
    // checked them before: this is the last door before the argv, and a value
    // that came from a hand-edited workspace file meets the same deny-list as
    // one typed into the form. A refused line is dropped, not the session (P6);
    // `sessions:create` already logged it and recorded only the usable ones.
    // Each is one argv element, never a shell string.
    args.push(...extra);
    return {
      command: cli,
      args,
      env: {
        // S-01 landmines: never let these leak into a hosted session
        ELECTRON_RUN_AS_NODE: undefined,
        ELECTRON_NO_ATTACH_CONSOLE: undefined,
        // QUESTION PREVIEWS, OPTED INTO THE WAY THE EXTENSION DOES (#1986).
        // The VS Code extension passes the Agent SDK
        // `toolConfig.askUserQuestion.previewFormat: "markdown"`, and the SDK
        // it embeds turns that into exactly this variable on the CLI it
        // spawns. Without it, a hosted session's AskUserQuestion prompt has no
        // "Preview feature" section (read off a live `sdk-cli` session on
        // 2.1.352). The binary also carries the refusal "Only an option's label
        // and description are shown here, not previews". So Claude was never
        // offered the field in our sessions. `markdown` and never `html`: the
        // question panel draws text, and an HTML format would be markup from
        // the model put into our DOM. Set unconditionally, so a stray `html`
        // in the user's own environment cannot reach the panel either.
        CLAUDE_CODE_QUESTION_PREVIEW_FORMAT: 'markdown',
      },
      // We ANSWER with what we will actually do. The host asked; only the
      // adapter knows whether its CLI speaks the protocol — and this one does,
      // always, so it says so rather than relying on the host's default (#952).
      transport: 'stream',
    };
  },
};
