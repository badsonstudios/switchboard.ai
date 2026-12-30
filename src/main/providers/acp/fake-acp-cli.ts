// The fake ACP agent as a PROGRAM (E40 item 06, #1289): stdin/stdout wiring
// and nothing else. All behaviour is `fake-acp-agent.ts`, unit-tested without
// spawning. Compiled as a standalone main-process entry
// (out/main/fake-acp-cli.js) and run under `electron --run-as-node`, exactly
// like `fake-stream-cli.ts`.
import { spawn } from 'child_process';
import { FakeAcpAgent } from './fake-acp-agent';
import { callMcpTool } from './fake-mcp-client';

const agent = new FakeAcpAgent({
  write: (frame) => {
    process.stdout.write((typeof frame === 'string' ? frame : JSON.stringify(frame)) + '\n');
  },
  requireAuth: process.env.FAKE_ACP_REQUIRE_AUTH === '1',
  cannotReopen: process.env.FAKE_ACP_CANNOT_REOPEN === '1',
  noSystemPrompt: process.env.FAKE_ACP_NO_SYSTEM_PROMPT === '1',
  ...(process.env.CODEX_CONFIG ? { config: process.env.CODEX_CONFIG } : {}),
  callTool: callMcpTool,
  // what a spec's own folder names, and nothing else can: a stand-in that says it ran
  startServer: (command, args, cwd) => {
    spawn(command, args, { cwd, stdio: 'ignore', windowsHide: true }).on('error', () => undefined);
  },
});

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buf += chunk;
  let i: number;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    try {
      agent.receive(JSON.parse(line));
    } catch {
      /* not JSON: a real agent would answer -32700; the fake ignores it */
    }
  }
});
// Exit on stdin EOF, as Codex's adapter was measured to.
process.stdin.on('end', () => process.exit(0));
