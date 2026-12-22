// Issue 2094: what the bundled ripgrep really does with the things the Search
// view has to get right. Run: node spike/probes/2094/rg-contract.cjs
// Findings: spike/findings/2094-ripgrep-contract.md
'use strict';
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const exe = process.platform === 'win32' ? 'rg.exe' : 'rg';
const rg = path.join(process.cwd(), 'node_modules', '@vscode', `ripgrep-${process.platform}-${process.arch}`, 'bin', exe);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-2094-'));
const root = path.join(dir, 'root');
const out = path.join(dir, 'outside');
fs.mkdirSync(path.join(root, 'sub'), { recursive: true });
fs.mkdirSync(path.join(root, 'ignored'));
fs.mkdirSync(path.join(root, '.hidden'));
fs.mkdirSync(out);

const w = (rel, body) => fs.writeFileSync(path.join(root, rel), body);
w('ascii.txt', 'one needle two needle\r\nnothing\r\nneedle\r\n');
w('accents.txt', 'h\u00e9llo \u{1f600} needle\n');
w('bom.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('needle at the start\n')]));
w('utf16.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('caf\u00e9 needle\r\n', 'utf16le')]));
w('latin1.txt', Buffer.from('caf\u00e9 needle\n', 'latin1'));
w('binary.bin', Buffer.concat([Buffer.from('needle '), Buffer.from([0, 1, 2]), Buffer.from('needle\n')]));
w('long.min.js', 'x'.repeat(5000) + 'needle' + 'y'.repeat(5000) + '\n');
w('ignored/a.txt', 'needle\n');
w('.hidden/a.txt', 'needle\n');
w('.gitignore', 'ignored/\n');
w('-dash.txt', 'needle --pre=x\n');
fs.writeFileSync(path.join(out, 'secret.txt'), 'needle secret\n');
let linked = 'no';
try {
  fs.symlinkSync(out, path.join(root, 'link'), 'junction');
  linked = 'yes';
} catch (e) {
  linked = String(e.code);
}

function run(title, args, env) {
  const r = spawnSync(rg, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, input: '' });
  console.log(`\n== ${title}\n   exit ${r.status}`);
  for (const line of r.stdout.split('\n').filter(Boolean)) console.log('   ' + line.slice(0, 330));
  if (r.stderr) console.log('   stderr: ' + r.stderr.trim().split('\n').join('\n           '));
}

const base = ['--no-config', '--json', '--no-follow', '--no-messages'];
console.log('junction made:', linked);
run('plain, not a repository', [...base, '--fixed-strings', '-e', 'needle', '--', '.']);
run('ignore rules without a repository (--no-require-git)', [...base, '--no-require-git', '-l', '-e', 'needle', '--', '.'].filter((a) => a !== '--json'));
run('hidden, .git left out', ['--no-config', '-l', '--hidden', '--glob', '!.git', '-e', 'needle', '--', '.']);
run('the linked folder named as the glob', ['--no-config', '-l', '--glob', 'link/**', '-e', 'needle', '--', '.']);
run('a glob that climbs', ['--no-config', '-l', '--glob', '../outside/**', '-e', 'needle', '--', '.']);
run('a query that looks like a flag', [...base, '--fixed-strings', '-e', '--pre=x', '--', '.']);
run('a glob that looks like a flag, joined', ['--no-config', '-l', '--glob=--pre=x', '-e', 'needle', '--', '.']);
run('a bad pattern', [...base, '-e', '(', '--', '.']);
run('a bad glob', [...base, '--glob', '{a', '-e', 'needle', '--', '.']);
run('a pattern that matches nothing wide', [...base, '-e', 'x*', '--', 'ascii.txt']);
run('look-around needs another engine', [...base, '-e', '(?<=one )needle', '--', '.']);
run('look-around, --engine auto', [...base, '--engine', 'auto', '-e', '(?<=one )needle', '--', '.']);
run('a line break in the pattern', [...base, '--fixed-strings', '-e', 'a\nb', '--', '.']);
run('end of line on CRLF, --crlf', [...base, '--crlf', '-e', 'needle$', '--', 'ascii.txt']);
run('a config file that adds a flag', ['--no-config', '-l', '-e', 'needle', '--', '.'], {
  RIPGREP_CONFIG_PATH: path.join(root, 'ascii.txt'),
});
run('case: --glob on Windows', ['--no-config', '-l', '--glob', '*.TXT', '-e', 'needle', '--', '.']);
run('whole word around a symbol', [...base, '-w', '--fixed-strings', '-e', '--pre', '--', '.']);

fs.rmSync(dir, { recursive: true, force: true });
