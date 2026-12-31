// Which strings may name Claude or Anthropic (#1316).
//
// WHY THIS FILE EXISTS
// --------------------
// E40 made the app host more than one AI, and the words did not follow: the
// Stop button said "Stop Claude" on a Codex card, the status dot said
// "Anthropic: all systems operational" whatever the default AI was, and the
// mode chip described Claude Code's `acceptEdits` to a session that had never
// heard of it. Each was fixed by saying the AI's own name, or a sentence that
// is true of any AI.
//
// What is left below is the ALLOW-LIST: strings that are genuinely about
// Claude, each with its reason. Genuinely about Claude means one of two
// things: it is only ever shown when the AI is Claude, or it is a statement
// about Claude Code itself that stays true whoever reads it. It is a
// list on purpose. A new string that names Claude fails this test until
// somebody adds it here and writes down why it is about Claude, which is
// the decision that went unmade the first time. An entry whose string stops
// naming Claude fails too, so the list never claims more than is true.
//
// If the string is shown for every AI, do not add it: say `{ai}` (the session's
// AI, from the catalog) or write the AI-neutral sentence.
import { describe, it, expect } from 'vitest';
import en from './locales/en.json';

/** Every leaf string in the resource tree, with the dotted key that found it. */
function leaves(node: unknown, path: string[] = []): Array<[string, string]> {
  if (typeof node === 'string') return [[path.join('.'), node]];
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => leaves(v, [...path, k]));
}

const NAMES_CLAUDE = /claude|anthropic/i;

/** key → why this string is about Claude, whoever reads it. */
const ALLOWED: Readonly<Record<string, string>> = {
  // A start command is a slash command, which only Claude Code has (issue 2344)
  'pmRules.hint.workerAiCommand': 'a start command is a command of Claude Code, whichever AI is chosen',
  // A fact about the fork feature (the `fork` provider capability, which only
  // Claude declares).
  'titlebar.forkHint': 'says forking relies on undocumented Claude Code behaviour, which is true for any reader',
  // The autonomy tooltip's Claude half: added only when the AI is Claude
  // (`autonomyTooltip`'s `claude` argument).
  'autonomy.claude.ask': 'shown only when the AI is Claude',
  'autonomy.claude.plan': 'shown only when the AI is Claude',
  'autonomy.claude.auto-edit': 'shown only when the AI is Claude',
  'autonomy.claude.full-auto': 'shown only when the AI is Claude',
  'autonomy.claude.session': 'shown only when the AI is Claude',
  // Preflight: only Claude declares a `preflight` check (claude-surfaces.ts),
  // so the banner and the fallback version line are only ever Claude's.
  'preflight.missingCli': "Claude's own preflight check; the install command is Claude Code's",
  'preflight.version': "the fallback for Claude's preflight version, before the AIs list arrives",
  // Context meter: `autoCompactAt` is only ever set from Claude's context
  // report; the ACP engine reports null.
  'contextMeter.hoverCompacts': "auto-compact threshold comes from Claude's context report only",
  // Who stopped a turn (issue 1706): "another session" and "Claude Code" come
  // only from Claude Code's own `Interrupt` hook, so only a Claude card shows them.
  'feedView.stopped.claude-code': "only Claude Code's Interrupt hook says Claude Code stopped a turn",
  'feedView.stopped.hint.session': "only Claude Code's Interrupt hook says another session stopped a turn",
  'feedView.stopped.hint.claude-code': "only Claude Code's Interrupt hook says Claude Code stopped a turn",
  'status.stoppedBy.claude-code': "only Claude Code's Interrupt hook says Claude Code stopped a turn",
  // A notice Claude Code sent about the conversation (issue 1660): a
  // `cli-notice` line is made only by Claude's translator
  // (`providers/claude-cli-notices.ts`), so only a Claude card shows one.
  'feedView.cliNotice.label': "a cli-notice line is only ever made from Claude Code's own frame",
  'feedView.cliNotice.historyNotLoaded.hint': "a cli-notice line is only ever made from Claude Code's own frame",
  // Issues 2006 and 2015: the same line, two more kinds, both made only by
  // Claude's translator (`claude-cli-notices.ts`, `claude-auto-mode-blocks.ts`).
  'feedView.cliNotice.autocompactThrashing.hint': "a cli-notice line is only ever made from Claude Code's own frame",
  'feedView.cliNotice.autoModeBlocked.title': "a cli-notice line is only ever made from Claude Code's own frame",
  'feedView.cliNotice.autoModeBlocked.where': "a cli-notice line is only ever made from Claude Code's own frame",
  'feedView.cliNotice.autoModeBlocked.hint': "a cli-notice line is only ever made from Claude Code's own frame",
  // Issue 2191: words somebody may TYPE in Settings' search box to find these
  // two settings. Never shown, and Codex and Gemini are beside it.
  'settingsSearch.words.ais': 'a word to search by, never shown; the other AIs are in it too',
  'settingsSearch.words.ais-default': 'a word to search by, never shown; the other AIs are in it too',
  // Skills: Claude's `commandFiles` capability and its `.claude/skills` layout.
  'feedView.completion.misplacedSkills': "Claude Code's skills folder layout",
  // Issue 1662: shown only for an AI whose `commandFiles` declares
  // `mcpSkillsInLiveList`, which only Claude's does; it is about Claude Code's
  // own advertised list
  'feedView.completion.mcpSkillsLater': "only Claude's commandFiles declares MCP server skills",
  // Status bar total, billed to an API key (issue 1932): only Claude Code reports one (issue 1920).
  'statusbar.usageApiKeyTitle': 'shown only when a session Claude Code reports an API key on is in the total (issue 1920)',
  // Prompt cache countdown (#1613): the fact is read from Claude's transcript
  // only (the transcript watcher is Claude's), so the card shows these only on
  // a Claude session; the setting's blurb says exactly that.
  'cacheCountdown.warmTitle': "the cache fact comes only from Claude's transcript usage records",
  'cacheCountdown.coldTitle': "the cache fact comes only from Claude's transcript usage records",
  'cacheCountdown.settingBlurb': "describes Claude's prompt cache, and says the countdown is Claude-only",
  // MCP Manager: everything past "unsupported" needs Claude's `mcpManager`
  // capability (an AI without one sees `mcp.unsupported`, which is neutral).
  // In a folder shared with a Claude session the rows ARE Claude Code's
  // config, whichever session opened the dialog, so the words stay true.
  'mcp.healthUnavailable': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.configuredOnly': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.whyConfiguredOnly.not-stream': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.cliNote': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.signInTitle': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.signOutTitle': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.signInStarted': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.signInAlready': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.signInNoUrl': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.signInOpenFailed': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.signedOut': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.signInTimedOut': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.control.notStream': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.readOnlyWhy': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.approvalsReset': "MCP Manager rows exist only for Claude's `mcpManager`",
  // A project's own settings for an AI: the Settings part lists Codex's and Claude's.
  'folderSettings.title': 'names both AIs whose project settings are asked about',
  'folderSettings.blurb': "names both AIs, their files, and that Claude Code keeps a yes for Claude's itself",
  'folderSettings.claude.decideThere': "shown only for a project's Claude settings",
  'folderSettings.claude.update': "shown only for a project's Claude settings",
  'folderSettings.claude.yesIsFor': "shown only for a project's Claude settings",
  'folderSettings.claude.project': "shown only for a project's Claude settings",
  'settingsSearch.words.codex-folders': "search words: the name of the project's Claude settings folder",
  'mcp.scope.builtin': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.error.noCli': "MCP Manager writes run `claude mcp`",
  'mcp.error.timeout': "MCP Manager writes run `claude mcp`",
  'mcp.reconnect.restart-required': "MCP Manager rows exist only for Claude's `mcpManager`",
  'mcp.form.error.double-quote': "the add form builds a `claude mcp add` command line",
  'mcp.form.error.double-quote-old-cli': "the add form's command-line route is `claude mcp add`, for an older Claude Code",
  'mcp.form.error.looks-like-a-flag': "the add form builds a `claude mcp add` command line",
  // Suggest my next prompt (#1635): only Claude declares the `promptSuggestions`
  // control, so the switch only ever acts on Claude Code sessions, and the
  // blurb's cost is Claude Code's own extra request.
  'promptSuggestions.toggle': 'the suggestion is Claude Code\'s own; no other AI declares the control',
  'promptSuggestions.blurb': 'the extra request it describes is Claude Code\'s own; no other AI declares the control',
  // Remote Control (#1782): shown only for a session whose AI declares the
  // `remoteControl` control, which only Claude's does, and it is the Claude
  // app and claude.ai the session becomes reachable from.
  'remoteControl.menuHint': 'shown only when the AI declares `remoteControl` (Claude only)',
  'remoteControl.menuCopyLinkHint': 'shown only when the AI declares `remoteControl` (Claude only)',
  'remoteControl.badgeOn': 'shown only when the AI declares `remoteControl` (Claude only)',
  'remoteControlAuto.toggle': 'a Settings switch about Claude Code sessions only: no other AI declares `remoteControl`',
  'remoteControlAuto.blurb': 'a Settings switch about Claude Code sessions only: no other AI declares `remoteControl`',
  // Issue 1920: the "Billing an API key" badge draws only from an `api-key`
  // event, which only Claude's translator sends (Claude Code's
  // `system:init.apiKeySource`), and the whole point is "not your Claude
  // subscription". The setting is about that badge alone.
  'apiKeyBadge.from.envVar': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.from.helper': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.from.consoleLogin': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.from.other': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.fix.envVar': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.fix.helper': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.fix.consoleLogin': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.fix.other': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.footnote': 'shown only for a session Claude Code reports an API key on (issue 1920)',
  'apiKeyBadge.setting.toggle': 'a Settings switch for the badge above, which only Claude Code sessions can show',
  'apiKeyBadge.setting.blurb': 'a Settings switch for the badge above, which only Claude Code sessions can show',
  // Issue 1793: the "Fast mode" badge draws only from a `fast-mode` event,
  // which only Claude's translator sends (Claude Code's `fast_mode_state`),
  // and its cost is the Claude subscription's usage credits.
  'fastModeBadge.on': 'shown only for a session Claude Code reports fast mode on for (issue 1793)',
  'fastModeBadge.footnote': 'shown only for a session Claude Code reports fast mode on for (issue 1793)',
  // Extra command-line options (issue 1651): the setting is Claude Code's argv
  // and nothing else's (main passes it only when the AI is `claude-code`), the
  // per-session box shows only when new sessions start on Claude, and the ended
  // card's lines need an exit that carries those options, which only a Claude
  // session's can.
  // Settings > PM sessions (issue 2143): a PM session and its worker sessions
  // run on Claude Code whatever the default AI is, so the models are Claude's.
  'pmRules.problem.settings-command': "it is Claude's own command",
  // A PM on another AI (issue 2345): what is Claude's own, said where that is not Claude
  'pmAi.lack.no-remote-control': 'Remote Control is opened in the Claude app, and the sentence says that this AI has none',
  'pmAi.model': "the PM's model in Settings is one of Claude's, and the sentence is only shown for another AI",
  'pmSettings.models.pmBlurb': "the model in Settings is one of Claude's, and it says what holds for the other AIs",
  // The way out by the PM's mode: only Claude takes a mode at the start alone
  'asleep.bodyHeld': 'when a mode is taken is a fact about Claude, beside an {ai} that is another one',
  'asleep.bodyHeldPmLoose': 'when a mode is taken is a fact about Claude, beside an {ai} that is another one',
  'grid.notStartedPmStricter': 'when a mode is taken is a fact about Claude, beside an {ai} that is another one',
  'grid.notStartedPmLoose': 'when a mode is taken is a fact about Claude, beside an {ai} that is another one',
  'workerNotice.held': 'when a mode is taken is a fact about Claude, beside an {ai} that is another one',
  'workerNotice.heldPmLoose': 'when a mode is taken is a fact about Claude, beside an {ai} that is another one',
  'pmSettings.modelDefault': 'the model lists on that page are Claude’s; another AI has a line of its own (workerAi.modelDefault)',
  'pmSettings.unlisted': 'the model lists on that page are Claude’s; another AI has a line of its own (workerAi.unlisted)',
  'pmSettings.models.asking': 'only a running Claude session is asked for the list',
  'pmSettings.models.none': 'only a running Claude session is asked for the list',
  'claudeExtraArgs.title': "the setting is Claude Code's command line only",
  'claudeExtraArgs.blurb': "the setting is Claude Code's command line only",
  'claudeExtraArgs.label': "the setting is Claude Code's command line only",
  'claudeExtraArgs.saved': "the setting is Claude Code's command line only",
  'claudeExtraArgs.savedNone': "the setting is Claude Code's command line only",
  'claudeExtraArgs.reason.badName': "a statement about Claude Code's option names",
  'claudeExtraArgs.reason.exits': 'a statement about what those Claude Code options do',
  'claudeExtraArgs.forSession': 'the new-session box shows it only when new sessions start on Claude',
  'claudeExtraArgs.forSessionLabel': 'the new-session box shows it only when new sessions start on Claude',
  'grid.exitExtraArgs': "needs an exit carrying extra options, which only a Claude Code session's does",
  'grid.exitRefusedExtraArg': "needs an exit carrying extra options, which only a Claude Code session's does",
  'grid.exitRefusedExtraArgDropped': "needs an exit carrying extra options, which only a Claude Code session's does",
};

const NAMING = leaves(en).filter(([, v]) => NAMES_CLAUDE.test(v));

describe('only strings about Claude name Claude (#1316)', () => {
  it('finds strings to check at all', () => {
    expect(leaves(en).length).toBeGreaterThan(100);
  });

  it('every string naming Claude or Anthropic is on the allow-list', () => {
    const unlisted = NAMING.map(([k]) => k).filter((k) => !(k in ALLOWED));
    // On failure: say the AI's name with `{ai}`, write a sentence true of any
    // AI, or — only if no other AI can ever see it — add it above with why.
    expect(unlisted).toEqual([]);
  });

  it('every allow-listed key still exists and still names Claude', () => {
    const naming = new Set(NAMING.map(([k]) => k));
    expect(Object.keys(ALLOWED).filter((k) => !naming.has(k))).toEqual([]);
  });

  it('the words #1316 was filed about are AI-neutral or take the AI by name', () => {
    expect(en.feedView.stop).toContain('{ai}');
    expect(en.feedView.workingStrip).toContain('{ai}');
    for (const v of Object.values(en.health.state)) expect(v).toContain('{name}');
    expect(en.health.settingHint).not.toMatch(NAMES_CLAUDE);
    expect(en.settings.providerStatus).not.toMatch(NAMES_CLAUDE);
  });
});
