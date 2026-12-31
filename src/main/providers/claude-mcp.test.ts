// P2-E11-03: the `mcp` capability and `--mcp-config`.
//
// A separate file from `claude.test.ts` because the load-bearing assertions
// here are NEGATIVE ones, and they deserve to be findable. #762's lesson was
// that a mutation set only measures the mutations you thought of; the ones
// worth thinking of on this item are the mutations that make the bus work
// perfectly while quietly costing the user their own MCP servers, or that
// change what a bus-less session spawns with.
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import {
  AUTONOMY_PERMISSION_MODE,
  claudeAdapter,
  resetCliPathCache,
  writeSessionMcpConfig,
} from './claude';
import { CONTAINED_ARGS } from './claude-oneshot';
import type { McpAttachmentHost, SpawnOptions } from '../extensibility/contributions';
import { TOOLS } from '../bus/bus-tools';

/**
 * Where each exempt file lives, relative to this one. Explicit rather than
 * searched: an entry added without a home fails the allowlist test, which is
 * the friction wanted — the question "should this file really be exempt?" is
 * worth asking once per entry, by hand.
 */
const EXEMPT_HOME: Record<string, string> = {
  'mcp-attach-check.ts': '../bus',
  'claude-oneshot.ts': '.',
};

let tmp: string;
let origPath: string | undefined;
beforeEach(() => {
  tmp = tempDir('sb-claude-mcp-');
  origPath = process.env.PATH;
  resetCliPathCache();
});
afterEach(() => {
  if (origPath === undefined) delete process.env.PATH;
  else process.env.PATH = origPath;
  cleanupTempDirs();
});

function withCliOnPath(): string {
  const name = process.platform === 'win32' ? 'claude.cmd' : 'claude';
  const cli = path.join(tmp, name);
  fs.writeFileSync(cli, 'stub');
  process.env.PATH = tmp + path.delimiter + (process.env.PATH ?? '');
  return cli;
}

const LAUNCH = {
  command: 'C:\\electron.exe',
  args: ['bus-server.js', '--session', 's1', '--pipe', 'P', '--token-file', 'T'],
  env: { ELECTRON_RUN_AS_NODE: '1' },
};

/** A bus that answers with `launch`, and records who was asked about. */
function bus(launch: typeof LAUNCH | null): McpAttachmentHost & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    attachSession: (id) => {
      asked.push(id);
      return launch;
    },
    releaseSession: () => {},
  };
}

/**
 * Every combination a real spawn can present.
 *
 * The negatives below are only worth something if they hold across all of them:
 * a guard that only fires on the bare path is a guard the stream path walks
 * straight past, and the stream path is the default transport.
 */
const MATRIX: { label: string; opts: Partial<SpawnOptions> }[] = [
  { label: 'bare', opts: {} },
  { label: 'stream', opts: { transport: 'stream' } },
  { label: 'resume', opts: { resumeSessionId: 'native-1' } },
  { label: 'settings', opts: { settings: { model: 'x' } } },
  { label: 'full-auto', opts: { autonomy: 'full-auto' } },
  // §5.5 Level 3 (P2-E11-12). In the matrix rather than in a test of its own so
  // the fork argv is pinned by the SAME literal-expectation machinery as
  // everything else — a fork that quietly gained or lost a flag would otherwise
  // only be caught by the feature's own tests, which are the ones most likely to
  // be edited alongside the change that broke it.
  {
    label: 'fork',
    opts: {
      resumeSessionId: 'native-1',
      forkSession: true,
      forkSessionId: '9eba5fec-dc28-47f9-b032-21b76ab84673',
    },
  },
  {
    label: 'everything',
    opts: {
      transport: 'stream',
      resumeSessionId: 'n',
      autonomy: 'plan',
      settings: { model: 'x' },
    },
  },
];

describe('claudeAdapter.capabilities.mcp (P2-E11-03)', () => {
  it('is declared at all — it was deliberately absent until this item', () => {
    expect(claudeAdapter.capabilities?.mcp).toBeDefined();
  });

  it('shapes the host launch into the config schema the CLI was MEASURED on', () => {
    // `spike/probes/760/probe-attach.mjs` wrote exactly this object and the CLI
    // answered `mcp_status` with our server connected, our serverInfo and our
    // tools. Not read off `--help`.
    const cfg = claudeAdapter.capabilities!.mcp!.configFor('s1', bus(LAUNCH)) as {
      mcpServers: Record<string, Record<string, unknown>>;
    };
    expect(Object.keys(cfg.mcpServers)).toEqual(['switchboard']);
    const entry = cfg.mcpServers.switchboard;
    expect(entry.type).toBe('stdio');
    expect(entry.command).toBe(LAUNCH.command);
    expect(entry.args).toEqual(LAUNCH.args);
    // Load-bearing, and the easiest thing in this diff to delete by accident:
    // the bus server is a rollup entry that in a packaged build lives inside
    // `app.asar`, and only Electron-as-node can read it there (#762 measured
    // plain node failing with MODULE_NOT_FOUND). `buildSpawn` STRIPS this same
    // variable from the session's own env a few lines away, so a reader who
    // assumes symmetry removes precisely this.
    expect(entry.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
  });

  it('attaches NOTHING when the host has no bus for the session', () => {
    expect(claudeAdapter.capabilities!.mcp!.configFor('s1', bus(null))).toBeNull();
  });

  it('asks the host about the session it was actually given', () => {
    // A capability that ignored its argument would pass every other test in
    // this file and attach session A's endpoint to session B — which the host
    // rejects as "not authorized" for the rest of that session's life, with
    // nothing in any log to explain it (#762's own near-miss).
    const b = bus(LAUNCH);
    claudeAdapter.capabilities!.mcp!.configFor('the-right-one', b);
    expect(b.asked).toEqual(['the-right-one']);
  });
});

describe('claudeAdapter.buildSpawn — --mcp-config (P2-E11-03)', () => {
  it('pre-allows exactly the note tools, the report and the job tools when the bus is attached, and nothing without one (#1544, #1844, issue 2172)', () => {
    withCliOnPath();
    const withBus = claudeAdapter.buildSpawn({
      cwd: tmp,
      sessionId: 'sess-1',
      stateDir: path.join(tmp, 'state'),
      mcpConfig: { mcpServers: {} },
    });
    const i = withBus.args.indexOf('--allowedTools');
    const allowed = withBus.args[i + 1].split(',').map((name) => name.replace(/^mcp__switchboard__/, ''));
    expect(allowed).toEqual([
      'set_session_note',
      'set_waiting_note',
      'report_to_pm',
      'report_to_orchestrator',
      'set_item_stage',
      'start_job',
      'update_job',
      'add_items',
      'update_item',
      'read_job',
      'command_result',
    ]);
    expect(withBus.args[i + 1].match(/mcp__switchboard__/g)).toHaveLength(allowed.length);
    // a name that is no tool of ours would allow nothing, and nobody would see it
    const names = TOOLS.map((tool) => tool.name);
    expect(allowed.filter((name) => !names.includes(name))).toEqual([]);
    // the owner's line (issue 2172): what starts, ends, writes to or closes a session keeps asking, and a merge (issue 2413)...
    for (const name of ['start_session', 'merge_item', 'end_item', 'send_to_session', 'close_session']) {
      expect(names).toContain(name);
      expect(allowed).not.toContain(name);
    }
    // ...and so does every other bus tool
    expect(withBus.args[i + 1]).not.toMatch(/blackboard|get_session|list_sessions/);
    // the flag is variadic: what follows its one value must be another option,
    // or a later positional argument would be read as a tool name
    expect(withBus.args[i + 2]).toMatch(/^--/);
    const noBus = claudeAdapter.buildSpawn({ cwd: tmp, sessionId: 'sess-2', stateDir: path.join(tmp, 'state') });
    expect(noBus.args).not.toContain('--allowedTools');
  });

  it('points at a real, PARSEABLE file', () => {
    withCliOnPath();
    const servers = { mcpServers: { switchboard: { type: 'stdio', command: 'x', args: [], env: {} } } };
    const recipe = claudeAdapter.buildSpawn({
      cwd: tmp,
      sessionId: 'sess-1',
      stateDir: path.join(tmp, 'state'),
      mcpConfig: servers,
    });
    const i = recipe.args.indexOf('--mcp-config');
    expect(i).toBeGreaterThanOrEqual(0);
    const written = recipe.args[i + 1];
    expect(path.isAbsolute(written)).toBe(true);
    // The CLI SILENTLY IGNORES a config it cannot parse (the S-02 caveat that
    // cost us the hooks file once), so "the file exists" is not the claim worth
    // making. "It parses, and it says what we meant" is.
    expect(JSON.parse(fs.readFileSync(written, 'utf8'))).toEqual(servers);
  });

  it('writes it beside settings.json, in the per-session state directory', () => {
    // Not cosmetic. `abandonStart` and #290's sweep reclaim that directory, so a
    // config written anywhere else is a file nothing ever cleans up — and it
    // holds the path of a token file.
    withCliOnPath();
    const stateDir = path.join(tmp, 'state');
    const recipe = claudeAdapter.buildSpawn({
      cwd: tmp,
      sessionId: 'sess-1',
      stateDir,
      settings: { model: 'x' },
      mcpConfig: { mcpServers: {} },
    });
    const mcpPath = recipe.args[recipe.args.indexOf('--mcp-config') + 1];
    const settingsPath = recipe.args[recipe.args.indexOf('--settings') + 1];
    expect(path.dirname(mcpPath)).toBe(path.dirname(settingsPath));
    expect(path.dirname(mcpPath)).toBe(path.join(stateDir, 'sess-1'));
    // THE FILENAME, PINNED. Review of #763 found this test asserted only the
    // two DIRNAMES matched — which stays true if the config filename is changed
    // to `settings.json`, a mutation that survives the whole suite while
    // silently overwriting the hooks settings file and costing every session
    // every hook. "Beside settings.json" has to mean beside, not instead of.
    expect(path.basename(mcpPath)).toBe('mcp.json');
    expect(mcpPath).not.toBe(settingsPath);
    // Both files really exist, so "beside" is a fact about the disk rather than
    // about two strings.
    expect(fs.existsSync(mcpPath)).toBe(true);
    expect(fs.existsSync(settingsPath)).toBe(true);
  });

  it('refuses a non-object config rather than letting the CLI ignore it', () => {
    const stateDir = path.join(tmp, 'state');
    for (const bad of [null, [], 'x', 3]) {
      expect(() => writeSessionMcpConfig(stateDir, 's', bad as never)).toThrow(/plain object/);
    }
  });

  // ── THE NEGATIVES ─────────────────────────────────────────────────────────

  it.each(MATRIX)('never passes --strict-mcp-config ($label)', ({ opts }) => {
    withCliOnPath();
    const recipe = claudeAdapter.buildSpawn({
      cwd: tmp,
      sessionId: 's',
      stateDir: path.join(tmp, 'st'),
      mcpConfig: { mcpServers: { switchboard: {} } },
      ...opts,
    });
    // MEASURED, not inferred (#760, three runs): baseline `DeepWiki`; with
    // `--mcp-config`, `DeepWiki` + ours; with BOTH flags, ours only — DeepWiki
    // gone. Passing it evicts every server the user configured, silently.
    expect(recipe.args).not.toContain('--strict-mcp-config');
    // ...and the positive in the same breath, so a mutant that stops attaching
    // anything at all cannot pass this by making the negative vacuous.
    expect(recipe.args).toContain('--mcp-config');
  });

  it.each(MATRIX)('spawns byte-identically with no mcpConfig ($label)', ({ opts }) => {
    withCliOnPath();
    const base: SpawnOptions = {
      cwd: tmp,
      sessionId: 's',
      stateDir: path.join(tmp, 'st'),
      ...opts,
    };
    const recipe = claudeAdapter.buildSpawn(base);
    // §5.3's claim is not "no new flag" — it is that a provider which declares
    // no `mcp` capability spawns EXACTLY as it did before E11.
    //
    // ⚠️ THIS USED TO READ `expect(recipe).toEqual(buildSpawn(base))`, which
    // compares the output to a second call with the same input and therefore
    // proves DETERMINISM, not byte-identity — an unconditional `env: {FOO:'1'}`
    // or a forced `transport: 'stream'` survived it, while its own comment
    // claimed it caught exactly those (found in review of #763). Pinned against
    // LITERALS now, so the expectation lives outside the implementation.
    expect(recipe.env).toEqual({
      ELECTRON_RUN_AS_NODE: undefined,
      ELECTRON_NO_ATTACH_CONSOLE: undefined,
      // #1986: question previews, opted into on every claude spawn, bus or not
      CLAUDE_CODE_QUESTION_PREVIEW_FORMAT: 'markdown',
    });
    // ALWAYS `'stream'` since #952: the adapter declares what it will actually do
    // rather than letting the host's default speak for it, which is what stops a
    // flagless recipe being handed to a protocol reader.
    expect(recipe.transport).toBe('stream');
    // The full argv, as a literal — not "does not contain the new flag", which
    // is satisfied by any number of OTHER things having been added.
    const expected: string[] = [];
    if (opts.settings) expected.push('--settings', path.join(tmp, 'st', 's', 'settings.json'));
    expected.push(
      '--output-format', 'stream-json',
      '--verbose',
      '--input-format', 'stream-json',
      '--permission-prompt-tool', 'stdio',
      '--replay-user-messages',
      '--include-partial-messages'
    );
    if (opts.resumeSessionId) expected.push('--resume', opts.resumeSessionId);
    // Both flags, in this order, and ONLY alongside a resume id — `--fork-session`
    // is documented as "use with --resume or --continue", and a lone one would be
    // a bug upstream that this expectation would otherwise hide.
    if (opts.forkSession && opts.resumeSessionId) {
      expected.push('--fork-session', '--session-id', opts.forkSessionId!);
    }
    expected.push('--permission-mode', AUTONOMY_PERMISSION_MODE[opts.autonomy ?? 'ask']);
    expect(recipe.args).toEqual(expected);
    // ...and nothing was written for a session that asked for nothing.
    expect(fs.existsSync(path.join(tmp, 'st', 's', 'mcp.json'))).toBe(false);
  });
});

/**
 * Every line of CODE (not prose) naming `--strict-mcp-config` under `root`.
 *
 * ONE FUNCTION, called by both the real check and its self-test. The first
 * version had two copies of this walk — the real one over `src/main`, a
 * hand-written twin over a fixture — so the "guard's guard" could not catch a
 * mutation in the guard, which is the entire thing it existed to do. Review of
 * #763 named four mutations that survived it: narrowing `root`, dropping the
 * recursion, and changing the extension.
 */
function flagOffenders(root: string): string[] {
  const offenders: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full);
        continue;
      }
      if (!e.name.endsWith('.ts') && !e.name.endsWith('.tsx')) continue;
      if (e.name.endsWith('.test.ts') || e.name.endsWith('.test.tsx')) continue;
      // AN EXPLICIT ALLOWLIST, not a `-check.ts` suffix rule. The suffix version
      // silently exempted any future production file that happened to be named
      // `*-check.ts` — a preflight, a health check — which review flagged as an
      // exemption nobody had bounded.
      //
      // `mcp-attach-check.ts` is a local check harness: test code living under
      // `src/` only so the same build compiles it, and it ASSERTS the flag's
      // absence, so it has to name it exactly as a `.test.ts` does.
      //
      // `claude-oneshot.ts` (#758) is the one exemption that is SHIPPING code,
      // and it is the opposite case rather than a relaxation of this one. The
      // rule above protects a USER'S SESSION from silently losing the MCP
      // servers they configured. That module runs no user session: it is a
      // contained one-shot label pass which must hold NONE of the user's tools,
      // because #760 measured what a headless `-p` run does when it does — it
      // read the user's transcripts and messaged six sessions across four
      // unrelated projects. For it, eviction is the entire point. The exemption
      // is earned by `CONTAINED_ARGS`, and asserted below rather than trusted.
      // Exempt by PATH, not by basename. `EXEMPT.includes(e.name)` skipped any
      // file of that name ANYWHERE under `src/`, so a future
      // `src/main/anywhere/claude-oneshot.ts` would have been silently exempt —
      // the same unbounded-exemption shape the paragraph above is proud of
      // having closed, reintroduced one line down. Caught in review.
      const exemptAt = EXEMPT_HOME[e.name];
      if (exemptAt !== undefined && path.resolve(full) === path.resolve(__dirname, exemptAt, e.name))
        continue;
      for (const line of fs.readFileSync(full, 'utf8').split('\n')) {
        if (!line.includes('--strict-mcp-config')) continue;
        // Prose may name it — the reason we never pass it has to be writable
        // down. Code may not.
        const t = line.trimStart();
        if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) continue;
        offenders.push(`${path.relative(root, full)}: ${t}`);
      }
    }
  };
  walk(root);
  return offenders;
}

const EXEMPT = ['mcp-attach-check.ts', 'claude-oneshot.ts'];

// ⏱ 30 s instead of vitest's 5 s default (issue 1917): the first test walks
// every shipping source file. It took 0.2–1.7 s in four full unit runs on the
// loaded dev desktop and passed 5 s in another worker's run the same day.
describe('the --strict-mcp-config source guard (P2-E11-03)', { timeout: 30_000 }, () => {
  it('the flag appears in no shipping source file', () => {
    // "We just will not add it" is not a mechanism; this is. The flag evicts
    // every MCP server the user configured, and the failure is silent and total
    // — their servers simply gone from every session switchboard starts. A
    // future item reaching for it to make something deterministic has to delete
    // this test to do it, which is exactly the friction wanted.
    //
    // WHOLE OF `src/`, not just `src/main`. Review pointed out the original
    // walked one directory and so said nothing about `shared`, `preload` or the
    // renderer. There is no reason any of them would build a CLI argv, and that
    // is the point: a guard should cover the places you are confident about too.
    expect(flagOffenders(path.join(__dirname, '..', '..'))).toEqual([]);
  });

  it("the guard's guard — the SAME function really flags a violation", () => {
    // Without this, the test above passes just as happily against a walk that
    // matched nothing: a wrong root, a changed extension, a `readdir` that threw
    // into an empty list. #762's lesson in miniature — an assertion that has
    // never been shown to fail is not evidence that anything works.
    //
    // It calls `flagOffenders` itself, so a mutation to the real walk fails HERE
    // as well as going unnoticed above.
    const dir = path.join(tmp, 'fake-src');
    fs.mkdirSync(path.join(dir, 'deep', 'nested'), { recursive: true });
    // Buried two levels down, so deleting the recursion fails this.
    fs.writeFileSync(path.join(dir, 'deep', 'nested', 'bad.ts'), "args.push('--strict-mcp-config');\n");
    fs.writeFileSync(path.join(dir, 'ok.ts'), '// never pass --strict-mcp-config\n');
    fs.writeFileSync(path.join(dir, 'ok.test.ts'), "expect(a).not.toContain('--strict-mcp-config');\n");
    fs.writeFileSync(path.join(dir, 'tsx-counts.tsx'), "const x = '--strict-mcp-config';\n");
    const hits = flagOffenders(dir).map((h) => h.split(':')[0]);
    expect(hits.sort()).toEqual([path.join('deep', 'nested', 'bad.ts'), 'tsx-counts.tsx'].sort());
  });

  it('the exemption is an allowlist, and it does not cover the adapter', () => {
    // An exemption nobody bounds is how a guard dies. `providers/claude.ts` is
    // the file that actually builds the argv a user's session runs with.
    expect(EXEMPT).not.toContain('claude.ts');
    // And the allowlist is not vacuous — every entry names something that really
    // exists, so a rename that orphans one shows up here rather than silently
    // re-arming the guard against a file that legitimately names the flag.
    //
    // WHERE each one lives is part of the claim. This used to join every name
    // onto `../bus` because both exempt files happened to sit there; #758's
    // entry is in `providers/`, and a hard-coded directory would have made the
    // check pass vacuously for anything outside it — the exact shape of a test
    // that re-establishes its own precondition.
    for (const name of EXEMPT) {
      const dir = EXEMPT_HOME[name];
      expect(dir, `${name} has no recorded home — add one`).toBeDefined();
      expect(fs.existsSync(path.join(__dirname, dir, name)), name).toBe(true);
    }
  });

  it('the one SHIPPING exemption is earned by what it actually passes', () => {
    // `claude-oneshot.ts` is the only exempt file that is not a check harness,
    // so it is the only one where "why is this allowed" needs an answer in
    // code. The answer: it runs no user session, and it holds NONE of the
    // user's tools — which is the opposite of the failure this guard prevents.
    //
    // Measured (`spike/findings/758-label-containment.md`, claude 2.1.272):
    // `--restricted` ALONE leaves 34 tools and the user's MCP server, keeping
    // Read/Glob/Grep and SendMessage/ListAgents — the #760 surface itself. The
    // eviction is the point here, and it only happens with BOTH flags.
    expect(EXEMPT).toContain('claude-oneshot.ts');
    expect(CONTAINED_ARGS).toContain('--strict-mcp-config');
    const i = CONTAINED_ARGS.indexOf('--tools');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(CONTAINED_ARGS[i + 1]).toBe('');
    // …and it must never be reachable with the mode #760 ran under.
    expect(CONTAINED_ARGS).not.toContain('bypassPermissions');
  });
});
