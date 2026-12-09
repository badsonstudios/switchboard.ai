// Live check of the SHIPPED code path for issue 1629: `addMcpServer` →
// `runMcp` → `execSpec` → `execFile`, with the JSON on stdin, against the CLI
// on PATH. `probe-add-json-stdin.mjs` measured the CLI with a spawn of its own;
// this runs ours.
//
// Same safety rules as that probe: project scope only, in a throwaway folder
// it creates under argv[2] (default: OS temp) and deletes, fake secrets, no
// model turn. It runs with whatever environment it was started in, so started
// from inside a Claude Code session it also proves the guard variable is
// removed for the child.
//
//   npx vite-node spike/probes/1629/live-add-route.ts C:/tmp
import fs from 'fs';
import os from 'os';
import path from 'path';
import { addMcpServer } from '../../../src/main/providers/claude-mcp-add';
import { runMcp } from '../../../src/main/providers/claude-mcp-cli';
import { buildRemoveArgs } from '../../../src/shared/mcp-args';
import type { McpAddRequest } from '../../../src/shared/mcp';

const FAKE = 'fake-secret-1629-not-real';
const parent = process.argv[2] || os.tmpdir();
fs.mkdirSync(parent, { recursive: true });
const dir = fs.mkdtempSync(path.join(parent, 'sb-live-1629-'));
const mcpJson = path.join(dir, '.mcp.json');
const log = { info: (msg: string, fields?: Record<string, unknown>) => console.log(`log: ${msg} ${JSON.stringify(fields)}`) };

const requests: McpAddRequest[] = [
  {
    name: 'sb-probe-1629',
    scope: 'project',
    transport: 'stdio',
    target: 'node',
    args: ['--version'],
    env: [{ key: 'API_KEY', value: FAKE }],
  },
  {
    name: 'sb-probe-1629-web',
    scope: 'project',
    transport: 'http',
    target: 'https://example.invalid/mcp',
    headers: [{ key: 'Authorization', value: `Bearer ${FAKE}` }],
  },
];

async function main(): Promise<void> {
  console.log(`CLAUDE_CODE_CHILD_SESSION inherited: ${process.env.CLAUDE_CODE_CHILD_SESSION ?? '(unset)'}`);
  try {
    for (const req of requests) {
      console.log(`add ${req.name}:`, JSON.stringify(await addMcpServer(dir, req, [FAKE], { log })));
    }
    console.log(`duplicate:`, JSON.stringify(await addMcpServer(dir, requests[0], [FAKE], { log })));
    console.log(fs.readFileSync(mcpJson, 'utf8'));
    for (const req of requests) {
      console.log(`remove ${req.name}:`, JSON.stringify(await runMcp(dir, buildRemoveArgs(req.name, 'project'))));
    }
    console.log(`at end: ${fs.readFileSync(mcpJson, 'utf8')}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`folder removed: ${!fs.existsSync(dir)}`);
  }
}

void main();
