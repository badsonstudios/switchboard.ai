// #1776 probe: what ties an orchestrator's subagent to the worktree it works in?
//
// Drives the PATH `claude` the way the app does (stream-json both ways), in a
// throwaway repo with two worktrees, and asks one turn to dispatch two
// BACKGROUND subagents, each told in its prompt which worktree folder to work
// in (how `.claude/skills/orchestrate` dispatches: a pool, the path in the
// prompt, no `isolation`). A second run asks for `isolation: "worktree"`.
//
// It records every stdout frame, then prints what the question needs:
//   - the Agent tool_use input (what the dispatch itself says),
//   - the Agent tool_result / tool_use_result (ids, any worktree field),
//   - every `system` subtype seen, with background_tasks_changed in full,
//   - frames carrying parent_tool_use_id, and what they are,
//   - the subagent transcript files: their `cwd` values and first tool calls.
//
// Usage: node spike/probes/1776/probe-worker-worktree.js [pooled|isolated|foreground] > out.txt
// Cheapest model throughout. The repo is left under the temp dir; its path is
// printed last. Check `claude agents --json` afterwards for leaked sessions.
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const arg = process.argv[2];
const variant = arg === 'isolated' ? 'isolated' : 'pooled';
// `foreground`: the pooled setup, but the two agents are NOT backgrounded
const background = arg !== 'foreground';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-1776-'));
const repo = path.join(root, 'repo');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

fs.mkdirSync(repo);
git(repo, 'init', '-q', '-b', 'main');
git(repo, 'config', 'user.email', 'probe@example.invalid');
git(repo, 'config', 'user.name', 'probe');
fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
git(repo, 'add', 'a.txt');
git(repo, 'commit', '-qm', 'main: one');
const wtA = path.join(root, 'wt-alpha');
const wtB = path.join(root, 'wt-beta');
if (variant === 'pooled') {
  git(repo, 'worktree', 'add', '-q', wtA, '-b', 'feature/alpha');
  git(repo, 'worktree', 'add', '-q', wtB, '-b', 'feature/beta');
}

const task = (name, folder) =>
  variant === 'pooled'
    ? `Work ONLY in the folder ${folder} (a git worktree on branch feature/${name}). ` +
      `Create the file ${name}.txt there containing the word ${name}, run "git add" and "git commit" for it ` +
      `from that folder, then reply with the single word done.`
    : `Create the file ${name}.txt containing the word ${name} in your working folder, commit it, ` +
      `then reply with the single word done.`;

const prompt =
  `Use the Agent tool twice in ONE message to start two subagents, both with run_in_background: ${background}, ` +
  `subagent_type "general-purpose" and model "haiku"` +
  (variant === 'isolated' ? `, and isolation: "worktree"` : '') +
  `. Descriptions: "Alpha worker" and "Beta worker". ` +
  `Prompt for the first: <<${task('alpha', wtA)}>> Prompt for the second: <<${task('beta', wtB)}>> ` +
  `Do no work yourself. When both have finished, reply with the single word finished.`;

const args = [
  '-p',
  '--output-format', 'stream-json',
  '--verbose',
  '--input-format', 'stream-json',
  '--model', 'haiku',
  '--permission-mode', 'bypassPermissions',
];
const child = spawn('claude', args, { cwd: repo, shell: process.platform === 'win32' });
const frames = [];
let buf = '';
let sessionId = '';
let results = 0;
let running = 0;
let closeTimer = null;

function maybeClose() {
  // done when a result has arrived and no background task is running
  clearTimeout(closeTimer);
  if (results > 0 && running === 0) closeTimer = setTimeout(() => child.stdin.end(), 4000);
}

child.stdout.on('data', (d) => {
  buf += d.toString('utf8');
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    frames.push({ at: Date.now(), m });
    if (m.type === 'system' && m.subtype === 'init') sessionId = m.session_id;
    if (m.type === 'system' && m.subtype === 'background_tasks_changed') running = (m.tasks || []).length;
    if (m.type === 'result') results += 1;
    maybeClose();
  }
});
let err = '';
child.stderr.on('data', (d) => (err += d.toString('utf8')));
child.stdin.write(
  JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] } }) + '\n',
);
const hardStop = setTimeout(() => child.kill(), 8 * 60 * 1000);

child.on('close', (code) => {
  clearTimeout(hardStop);
  fs.writeFileSync(path.join(root, 'frames.jsonl'), frames.map((f) => JSON.stringify(f)).join('\n'));
  const t0 = frames[0] ? frames[0].at : 0;
  const short = (v, n = 400) => {
    const s = typeof v === 'string' ? v : JSON.stringify(v);
    return s.length > n ? s.slice(0, n) + '...' : s;
  };
  console.log(`== variant ${variant}  exit ${code}  frames ${frames.length}  session ${sessionId}`);
  console.log(`== root ${root}`);
  if (err.trim()) console.log('== stderr', short(err, 600));

  const kinds = {};
  for (const { m } of frames) {
    const k = m.type + (m.subtype ? ':' + m.subtype : '') + (m.parent_tool_use_id ? ' [child]' : '');
    kinds[k] = (kinds[k] || 0) + 1;
  }
  console.log('\n== frame kinds'); console.log(kinds);

  console.log('\n== timeline (system frames other than init, Agent calls and results, results)');
  for (const { at, m } of frames) {
    const ts = ((at - t0) / 1000).toFixed(1).padStart(6) + 's';
    if (m.type === 'system' && m.subtype !== 'init') {
      const { type, subtype, session_id, uuid, ...rest } = m;
      console.log(ts, 'system:' + subtype, short(rest, 900));
    } else if (m.type === 'assistant' && Array.isArray(m.message && m.message.content)) {
      for (const b of m.message.content) {
        if (b.type === 'tool_use' && !m.parent_tool_use_id && (b.name === 'Agent' || b.name === 'Task')) {
          console.log(ts, 'AGENT CALL', b.id, short(b.input, 1200));
        } else if (b.type === 'tool_use' && m.parent_tool_use_id) {
          console.log(ts, '  child of', m.parent_tool_use_id, 'tool', b.name, short(b.input, 260));
        } else if (b.type === 'text' && !m.parent_tool_use_id) {
          console.log(ts, 'parent text', short(b.text, 200));
        }
      }
    } else if (m.type === 'user' && !m.parent_tool_use_id && Array.isArray(m.message && m.message.content)) {
      for (const b of m.message.content) {
        if (b.type === 'tool_result') {
          console.log(ts, 'TOOL RESULT for', b.tool_use_id, short(b.content, 700));
          if (m.tool_use_result !== undefined) console.log(ts, '  tool_use_result', short(m.tool_use_result, 1200));
        } else if (b.type === 'text') {
          console.log(ts, 'user text (injected?)', short(b.text, 900));
        }
      }
    } else if (m.type === 'user' && typeof (m.message && m.message.content) === 'string' && !m.parent_tool_use_id) {
      console.log(ts, 'user string', short(m.message.content, 900));
    } else if (m.type === 'result') {
      console.log(ts, 'RESULT', m.subtype, short(m.result, 200));
    }
  }

  const init = frames.find((f) => f.m.type === 'system' && f.m.subtype === 'init');
  if (init) console.log('\n== init keys', Object.keys(init.m).join(','), ' cwd:', init.m.cwd);

  // the subagent transcripts
  const projects = path.join(os.homedir(), '.claude', 'projects');
  let dir = '';
  for (const p of fs.readdirSync(projects)) {
    const cand = path.join(projects, p, sessionId, 'subagents');
    if (sessionId && fs.existsSync(cand)) dir = cand;
  }
  console.log('\n== subagent transcripts in', dir || '(not found)');
  if (dir) {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (!f.endsWith('.jsonl')) {
        console.log(' ', f, short(fs.readFileSync(full, 'utf8'), 500));
        continue;
      }
      const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => {
        try { return JSON.parse(l); } catch { return {}; }
      });
      const cwds = {};
      for (const l of lines) if (l.cwd) cwds[l.cwd] = (cwds[l.cwd] || 0) + 1;
      const first = lines[0] || {};
      console.log(' ', f, 'lines', lines.length, 'agentId', first.agentId, 'gitBranch', first.gitBranch);
      console.log('    cwd values', cwds);
      console.log('    first line keys', Object.keys(first).join(','));
      console.log('    first user text', short(first.message && first.message.content, 200));
      for (const l of lines) {
        const c = l.message && l.message.content;
        if (l.type === 'assistant' && Array.isArray(c)) {
          for (const b of c) if (b.type === 'tool_use') console.log('    tool', b.name, short(b.input, 200), ' line cwd:', l.cwd);
        }
      }
    }
  }
  console.log('\n== git worktree list'); console.log(git(repo, 'worktree', 'list'));
  console.log(`\nframes: ${path.join(root, 'frames.jsonl')}`);
});
