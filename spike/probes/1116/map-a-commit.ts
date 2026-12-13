// Probe for issue 1116: draw the Review map of one REAL commit of this
// repository, as text, with timings — the evidence behind
// `spike/findings/1116-review-map.md`.
//
//   npx vite-node spike/probes/1116/map-a-commit.ts -- eb412581
//
// It runs the app's own `computeMap` (the worker's whole job: Monaco's line diff,
// the Babel parse, the tree) on the commit's parent and the commit, exactly as
// the tab would see that change left uncommitted. No model is called. Needs full
// history (CI's shallow clone does not have it), which is why this is a probe and
// not a test.
import { execFileSync } from 'child_process';
import { computeMap, type FileInput } from '../../../src/renderer/src/lib/review-map/compute';
import { countLevel, kindFromStatus, type MapNode } from '../../../src/renderer/src/lib/review-map/model';

const sha = process.argv.slice(2).find((a) => a !== '--') ?? 'eb412581';
const git = (...args: string[]): string =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const show = (rev: string, path: string): string => {
  try {
    return git('show', `${rev}:${path}`);
  } catch {
    return '';
  }
};

const files: FileInput[] = git('diff', '--name-status', '--no-renames', `${sha}^`, sha)
  .trim()
  .split('\n')
  .map((line) => {
    const [letter, path] = line.split('\t');
    const xy = letter === 'A' ? 'A.' : letter === 'D' ? 'D.' : 'M.';
    return { path, kind: kindFromStatus({ xy }), original: show(`${sha}^`, path), modified: show(sha, path) };
  });

const t0 = performance.now();
const { map, stats } = computeMap(files);
const total = performance.now() - t0;

const lines = (n: MapNode, depth: number, out: string[]): void => {
  const pad = '  '.repeat(depth);
  const size = n.adds || n.dels ? ` +${n.adds ?? 0} -${n.dels ?? 0}` : '';
  const why = n.noFunctions ? ` [no functions: ${n.noFunctions}]` : '';
  const label = n.level === 'other' ? `(outside functions, ${n.hunks} hunks)` : n.label || '(top level)';
  out.push(`${pad}${n.level} ${label} — ${n.kind}${size}${n.line ? ` @${n.line}` : ''}${why}`);
  for (const c of n.children) lines(c, depth + 1, out);
};
const out: string[] = [];
lines(map, 0, out);
console.log(out.join('\n'));
console.log('');
console.log(
  `${countLevel(map, 'file')} files, ${countLevel(map, 'group')} groups, ${countLevel(map, 'function')} functions, ` +
    `${countLevel(map, 'other')} outside-function boxes`
);
const textLines = files.reduce((n, f) => n + f.original.split('\n').length + f.modified.split('\n').length, 0);
console.log(
  `computeMap ${total.toFixed(0)} ms (diff ${stats.diffMs.toFixed(0)} ms, parse ${stats.parseMs.toFixed(0)} ms, ` +
    `${stats.outlinedFiles} files outlined, ${textLines} lines read across both sides)`
);
