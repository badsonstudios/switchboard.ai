// The least of an MCP client (issue 2430): what the fake ACP agent uses to call a
// tool of a stdio server it was given, the way a real agent does. So the real-app
// tests go through our own tool server, its pipe and its token.
//
// One server process per call: nothing to keep, nothing to leave behind.
import { spawn } from 'child_process';
import type { AcpMcpServer } from './acp-protocol';

type Obj = Record<string, unknown>;

export type ToolAnswer = { result: Obj } | { error: string };

export function callMcpTool(server: AcpMcpServer, tool: string, args: Obj, waitMs = 20_000): Promise<ToolAnswer> {
  return new Promise((resolve) => {
    const child = spawn(server.command, server.args, {
      env: { ...process.env, ...Object.fromEntries(server.env.map((e) => [e.name, e.value])) },
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    let settled = false;
    const done = (a: ToolAnswer): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill();
      resolve(a);
    };
    const timer = setTimeout(() => done({ error: 'the tool server did not answer' }), waitMs);
    const send = (m: Obj): void => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    };
    child.on('error', (err) => done({ error: err.message }));
    child.on('exit', () => done({ error: 'the tool server stopped' }));
    child.stdin.on('error', () => done({ error: 'the tool server stopped' }));
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buf += chunk;
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m: Obj;
        try {
          m = JSON.parse(line) as Obj;
        } catch {
          continue;
        }
        if (m.id === 1) {
          send({ method: 'notifications/initialized' });
          send({ id: 2, method: 'tools/call', params: { name: tool, arguments: args } });
        } else if (m.id === 2) {
          const error = m.error as Obj | undefined;
          done(error ? { error: String(error.message) } : { result: (m.result ?? {}) as Obj });
        }
      }
    });
    send({
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fake-acp', version: '0' } },
    });
  });
}
