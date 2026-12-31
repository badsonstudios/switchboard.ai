// A stand-in for the Session Bus as a worker session sees it, for `worker.ts`. The
// tools are the app's own descriptors (imported); each call is written to a log.
//
//   node stub-bus.cjs <calls.log>      (bundled by run.mjs)
import fs from 'node:fs';
import readline from 'node:readline';
import { TOOLS } from '../../../src/main/bus/bus-tools';

const log = process.argv[2];
const NAMES = ['report_to_pm', 'set_item_stage', 'set_session_note', 'start_session'];
let reported = false;
const call = (name: string, args: Record<string, unknown>): { text: string; isError?: true } => {
  if (name === 'set_item_stage') return { text: `Your item 21 is at "${String(args.stage)}" now.` };
  if (name === 'start_session') return { text: 'only a PM starts sessions', isError: true };
  if (name === 'report_to_pm') {
    if (reported) return { text: 'you have already reported; a second report is refused', isError: true };
    reported = true;
    return { text: 'Reported. "Scratch PM" has your report. Do not report again.' };
  }
  return { text: 'noted' };
};
const out = (id: unknown, result: unknown): boolean => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  if (!l.trim()) return;
  const m = JSON.parse(l) as { id?: number; method: string; params: { protocolVersion?: string; name: string; arguments?: Record<string, unknown> } };
  if (m.id === undefined) return;
  if (m.method === 'initialize') out(m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'switchboard', version: '0' } });
  else if (m.method === 'tools/list') out(m.id, { tools: TOOLS.filter((t) => NAMES.includes(t.name)) });
  else if (m.method === 'tools/call') {
    const r = call(m.params.name, m.params.arguments ?? {});
    fs.appendFileSync(log, `${m.params.name} ${JSON.stringify(m.params.arguments ?? {})} => ${r.text}\n`);
    out(m.id, { content: [{ type: 'text', text: r.text }], ...(r.isError ? { isError: true } : {}) });
  } else out(m.id, {});
});
