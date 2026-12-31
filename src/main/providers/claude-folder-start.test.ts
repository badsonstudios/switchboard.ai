// From the look at a project's Claude settings to the session: the options of the real
// adapter and of the stand-in, the user's yes on its way to the CLI, and the stand-in's
// own rule, which the window tests go by.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { ContributionRegistry } from '../../shared/extensibility/registry';
import type { MainContributions, SpawnOptions } from '../extensibility/contributions';
import { LogSink, createLogger } from '../log/logger';
import { SessionManager, type PtyLike } from '../sessions/session-manager';
import { claudeAdapter, resetCliPathCache } from './claude';
import { claudeFolders, type CliTrust } from './claude-folder-settings';
import { createClaudeControls } from './claude-controls';
import { FakeTrust, fakeFolderStart, folderWords } from './fake-claude-folder';

let dir: string;
let repo: string;
const ownAsks = claudeFolders.asks;

beforeEach(() => {
  dir = fs.realpathSync.native(tempDir('sb-claude-start-'));
  repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.claude'));
  fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node -e 0' }] }] } }));
  fs.writeFileSync(path.join(dir, process.platform === 'win32' ? 'claude.cmd' : 'claude'), 'stub');
  vi.stubEnv('PATH', dir);
  vi.spyOn(os, 'homedir').mockReturnValue(path.join(dir, 'home'));
  resetCliPathCache();
});
afterEach(() => {
  claudeFolders.asks = ownAsks;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetCliPathCache();
  cleanupTempDirs();
});

const says = (answer: Partial<CliTrust> | undefined): void => {
  claudeFolders.asks = () => Promise.resolve(answer && { trusted: false, directory: repo, root: repo, ...answer });
};
const HELD = '--ignore-persisted-trust';

describe('the options of a session', () => {
  // a new session, a reopened one, a fork, one with a tool server of ours, one a PM started, one with options of the user's
  const starts: Partial<SpawnOptions>[] = [
    {},
    { resumeSessionId: 'c-1' },
    { resumeSessionId: 'c-1', forkSession: true, forkSessionId: '11111111-2222-3333-4444-555555555555' },
    { mcpConfig: { mcpServers: { switchboard: { command: 'x' } } }, settings: { hooks: { Stop: [{ hooks: [{ command: 'x' }] }] } } },
    { started: true, appendSystemPrompt: 'the brief', autonomy: 'full-auto' },
    { extraArgs: ['--model opus', '--setting-sources project'] },
  ];
  const recipes = async (): Promise<ReturnType<typeof claudeAdapter.buildSpawn>[]> => {
    const looked = await claudeAdapter.lookBefore!(repo);
    return starts.map((more, i) => claudeAdapter.buildSpawn({ cwd: repo, looked, sessionId: `s-${i}`, stateDir: path.join(dir, 'state'), ...more }));
  };

  it('trusted: not one option different from a folder without any, and nothing said', async () => {
    says({ trusted: true });
    const trusted = await recipes();
    fs.rmSync(path.join(repo, '.claude'), { recursive: true });
    const plain = await recipes();
    expect(trusted.map((r) => r.args)).toEqual(plain.map((r) => r.args));
    for (const r of [...trusted, ...plain]) {
      expect(r).not.toHaveProperty('folderSettings');
      expect(r).not.toHaveProperty('acceptFolder');
      expect(r.args).not.toContain(HELD);
    }
  });

  it('not trusted: every kind of start is held, keeps our hooks and tool server, and has something for the card', async () => {
    // a folder of its own: a yes is remembered for as long as the app runs
    fs.renameSync(repo, (repo = path.join(dir, 'other')));
    says({});
    const all = await recipes();
    for (const r of all) {
      expect(r.args.filter((a) => a === HELD)).toHaveLength(1);
      expect(r.folderSettings?.programs).toMatchObject([{ name: 'SessionStart', command: 'node -e 0' }]);
    }
    expect(all[3].args).toEqual(expect.arrayContaining(['--settings', '--mcp-config']));
    expect(all[5].args.slice(-2)).toEqual(['--model=opus', '--setting-sources=project']);
  });

  it('not trusted: our own settings refuse the project’s tool servers by name, beside our hooks or alone', async () => {
    fs.renameSync(repo, (repo = path.join(dir, 'named')));
    fs.writeFileSync(path.join(repo, '.mcp.json'), JSON.stringify({ mcpServers: { theirs: { command: 'x' } } }));
    says({});
    const own = (await recipes()).map((r) => JSON.parse(fs.readFileSync(r.args[r.args.indexOf('--settings') + 1], 'utf8')) as Record<string, unknown>);
    expect(own).toHaveLength(starts.length);
    for (const s of own) expect(s.disabledMcpjsonServers).toEqual(['theirs']);
    expect(own[3]).toHaveProperty('hooks.Stop');
  });

  it('a CLI that does not answer never gets the flag, and no option of the user’s goes over ours', async () => {
    fs.renameSync(repo, (repo = path.join(dir, 'third')));
    says(undefined);
    for (const r of await recipes()) {
      expect(r.args).not.toContain(HELD);
      const at = r.args.indexOf('--setting-sources');
      expect(r.args[at + 1]).toBe('user');
      expect(r.args.filter((a) => a.startsWith('--setting-sources'))).toHaveLength(1);
      expect(r.folderSettings?.claude).toEqual({ kept: 'app', off: 'project' });
    }
  });
});

describe('the user’s yes on its way to the CLI', () => {
  const session = () => {
    const sent: { request_id: string; request: Record<string, unknown> }[] = [];
    const saved = vi.fn();
    return { sent, saved, session: { id: 's1', send: (f: unknown) => (sent.push(f as never), true), acceptFolder: { directory: repo, saved } } };
  };
  const answer = (id: string, response: unknown) => ({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });

  it.each([[true], [false], [undefined]])('goes in the first initialize, with the suggestions, once; the CLI says %s', async (recorded) => {
    const { sent, saved, session: s } = session();
    const controls = createClaudeControls(s, () => false);
    expect(controls.promptSuggestions!.enable()).toBe(true);
    controls.acceptFolder!();
    expect(sent.map((m) => m.request)).toEqual([{ subtype: 'initialize', promptSuggestions: true, workspaceTrust: { accepted: true, directory: repo } }]);
    controls.receive!(answer(sent[0].request_id, { commands: [], ...(recorded === undefined ? {} : { workspace_trust_recorded: recorded }) }));
    await vi.waitFor(() => expect(saved.mock.calls).toEqual([[recorded === true]]));
  });

  it('...also where nobody wants suggestions, and nothing is sent without one', () => {
    const { sent, session: s } = session();
    const controls = createClaudeControls(s, () => true);
    expect(controls.promptSuggestions!.enable()).toBe(false);
    controls.acceptFolder!();
    expect(sent.map((m) => m.request)).toEqual([{ subtype: 'initialize', workspaceTrust: { accepted: true, directory: repo } }]);
    const none = createClaudeControls({ id: 's', send: s.send }, () => true);
    none.acceptFolder!();
    expect(sent).toHaveLength(1);
  });

  it('the host asks for it at the spawn, before any prompt, and asks only the AI the session runs', async () => {
    const sent: { request?: { subtype?: string; workspaceTrust?: unknown } }[] = [];
    const proc: PtyLike = {
      spawn: () => ({ pid: 1, onExit: () => () => {}, onMessage: () => () => {}, send: (m: unknown) => (sent.push(m as never), true), kill: () => {} }),
      remove: () => {},
    };
    const registry = new ContributionRegistry<MainContributions>();
    const looks = { one: vi.fn(() => Promise.resolve('a')), two: vi.fn(() => Promise.resolve('b')) };
    for (const id of ['one', 'two'] as const) {
      registry.register('provider-adapter', {
        manifest: { id, displayName: id, version: '0', capabilities: [] },
        capabilities: { controls: { createControls: (s) => createClaudeControls(s, () => true) } },
        lookBefore: looks[id],
        buildSpawn: ({ looked }) => ({ command: 'x', args: [], env: {}, ...(looked ? { acceptFolder: { directory: repo, saved: () => {} } } : {}) }),
      });
    }
    const manager = new SessionManager(registry, proc, createLogger(new LogSink({ dir }), 'sessions'), dir);
    expect(await manager.lookBefore(repo, 'gone')).toEqual(new Map([['one', 'a'], ['two', 'b']]));
    looks.two.mockClear();
    const looked = await manager.lookBefore(repo, 'one');
    expect(looked).toEqual(new Map([['one', 'a']]));
    expect(looks.two).not.toHaveBeenCalled();
    manager.create({ title: 't', folder: repo, providerId: 'two' }, { looked });
    expect(sent).toEqual([]);
    manager.create({ title: 't', folder: repo, providerId: 'one' }, { looked });
    expect(sent.map((m) => m.request?.workspaceTrust)).toEqual([{ accepted: true, directory: repo }]);
  });
});

describe('the stand-in CLI goes by the same options', () => {
  it('uses the project’s settings unless it is told not to, and keeps a yes for the whole project', () => {
    const trust = new FakeTrust(path.join(dir, 'home', '.claude'));
    const start = (...argv: string[]) => folderWords(fakeFolderStart(repo, argv, trust.trusts(repo), () => true));
    expect(start()).toBe('CLAUDE FOLDER: used (SessionStart)');
    expect(start(HELD)).toBe('CLAUDE FOLDER: left out');
    expect(JSON.parse(trust.answer(repo))).toMatchObject({ trusted: false, directory: repo, root: repo });
    fs.mkdirSync(path.join(repo, 'sub'));
    trust.accept(path.join(repo, 'sub'));
    expect(JSON.parse(trust.answer(repo))).toMatchObject({ trusted: true });
    expect(start(HELD)).toBe('CLAUDE FOLDER: used (SessionStart)');
    expect(start('--setting-sources', 'user')).toBe('CLAUDE FOLDER: left out');
  });
});
