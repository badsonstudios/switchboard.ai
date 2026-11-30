// Issue 1218: bridges bench.py's stdin/stdout line protocol to main.cjs over
// Node's IPC channel, because Electron's main process on Windows does not
// receive piped stdin.
//
//   node relay.mjs <electron executable> <main.cjs> [args for main.cjs...]
//
// Electron and every process it starts are children of this one, so they all
// land in bench.py's job object and their CPU and memory are counted.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const [electron, ...rest] = process.argv.slice(2);
const child = spawn(electron, rest, { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
child.on('message', (m) => process.stdout.write(String(m) + '\n'));
child.on('exit', (code) => process.exit(code ?? 0));
const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => child.connected && child.send(line));
rl.on('close', () => child.connected && child.disconnect());
