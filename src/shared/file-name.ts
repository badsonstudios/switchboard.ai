// Can this be the name of a file here (E43 step 8, §5.37)?
//
// Windows takes most of the bad ones without a word and does something else with
// them: `a:b` is a hidden stream inside `a`, `notes.` is `notes`, and `NUL` is a
// device to every program but the one that made it. So they are refused before
// the disk is asked, and the reason is one a person can act on.
//
// The platform is a parameter so both tables are tested on every machine.
import type { FileNameProblem } from './ipc/file-ops';

/** what NTFS, ext4 and APFS all keep: UTF-16 units on Windows, bytes elsewhere */
export const MAX_FILE_NAME = 255;

/** Windows' devices. The digits include the superscript 1, 2 and 3, which it reads as digits. */
const SUPERSCRIPTS = String.fromCharCode(0xb9, 0xb2, 0xb3);
const RESERVED = new RegExp(`^(?:con|prn|aux|nul|conin\\$|conout\\$|(?:com|lpt)[0-9${SUPERSCRIPTS}])$`, 'i');

const NOT_ON_WINDOWS = new Set('<>:"|?*');

const isControl = (code: number): boolean =>
  code < 0x20 ||
  (code >= 0x7f && code <= 0x9f) ||
  // line and paragraph separators
  code === 0x2028 ||
  code === 0x2029 ||
  // the marks that change the direction of what follows: `fdp.exe` shown as `exe.pdf`
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069);

export function fileNameProblem(name: string, platform: NodeJS.Platform): FileNameProblem | null {
  const windows = platform === 'win32';
  // first, whatever else is wrong with it: a name can be sent that is all memory holds
  if (name.length > MAX_FILE_NAME) return 'name-too-long';
  if (name === '') return 'name-empty';
  if (/^[. ]+$/.test(name)) return name.trim() === '' ? 'name-empty' : 'name-dots';
  const chars = [...name];
  if (chars.some((c) => c === '/' || (windows && c === String.fromCharCode(92)))) return 'name-slash';
  // half of a character: the disk would keep another one in its place
  const half = (code: number): boolean => code >= 0xd800 && code <= 0xdfff;
  if (chars.some((c) => isControl(c.codePointAt(0) ?? 0) || half(c.codePointAt(0) ?? 0))) return 'name-control';
  if (windows) {
    if (chars.some((c) => NOT_ON_WINDOWS.has(c))) return 'name-character';
    if (name.endsWith('.') || name.endsWith(' ')) return 'name-ending';
    // `nul.txt` and `nul .txt` are the device too
    if (RESERVED.test(name.split('.')[0].trimEnd())) return 'name-reserved';
  }
  return !windows && new TextEncoder().encode(name).length > MAX_FILE_NAME ? 'name-too-long' : null;
}
