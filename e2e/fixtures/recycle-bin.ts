// Where a file goes when the app deletes it, and taking it out again (issue 2095).
//
// WINDOWS: the real Recycle Bin of whoever runs this, so it is read with care. Each
// item is a pair of files in a folder per user: `$I…` says where it came from and
// `$R…` is the thing itself. Only the pairs that came from under the folder a test
// names are looked at any further, and only those are ever removed. NOTHING HERE
// EMPTIES THE BIN, and nothing may.
//
// LINUX: a machine without a desktop has no bin to look in, so the app is given a
// `trash-put` of our own (Electron's `ELECTRON_TRASH`), which moves what it is
// handed into a folder. That shows the app asks the system for its trash and
// removes nothing itself. It says nothing about a real desktop's trash.
import fs from 'fs';
import path from 'path';
import { registerTempDir } from './app';
import os from 'os';

/** what `launchApp` needs in its environment, and where Linux's deletes go */
export interface TestBin {
  readonly env: Record<string, string>;
  /** is the thing that was at this path in the bin now? */
  has(original: string): boolean;
  /** take out everything that came from under `real`, a real path: by then the folder itself can be gone */
  removeFrom(real: string): void;
}

interface Pair {
  readonly original: string;
  readonly info: string;
  readonly item: string;
}

/** The pairs that came from under `folder`. Everything else in the bin is skipped unread. */
function pairsFrom(folder: string): Pair[] {
  const bin = path.join(path.parse(folder).root, '$Recycle.Bin');
  const under = `${folder}${path.sep}`.toLowerCase();
  const found: Pair[] = [];
  for (const user of fs.readdirSync(bin)) {
    let names: string[];
    try {
      names = fs.readdirSync(path.join(bin, user));
    } catch {
      continue; // another user's
    }
    for (const name of names) {
      if (!name.startsWith('$I')) continue;
      const info = path.join(bin, user, name);
      let bytes: Buffer;
      try {
        bytes = fs.readFileSync(info);
      } catch {
        continue; // taken out by somebody else meanwhile
      }
      // version 2: version, size, time, then the length and the path in UTF-16
      if (bytes.length < 28 || bytes.readBigInt64LE(0) !== 2n) continue;
      const original = bytes.toString('utf16le', 28).split(String.fromCharCode(0))[0];
      if (!original.toLowerCase().startsWith(under)) continue;
      found.push({ original, info, item: path.join(bin, user, `$R${name.slice(2)}`) });
    }
  }
  return found;
}

export function testBin(): TestBin {
  if (process.platform === 'win32') {
    return {
      env: {},
      has: (original) => {
        const real = path.join(fs.realpathSync.native(path.dirname(original)), path.basename(original));
        return pairsFrom(path.dirname(real)).some((p) => p.original === real && fs.existsSync(p.item));
      },
      removeFrom: (real) => {
        for (const { info, item } of pairsFrom(real)) {
          fs.rmSync(item, { recursive: true, force: true }); // a link goes, and not what it points to
          fs.rmSync(info, { force: true });
        }
      },
    };
  }
  const dir = registerTempDir(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-e2e-bin-')));
  const kept = path.join(dir, 'kept');
  fs.mkdirSync(kept);
  const put = path.join(dir, 'trash-put');
  fs.writeFileSync(put, `#!/bin/sh\nfor last; do :; done\nexec mv -- "$last" '${kept}/'\n`, { mode: 0o755 });
  return {
    env: { ELECTRON_TRASH: 'trash-cli', PATH: `${dir}${path.delimiter}${process.env.PATH ?? ''}` },
    has: (original) => fs.existsSync(path.join(kept, path.basename(original))),
    removeFrom: () => undefined,
  };
}
