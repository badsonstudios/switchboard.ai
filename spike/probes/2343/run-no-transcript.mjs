import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../../..');
const out = path.join(process.env.PROBE_ROOT ?? path.join(root, '.claude/work_files/2343'), 'no-transcript.cjs');
execFileSync(process.execPath, [path.join(root, 'node_modules/esbuild/bin/esbuild'), path.join(here, 'no-transcript.ts'), '--bundle', '--platform=node', '--external:electron', '--log-level=error', `--outfile=${out}`]);
process.stdout.write(execFileSync(process.execPath, [out]));
