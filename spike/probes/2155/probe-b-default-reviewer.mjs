// No model turn: ask each bundled Codex, directly over `codex app-server`, which
// reviewer it gives a thread when nobody names one. `node probe-b-default-reviewer.mjs`
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT, SANDBOX } from './lib.mjs';

const NL = String.fromCharCode(10);
const CASES = [
  ['nothing said', {}],
  ['workspace-write', { sandbox: 'workspace-write', approvalPolicy: 'on-request' }],
  ['workspace-write + reviewer user', { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' }],
  ['workspace-write + config approvals_reviewer user', { sandbox: 'workspace-write', approvalPolicy: 'on-request', config: { approvals_reviewer: 'user' } }],
  ['read-only', { sandbox: 'read-only', approvalPolicy: 'on-request' }],
];

async function run(which) {
  const child = spawn(process.execPath, [path.join(ROOT, which, 'node_modules/@openai/codex/bin/codex.js'), 'app-server'], {
    cwd: SANDBOX,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
  const pending = new Map();
  let buf = '';
  let id = 0;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf(NL)) >= 0) {
      const m = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (m.method === undefined) pending.get(m.id)?.(m);
    }
  });
  const ask = (method, params) =>
    new Promise((r, j) => {
      const n = ++id;
      setTimeout(() => j(new Error('timeout ' + method)), 30000).unref();
      pending.set(n, r);
      child.stdin.write(JSON.stringify({ id: n, method, params }) + NL);
    });
  try {
    const init = await ask('initialize', { clientInfo: { name: 'switchboard-probe-2155', version: '0' }, capabilities: { experimentalApi: true } });
    console.log(`[${which}] ${init.result.userAgent.split(' ')[0]}`);
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + NL);
    for (const [name, p] of CASES) {
      const r = await ask('thread/start', { cwd: SANDBOX, ...p });
      const t = r.result;
      console.log(`[${which}] ${name}: ${t ? JSON.stringify({ sandbox: t.sandbox?.type, approvalPolicy: t.approvalPolicy, approvalsReviewer: t.approvalsReviewer }) : JSON.stringify(r.error)}`);
    }
  } finally {
    child.stdin.end();
    const done = await Promise.race([new Promise((r) => child.on('exit', () => r(true))), new Promise((r) => setTimeout(() => r(false), 5000))]);
    if (!done) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  }
}
await Promise.all(['old', 'new'].map((w) => run(w).catch((e) => console.log(`[${w}] ERROR ${e.message}`))));
