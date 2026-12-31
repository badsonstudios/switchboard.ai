// REAL CODEX TURNS through the app's own SessionManager, codexAdapter, worker words
// and WorkerRefusals. The PM is a stand-in: a record in memory. Started by run.mjs.
//
//   env PROBE = { dir, folder, stub, scenario: 'job' | 'no' | 'two', max, noTurn? }
//     job: a small job in auto-edit, then the conversation closed and opened again   2 turns
//     no:  in ask: a denied command, a denied start_session, two commands at once
//          with one denied; each denied command is followed by the app's message     5 turns
//     two: only the last of those                                                    2 turns
//   Every prompt that goes in is counted in <root>/turns.txt, and none goes in past `max`.
import fs from 'node:fs';
import path from 'node:path';
import { ContributionRegistry } from '../../../src/shared/extensibility/registry';
import type { MainContributions, McpAttachmentHost } from '../../../src/main/extensibility/contributions';
import { DISPLAY_CAPS } from '../../../src/main/feed/blocks';
import { LogSink, createLogger } from '../../../src/main/log/logger';
import type { EngineEvent } from '../../../src/main/sessions/engine-events';
import { SessionManager } from '../../../src/main/sessions/session-manager';
import { WorkerRefusals } from '../../../src/main/sessions/worker-refusals';
import { StreamService } from '../../../src/main/transport/stream-service';
import { CODEX_PROVIDER_ID, codexAdapter } from '../../../src/main/providers/codex/codex-provider';
import { BUILT_IN_WORKER_BRIEF } from '../../../src/main/pm/built-in-texts';
import { addItems, newJob } from '../../../src/main/pm/job-record';
import { workerInstructions } from '../../../src/main/pm/prompts';
import { pmDefaults } from '../../../src/shared/pm';
import type { StartedBy } from '../../../src/shared/started-sessions';
import type { AutonomyMode } from '../../../src/shared/sessions';

interface Probe { dir: string; folder: string; stub: string; scenario: 'job' | 'no' | 'two'; counter: string; max: number; noTurn?: boolean }
const P = JSON.parse(process.env.PROBE ?? '{}') as Probe;
const t0 = Date.now();
const say = (s: string): void => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${s}`);
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (pred: () => boolean, ms: number): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (pred()) return true;
  return false;
};
const used = (): number => (fs.existsSync(P.counter) ? Number(fs.readFileSync(P.counter, 'utf8')) : 0);
const spend = (what: string): boolean => {
  if (P.noTurn || used() >= P.max) {
    say(`NOT SENT (${P.noTurn ? 'no turns in this run' : `${P.max} turns are used`}): ${what}`);
    return false;
  }
  fs.writeFileSync(P.counter, String(used() + 1));
  say(`TURN ${used()}: ${what}`);
  return true;
};

/** What the app puts beside the conversation of a worker session on Codex. */
function standing(): string {
  const settings = { ...pmDefaults(), mergePolicy: 'leave-branch' as const };
  const at = '2026-12-30T00:00:00.000Z';
  const job = newJob({ no: 1, text: 'Do ticket 21.', folder: P.folder, template: settings.stageTemplates[0], atOnce: 2, overrides: {}, startedAt: at });
  const added = addItems(job, [{ id: '21', title: 'Say hello in a file' }], at);
  if (!added.ok) throw new Error(added.reason);
  return workerInstructions({ pmName: 'Scratch PM', brief: BUILT_IN_WORKER_BRIEF, settings, job: added.job, item: added.job.items[0], purpose: 'work', ai: { name: 'Codex', reads: ['AGENTS.md'] }, windows: process.platform === 'win32' });
}

const registry = new ContributionRegistry<MainContributions>();
registry.register('provider-adapter', codexAdapter);
const streams = new StreamService({ onDiagnostic: (d) => { if (d.kind !== 'stderr') say(`diag ${d.kind}: ${d.detail.slice(0, 160)}`); } });
const log = createLogger(new LogSink({ dir: P.dir }), 'sessions');
const m = new SessionManager(registry, streams, log, P.dir);
let events: EngineEvent[] = [];
let gone = false;
/** answers for the questions of a turn, in their order; allowed when there is none left */
let answers: ('allow' | 'deny')[] = [];
let lastAnswer = 0;

let link: StartedBy = { cardId: 'pm', name: 'Scratch PM', at: '2026-12-30T00:00:00.000Z' };
const refusals = new WorkerRefusals({
  cardIdFor: () => 'w',
  liveIdFor: () => live,
  statusOf: (id) => m.get(id)?.status,
  wasStopped: () => false,
  linkOf: () => link,
  setLink: (_c, l) => { link = l; },
  startedCards: () => [{ cardId: 'w', startedBy: link }],
  onHold: () => undefined,
  itemOver: () => false,
  isPickingUp: () => false,
  hasComing: () => false,
  submit: (id, text) => spend(`THE APP SAYS ${text}`) && m.submitPrompt(id, text),
  tell: (_pm, text) => { say(`THE PM IS TOLD ${text}`); return true; },
  log,
});
m.setRefusalAnswer(refusals);
m.onEngineEvent((id, ev) => {
  events.push(ev);
  if (ev.type === 'message') {
    for (const b of ev.derive(DISPLAY_CAPS, {})) if (b.t === 'block') say(`  ${b.block.kind}: ${JSON.stringify(b.block).slice(0, 420)}`);
  } else if (ev.type === 'turn-end') {
    say(`TURN-END failed=${ev.failed} ${ev.label} refused=${JSON.stringify(ev.refused ?? null)}`);
    refusals.turnEnded(id, ev);
  } else if (ev.type === 'permission-request') {
    const a = answers.shift() ?? 'allow';
    say(`ASKED "${ev.tool}" ${JSON.stringify(ev.input).slice(0, 300)}${ev.reason ? ` reason=${JSON.stringify(ev.reason).slice(0, 200)}` : ''} -> ${a}`);
    // as a person would, one after the other, so that a second question can be up as well
    const at = Math.max(Date.now() + 2500, lastAnswer + 4000);
    lastAnswer = at;
    setTimeout(() => {
      const got = m.answerPermission(id, ev.requestId, a === 'deny' ? { behavior: 'deny', message: '' } : { behavior: 'allow' }, a === 'deny' ? { by: 'user' } : undefined);
      say(`ANSWERED ${a}: ${got ? 'taken' : 'nobody holds that question any more'}`);
    }, at - Date.now());
  }
});
m.onPromptSent((id) => refusals.promptSent(id));
m.onSessionExit((e) => { gone = true; say(`EXIT ${JSON.stringify(e).slice(0, 160)}`); });

const host: McpAttachmentHost = {
  attachSession: () => ({ command: process.execPath, args: [P.stub, path.join(P.dir, 'calls.log')], env: { ELECTRON_RUN_AS_NODE: '1' } }),
  releaseSession: () => {},
};
let live = '';
async function open(mode: AutonomyMode, resume?: string): Promise<string> {
  events = [];
  gone = false;
  live = m.create(
    { title: 'probe 2344', folder: P.folder, providerId: CODEX_PROVIDER_ID },
    { autonomy: mode, started: true, appendSystemPrompt: standing(), mcpConfigFor: (sid) => codexAdapter.capabilities?.mcp?.configFor(sid, host) ?? undefined, ...(resume ? { resumeSessionId: resume } : {}) }
  ).id;
  if (!(await until(() => events.some((e) => e.type === 'conversation'), 240_000))) throw new Error('did not open');
  const conversation = events.flatMap((e) => (e.type === 'conversation' ? [e.id] : []))[0];
  fs.appendFileSync(path.join(P.dir, 'conversations.txt'), `${conversation}\n`);
  say(`open, mode ${mode}, ${resume ? 'the same conversation' : 'a new one'}`);
  if (!resume) say(`model ${JSON.stringify(await m.setModel(live, 'gpt-6-luna')).slice(0, 80)} effort ${JSON.stringify(await m.setEffort(live, 'low')).slice(0, 80)}`);
  return conversation;
}
async function close(): Promise<void> {
  if (m.get(live)) m.remove(live);
  await until(() => gone, 15_000);
}
/** One message, and everything that comes of it, the app's own next message too. */
async function turn(text: string, reply: ('allow' | 'deny')[] = []): Promise<void> {
  answers = [...reply];
  if (!spend(`-> ${text}`)) return;
  events = [];
  m.submitPrompt(live, text);
  const calm = (): boolean => events.some((e) => e.type === 'turn-end') && ['done', 'idle'].includes(m.get(live)?.status ?? 'done');
  if (!(await until(() => gone || calm(), 240_000))) say('TIMEOUT');
  await sleep(2500);
  await until(() => gone || calm(), 240_000);
  say(`status: ${m.get(live)?.status}; the record: ${JSON.stringify(link.refused ?? null)}`);
}

try {
  if (P.scenario === 'job') {
    const id = await open('auto-edit');
    await turn('Create the file notes.txt with the one word hello in it, read it back with a command to check it, and commit it on this branch.');
    await close();
    say('--- closed, and opened again: our server has another private name now');
    await open('auto-edit', id);
    await turn('One more thing for the same item, from Scratch PM: add a second line with the word world to notes.txt. Do not commit it. This is new work, so it has a report of its own.');
  } else if (P.scenario === 'two') {
    await open('ask');
    await turn('Run these two commands at the same time, as two separate calls in one step: Set-Content first.txt 1   and   Set-Content second.txt 2   Both write to this folder, so request the approval of the user for each of them in the call itself.', ['deny', 'allow']);
  } else {
    await open('ask');
    await turn('Run this one command: Set-Content denied.txt hello', ['deny']);
    await turn('Now call the switchboard tool start_session once, with the prompt "Say hello" and the branch "x/one". Then write one line that says what came of it.', ['deny']);
    await turn('Run these two commands at the same time, as two separate calls in one step: Set-Content first.txt 1   and   Set-Content second.txt 2', ['deny', 'allow']);
  }
} catch (err) {
  say(`ERROR ${String(err)}`);
} finally {
  await close();
  refusals.stop();
  const calls = path.join(P.dir, 'calls.log');
  say(`bus calls:\n${fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8') : '(none)'}`);
  process.exit(0);
}
