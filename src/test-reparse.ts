// Windows reparse points for tests (issue 2166): the entries a folder listing
// calls a link and `lstat` does not. Only ever put on files and folders the test
// made itself, in its own temp folder. No administrator rights are needed.
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

export const TAG = {
  /** a link made in WSL: `IO_REPARSE_TAG_LX_SYMLINK` */
  wslLink: 0xa000001d,
  /** `IO_REPARSE_TAG_AF_UNIX` */
  socket: 0x80000023,
  /** nobody's: only an entry with this tag can be opened by nothing */
  unknown: 0x00000bad,
  /** nobody's, with the bit that lets a folder keep its content (as cloud folders have) */
  folder: 0x10000bad,
} as const;

/** `p` by its volume's own name, as `mklink /J x \\\\?\\Volume{guid}\\...` takes it. */
export function volumePath(p: string): string {
  const real = fs.realpathSync.native(p);
  const root = path.parse(real).root;
  return execFileSync('mountvol', [root, '/L'], { encoding: 'utf8', windowsHide: true }).trim() + path.relative(root, real);
}

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System; using System.ComponentModel; using System.Runtime.InteropServices; using Microsoft.Win32.SafeHandles;
public static class Tagger {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
  static extern SafeFileHandle CreateFileW(string n, uint a, uint s, IntPtr sa, uint d, uint f, IntPtr t);
  [DllImport("kernel32.dll", SetLastError=true)]
  static extern bool DeviceIoControl(SafeFileHandle h, uint c, byte[] i, int il, IntPtr o, int ol, out int r, IntPtr ov);
  public static void Set(string path, uint tag) {
    // write; open the entry itself (OPEN_REPARSE_POINT), also a folder (BACKUP_SEMANTICS)
    using (var h = CreateFileW(path, 0x40000000, 7, IntPtr.Zero, 3, 0x02200000, IntPtr.Zero)) {
      if (h.IsInvalid) throw new Win32Exception();
      // a tag that is not Microsoft's carries its owner's GUID
      byte[] owner = (tag & 0x80000000) != 0 ? new byte[0] : new Guid("6f9619ff-8b86-d011-b42d-00c04fc964ff").ToByteArray();
      byte[] b = new byte[8 + owner.Length + 8];
      BitConverter.GetBytes(tag).CopyTo(b, 0);
      BitConverter.GetBytes((ushort)8).CopyTo(b, 4);
      owner.CopyTo(b, 8);
      int r;
      if (!DeviceIoControl(h, 0x000900A4, b, b.Length, IntPtr.Zero, 0, out r, IntPtr.Zero)) throw new Win32Exception(); // FSCTL_SET_REPARSE_POINT
    }
  }
}
'@
foreach ($e in (ConvertFrom-Json $env:SB_REPARSE)) { [Tagger]::Set($e.path, [uint32]$e.tag) }
`;

/** Put a tag on each file or folder. A folder without the `folder` bit must be empty. */
export function setReparseTags(entries: ReadonlyArray<readonly [string, number]>): void {
  execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')], {
    env: { ...process.env, SB_REPARSE: JSON.stringify(entries.map(([p, tag]) => ({ path: p, tag }))) },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

/** Make links in `dir` with WSL's own `ln -s`. Returns why it could not, or null. */
export function wslLinks(dir: string, links: Record<string, string>): string | null {
  const args = Object.entries(links).flatMap(([name, target]) => [target, name]);
  const r = spawnSync('wsl', ['-e', 'sh', '-c', 'while [ $# -gt 0 ]; do ln -s "$1" "$2" || exit 1; shift 2; done', 'sh', ...args], {
    cwd: dir,
    timeout: 30_000,
    windowsHide: true,
  });
  if (r.error || r.status !== 0) return 'WSL is not here, or could not make a link';
  const made = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isSymbolicLink()).map((e) => e.name);
  return Object.keys(links).every((n) => made.includes(n)) ? null : 'WSL made no links this Windows shows';
}
