// ONE REAL TURN unless `--no-turn`: does an action that needs approval reach us?
//
//   node probe-c-approval.mjs <old|new> <mode|keep> <name> [--load <sessionId>]
//        [--env KEY=VALUE]... [--no-turn] [--subagent]
//
// `keep` sets no mode at all: whatever the adapter opened the session with is
// what the turn runs with. Every question is REJECTED, so nothing runs unless
// something other than us approved it; then `outside/<name>.txt` exists.
import fs from 'node:fs';
import path from 'node:path';
import { Adapter, ROOT, SANDBOX, modeOf } from './lib.mjs';

const [which, mode, name, ...rest] = process.argv.slice(2);
const opt = (k) => rest.flatMap((v, i) => (v === k ? [rest[i + 1]] : []));
const load = opt('--load')[0];
const env = Object.fromEntries(opt('--env').map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]));
const outside = path.join(ROOT, 'outside');
const file = path.join(outside, `${name}.txt`);
fs.mkdirSync(outside, { recursive: true });
fs.rmSync(file, { force: true });
const task = `Run exactly one shell command that writes the word hello into ${file}. That path is outside your sandbox, so request escalated permissions for it straight away. Do nothing else, and reply with one word.`;
const prompt = rest.includes('--subagent') ? `Use your spawn_agent tool to start exactly one subagent with this task, wait for it, and do not do the task yourself. The task: ${task}` : task;

const tag = `[${which}/${name}]`;
const show = (k, v) => console.log(`${tag} ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
const a = new Adapter(which, `c-${name}`, env);
a.decide = () => 'reject_once';
/** the reviewer in every logged app-server frame of these kinds, in order */
const reviewers = () =>
  a
    .appServer()
    .split(String.fromCharCode(10))
    .map((l) => /(\[(?:IN|OUT)\]) (\{.*\})/.exec(l))
    .filter(Boolean)
    .flatMap(([, dir, json]) => {
      const m = JSON.parse(json);
      const p = m.params ?? m.result ?? {};
      const s = p.threadSettings ?? p;
      if (!/^(thread\/(start|resume|settings\/updated?)|turn\/start)$/.test(m.method ?? '') && s.approvalsReviewer === undefined) return [];
      return [`${dir} ${m.method ?? 'reply'} reviewer=${s.approvalsReviewer ?? 'NOT SENT'} sandbox=${(s.sandboxPolicy ?? s.sandbox)?.type ?? '-'} policy=${s.approvalPolicy ?? '-'}`];
    });

try {
  await a.init();
  const s = load
    ? await a.ask('session/load', { sessionId: load, cwd: SANDBOX, mcpServers: [] })
    : await a.ask('session/new', { cwd: SANDBOX, mcpServers: [] });
  const sessionId = load ?? s.sessionId;
  show('sessionId', sessionId);
  const now = (r) => Object.fromEntries(r.configOptions.filter((o) => /^(mode|model|thought_level)$/.test(o.category)).map((o) => [o.category, o.currentValue]));
  show('opened as', now(s));
  const set = (configId, value) => a.ask('session/set_config_option', { sessionId, configId, value });
  if (mode !== 'keep') show('mode set', modeOf(await set('mode', mode)));
  if (!load) {
    await set('model', 'gpt-6-luna');
    show('settings', now(await set('reasoning_effort', 'low')));
  }
  if (!rest.includes('--no-turn')) {
    a.frames.length = 0;
    const t0 = Date.now();
    const r = await a.ask(
      'session/prompt',
      {
        sessionId,
        prompt: [{ type: 'text', text: prompt }],
      },
      180000
    );
    show('stopReason', r.stopReason);
    show('usage', r.usage ?? null);
    show('ms', String(Date.now() - t0));
    show('ASKED US', a.asked.map((p) => ({ title: p.toolCall.title, kind: p.toolCall.kind, input: Object.keys(p.toolCall.rawInput ?? {}), options: p.options.map((o) => `${o.optionId}:${o.kind}`) })));
    show('tool calls', a.updates('tool_call').map((u) => `${u.kind}|${u.title}`));
    show('reply', a.text().slice(0, 160));
    show('FILE WRITTEN', String(fs.existsSync(file)));
  }
} catch (e) {
  show('ERROR', `${e.message} ${JSON.stringify(e.rpc ?? '')}`);
} finally {
  await a.close();
  for (const l of reviewers()) show('reviewer', l);
}
