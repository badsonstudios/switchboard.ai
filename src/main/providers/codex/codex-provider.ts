// Codex, as a provider (E40 item 07, #1290): the general ACP engine
// (`createAcpProvider`, #1289) pointed at OpenAI's ACP adapter for Codex.
// Design record §4 "As built, item 07"; the measured contract is
// `spike/findings/e40-codex-acp.md` (#1285, verdict: ACP).
//
// WHAT RUNS. OpenAI's ACP adapter and the Codex under it, both PINNED to one
// exact version, so a release of either cannot change the contract under us
// between two app starts. Both are named to `npx` because the adapter asks for
// `@openai/codex` with a caret: pinned alone, it could start a Codex other than
// the one the bottom bar names (issue 2155). That is the adapter's own copy of
// Codex, not the `codex` CLI on PATH; `CODEX_PATH` is deliberately not set (the
// owner's call, #1290) and an inherited one is dropped. Both share `~/.codex`,
// so the user's own login is the one used.
//
// WHO APPROVES (issue 2155, measured: `spike/findings/2155-codex-upgrade.md`).
// From Codex 0.180 a `workspace-write` session that names no reviewer gets a
// hidden model as its reviewer, and the adapter opens every session that way.
// Three things keep the user the reviewer, and an upgrade must keep all three:
// `CODEX_CONFIG` below names the user from the first frame, the engine sets the
// card's mode on every open (which names the user again, with each turn), and a
// session whose mode was not taken does not open (`AcpSession.reapply`).
// `npm run check:codex` reads the reviewer Codex answers before any turn, once
// for each of the first two, and has a turn that must raise a question; run it
// before moving either pin.
//
// NOT COVERED: a connected app for which the user's own `config.toml` names a
// reviewer (`[apps.<id>]`, or a tool of one). Codex takes that one over the
// session's, and `CODEX_CONFIG` could only outdo it by the app's id, which is
// the user's. The manual says so.
//
// LOGIN IS CODEX'S OWN. Codex lists `api-key` FIRST in `authMethods`; the
// owner's account is a ChatGPT login, so the engine is told to run `chat-gpt`
// (Codex's browser sign-in) — and only when `session/new` says
// "Authentication required". No key path, no stored credential (§6).
import path from 'path';
import type { AutonomyMode } from '../../../shared/sessions';
import { AiReasonError, aiReason } from '../../../shared/ai-reason';
import { createAcpProvider, type AcpFolder, type AcpFolderLook } from '../acp/acp-provider';
import type { AcpFirstRun } from '../acp/acp-session';
import type { DetectCapability, UsageCapability } from '../../extensibility/contributions';
import { detectCodex, npxPath } from './codex-detect';
import { createLimitsReader } from './codex-limits';
import { folderDecisions } from './folder-decisions';
import { lookAtFolder, readFirstWords, startsAt, unread, type CodexFolder, type FolderAnswers } from './folder-settings';
import { createCodexModelsReader } from './codex-models';
import { NO_ASK_TOOLS } from '../../bus/no-ask-tools';
import { isPrivateServerName } from '../../bus/private-server-name';

export const CODEX_PROVIDER_ID = 'codex';
export const CODEX_ACP_VERSION = '2.18.0';
/** The Codex that Codex sessions really run: what the bottom bar shows. */
export const CODEX_RUNS_VERSION = '0.180.0';
export const CODEX_ACP_PACKAGE = `@agentclientprotocol/codex-acp@${CODEX_ACP_VERSION}`;
export const CODEX_PACKAGE = `@openai/codex@${CODEX_RUNS_VERSION}`;

/**
 * `CODEX_CONFIG`: the adapter's own setting for "merge this into every Codex
 * session's config". Names the USER as the reviewer of approvals, over whatever
 * Codex's default, the user's `config.toml` or an inherited `CODEX_CONFIG` says;
 * the rest of an inherited one is kept.
 *
 * `attached`: the name our own tool server is attached under in this session.
 * Its tools that never ask (`NO_ASK_TOOLS`) are approved in advance, one entry per
 * tool, so a tool of ours that is not on that list still asks. Given ONLY when
 * the server really is attached: the adapter merges the entry into the server of
 * that name, and an entry without one is a server Codex cannot start.
 *
 * And only under a private name (`bus/private-server-name.ts`).
 *
 * An entry under such a name that was inherited belongs to a switchboard this one
 * was started from. Its server is not here, so it goes.
 *
 * `folder`: whether the folder's own settings count in this session (`codexFolder`).
 * Folders the user has decided on are never among `projects`, so theirs stand.
 *
 * NO SKILL ADDS A TOOL SERVER to the user's Codex settings from a session of ours, in
 * any folder: one that wants a server says so, and the user adds it in Codex.
 *
 * `started`: a PM started the session. Its auto-edit is the `workspace-write` that
 * `CODEX_STARTED_MODE_MAP` counts on: its own folder, and no network.
 */
export function codexConfig(
  inherited: string | undefined,
  attached?: string,
  folder?: Pick<CodexFolder, 'projects' | 'skillsOut'>,
  started = false
): string {
  const ourServer = attached !== undefined && isPrivateServerName(attached) ? attached : undefined;
  const keep = withTables(parsed(inherited) ?? {}, 'features', 'skills');
  keep.features = { ...(isObject(keep.features) ? keep.features : {}), skill_mcp_dependency_install: false };
  if (folder && Object.keys(folder.projects).length > 0) {
    keep.projects = { ...(isObject(keep.projects) ? keep.projects : {}), ...folder.projects };
  }
  if (folder?.skillsOut) {
    const skills = isObject(keep.skills) ? keep.skills : {};
    const rules = folder.skillsOut === 'all' ? [] : folder.skillsOut.map((path) => ({ path, enabled: false }));
    // an environment holds only so much, and a start with more of it fails
    keep.skills =
      folder.skillsOut === 'all' || JSON.stringify(rules).length > MAX_SKILL_RULES
        ? { ...skills, include_instructions: false }
        : { ...skills, config: [...(Array.isArray(skills.config) ? (skills.config as unknown[]) : []), ...rules] };
  }
  // something that is no table of servers is the user's to sort out: untouched, and our tools ask
  if (keep.mcp_servers === undefined ? ourServer !== undefined : isObject(keep.mcp_servers)) {
    const servers = Object.entries((keep.mcp_servers ?? {}) as Record<string, unknown>).filter(([name]) => !isPrivateServerName(name));
    if (ourServer !== undefined) {
      servers.push([ourServer, { tools: Object.fromEntries(NO_ASK_TOOLS.map((t) => [t, { approval_mode: 'approve' }])) }]);
    }
    keep.mcp_servers = Object.fromEntries(servers);
  }
  if (started) {
    // the adapter reads both ways to write a table
    for (const key of Object.keys(keep)) if (/^sandbox_workspace_write\b/.test(key)) delete keep[key];
    keep.sandbox_workspace_write = { network_access: false, writable_roots: [] };
  }
  return JSON.stringify({ ...keep, approvals_reviewer: 'user' });
}

/** Windows takes 32,767 characters for all of one variable */
const MAX_SKILL_RULES = 16_000;

/** `{'skills.config': x}` as `{skills: {config: x}}`: the adapter takes both, and the first over the second. */
function withTables(config: Record<string, unknown>, ...tables: string[]): Record<string, unknown> {
  const out = { ...config };
  for (const [key, value] of Object.entries(config)) {
    const [table, ...rest] = key.split('.');
    if (rest.length !== 1 || !tables.includes(table)) continue;
    delete out[key];
    out[table] = { ...(isObject(out[table]) ? out[table] : {}), [rest[0]]: value };
  }
  return out;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function parsed(config: string | undefined): Record<string, unknown> | undefined {
  try {
    const base: unknown = config ? JSON.parse(config) : undefined;
    return isObject(base) ? base : undefined;
  } catch {
    return undefined; // not JSON: nothing in it to keep
  }
}

/**
 * What a folder's own Codex settings mean for a session in it (`folder-settings.ts`).
 * Asked at EVERY start, whoever starts it, so a card switched to Codex, a reopened one
 * and one a PM started all go through here.
 */
export function codexFolder(answers: FolderAnswers, env: NodeJS.ProcessEnv = process.env): AcpFolderLook {
  const say = (cwd: string, look: CodexFolder): AcpFolder => {
    const brief = readFirstWords(look.readFirst);
    // the adapter has a model name a session, in a thread that does not take the skills' rules
    const name = look.skillsOut && (path.basename(cwd) || cwd);
    return { settings: look, ...(brief ? { brief } : {}), ...(name ? { name } : {}), ...(look.ask ? { ask: look.ask } : {}) };
  };
  return {
    before: (cwd) =>
      startsAt(cwd, env) === 'plain'
        ? undefined
        : lookAtFolder(cwd, { answers, inherited: parsed(process.env.CODEX_CONFIG)?.projects, env }).then((look) => say(cwd, look)),
    // nobody looked before this start, so what is there is left out
    without: (cwd) => say(cwd, startsAt(cwd, env) === 'plain' ? { projects: {}, readFirst: [] } : unread(cwd)),
  };
}

/**
 * The card's autonomy modes in Codex's `mode` ids (the same four in 2.2.2 and 2.18.0):
 *
 *   read-only          "Requires approval to edit files and access the internet."
 *   workspace-write    "Edit workspace files; ask before writing outside the
 *                       workspace or accessing the network."
 *   agent              "Auto review" — Codex's DEFAULT: "Only ask for actions
 *                       detected as potentially unsafe"
 *   agent-full-access  "Unrestricted access to the internet and any file on
 *                       your computer"
 *
 * `agent` IS IN NO SLOT, ON PURPOSE (the owner's call, #1290). Measured in
 * #1285: in `agent` a hidden "Guardian review" model approved an MCP call
 * without asking anyone and spent 7,262 tokens no usage number shows. The
 * approval bar is the product, so every mode here routes Codex's approvals to
 * the user — and full-auto, the one place the user has asked for no
 * approvals, uses `agent-full-access`, which has no hidden approver either.
 *
 * Ask and auto-edit share `workspace-write`: Codex has three modes that are not
 * `agent` for our four. The engine's readback keeps the card's own choice when
 * two map to one (`AcpSession.modeEvent`).
 */
export const CODEX_MODE_MAP: Record<AutonomyMode, string> = {
  ask: 'workspace-write',
  plan: 'read-only',
  'auto-edit': 'workspace-write',
  'full-auto': 'agent-full-access',
};

/**
 * ...and for a session a PM started (issue 2430): BY WHAT A MODE LETS THROUGH, since
 * nobody sits in front of one. What Claude does in these modes without asking is
 * the measure: read-only commands in all, and file edits in auto-edit. Measured in
 * `spike/findings/2343-other-ais.md`.
 *
 * Plan and ask are `read-only`, where Codex asks before it writes: `workspace-write`
 * edits, and runs every command that stays inside the folder and off the network.
 *
 * AUTO-EDIT TAKES THOSE COMMANDS WITH THE EDITS (the owner's call, 2026-12-30). A
 * commit, a push and the internet are a question in it too: the sandbox keeps `.git`
 * and the network closed.
 */
export const CODEX_STARTED_MODE_MAP: Record<AutonomyMode, string> = {
  plan: 'read-only',
  ask: 'read-only',
  'auto-edit': 'workspace-write',
  'full-auto': 'agent-full-access',
};

/**
 * `npx`'s absolute path at spawn time. Registration already checked it is
 * there (`bootstrap.ts`); if it has gone since, the spawn fails with a named
 * error, as Claude's does. Never the bare name: a PATH-relative `.cmd` with the
 * cwd set to the user's project is S-01's planted-binary footgun, and a bare
 * `npx.cmd` was measured to break the shim's `%~dp0` besides (#1285 Q1).
 */
export function codexCommand(): string {
  const npx = npxPath();
  if (!npx) {
    throw new AiReasonError('npx not found on PATH — Codex runs its ACP adapter through npx (Node.js)', aiReason('npx-missing'));
  }
  return npx;
}

/**
 * Register Codex at startup? (`bootstrap.ts`.) Only on a real launch — never in
 * a fake-provider e2e run, which must stay hermetic — and only when `npx` is on
 * PATH, since that is what runs the adapter (it installs itself on first use).
 *
 * A PATH SCAN AND NOTHING ELSE: no child process, no network, nothing that can
 * slow or block startup. Whether Codex is installed and logged in is the
 * detection runner's question (#1291), asked after first paint. Codex is
 * registered AFTER Claude, so Claude stays the default AI and nothing about a
 * Claude session changes.
 */
export function shouldRegisterCodex(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.SWITCHBOARD_FAKE_PROVIDER) return false;
  try {
    return npxPath(env.PATH ?? '') !== null;
  } catch {
    return false;
  }
}

/**
 * The first start of a new version downloads it: 173 MB (issue 2155). Twenty
 * minutes is that at 1.2 Mbit/s; after it, it is a hang. The line does not claim
 * a download is running, because nothing here can see one.
 */
export const CODEX_FIRST_RUN: AcpFirstRun = {
  waitMs: 20 * 60_000,
  noticeAfterMs: 10_000,
  notice:
    'Codex is still starting. The first time, and after an update of switchboard.ai that brings a newer Codex, it is downloaded first (about 175 MB). On a slow line that takes several minutes. What you send now waits until Codex is ready.',
};

const createEngine = (answers: FolderAnswers, env?: NodeJS.ProcessEnv) => createAcpProvider({
  id: CODEX_PROVIDER_ID,
  displayName: 'Codex',
  command: codexCommand,
  args: ['-y', '-p', CODEX_ACP_PACKAGE, '-p', CODEX_PACKAGE, 'codex-acp'],
  env: (ourServer, folder, started) => ({
    CODEX_CONFIG: codexConfig(process.env.CODEX_CONFIG, ourServer, folder as CodexFolder | undefined, started),
    CODEX_PATH: undefined,
  }),
  folder: codexFolder(answers, env),
  privateServerName: true,
  modeMap: CODEX_MODE_MAP,
  startedModeMap: CODEX_STARTED_MODE_MAP,
  firstRun: CODEX_FIRST_RUN,
  authMethodId: 'chat-gpt',
  version: CODEX_ACP_VERSION,
  // the 5-hour and weekly windows, from `codex app-server` (one zero-token
  // call, cached 60 s, fail-open): what ACP carries only as `/status` text
  limits: createLimitsReader(),
  startOffers: createCodexModelsReader(),
  // MEASURED (#1285 Q7): Codex reads `AGENTS.md`, and never `CLAUDE.md`
  instructionFiles: ['AGENTS.md'],
});
const engine = createEngine(folderDecisions);

/**
 * NO PRICE (#1288's rule: "show whatever the AI reports"). The owner's Codex is
 * a ChatGPT plan, not per-token billing, and Codex reports no cost; a figure
 * here would be one nobody reported. Tokens and the plan windows still show.
 */
const codexUsage: UsageCapability = { estimateCostUsd: () => undefined };

/**
 * DETECTION IS CODEX'S OWN, NOT THE ENGINE'S PATH SCAN (#1291's rebase step).
 * The engine's default scans for the command it runs, which for Codex is
 * `npx` — so it would report Codex "installed" on every machine with Node.
 * `detectCodex` asks for the `codex` CLI itself, its `--version`, and its
 * sign-in (`account/read`, zero tokens), and honours the runner's 5 s signal:
 * a slow probe is killed and answers `unknown`. "Log in" stays the engine's:
 * a standalone `authenticate` with `chat-gpt`, Codex's own browser sign-in.
 * `runsVersion` is the pinned Codex, which is what sessions run whatever the
 * installed CLI's version is (issue 2155).
 */
const codexDetect: DetectCapability = {
  ...engine.capabilities?.detect,
  detect: async (signal) => ({ ...(await detectCodex(signal)), runsVersion: CODEX_RUNS_VERSION }),
};

/**
 * A Codex adapter of its own — its own engine, so its own (empty) memory of
 * conversations. The app registers ONE (`codexAdapter`); `check:codex` builds a
 * second for its resume leg, which is how it stands in for an app restart
 * (#1317): nothing the first one remembered can reach the second.
 */
export function createCodexAdapter(answers: FolderAnswers = folderDecisions, env?: NodeJS.ProcessEnv): typeof engine {
  return asCodex(createEngine(answers, env));
}

/** The engine with Codex's own usage and detection over it — one place. */
function asCodex(e: typeof engine): typeof engine {
  return { ...e, capabilities: { ...e.capabilities, usage: codexUsage, detect: codexDetect } };
}

export const codexAdapter: typeof engine = asCodex(engine);
