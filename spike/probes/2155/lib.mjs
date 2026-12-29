// Harness for the issue 2155 probes: one adapter process, newline-delimited
// JSON-RPC, and a reader for the adapter's own app-server log (APP_SERVER_LOGS),
// which is where the reviewer Codex was REALLY given can be seen.
//
// Everything lives under C:/tmp/2155 (override: PROBE_ROOT):
//   old/  npm i --ignore-scripts @agentclientprotocol/codex-acp@2.2.2
//   new/  npm i --ignore-scripts @agentclientprotocol/codex-acp@2.18.0
//   sandbox/  an empty git repo, the session folder
//   out/  logs. NOT committed: they carry the account and the user's own skills.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = process.env.PROBE_ROOT || 'C:/tmp/2155';
export const SANDBOX = path.join(ROOT, 'sandbox');
const NL = String.fromCharCode(10);

export class Adapter {
  constructor(which, name, env = {}) {
    this.which = which;
    this.logDir = path.join(ROOT, 'out', `${which}-${name}`);
    fs.rmSync(this.logDir, { recursive: true, force: true });
    fs.mkdirSync(this.logDir, { recursive: true });
    this.frames = [];
    this.asked = [];
    this.decide = () => 'allow_once';
    this.nextId = 1;
    this.pending = new Map();
    const childEnv = { ...process.env, APP_SERVER_LOGS: this.logDir, ...env };
    for (const k of Object.keys(childEnv)) if (/^(CLAUDE|SWITCHBOARD_|ELECTRON_RUN_AS_NODE)/.test(k)) delete childEnv[k];
    this.child = spawn(process.execPath, [path.join(ROOT, which, 'node_modules/@agentclientprotocol/codex-acp/dist/index.js')], {
      cwd: SANDBOX,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.exited = new Promise((r) => this.child.on('exit', (code) => r(code)));
    this.stderr = '';
    this.child.stderr.on('data', (d) => (this.stderr += d));
    let buf = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf(NL)) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line) this.onFrame(JSON.parse(line));
      }
    });
  }

  onFrame(m) {
    this.frames.push(m);
    fs.appendFileSync(path.join(this.logDir, 'acp.jsonl'), JSON.stringify(m) + NL);
    if (m.method === undefined) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      if (p) m.error ? p.reject(Object.assign(new Error(m.error.message), { rpc: m.error })) : p.resolve(m.result);
      return;
    }
    if (m.id === undefined) return;
    if (m.method === 'session/request_permission') {
      this.asked.push(m.params);
      const kind = this.decide(m.params);
      const opt = m.params.options.find((o) => o.kind === kind);
      const outcome = opt ? { outcome: 'selected', optionId: opt.optionId } : { outcome: 'cancelled' };
      this.write({ jsonrpc: '2.0', id: m.id, result: { outcome } });
    } else this.write({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not in this probe' } });
  }

  write(f) {
    this.child.stdin.write(JSON.stringify(f) + NL);
  }

  ask(method, params, ms = 120000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout: ' + method)), ms);
      const done = (f) => (v) => (clearTimeout(t), f(v));
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  init() {
    return this.ask('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'switchboard-probe-2155', version: '0' },
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    });
  }

  updates(kind) {
    return this.frames.filter((f) => f.method === 'session/update' && f.params.update.sessionUpdate === kind).map((f) => f.params.update);
  }

  text() {
    return this.updates('agent_message_chunk').map((u) => u.content.text).join('');
  }

  /** what the adapter told Codex: every request of `methods`, as logged */
  appServer() {
    const out = [];
    for (const f of fs.readdirSync(this.logDir).filter((n) => n !== 'acp.jsonl')) out.push(fs.readFileSync(path.join(this.logDir, f), 'utf8'));
    return out.join(NL);
  }

  async close() {
    this.child.stdin.end();
    const code = await Promise.race([this.exited, new Promise((r) => setTimeout(() => r('grace'), 6000))]);
    if (code === 'grace') spawnSync('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { stdio: 'ignore' });
    return code;
  }
}

export const modeOf = (r) => r.configOptions?.find((o) => o.category === 'mode')?.currentValue ?? r.modes?.currentModeId;
