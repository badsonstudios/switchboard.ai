// P1-E2-02 done-when check (LOCAL ONLY — needs a logged-in claude CLI and
// SPENDS REAL SUBSCRIPTION TOKENS on two model turns, so it can never run in
// CI; recorded as such in .github/workflows/ci.yml and enforced by
// src/main/check-scripts.test.ts — #182): a session spawns in an arbitrary
// chosen folder, and --resume restores it. Uses headless -p runs: plant a
// marker word in session 1, resume it, ask the marker back. Exits 0 on PASS.
//
// Run: npm run check:adapter
import fs from 'fs';
import os from 'os';
import path from 'path';
import { claudeAdapter } from './claude';
import { execCliSync } from '../transport/exec-cli-sync';

const MARKER = `quokka-${Date.now() % 100000}`;

function runClaude(recipeArgs: string[], cwd: string, prompt: string): { text: string; sessionId: string } {
  const recipe = claudeAdapter.buildSpawn({
    cwd,
    sessionId: 'adapter-check',
    stateDir: path.join(cwd, '.switchboard-state'),
  });
  // Started the way a session starts (issue 2033): on Windows the CLI is a
  // `.cmd` shim, and `execCliSync` hands it to cmd.exe on `execSpec`'s line.
  // The old hand-built `cmd.exe /c` line broke on a spaced shim path as soon
  // as an argument had a space, and the prompt below always has one.
  const allArgs = [...recipe.args, ...recipeArgs, '-p', prompt, '--output-format', 'json'];
  const out = execCliSync(recipe.command, allArgs, { cwd, timeout: 180000, env: cleanEnv() });
  const j = JSON.parse(out) as { result?: string; session_id?: string };
  return { text: j.result ?? '', sessionId: j.session_id ?? '' };
}

function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  return env;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-adapter-check-'));
console.log(`[adapter-check] chosen folder: ${dir}`);

const first = runClaude([], dir, `Remember this word: ${MARKER}. Reply with exactly: OK`);
console.log(`[adapter-check] session ${first.sessionId} planted marker (reply: ${first.text.trim().slice(0, 40)})`);
if (!first.sessionId) {
  console.log('[adapter-check] FAIL — no session_id in CLI output');
  process.exit(1);
}

const second = runClaude(['--resume', first.sessionId], dir, 'What word did I ask you to remember? Reply with just the word.');
const ok = second.text.includes(MARKER);
console.log(`[adapter-check] resume reply: ${second.text.trim().slice(0, 60)}`);
console.log(ok ? '[adapter-check] PASS' : '[adapter-check] FAIL — marker not recalled via --resume');
process.exit(ok ? 0 : 1);
