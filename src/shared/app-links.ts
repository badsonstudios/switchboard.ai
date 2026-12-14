// Links that open ANOTHER APP — `vscode://`, `obsidian://`, `slack://` (#1658).
//
// `link-schemes.ts` is the web list: http, https and mailto go to the browser
// without asking. Everything else used to be refused. This file is the second
// door, and it is a narrow one:
//
//   * ONLY A WELL-FORMED `scheme://` LINK is offered at all. `vscode:foo`,
//     `shell:startup` and a Windows path (`C:/x`, which parses as the scheme
//     `c:`) are not.
//   * A HARD-DENY LIST, below, is never offered and never allowable: not on
//     the first click, not by "Always", not by an entry somebody put in the
//     stored file by hand. MAIN enforces it (`main/app-links.ts`); the
//     renderer's copy only decides what looks clickable.
//   * Nothing opens silently the first time. A scheme is only opened without
//     asking once the user pressed "Always open <kind> links" for it, and
//     Settings ▸ General lists those kinds so each can be taken back.
//
// WHY A DENY LIST HERE, when `link-schemes.ts` argues for an allow-list: the
// set of apps a person might want a link to open is theirs, not ours, so the
// allow-list is THE USER'S (built one click at a time, each one shown the full
// link first). The deny list is what no click may add to it — schemes that are
// part of the browser or of this app, schemes that reach the file system or a
// network share, and the Windows and macOS handlers with a public history of
// turning "open this link" into "run this code". Sources, one per group, are
// in the comments on the list.

/** A scheme as it is compared and stored: lower case, no colon. */
export type AppLinkScheme = string;

/**
 * Never offered, never allowable. Lower case, no colon. Grouped by why.
 *
 * Matching is on the PARSED scheme, lower-cased, so `JavaScript://`,
 * `MS-MSDT://` and `Search-MS://` are all this list.
 */
export const HARD_DENIED_SCHEMES: readonly AppLinkScheme[] = Object.freeze([
  // the browser's own and the page's own: running script, reading memory or
  // files, or reaching into the browser (Electron security checklist, "Do not
  // use openExternal with untrusted content"; DOMPurify's own script/data rule)
  'javascript',
  'vbscript',
  'data',
  'blob',
  'file',
  'filesystem',
  'about',
  'chrome',
  'chrome-extension',
  'chrome-untrusted',
  'devtools',
  'view-source',
  'ws',
  'wss',
  // web links in disguise: the web path (`link-schemes.ts`) is where these
  // belong, and a second spelling would skip it
  'http',
  'https',
  'mailto',
  // this app's own (`shared/doc-image.ts`)
  'sb-doc-image',
  // Windows handlers with a public exploit history (the class as a whole:
  // Positive Security, "Allow arbitrary URLs, expect arbitrary code
  // execution", 2021):
  //   ms-msdt — "Follina", CVE-2022-30190 (MSRC, May 2022)
  //   search-ms / search — remote search windows used to deliver malware
  //     (Hacker House / BleepingComputer, June 2022; Trellix, 2023)
  //   ms-officecmd — argument injection to code execution (Positive Security,
  //     "Windows 10 RCE: The exploit is in the link", Dec 2021)
  //   ms-appinstaller — abused to install malware; Microsoft turned the handler
  //     off by default (MSRC, Dec 2023)
  //   ms-settings — opens system settings pages; the classic UAC-bypass handler
  //   shell — the Explorer shell namespace (`shell:startup` and friends)
  //   hcp — Help and Support Center, CVE-2010-1885
  //   its / ms-its / mk / mhtml / res — legacy Internet Explorer compiled-help,
  //     archive and resource handlers that render local or remote content
  //   ms-word / ms-excel / ms-powerpoint / ... — Office URI schemes, which open
  //     a REMOTE document by address (Microsoft, "Office URI Schemes")
  'ms-msdt',
  'search-ms',
  'search',
  'ms-officecmd',
  'ms-appinstaller',
  'ms-settings',
  'shell',
  'hcp',
  'its',
  'ms-its',
  'mk',
  'mhtml',
  'res',
  'ms-word',
  'ms-excel',
  'ms-powerpoint',
  'ms-visio',
  'ms-access',
  'ms-project',
  'ms-publisher',
  'ms-spd',
  'ms-infopath',
  'microsoft-edge',
  //   …and the rest of Chromium's own external-protocol block list
  //   (`chrome/browser/external_protocol`: ms-help, disk, disks, nntp,
  //   ie.http, vnd.ms.radio), plus handlers seen in malware campaigns:
  //   onenote (2023), ms-cxh / ms-cxh-full, telnet
  'ms-help',
  'disk',
  'disks',
  'nntp',
  'ie.http',
  'vnd.ms.radio',
  'onenote',
  'ms-cxh',
  'ms-cxh-full',
  'telnet',
  // network shares: opening one mounts it, and on Windows hands the share
  // your sign-in hash (the long-standing SMB/WebDAV credential leak)
  'smb',
  'cifs',
  'afp',
  'nfs',
  'dav',
  'davs',
  'webdav',
  'ftp',
  'ldap',
  'ldaps',
  // Java Web Start: downloads and runs a program
  'jnlp',
  'jnlps',
  // macOS: Help Viewer (CVE-2017-2361) and `x-man-page`, which opens Terminal
  'help',
  'x-man-page',
]);

const DENIED = new Set<string>(HARD_DENIED_SCHEMES);

/** Longer than this is not a link someone is pointing you at. */
export const MAX_APP_LINK_CHARS = 8192;

/** At most this many kinds are kept; a list longer than this is not a person's. */
export const MAX_APP_LINK_KINDS = 64;

/**
 * A scheme by RFC 3986's grammar, already lower case — and TWO characters or
 * more. A one-letter "scheme" is a drive letter: Windows reads `C://Windows/
 * System32/calc.exe` as a path and runs it, which is why Chromium refuses
 * single-letter schemes in its own external-protocol handler (and
 * `shell.openExternal` does not go through that handler).
 */
const SCHEME_SHAPE = /^[a-z][a-z0-9+.-]+$/;

/**
 * The sanitizer's half of the rule (`renderer/lib/markdown.tsx`): a
 * `scheme://` address whose scheme has this module's shape and is not on the
 * hard-deny list. Built here, from the same list, so the two cannot drift. The
 * deny entries' `.` and `+` are put in brackets, the one escaping they need.
 */
export function appLinkHrefPattern(): string {
  const denied = HARD_DENIED_SCHEMES.map((s) => s.replace(/[.+]/g, (c) => `[${c}]`)).join('|');
  return `^(?!(?:${denied}):)[a-z][a-z0-9+.-]+://`;
}

/**
 * Characters that make a link's visible text differ from the string it is, or
 * that the URL parser silently drops: controls, every kind of space, and the
 * zero-width and direction-changing marks. The prompt shows the exact string
 * main will open; one of these would make that a lie.
 */
function hasHiddenCharacters(s: string): boolean {
  for (const ch of s) {
    const n = ch.codePointAt(0) ?? 0;
    if (n <= 0x20 || (n >= 0x7f && n <= 0xa0)) return true;
    if (n === 0xad || n === 0x34f || n === 0x61c || n === 0x115f || n === 0x1160) return true;
    if (n >= 0x180b && n <= 0x180f) return true;
    if (n >= 0x2000 && n <= 0x200f) return true;
    if (n >= 0x2028 && n <= 0x202f) return true;
    if (n >= 0x205f && n <= 0x206f) return true;
    if (n === 0x3000 || n === 0x3164 || n === 0x2800 || n === 0xfeff || n === 0xffa0) return true;
    if (n >= 0xfe00 && n <= 0xfe0f) return true;
    if (n >= 0xfff0 && n <= 0xffff) return true;
    if (n >= 0xe0000 && n <= 0xe0fff) return true;
  }
  return false;
}

/** Is this scheme on the hard-deny list? Case-insensitive; a trailing colon is ignored. */
export function isHardDeniedScheme(scheme: string): boolean {
  return DENIED.has(scheme.toLowerCase().replace(/:$/, ''));
}

/** May this scheme ever go on the user's allow list? */
export function isAllowableScheme(scheme: unknown): scheme is AppLinkScheme {
  return typeof scheme === 'string' && SCHEME_SHAPE.test(scheme) && !DENIED.has(scheme);
}

/** What a link is, for the purpose of opening it. */
export type LinkClass =
  /** http, https or mailto: the browser path, as before */
  | { readonly kind: 'web' }
  /** a well-formed `scheme://` link to another app, which may be offered */
  | { readonly kind: 'app'; readonly scheme: AppLinkScheme }
  /** never opened, never offered */
  | { readonly kind: 'denied'; readonly reason: 'malformed' | 'hard-denied' };

const MALFORMED: LinkClass = Object.freeze({ kind: 'denied', reason: 'malformed' });

/**
 * Classify a link. Pure, total, and the same answer on both sides of the
 * bridge — but only main's answer is load-bearing.
 *
 * The string is judged EXACTLY as given: not trimmed, not decoded, not
 * normalised. Whatever passes is the string that will be opened, so any
 * cleaning here would mean the prompt shows one thing and the OS gets another.
 */
export function classifyLink(url: unknown): LinkClass {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_APP_LINK_CHARS) return MALFORMED;
  if (hasHiddenCharacters(url)) return MALFORMED;
  const colon = url.indexOf(':');
  if (colon < 1) return MALFORMED;
  const written = url.slice(0, colon).toLowerCase();
  if (!SCHEME_SHAPE.test(written)) return MALFORMED;
  const web = written === 'http' || written === 'https' || written === 'mailto';
  // denied BY THE SCHEME AS WRITTEN, before the parser has a say: a hard-denied
  // link is that whatever else is wrong with it
  if (!web && DENIED.has(written)) return { kind: 'denied', reason: 'hard-denied' };
  // parsed as well as read: the parser is what the OS hand-off will see, and
  // it must agree with the scheme as written
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return MALFORMED;
  }
  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (scheme !== written) return MALFORMED;
  if (scheme === 'http' || scheme === 'https' || scheme === 'mailto') return { kind: 'web' };
  if (DENIED.has(scheme)) return { kind: 'denied', reason: 'hard-denied' };
  // `scheme://` and something after it: `vscode:` alone, `vscode:/x` and
  // `vscode://` with nothing following are not links to anything
  if (url.slice(colon, colon + 3) !== '://' || url.length === colon + 3) return MALFORMED;
  return { kind: 'app', scheme };
}

/**
 * The allow list main may trust, out of whatever the stored file holds.
 *
 * Every entry is re-checked: not a string, not a scheme's shape, hard-denied,
 * or a repeat — dropped. This runs on EVERY open, so an "always" entry for a
 * hard-denied scheme in the file is ignored even if somebody put it there by
 * hand. Sorted, so Settings shows a stable list.
 */
export function cleanAllowList(stored: unknown): AppLinkScheme[] {
  if (!Array.isArray(stored)) return [];
  const out = new Set<string>();
  for (const entry of stored) {
    if (typeof entry !== 'string') continue;
    const s = entry.toLowerCase();
    if (isAllowableScheme(s)) out.add(s);
    if (out.size >= MAX_APP_LINK_KINDS) break;
  }
  return [...out].sort();
}

/** What `links:openApp` answers. */
export type OpenAppLinkResult =
  /** handed to the OS */
  | 'opened'
  /** not on the allow list yet: the renderer asks the user, then calls again */
  | 'ask'
  /** hard-denied, malformed, or the OS hand-off is unavailable */
  | 'refused';

/** What the user chose in the prompt. */
export type AppLinkChoice = 'once' | 'always';
