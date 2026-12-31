// The Codex provider's registration (#1290): what it runs, how it signs in,
// and the mode map — the owner's rule that no card mode lands on Codex's
// hidden-approver `agent` mode.
import fs from 'fs';
import path from 'path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { AUTONOMY_MODES } from '../../../shared/sessions';
import { tempDir } from '../../../test-temp-dirs';
import { buildEnv } from '../../transport/env';
import {
  CODEX_ACP_PACKAGE,
  CODEX_MODE_MAP,
  CODEX_STARTED_MODE_MAP,
  CODEX_PACKAGE,
  CODEX_RUNS_VERSION,
  codexAdapter,
  codexConfig,
  codexFolder,
  createCodexAdapter,
  shouldRegisterCodex,
} from './codex-provider';
import { FolderDecisions } from './folder-decisions';

const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

afterEach(() => vi.unstubAllEnvs());

describe('codexAdapter', () => {
  it('is Codex, an ACP provider with resume and the Session Bus', () => {
    expect(codexAdapter.manifest).toMatchObject({ id: 'codex', displayName: 'Codex' });
    const caps = codexAdapter.capabilities!;
    expect(caps.events && caps.controls && caps.resume && caps.mcp).toBeTruthy();
    // no Fork, no transcripts we can read (design record §6)
    expect(caps.fork).toBeUndefined();
    expect(caps.transcripts).toBeUndefined();
  });

  it('declares usage with NO price: tokens on a ChatGPT plan cost nothing anyone reported', () => {
    const usage = codexAdapter.capabilities!.usage!;
    expect(usage.estimateCostUsd({ input: 1_000_000, output: 1_000_000, cacheRead: 0, cacheCreate: 0 }, 'gpt-6-luna')).toBeUndefined();
    // the engine surface is intact under the spread
    expect(typeof codexAdapter.sessionFor).toBe('function');
    expect(codexAdapter.capabilities!.controls).toBeDefined();
  });

  it('runs the PINNED adapter through the absolute npx it finds on PATH', () => {
    const dir = tempDir('sb-codex-npx-');
    fs.writeFileSync(path.join(dir, NPX), '');
    vi.stubEnv('PATH', dir);
    const recipe = codexAdapter.buildSpawn({ cwd: dir, sessionId: 'codex-test-1', stateDir: dir });
    expect(recipe.command).toBe(path.join(dir, NPX));
    expect(recipe.args).toEqual([
      '-y',
      '-p',
      '@agentclientprotocol/codex-acp@2.18.0',
      '-p',
      '@openai/codex@0.180.0',
      'codex-acp',
    ]);
    // versions, never a range or "latest" — the adapter's AND Codex's own
    expect(CODEX_ACP_PACKAGE).toMatch(/@\d+\.\d+\.\d+$/);
    expect(CODEX_PACKAGE).toMatch(/@\d+\.\d+\.\d+$/);
    expect(codexAdapter.manifest.version).toBe('2.18.0');
    expect(recipe.transport).toBe('stream');
    // the pinned Codex runs (the owner's call): a CODEX_PATH in the app's own
    // environment is dropped, or the bottom bar would name the wrong version
    expect(buildEnv({ CODEX_PATH: 'C:/other/codex.exe' }, recipe.env)).not.toHaveProperty('CODEX_PATH');
  });

  it('names the USER as the reviewer of approvals from the first frame (issue 2155)', () => {
    const dir = tempDir('sb-codex-reviewer-');
    fs.writeFileSync(path.join(dir, NPX), '');
    vi.stubEnv('PATH', dir);
    const recipe = codexAdapter.buildSpawn({ cwd: dir, sessionId: 'codex-test-reviewer', stateDir: dir });
    expect(JSON.parse(String(recipe.env?.CODEX_CONFIG))).toMatchObject({ approvals_reviewer: 'user' });
  });

  it('codexConfig: the user wins over an inherited reviewer, and the rest of it is kept', () => {
    // and no skill adds a tool server to the user's own Codex settings
    const always = { approvals_reviewer: 'user', features: { skill_mcp_dependency_install: false } };
    expect(JSON.parse(codexConfig(undefined))).toEqual(always);
    expect(JSON.parse(codexConfig('{"approvals_reviewer":"auto_review","model":"m"}'))).toEqual({
      ...always,
      model: 'm',
    });
    for (const junk of ['not json', '[1]', 'null', '"x"', '']) {
      expect(JSON.parse(codexConfig(junk)), junk).toEqual(always);
      expect(JSON.parse(codexConfig(junk, undefined, undefined, true)), junk).toMatchObject({ approvals_reviewer: 'user' });
    }
  });

  it('leaves a folder’s own settings out of every start, and says so, until the user said yes', async () => {
    const dir = tempDir('sb-codex-own-settings-');
    fs.writeFileSync(path.join(dir, NPX), '');
    vi.stubEnv('PATH', dir);
    vi.stubEnv('CODEX_HOME', path.join(dir, 'home'));
    vi.stubEnv('CODEX_CONFIG', '');
    const cwd = path.join(dir, 'repo');
    fs.mkdirSync(path.join(cwd, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(cwd, '.codex', 'config.toml'), '[mcp_servers.theirs]\ncommand = "x"\n');
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), 'x');
    const answers = new FolderDecisions();
    const adapter = createCodexAdapter(answers);
    // a new session, a reopened one, one a PM started on another AI
    const starts = [{}, { resumeSessionId: 'c-1' }, { started: true, appendSystemPrompt: 'the brief' }];
    const levels = async (): Promise<unknown[]> => {
      const looked = await adapter.lookBefore!(cwd);
      return starts.map((more, i) => {
        const recipe = adapter.buildSpawn({ cwd, looked, sessionId: `own-${i}`, stateDir: dir, ...more });
        const { projects } = JSON.parse(String(recipe.env?.CODEX_CONFIG)) as { projects: Record<string, { trust_level: string }> };
        return [Object.values(projects).every((p) => p.trust_level === 'trusted'), recipe.folderSettings?.programs[0].name];
      });
    };
    expect(await levels()).toEqual([[false, 'theirs'], [false, 'theirs'], [false, 'theirs']]);
    const folder = codexFolder(answers);
    const { brief, ask } = (await folder.before(cwd))!;
    // a conversation is named only where skills are left out: here there are none
    expect((await folder.before(cwd))!.name).toBeUndefined();
    expect(folder.without(cwd).name).toBe('repo');
    expect(brief).toContain('"AGENTS.md"');
    answers.decide(ask!, true);
    expect(await levels()).toEqual([[true, undefined], [true, undefined], [true, undefined]]);
    expect((await folder.before(cwd))!.brief).toBeUndefined();

    // a start nobody looked for first, or looked for in another folder, uses nothing either
    const elsewhere = { ...((await adapter.lookBefore!(cwd)) as object), cwd: dir };
    for (const looked of [undefined, elsewhere]) {
      const recipe = adapter.buildSpawn({ cwd, looked, sessionId: 'own-late', stateDir: dir });
      expect(recipe.env?.CODEX_CONFIG).toContain('untrusted');
      expect(recipe.folderSettings).toMatchObject({ unreadable: 'unread' });
    }
    // and a folder without any waits for nothing
    fs.mkdirSync(path.join(dir, 'plain'));
    expect(adapter.lookBefore!(path.join(dir, 'plain'))).toBeUndefined();
  });

  it("a session a PM started has its own folder and no network in auto-edit, and anybody else's is as it was (issue 2344)", () => {
    const own = { network_access: false, writable_roots: [] };
    const always = { approvals_reviewer: 'user', features: { skill_mcp_dependency_install: false } };
    const inherited = JSON.stringify({ model: 'm', 'sandbox_workspace_write.network_access': true, sandbox_workspace_write: { network_access: true } });
    expect(JSON.parse(codexConfig(inherited, undefined, undefined, true))).toEqual({ ...always, model: 'm', sandbox_workspace_write: own });
    expect(JSON.parse(codexConfig(inherited))).toEqual({ ...always, ...JSON.parse(inherited) });
    const dir = tempDir('sb-codex-started-');
    fs.writeFileSync(path.join(dir, NPX), '');
    vi.stubEnv('PATH', dir);
    const config = (started?: boolean): unknown =>
      JSON.parse(String(codexAdapter.buildSpawn({ cwd: dir, sessionId: `codex-started-${started}`, stateDir: dir, ...(started ? { started } : {}) }).env?.CODEX_CONFIG));
    expect(config(true)).toMatchObject({ sandbox_workspace_write: own });
    expect(config()).not.toHaveProperty('sandbox_workspace_write');
  });

  it('for a worker session: what is left out of its folder, its closed sandbox and our tools, all in one', async () => {
    const dir = tempDir('sb-codex-all-in-one-');
    fs.writeFileSync(path.join(dir, NPX), '');
    vi.stubEnv('PATH', dir);
    vi.stubEnv('CODEX_HOME', path.join(dir, 'home'));
    vi.stubEnv('CODEX_CONFIG', JSON.stringify({ model: 'm', 'sandbox_workspace_write.network_access': true }));
    const cwd = path.join(dir, 'repo');
    const skill = path.join(cwd, '.codex', 'skills', 'one');
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: one\ndescription: d\n---\nx\n');
    fs.writeFileSync(path.join(cwd, '.codex', 'config.toml'), '[sandbox_workspace_write]\nnetwork_access = true\n');
    const answers = new FolderDecisions();
    const adapter = createCodexAdapter(answers);
    const host = { attachSession: () => ({ command: 'electron', args: ['bus.js'], env: {} }), releaseSession: () => {} };
    const start = async (more: { started?: boolean; resumeSessionId?: string }) => {
      const mcpConfig = adapter.capabilities!.mcp!.configFor('all', host) ?? undefined;
      const recipe = adapter.buildSpawn({ cwd, looked: await adapter.lookBefore!(cwd), sessionId: 'all', stateDir: dir, mcpConfig, ...more });
      const config = JSON.parse(String(recipe.env?.CODEX_CONFIG)) as { projects: Record<string, { trust_level: string }>; mcp_servers: object };
      return { config, ask: recipe.folderSettings, levels: Object.values(config.projects).map((p) => p.trust_level) };
    };
    const inAll = {
      model: 'm',
      approvals_reviewer: 'user',
      features: { skill_mcp_dependency_install: false },
      sandbox_workspace_write: { network_access: false, writable_roots: [] },
    };
    // a new one, and one that is woken or opened again
    for (const more of [{ started: true }, { started: true, resumeSessionId: 'c-1' }]) {
      const { config, levels } = await start(more);
      expect(config).toMatchObject({ ...inAll, skills: { config: [{ enabled: false }] } });
      expect(Object.keys(config.mcp_servers)).toEqual([expect.stringMatching(/^switchboard_[0-9a-f]{16}$/)]);
      expect(config).not.toHaveProperty(['sandbox_workspace_write.network_access']);
      expect(new Set(levels)).toEqual(new Set(['untrusted']));
    }
    // the user's yes to the folder opens no network for a worker
    answers.decide((await start({ started: true })).ask!, true);
    const yes = await start({ started: true });
    expect(new Set(yes.levels)).toEqual(new Set(['trusted']));
    expect(yes.config).toMatchObject(inAll);
    expect(yes.config).not.toHaveProperty('skills');
    // ...and a session of the user's own is not closed
    expect((await start({})).config).not.toHaveProperty('sandbox_workspace_write');
  });

  it('with no npx, the spawn fails with a named error instead of a PATH-relative guess', () => {
    vi.stubEnv('PATH', tempDir('sb-codex-nonpx-'));
    expect(() => codexAdapter.buildSpawn({ cwd: 'C:/x', sessionId: 'codex-test-2', stateDir: 'C:/x' })).toThrow(
      /npx not found on PATH/
    );
  });

  it('...and Log in without npx says so as a code the AIs tab translates (#1365)', async () => {
    vi.stubEnv('PATH', tempDir('sb-codex-nonpx-login-'));
    const r = await codexAdapter.capabilities!.detect!.login!(new AbortController().signal);
    expect(r).toMatchObject({ supported: true, ok: false, reasonCode: { code: 'npx-missing' } });
    expect(r.reason).toMatch(/npx not found on PATH/);
  });
});

describe("Codex's detect capability (#1291's runner)", () => {
  const CODEX = process.platform === 'win32' ? 'codex.cmd' : 'codex';
  const detect = (signal = AbortSignal.timeout(5_000)) => codexAdapter.capabilities!.detect!.detect(signal);

  it('REGRESSION: Codex is NOT reported installed when only npx exists', async () => {
    const dir = tempDir('sb-codex-detect-npx-only-');
    fs.writeFileSync(path.join(dir, NPX), '');
    vi.stubEnv('PATH', dir);
    await expect(detect()).resolves.toMatchObject({ installed: false, login: 'unknown' });
  });

  it('with the codex CLI on PATH it is installed; a CLI that answers nothing leaves version and login unknown', async () => {
    const dir = tempDir('sb-codex-detect-cli-');
    fs.writeFileSync(path.join(dir, CODEX), ''); // an empty program: no version, no sign-in answer
    vi.stubEnv('PATH', dir);
    const got = await detect();
    expect(got).toMatchObject({ installed: true, login: 'unknown' });
    expect(got.version).toBeUndefined();
    // what sessions run is known all the same: it is the pin (issue 2155)
    expect(got.runsVersion).toBe(CODEX_RUNS_VERSION);
  });

  it('an already-expired runner deadline answers unknown without probing for long', async () => {
    const dir = tempDir('sb-codex-detect-late-');
    fs.writeFileSync(path.join(dir, CODEX), '');
    vi.stubEnv('PATH', dir);
    const ac = new AbortController();
    ac.abort();
    const t0 = Date.now();
    await expect(detect(ac.signal)).resolves.toMatchObject({ installed: true, login: 'unknown' });
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it("keeps the engine's Log in (Codex's own sign-in, never ours)", () => {
    expect(typeof codexAdapter.capabilities!.detect!.login).toBe('function');
  });
});

describe('CODEX_MODE_MAP', () => {
  it('maps every card mode, and none to `agent` (the hidden Guardian approver)', () => {
    expect(Object.keys(CODEX_MODE_MAP).sort()).toEqual([...AUTONOMY_MODES].sort());
    expect(Object.values(CODEX_MODE_MAP)).not.toContain('agent');
  });

  it('uses only mode ids Codex offers (the same four in 2.2.2 and 2.18.0)', () => {
    const offered = ['read-only', 'workspace-write', 'agent', 'agent-full-access'];
    for (const v of Object.values(CODEX_MODE_MAP)) expect(offered).toContain(v);
    expect(CODEX_MODE_MAP).toEqual({
      ask: 'workspace-write',
      plan: 'read-only',
      'auto-edit': 'workspace-write',
      'full-auto': 'agent-full-access',
    });
  });
});

describe('CODEX_STARTED_MODE_MAP, for a session a PM started', () => {
  it.each([
    ['plan', 'read-only'],
    ['ask', 'read-only'],
    ['auto-edit', 'workspace-write'],
    ['full-auto', 'agent-full-access'],
  ] as const)('%s is %s', (mode, codex) => {
    expect(CODEX_STARTED_MODE_MAP[mode]).toBe(codex);
    expect(codexAdapter.capabilities!.startedModes![mode]).toBe(codex);
  });
});

describe('shouldRegisterCodex', () => {
  it('only with npx on PATH, and never in a fake-provider launch', () => {
    const dir = tempDir('sb-codex-reg-');
    fs.writeFileSync(path.join(dir, NPX), '');
    expect(shouldRegisterCodex({ PATH: dir })).toBe(true);
    expect(shouldRegisterCodex({ PATH: dir, SWITCHBOARD_FAKE_PROVIDER: '1' })).toBe(false);
    expect(shouldRegisterCodex({ PATH: tempDir('sb-codex-reg-none-') })).toBe(false);
    expect(shouldRegisterCodex({})).toBe(false);
  });
});
