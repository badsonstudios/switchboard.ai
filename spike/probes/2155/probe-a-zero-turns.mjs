// No model turn: initialize, session/new, what each setting offers, and every
// mode set once. `node probe-a-zero-turns.mjs old|new`
import { Adapter, SANDBOX, modeOf } from './lib.mjs';

const which = process.argv[2];
const a = new Adapter(which, 'zero');
const show = (k, v) => console.log(`[${which}] ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
try {
  const init = await a.init();
  show('agentInfo', init.agentInfo);
  show('capabilities', init.agentCapabilities);
  show('authMethods', init.authMethods.map((m) => m.id));
  const s = await a.ask('session/new', { cwd: SANDBOX, mcpServers: [] });
  show('session/new keys', Object.keys(s));
  for (const o of s.configOptions) {
    const flat = o.options?.flatMap((x) => (x.group ? x.options.map((y) => `${x.group}/${y.value}`) : [x.value]));
    show(`option ${o.id} (${o.category}, ${o.type})`, { current: o.currentValue, values: flat });
  }
  show('modes', s.modes);
  show('models', { current: s.models?.currentModelId, n: s.models?.availableModels?.length });
  for (const v of ['workspace-write', 'read-only', 'agent-full-access', 'workspace-write']) {
    const r = await a.ask('session/set_config_option', { sessionId: s.sessionId, configId: 'mode', value: v });
    show(`set mode ${v}`, modeOf(r));
  }
  const m = await a.ask('session/set_config_option', { sessionId: s.sessionId, configId: 'model', value: 'gpt-6-luna' }).catch((e) => e.message);
  show('set model gpt-6-luna', typeof m === 'string' ? m : m.configOptions.filter((o) => /model|thought/.test(o.category)).map((o) => [o.id, o.currentValue]));
  const e = await a.ask('session/set_config_option', { sessionId: s.sessionId, configId: 'reasoning_effort', value: 'low' }).catch((x) => x.message);
  show('set effort low', typeof e === 'string' ? e : e.configOptions.find((o) => o.category === 'thought_level').currentValue);
  const kinds = {};
  for (const f of a.frames) if (f.method) kinds[f.params?.update?.sessionUpdate ?? f.method] = (kinds[f.params?.update?.sessionUpdate ?? f.method] ?? 0) + 1;
  show('notifications', kinds);
} catch (e) {
  show('ERROR', `${e.message} ${JSON.stringify(e.rpc ?? '')}`);
} finally {
  show('exit', String(await a.close()));
  show('stderr bytes', String(a.stderr.length));
}
