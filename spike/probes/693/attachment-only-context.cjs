// Issue 693: for each attachment-only user line in a transcript, print the
// SHAPES of it and of its neighbours. No conversation text is printed.
// Usage: node attachment-only-context.cjs <file.jsonl>
'use strict';
const fs = require('fs');

const file = process.argv[2];
const entries = [];
for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  try { entries.push(JSON.parse(line)); } catch { entries.push(null); }
}
const shape = (e) => {
  if (!e) return 'unparsable';
  const c = e.message && e.message.content;
  const kinds = typeof c === 'string' ? 'string' : Array.isArray(c) ? c.map((x) => x && x.type).join(',') : '-';
  const textLen = Array.isArray(c) ? c.filter((x) => x && x.type === 'text').map((x) => (x.text || '').length).join('/') : typeof c === 'string' ? String(c.length) : '';
  return `${e.type}${e.subtype ? ':' + e.subtype : ''} isMeta=${e.isMeta === undefined ? 'absent' : e.isMeta} kinds=[${kinds}] textLen=${textLen} entrypoint=${e.entrypoint} promptSource=${e.promptSource === undefined ? 'absent' : JSON.stringify(e.promptSource)} origin=${e.origin === undefined ? 'absent' : JSON.stringify(e.origin && e.origin.kind)} version=${e.version}`;
};
entries.forEach((e, i) => {
  if (!e || e.type !== 'user' || !Array.isArray(e.message && e.message.content)) return;
  const c = e.message.content;
  const media = c.some((x) => x && (x.type === 'image' || x.type === 'document'));
  const text = c.some((x) => x && x.type === 'text' && x.text && x.text.trim());
  const tr = c.some((x) => x && x.type === 'tool_result');
  if (!media || text || tr) return;
  console.log(`--- attachment-only at line ${i + 1}`);
  for (let j = Math.max(0, i - 3); j <= Math.min(entries.length - 1, i + 3); j++) {
    console.log(`${j === i ? '>>' : '  '} ${j + 1}: ${shape(entries[j])}`);
  }
});
