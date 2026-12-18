// Issue 2027 / issue 693: read SHAPES ONLY out of real Claude Code transcripts.
// Prints no conversation text: types, flags, content-item types, lengths, and
// whether ids are present. Usage: node transcript-shapes.cjs <projectsDir> [maxFiles]
'use strict';
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
const maxFiles = Number(process.argv[3] || 400);
const files = [];
for (const d of fs.readdirSync(root)) {
  const dir = path.join(root, d);
  let st;
  try { st = fs.statSync(dir); } catch { continue; }
  if (!st.isDirectory()) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    const p = path.join(dir, f);
    try { files.push({ p, m: fs.statSync(p).mtimeMs, v: '' }); } catch { /* gone */ }
  }
}
files.sort((a, b) => b.m - a.m);
const pick = files.slice(0, maxFiles);

const tally = new Map();
const bump = (k) => tally.set(k, (tally.get(k) || 0) + 1);
const versions = new Set();
const attachOnly = [];
const thinkingTurns = { withThinkingLine: 0, thinkingEmpty: 0, thinkingNonEmpty: 0 };

for (const { p } of pick) {
  let text;
  try { text = fs.readFileSync(p, 'utf8'); } catch { continue; }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.version) versions.add(e.version);
    if (e.type !== 'user' && e.type !== 'assistant') continue;
    const c = e.message && e.message.content;
    const kinds = typeof c === 'string' ? ['string'] : Array.isArray(c) ? c.map((x) => x && x.type) : ['?'];
    const key = `${e.type} isMeta=${e.isMeta === undefined ? 'absent' : e.isMeta} kinds=${[...new Set(kinds)].sort().join('+')} msgId=${!!(e.message && e.message.id)} uuid=${!!e.uuid}`;
    bump(key);
    if (e.type === 'assistant' && kinds.includes('thinking')) {
      thinkingTurns.withThinkingLine++;
      const t = c.find((x) => x.type === 'thinking');
      if (t && t.thinking) thinkingTurns.thinkingNonEmpty++; else thinkingTurns.thinkingEmpty++;
    }
    if (e.type === 'user' && Array.isArray(c)) {
      const hasMedia = c.some((x) => x && (x.type === 'image' || x.type === 'document'));
      const hasText = c.some((x) => x && x.type === 'text' && x.text && x.text.trim());
      const hasToolResult = c.some((x) => x && x.type === 'tool_result');
      if (hasMedia && !hasText && !hasToolResult) {
        attachOnly.push({
          file: path.basename(p),
          version: e.version,
          isMeta: e.isMeta === undefined ? 'absent' : e.isMeta,
          kinds: kinds.join(','),
          keys: Object.keys(e).sort().join(','),
        });
      }
    }
  }
}

console.log(`files scanned: ${pick.length} of ${files.length}`);
console.log(`versions seen: ${[...versions].sort().slice(-8).join(' ')}`);
console.log('thinking lines:', JSON.stringify(thinkingTurns));
for (const [k, n] of [...tally].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(String(n).padStart(7), k);
console.log(`attachment-only user lines: ${attachOnly.length}`);
for (const a of attachOnly.slice(0, 20)) console.log(JSON.stringify(a));
