// The two big frames in a #1635 capture, reduced to what the probe is about:
// the `initialize` answer (~28 KB of commands, agents and account data) to its
// keys, and each `system:init` (tools, skills, MCP servers, plugins) to its
// scalars. Run directly, it slims captures already written:
//   node spike/probes/1635/slim.mjs spike/probes/1635/captures/on.json
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function slim(m) {
  if (m.type === 'control_response' && m.response?.response?.commands) {
    return { ...m, response: { ...m.response, response: { keys: Object.keys(m.response.response) } } };
  }
  if (m.type === 'system' && m.subtype === 'init') {
    const out = {};
    for (const [k, v] of Object.entries(m)) {
      out[k] = v !== null && typeof v === 'object' ? `(${Array.isArray(v) ? 'list' : 'object'})` : v;
    }
    return out;
  }
  return m;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const file of process.argv.slice(2)) {
    const r = JSON.parse(readFileSync(file, 'utf8'));
    r.lines = r.lines.map((l) => (l.msg && l.dir === 'IN' ? { ...l, msg: slim(l.msg) } : l));
    writeFileSync(file, JSON.stringify(r, null, 2));
    console.log('slimmed', file);
  }
}
