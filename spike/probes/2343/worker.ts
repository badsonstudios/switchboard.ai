// ONE REAL CODEX TURN through the app's own SessionManager, StreamService and
// codexAdapter: what a worker session does with the app's own first prompt, and
// what the app is told. Bundled and started by probe-worker.mjs.
//
//   env PROBE = { dir, folder, stub, mode, answers, prompt?, end?, noTurn? }
//     answers: 'allow' | 'deny' | 'deny-command'   end: 'kill' | 'stop'
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ContributionRegistry } from '../../../src/shared/extensibility/registry';
import type { MainContributions, McpAttachmentHost } from '../../../src/main/extensibility/contributions';
import { DISPLAY_CAPS } from '../../../src/main/feed/blocks';
import { LogSink, createLogger } from '../../../src/main/log/logger';
import type { EngineEvent } from '../../../src/main/sessions/engine-events';
import { SessionManager } from '../../../src/main/sessions/session-manager';
import { StreamService } from '../../../src/main/transport/stream-service';
import { CODEX_PROVIDER_ID, codexAdapter } from '../../../src/main/providers/codex/codex-provider';
import { BUILT_IN_WORKER_BRIEF } from '../../../src/main/pm/built-in-texts';
import { addItems, newJob } from '../../../src/main/pm/job-record';
import { workerInstructions } from '../../../src/main/pm/prompts';
import { pmDefaults } from '../../../src/shared/pm';
import type { AutonomyMode } from '../../../src/shared/sessions';

interface Probe { dir: string; folder: string; stub: string; mode: AutonomyMode; answers: string; prompt?: string; end?: string; resume?: string; noTurn?: boolean; ms?: number }
const P = JSON.parse(process.env.PROBE ?? '{}') as Probe;
const t0 = Date.now();
const say = (s: string): void => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${s}`);
const until = async (pred: () => boolean, ms: number): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (pred()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

/** the app's own first prompt for a worker session on item 21 */
function firstPrompt(): string {
  const settings = { ...pmDefaults(), mergePolicy: 'leave-branch' as const };
  const at = '2026-12-29T00:00:00.000Z';
  const job = newJob({ no: 1, text: 'Do ticket 21.', folder: P.folder, template: settings.stageTemplates[0], atOnce: 2, overrides: {}, startedAt: at });
  const added = addItems(job, [{ id: '21', title: 'Say hello in a file' }], at);
  if (!added.ok) throw new Error(added.reason);
  const task = 'Create the file notes.txt with the one word hello in it, and commit it on this branch.';
  return `${task}\n\n${workerInstructions({ pmName: 'Scratch PM', brief: BUILT_IN_WORKER_BRIEF, settings, job: added.job, item: added.job.items[0], purpose: 'work' })}`;
}

const registry = new ContributionRegistry<MainContributions>();
registry.register('provider-adapter', codexAdapter);
const streams = new StreamService({ onDiagnostic: (d) => { if (d.kind !== 'stderr') say(`diag ${d.kind}: ${d.detail.slice(0, 160)}`); } });
const m = new SessionManager(registry, streams, createLogger(new LogSink({ dir: P.dir }), 'sessions'), P.dir);
const events: EngineEvent[] = [];
let exited = false;
const seen = (ev: EngineEvent): void => {
  events.push(ev);
  if (ev.type === 'message') {
    for (const b of ev.derive(DISPLAY_CAPS, {})) if (b.t === 'block') say(`  ${b.block.kind}: ${JSON.stringify(b.block).slice(0, 330)}`);
  } else if (ev.type === 'turn-end') say(`TURN-END failed=${ev.failed} ${ev.label}`);
  else if (ev.type === 'usage' && ev.inputTokens !== undefined) say(`usage in=${ev.inputTokens} out=${ev.outputTokens}`);
  else if (ev.type === 'permission-withdrawn') say('permission withdrawn');
};
m.onEngineEvent((id, ev) => {
  seen(ev);
  if (ev.type !== 'permission-request') return;
  const command = 'command' in ev.input;
  const deny = P.answers === 'deny' || (P.answers === 'deny-command' && command);
  say(`ASKED "${ev.tool}" ${JSON.stringify(ev.input).slice(0, 300)}${ev.reason ? ` reason=${JSON.stringify(ev.reason).slice(0, 300)}` : ''} -> ${deny ? 'DENY' : 'allow'}`);
  m.answerPermission(id, ev.requestId, deny ? { behavior: 'deny', message: 'no' } : { behavior: 'allow' });
});
m.onStatusChange((c) => say(`status ${JSON.stringify(c).slice(0, 200)}`));
m.onTurnStopped((s) => say(`turn stopped ${JSON.stringify(s)}`));
m.onSessionExit((e) => { exited = true; say(`EXIT ${JSON.stringify(e).slice(0, 200)}`); });

const host: McpAttachmentHost = {
  attachSession: () => ({ command: process.execPath, args: [P.stub, path.join(P.dir, 'calls.log')], env: { ELECTRON_RUN_AS_NODE: '1' } }),
  releaseSession: () => {},
};
const id = m.create(
  { title: 'probe 2343', folder: P.folder, providerId: CODEX_PROVIDER_ID },
  { autonomy: P.mode, mcpConfigFor: (sid) => codexAdapter.capabilities?.mcp?.configFor(sid, host) ?? undefined, ...(P.resume ? { resumeSessionId: P.resume } : {}) }
).id;
const pid = (): number | undefined => m.get(id)?.pid ?? undefined;
try {
  if (!(await until(() => events.some((e) => e.type === 'conversation'), 240_000))) throw new Error('did not open');
  say(`conversation ${events.flatMap((e) => (e.type === 'conversation' ? [e.id] : []))[0]} pid=${pid()}`);
  if (!P.resume) say(`model ${JSON.stringify(await m.setModel(id, 'gpt-6-luna'))} effort ${JSON.stringify(await m.setEffort(id, 'low'))}`);
  if (!P.noTurn) {
    const text = P.prompt ?? firstPrompt();
    say(`-> prompt, ${text.length} characters`);
    m.submitPrompt(id, text);
    if (P.end) {
      // in the middle: the first tool call has been seen
      await until(() => events.some((e) => e.type === 'tool-call-start' || e.type === 'permission-request' || e.type === 'turn-end' || (e.type === 'activity' && /tool_call/.test(e.label))), 90_000);
      say(`now: ${P.end}`);
      if (P.end === 'stop') m.interrupt(id);
      else spawnSync('taskkill', ['/PID', String(pid()), '/T', '/F']);
    }
    const over = await until(() => exited || events.some((e) => e.type === 'turn-end'), P.ms ?? 240_000);
    if (!over) say('TIMEOUT');
    await new Promise((r) => setTimeout(r, 1500));
    say(`status at the end: ${JSON.stringify(m.get(id)?.status)}`);
  }
} catch (err) {
  say(`ERROR ${String(err)}`);
} finally {
  if (m.get(id)) m.remove(id);
  await until(() => exited, 15_000);
  const calls = path.join(P.dir, 'calls.log');
  say(`bus calls:\n${fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '(none)'}`);
  process.exit(0);
}
