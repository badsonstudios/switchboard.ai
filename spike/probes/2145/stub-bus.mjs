// A stand-in for the Session Bus: one tool, `report_to_orchestrator`, that
// writes its input to the log file given as argv[2] and says "Reported."
import fs from 'node:fs';
import readline from 'node:readline';

const out = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  if (!l.trim()) return;
  const m = JSON.parse(l);
  if (m.id === undefined) return;
  if (m.method === 'initialize')
    return out(m.id, {
      protocolVersion: m.params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'switchboard', version: '0' },
    });
  if (m.method === 'tools/list')
    return out(m.id, {
      tools: [
        {
          name: 'report_to_orchestrator',
          description:
            'Report the outcome of the task you were given to the session that started this one. Only for a session ' +
            'started by another switchboard session. Call it EXACTLY ONCE, when the task is finished.',
          inputSchema: {
            type: 'object',
            properties: { outcome: { type: 'string', enum: ['done', 'failed', 'blocked'] }, summary: { type: 'string' } },
            required: ['outcome', 'summary'],
          },
        },
      ],
    });
  if (m.method === 'tools/call') {
    fs.appendFileSync(process.argv[2], JSON.stringify(m.params.arguments) + '\n');
    return out(m.id, { content: [{ type: 'text', text: 'Reported.' }] });
  }
  out(m.id, {});
});
