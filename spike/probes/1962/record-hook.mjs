// Issue 1962: the hook command the probe registers, in the app's exec form.
// Appends ONE line per hook to the log named in argv[2]: when it started, the
// event name, and the Interrupt fields. No prompt text, no transcript, no
// message content is written.
import fs from 'node:fs';

const born = Date.now();
let body = '';
process.stdin.on('data', (d) => (body += d));
process.stdin.on('end', () => {
  let e = {};
  try {
    e = JSON.parse(body);
  } catch {
    /* recorded as unparsed */
  }
  const line = {
    born,
    at: Date.now(),
    event: e.hook_event_name ?? '(unparsed)',
    source: e.source,
    reason: e.reason,
    via: e.via,
    keys: Object.keys(e).sort(),
  };
  fs.appendFileSync(process.argv[2], JSON.stringify(line) + '\n');
  process.stdout.write('{}');
});
