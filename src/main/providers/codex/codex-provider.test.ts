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
