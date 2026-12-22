// Where the search program is on this install (issue 2094, §5.37).
//
// `fs/manual-dir.ts`'s arrangement and for its reason: the folder the installer
// copies it TO and the folder a packaged build looks IN are two strings in two
// files, and the packaging test holds them together. A program cannot be started
// out of an archive, so it sits beside `app.asar` and not in it.
//
// The version comes from npm (`@vscode/ripgrep`, one small package per platform),
// so nothing is downloaded by an install script and nothing at the user's run time.
import path from 'path';

/** `extraResources`' `to` in electron-builder.js: the folder under resources/. */
export const RIPGREP_RESOURCE_DIR = 'ripgrep';

export function ripgrepBinary(at: {
  /** `app.isPackaged` */
  packaged: boolean;
  /** `process.resourcesPath` */
  resourcesPath: string;
  /** `app.getAppPath()`: the repository root in an unpackaged run */
  appPath: string;
  platform?: NodeJS.Platform;
  arch?: string;
}): string {
  const platform = at.platform ?? process.platform;
  const exe = platform === 'win32' ? 'rg.exe' : 'rg';
  if (at.packaged) return path.join(at.resourcesPath, RIPGREP_RESOURCE_DIR, exe);
  return path.join(at.appPath, 'node_modules', '@vscode', `ripgrep-${platform}-${at.arch ?? process.arch}`, 'bin', exe);
}
