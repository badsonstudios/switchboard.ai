// Issue 2033 — a "Something else" AI installed in a folder with a space or
// brackets, with an argument that has a space, starts: both through Test and
// as a session.
//
// THE RULES THIS REPLACES. Until issue 2033 the program's path could not hold
// `( ) % ! ^ " < > & |` (typed, or as found on PATH) and an argument could not
// hold a space. Both worked around the line libuv used to build for a `.cmd`,
// which `cmd /c` split at `C:\Program`. Since issue 1984 a session starts on
// `execSpec`'s line (`StreamService` → `launchSpec`) and so does Test
// (`acp-probe.ts` → `execSpec`); this file starts a real `.cmd` both ways.
//
// The Windows block is skipped, not passed, elsewhere: off Windows a `.cmd` is
// not wrapped in cmd.exe, so there is nothing to measure. The stand-in is the
// npm shim's shape (`%~dp0` finds the program, `%*` passes the arguments), so
// a launch that mangles either shows in what arrives.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../../../test-temp-dirs';
import { checkDraft } from '../../ai-catalog/custom-ais';
import { StreamService, StreamSession } from '../../transport/stream-service';
import { customAcpProvider, resolveCustomCommand, testAcpCommand } from './custom-acp';

const onWindows = process.platform === 'win32' ? describe : describe.skip;

describe('resolveCustomCommand: which installed paths it will launch', () => {
  const at = (p: string) => (): string => p;
  it.each([
    'C:\\Program Files (x86)\\Agent\\agent.cmd',
    'C:\\Users\\First Last\\AppData\\Roaming\\npm\\agent.cmd',
    'C:\\tools\\amp & co\\agent.cmd',
    'C:\\tools\\100% sure\\agent.exe',
    '/opt/bang!dir/agent',
  ])('launches %s', (p) => {
    expect(resolveCustomCommand({ name: 'Agent', command: 'agent' }, at(p))).toBe(p);
  });

  it('refuses a path with a double quote or a control character, with a reason', () => {
    for (const p of ['/opt/a"b/agent', '/opt/a' + String.fromCharCode(10) + 'b/agent']) {
      expect(() => resolveCustomCommand({ name: 'Agent', command: 'agent' }, at(p))).toThrow(/cannot launch safely/);
    }
  });
});

let root: string;
const node = process.execPath;
const svc = new StreamService({ killGraceMs: 200 });
const sessions: StreamSession[] = [];

beforeAll(() => {
  root = tempDir('sb-2033-acp-');
});
afterAll(async () => {
  for (const s of sessions) s.kill();
  await new Promise<void>((res) => {
    const t0 = Date.now();
    const tick = (): void => {
      if (sessions.every((s) => s.exitCode !== null) || Date.now() - t0 > 5_000) return res();
      setTimeout(tick, 20);
    };
    tick();
  });
  cleanupTempDirs();
}, 20_000);

/**
 * A stand-in ACP agent behind `agent.cmd` in `<root>/<folder>`. On start it
 * writes the argv it got and its shim's `%~dp0` to `SB_OUT`, then answers
 * `initialize` and exits.
 */
function agentIn(folder: string): string {
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'agent.cjs'),
    [
      "const fs = require('fs');",
      'fs.writeFileSync(process.env.SB_OUT, JSON.stringify({ argv: process.argv.slice(2), dp0: process.env.SB_DP0 }));',
      "process.stdin.once('data', () => {",
      "  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 0, result: { protocolVersion: 1, agentInfo: { name: 'stand-in', version: '1.0.0' }, authMethods: [] } }) + String.fromCharCode(10));",
      '  process.exit(0);',
      '});',
    ].join(String.fromCharCode(10))
  );
  const cmd = path.join(dir, 'agent.cmd');
  fs.writeFileSync(cmd, `@echo off\r\nset "SB_DP0=%~dp0"\r\n"${node}" "%~dp0agent.cjs" %*\r\n`);
  return cmd;
}

async function readWhenWritten(file: string): Promise<{ argv: string[]; dp0: string } | null> {
  for (let i = 0; i < 200; i++) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as { argv: string[]; dp0: string };
    } catch {
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  return null;
}

onWindows('a custom AI in an awkward folder starts, with a spaced argument (issue 2033)', () => {
  const args = ['acp', '--system-prompt', 'Keep answers short.'];
  for (const folder of ['Program Files (x86)', 'First Last', 'amp & co', '100% sure']) {
    it(`"${folder}": accepted when added, Test passes, and a session starts`, async () => {
      const cmd = agentIn(folder);
      const draft = checkDraft({ name: 'Stand-in', command: cmd, args });
      expect(draft.ok).toBe(true);
      if (!draft.ok) return;
      expect(draft.draft.args).toEqual(args);

      // Test: the probe, exactly as the Add dialog runs it
      const testOut = path.join(root, `test-${sessions.length}-${folder.replace(/\W/g, '')}.json`);
      const r = await testAcpCommand({ command: draft.draft.command, args: draft.draft.args, env: { SB_OUT: testOut } }, { timeoutMs: 15_000 });
      expect(r.error).toBeUndefined();
      expect(r).toMatchObject({ ok: true, agentName: 'stand-in', protocolVersion: 1 });
      expect(await readWhenWritten(testOut)).toEqual({ argv: args, dp0: path.dirname(cmd) + path.sep });

      // a session: the provider's own recipe, then the stream transport
      const sessionOut = path.join(root, `session-${sessions.length}-${folder.replace(/\W/g, '')}.json`);
      const ai = { id: 'custom:stand-in', ...draft.draft, env: { SB_OUT: sessionOut }, addedAt: 0 };
      const id = `s${sessions.length}`;
      const recipe = customAcpProvider(ai).buildSpawn({ cwd: root, sessionId: id, stateDir: path.join(root, 'state') });
      expect(recipe).toMatchObject({ command: cmd, args, transport: 'stream' });
      const s = svc.spawn({ id, command: recipe.command, args: recipe.args, cwd: root, env: recipe.env });
      sessions.push(s);
      expect(await readWhenWritten(sessionOut)).toEqual({ argv: args, dp0: path.dirname(cmd) + path.sep });
    }, 40_000);
  }
});
