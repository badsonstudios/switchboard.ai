// The stream-json fake ADAPTER (P2-E18-04) — pairs with `fake-stream-cli.ts`,
// which is the program it spawns.
//
// Registered under the same 'claude-code' id the UI uses, replacing the real
// adapter in test mode only, exactly as `fake.ts` does for the PTY. The two
// fakes are siblings and neither knows about the other: `SWITCHBOARD_FAKE_PROVIDER=1`
// still selects the PTY fake and its 98 e2e tests are untouched by this file.
import fs from 'fs';
import path from 'path';
import { ProviderAdapter, SpawnOptions, SpawnRecipe } from '../extensibility/contributions';
import { SlashCommand } from '../../shared/slash-commands';
import { conversationExists } from '../transcripts/paths';
import { locateFiledConversation } from '../transcripts/locate';
import { ensureFolderTrusted } from '../sessions/trust';
import { appendSystemPrompt, claudeProjectsRoot, readAiTitle, writeSessionSettings } from './claude';
import { claudeEvents } from './claude-events';
import { readClaudeTranscriptEntry } from './claude-transcript';
import { claudeControls } from './claude-controls';
import { claudeSurfaces } from './claude-surfaces';
import { TRUST_QUESTION, claudeFolders, folderArgs, folderFor, lookBefore, readTrust } from './claude-folder-settings';
import { runCapture } from '../transport/run-capture';

/**
 * The compiled fake CLI.
 *
 * It is a rollup ENTRY, so it always lands in `out/main/`. This module,
 * however, is not: it is imported by `bootstrap.ts` and rollup is free to place
 * it in `out/main/chunks/`, which is exactly where it went the first time —
 * making `join(__dirname, 'fake-stream-cli.js')` point one directory too deep.
 * That failed as a 15 s spawn timeout rather than an error, because a child
 * that cannot resolve its script dies on stderr while we wait for stdout.
 *
 * So: try the candidates, and throw a NAMED error if none exists. A wrong path
 * must fail as a wrong path.
 */
export function fakeStreamCliPath(): string {
  const candidates = [
    path.join(__dirname, 'fake-stream-cli.js'), // unbundled / same dir
    path.join(__dirname, '..', 'fake-stream-cli.js'), // bundled into chunks/
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error(
      `fake-stream-cli.js not found (looked in: ${candidates.join(', ')}). ` +
        `Run \`npm run build\` — the fake stream provider needs the compiled CLI.`
    );
  }
  return found;
}

export const fakeStreamAdapter: ProviderAdapter = {
  manifest: {
    id: 'claude-code',
    displayName: 'Fake stream (test)',
    version: '0.0.0',
    capabilities: ['sessions.spawn', 'sessions.resume', 'settings.inject', 'slash-commands.list'],
  },

  // Same capabilities as the PTY fake, and for the same reason (P2-E15-01): a
  // capability-less fake would quietly delete half the harness and prove
  // nothing about the seam.
  capabilities: {
    // the REAL reader (#1303): the fake writes Claude's JSONL, so a resumed
    // e2e card replays through the same seam the real one does
    transcripts: { projectsRoot: claudeProjectsRoot, readEntry: readClaudeTranscriptEntry },
    // it stands in for Claude Code, so it declares Claude's convention (#1295)
    instructionFiles: ['CLAUDE.md'],
    // The REAL translator (#1286): the fake replays Claude's own frames, so
    // every e2e on it drives them through the seam the real CLI uses.
    events: claudeEvents,
    // …and the REAL controls (#1287), for the same reason: the fake answers
    // Claude's control frames, so every e2e drives the frames the real CLI gets.
    controls: claudeControls,
    titles: { titleFrom: readAiTitle },
    hooks: { settingsFor: (sessionId, host) => host.buildHookSettings(sessionId) },
    resume: {
      fromAnyFolder: true,
      // the host's root, like the real adapter (#432)
      canResume: ({ projectsRoot, folder, nativeSessionId }) =>
        conversationExists(projectsRoot, folder, nativeSessionId),
      // the real adapter's by-id lookup (#1664), so the e2e drives it
      locate: ({ projectsRoot, nativeSessionId }) =>
        locateFiledConversation(projectsRoot, nativeSessionId)?.folder ?? null,
    },
    trust: { ensureTrusted: (folder) => ensureFolderTrusted(folder) },
    // ⚠️ `fork` IS DELIBERATELY ABSENT — the same single exception the PTY fake
    // makes, for the same reason (P2-E11-12, #801). See the note there. The
    // absence IS the gate: every adapter registers under `claude-code`, so
    // nothing else distinguishes a fake from the real CLI here.
    //
    // Claude's per-AI surfaces, the real ones (#1288): the fake changes how a
    // session is hosted, not what its price list, preflight, labeler, MCP list
    // or command files are — so the e2e suite keeps exercising that code.
    ...claudeSurfaces,
    // E40 item 10 (#1293): the fake is always installed (it ships in `out/`),
    // so detection answers for it the way the fake ACP agent's does — and
    // never reads the real PATH, where a developer's own `claude` would make
    // the status bar's list of AIs depend on the machine running the suite.
    detect: {
      detect: () => Promise.resolve({ installed: true, version: '0.0.0', login: 'logged-in' as const }),
    },
  },

  // The FALLBACK list — what the composer offers before the CLI has spoken.
  // In stream mode the live list arrives on `system:init.slash_commands`
  // (P2-E18-09) and replaces this entirely, which is only observable because
  // `curated-only` is deliberately NOT in the fake's `init`.
  //
  // That entry is the whole reason this test can exist. Without it the fallback
  // was a strict SUBSET of the advertised list, so "replaced" and "merged"
  // produced identical popups and no test could tell them apart — the same
  // hole as #153, where the fake ignored the requested transport and made
  // switching untestable in principle. A fake that cannot say "no" cannot test
  // the request.
  //
  // `usage` is in the fallback ON PURPOSE (#163). Dan's report was that typing
  // `/usage` as the FIRST thing in a Direct session did nothing — and the first
  // thing in a session is exactly when the CLI has not spoken yet and the
  // fallback is all there is. Without it in this list the popup never opens for
  // `/usage`, Enter submits by the ordinary path, and the e2e passes without
  // ever reaching the code that was broken.
  slashCommands(): SlashCommand[] {
    return [
      { name: 'clear', description: 'Clear conversation history', source: 'builtin' },
      { name: 'compact', description: 'Summarize the conversation', source: 'builtin' },
      { name: 'curated-only', description: 'Only in the curated list', source: 'builtin' },
      { name: 'usage', description: 'Show subscription usage', source: 'builtin' },
    ];
  },

  /**
   * Build the stream recipe UNCONDITIONALLY, exactly as the real adapter does.
   *
   * ⚠️ THE BRANCH THIS USED TO HAVE WAS A LIVE HAZARD WHEN #952 FLIPPED
   * `DEFAULT_TRANSPORT`, and it is worth knowing why it was ever there.
   *
   * It read `if (options.transport !== 'stream')` and returned a bare
   * `cmd.exe` / `sh` with NO stream flags and NO `transport` field — the PTY
   * fake's recipe. That existed for a good reason at the time: the first version
   * always returned a stream recipe, so no test could exercise SWITCHING, the
   * fake ignored the very setting #149 added, and the feature shipped unusable
   * (#153). A fake that cannot say "no" to a request cannot test the request.
   *
   * There is nothing left to say no TO, and the branch stopped being inert the
   * moment an absent `transport` started meaning `'stream'`: `SessionManager`
   * resolves `recipe.transport ?? DEFAULT_TRANSPORT`, so that shell would be
   * handed to `StreamService` and have NDJSON pumped at it — a session that hangs
   * with no error, which is the #164 failure the real adapter was hardened
   * against in this same item. The fake has to mirror that hardening or the
   * hardening is untested by the suite that runs on it.
   */
  buildSpawn(options: SpawnOptions): SpawnRecipe {
    // `--settings`, exactly as the real adapter builds it (#313).
    //
    // The fake declared the `hooks` capability from the day it was written, so
    // a token was minted and a settings file's worth of hook config was built
    // for every Direct session — and then thrown away, because this recipe
    // never passed it on. The child therefore had no way to reach the hook
    // listener, and "can a Direct session fire a hook Notification?" was
    // unanswerable in principle rather than merely untested (the same hole as
    // the ignored transport in #153). The real adapter has always passed it;
    // a fake that drops it is a fake that hides a bug.
    const args = [fakeStreamCliPath()];
    if (options.settings && Object.keys(options.settings).length > 0) {
      args.push('--settings', writeSessionSettings(options.stateDir, options.sessionId, options.settings));
    }
    // `--resume`, exactly as the real adapter passes it (#404). Dropped until
    // #404, which made the whole resume path — persisted id, `canResume`,
    // `start-plan` — invisible to every e2e on this fake: the same "a fake
    // that cannot say no cannot test the request" hole as the ignored
    // transport above, on the flag next to it.
    if (options.resumeSessionId) args.push('--resume', options.resumeSessionId);
    // the real adapter's own flag and file (issue 2145), so a spec can see that
    // a session has them on a start and on a resume
    if (options.appendSystemPrompt) args.push(...appendSystemPrompt(options, options.appendSystemPrompt, []));
    // the real adapter's look at the project's own settings, and what it makes of it
    const folder = folderFor(claudeFolders, options.cwd, options.looked);
    args.push(...folderArgs(folder.way, []));
    return {
      // process.execPath in the main process IS the Electron binary; with
      // ELECTRON_RUN_AS_NODE it runs plain Node, which is how the four
      // done-when checks already run (`scripts/run-electron-node.js`).
      command: process.execPath,
      args,
      env: {
        // Set DELIBERATELY, and it survives the S-01 scrub because `buildEnv`
        // applies explicit deltas AFTER deleting the inherited landmines. That
        // ordering is what makes "never leak it, but let a caller mean it"
        // expressible at all — see `transport/env.ts`.
        ELECTRON_RUN_AS_NODE: '1',
        ELECTRON_NO_ATTACH_CONSOLE: undefined,
      },
      transport: 'stream',
      ...(folder.ask ? { folderSettings: folder.ask } : {}),
      ...(folder.accept ? { acceptFolder: folder.accept } : {}),
    };
  },

  lookBefore: (cwd) => {
    // the same question, put to the stand-in and never to a `claude` on this machine
    claudeFolders.asks = async (at) => {
      const got = await runCapture(process.execPath, [fakeStreamCliPath(), ...TRUST_QUESTION], { cwd: at, env: { ELECTRON_RUN_AS_NODE: '1' } });
      return got.code === 0 ? readTrust(got.stdout) : undefined;
    };
    return lookBefore(claudeFolders, cwd);
  },
};
